#include "signaling/room.hpp"

#include <algorithm>
#include <nlohmann/json.hpp>
#include <type_traits>
#include <variant>

namespace stream_lan::signaling {

namespace {

using nlohmann::json;

// protocol.ts: an SDP offer with three codecs and a dozen candidates stays well under this.
constexpr std::size_t kMaxMessageBytes = 64 * 1024;

// The text web/apps/server/src/transport/ws/error-messages.ts shows for each code.
std::string error_frame(const std::string& code) {
  static const std::map<std::string, std::string> messages{
      {"already-in-room", "Leave the current room first."},
      {"hello-required", "Send hello before anything else."},
      {"invalid-message", "The server could not read that message."},
      {"not-host", "Only the host can do that."},
      {"not-in-room", "You are not in a room."},
      {"peer-not-found", "That person is not in the room."},
      {"room-full", "This room is full."},
      {"room-not-found", "This room does not exist or has closed."},
  };

  return json{{"code", code}, {"message", messages.at(code)}, {"type", "error"}}.dump();
}

json peer(const std::string& peer_id, const Profile& profile) {
  return {{"peerId", peer_id},
          {"profile", {{"color", profile.color}, {"nickname", profile.nickname}}}};
}

}  // namespace

Room::Room(RoomSetup setup, std::function<std::string()> new_peer_id)
    : setup_(std::move(setup)), new_peer_id_(std::move(new_peer_id)) {}

Effects Room::receive(ConnectionId from, std::string_view raw) {
  Effects effects;
  const auto message = raw.size() <= kMaxMessageBytes ? parse_client_message(raw) : std::nullopt;

  if (!message) {
    effects.frames.emplace_back(from, error_frame("invalid-message"));
    return effects;
  }

  if (const auto* greeting = std::get_if<Hello>(&*message)) {
    hello(from, *greeting, effects);
    return effects;
  }

  const auto client = connections_.find(from);

  if (client == connections_.end()) {
    effects.frames.emplace_back(from, error_frame("hello-required"));
    return effects;
  }

  if (const char* error = handle(sessions_.at(client->second), *message, effects)) {
    effects.frames.emplace_back(from, error_frame(error));
  }

  return effects;
}

Effects Room::closed(ConnectionId connection) {
  Effects effects;

  if (const auto client = connections_.find(connection); client != connections_.end()) {
    const std::string client_id = client->second;
    connections_.erase(client);
    release(client_id, effects);
  }

  return effects;
}

Effects Room::from_host(std::string_view raw) {
  Effects effects;
  const auto message = parse_client_message(raw);
  const auto* signal = message ? std::get_if<SignalTo>(&*message) : nullptr;

  for (const auto& client_id : viewers_) {
    const auto& session = sessions_.at(client_id);

    if (signal != nullptr && session.peer_id == signal->to) {
      effects.frames.emplace_back(session.connection,
                                  forwarded_signal(setup_.host_peer_id, signal->data));
    }
  }

  return effects;
}

Effects Room::set_stream_state(bool sharing) {
  Effects effects;

  if (sharing_ == sharing) {
    return effects;
  }

  sharing_ = sharing;
  to_viewers(stream_state(sharing_), "", effects);

  return effects;
}

void Room::hello(ConnectionId from, const Hello& hello, Effects& effects) {
  // A socket that switches identity must not leave the old one behind in the room.
  if (const auto it = connections_.find(from);
      it != connections_.end() && it->second != hello.client_id) {
    const std::string previous_client = it->second;
    connections_.erase(it);
    release(previous_client, effects);
  }

  // A reconnecting browser often says hello before its old socket is noticed as dead, so
  // the newest socket for a clientId wins and the old one is let go first.
  if (const auto it = sessions_.find(hello.client_id);
      it != sessions_.end() && it->second.connection != from) {
    const ConnectionId previous = it->second.connection;
    connections_.erase(previous);
    release(hello.client_id, effects);
    effects.closes.push_back(previous);
  }

  const auto& peer_id = peer_id_for(hello.client_id);
  auto& session =
      sessions_.try_emplace(hello.client_id, Session{from, peer_id, hello.profile}).first->second;
  session.profile = hello.profile;
  connections_[from] = hello.client_id;
  effects.frames.emplace_back(from, json{{"peerId", peer_id}, {"type", "welcome"}}.dump());
}

const char* Room::handle(Session& session, const ClientMessage& message, Effects& effects) {
  return std::visit(
      [&](const auto& value) -> const char* {
        using T = std::decay_t<decltype(value)>;

        if constexpr (std::is_same_v<T, ListRooms>) {
          effects.frames.emplace_back(session.connection, listed_rooms());
        } else if constexpr (std::is_same_v<T, JoinRoom>) {
          return join(session, value, effects);
        } else if constexpr (std::is_same_v<T, LeaveRoom>) {
          if (!session.viewer) {
            return "not-in-room";
          }
          remove_viewer(connections_.at(session.connection), effects);
        } else if constexpr (std::is_same_v<T, SignalTo>) {
          // Mesh: every connection has the host on one end, so viewers never signal each other.
          if (!session.viewer) {
            return "not-in-room";
          }
          if (value.to != setup_.host_peer_id) {
            return "peer-not-found";
          }
          effects.to_host.emplace_back(Signal{session.peer_id, value.data});
        } else if constexpr (std::is_same_v<T, HostCommand>) {
          return "not-host";
        }

        return nullptr;
      },
      message);
}

const char* Room::join(Session& session, const JoinRoom& join, Effects& effects) {
  if (session.viewer) {
    return "already-in-room";
  }

  if (join.invite_code != setup_.invite_code) {
    return "room-not-found";
  }

  if (viewers_.size() >= setup_.max_viewers) {
    return "room-full";
  }

  const std::string& client_id = connections_.at(session.connection);
  session.viewer = true;
  viewers_.push_back(client_id);
  effects.frames.emplace_back(
      session.connection,
      json{{"role", "viewer"}, {"room", json::parse(room_state())}, {"type", "room-joined"}}
          .dump());
  to_viewers(json{{"peer", peer(session.peer_id, session.profile)}, {"type", "peer-joined"}}.dump(),
             client_id, effects);
  effects.to_host.emplace_back(PeerJoined{session.peer_id});

  return nullptr;
}

// The socket is gone or replaced: a viewer leaves the room and the session ends.
void Room::release(const std::string& client_id, Effects& effects) {
  remove_viewer(client_id, effects);
  sessions_.erase(client_id);
}

void Room::remove_viewer(const std::string& client_id, Effects& effects) {
  const auto it = std::find(viewers_.begin(), viewers_.end(), client_id);

  if (it == viewers_.end()) {
    return;
  }

  viewers_.erase(it);
  auto& session = sessions_.at(client_id);
  session.viewer = false;
  to_viewers(json{{"peerId", session.peer_id}, {"type", "peer-left"}}.dump(), client_id, effects);
  effects.to_host.emplace_back(PeerLeft{session.peer_id});
}

void Room::to_viewers(const std::string& frame, const std::string& except, Effects& effects) {
  for (const auto& client_id : viewers_) {
    if (client_id != except) {
      effects.frames.emplace_back(sessions_.at(client_id).connection, frame);
    }
  }
}

std::string Room::room_state() const {
  json viewers = json::array();

  for (const auto& client_id : viewers_) {
    const auto& session = sessions_.at(client_id);
    viewers.push_back(peer(session.peer_id, session.profile));
  }

  return json{{"hasPassword", false},
              {"host", peer(setup_.host_peer_id, setup_.host_profile)},
              {"hostConnected", true},
              {"id", setup_.room_id},
              {"inviteCode", setup_.invite_code},
              {"maxViewers", setup_.max_viewers},
              {"streamState", sharing_ ? "sharing" : "stopped"},
              {"viewers", viewers},
              {"visibility", "listed"}}
      .dump();
}

std::string Room::listed_rooms() const {
  const json room = {{"hasPassword", false},
                     {"host", peer(setup_.host_peer_id, setup_.host_profile)},
                     {"id", setup_.room_id},
                     {"inviteCode", setup_.invite_code},
                     {"maxViewers", setup_.max_viewers},
                     {"viewerCount", viewers_.size()}};

  return json{{"rooms", json::array({room})}, {"type", "room-list"}}.dump();
}

const std::string& Room::peer_id_for(const std::string& client_id) {
  auto [it, inserted] = peer_ids_.try_emplace(client_id);

  if (inserted) {
    it->second = new_peer_id_();
  }

  return it->second;
}

}  // namespace stream_lan::signaling
