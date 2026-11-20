#include "signaling/messages.hpp"

#include <nlohmann/json.hpp>

namespace stream_lan::signaling {

namespace {

using nlohmann::json;

std::optional<std::string> text(const json& object, const char* key) {
  const auto it = object.find(key);

  if (it == object.end() || !it->is_string()) {
    return std::nullopt;
  }

  return it->get<std::string>();
}

const json* child(const json& object, const char* key) {
  const auto it = object.find(key);

  return it != object.end() && it->is_object() ? &*it : nullptr;
}

json to_json(const SignalData& data) {
  if (const auto* description = std::get_if<Description>(&data)) {
    return {{"kind", "description"},
            {"description", {{"sdp", description->sdp}, {"type", description->type}}}};
  }

  const auto& candidate = std::get<Candidate>(data);
  json body = {{"candidate", candidate.candidate}};

  if (!candidate.mid.empty()) {
    body["sdpMid"] = candidate.mid;
  }

  return {{"candidate", body}, {"kind", "candidate"}};
}

std::optional<SignalData> signal_data(const json& data) {
  const auto kind = text(data, "kind");

  if (kind == "description") {
    const auto* description = child(data, "description");
    const auto type = description != nullptr ? text(*description, "type") : std::nullopt;

    if (!type) {
      return std::nullopt;
    }

    return Description{*type, text(*description, "sdp").value_or("")};
  }

  if (kind == "candidate") {
    const auto* candidate = child(data, "candidate");
    const auto line = candidate != nullptr ? text(*candidate, "candidate") : std::nullopt;

    if (!line) {
      return std::nullopt;
    }

    // `sdpMid` is nullish in the contract; empty means "not given".
    return Candidate{*line, text(*candidate, "sdpMid").value_or("")};
  }

  return std::nullopt;
}

std::optional<ServerMessage> room_joined(const json& message) {
  const auto role = text(message, "role");
  const auto* room = child(message, "room");

  if (!role || room == nullptr) {
    return std::nullopt;
  }

  RoomJoined joined{*role, {}};
  const auto viewers = room->find("viewers");

  if (viewers != room->end() && viewers->is_array()) {
    for (const auto& viewer : *viewers) {
      if (auto peer_id = viewer.is_object() ? text(viewer, "peerId") : std::nullopt) {
        joined.viewer_ids.push_back(std::move(*peer_id));
      }
    }
  }

  return joined;
}

std::optional<ServerMessage> room_created(const json& message) {
  auto room_id = text(message, "roomId");
  auto invite_code = text(message, "inviteCode");
  auto host_token = text(message, "hostToken");

  if (!room_id || !invite_code || !host_token) {
    return std::nullopt;
  }

  return RoomCreated{*room_id, *invite_code, *host_token};
}

std::optional<ServerMessage> signal_message(const json& message) {
  auto from = text(message, "from");
  const auto* data = child(message, "data");
  auto parsed = data != nullptr ? signal_data(*data) : std::nullopt;

  if (!from || !parsed) {
    return std::nullopt;
  }

  return Signal{*from, *parsed};
}

std::optional<ServerMessage> peer_joined(const json& message) {
  const auto* peer = child(message, "peer");
  auto peer_id = peer != nullptr ? text(*peer, "peerId") : std::nullopt;

  return peer_id ? std::optional<ServerMessage>{PeerJoined{*peer_id}} : std::nullopt;
}

std::optional<ServerMessage> single_field(const json& message, const std::string& type) {
  if (type == "welcome") {
    auto peer_id = text(message, "peerId");
    return peer_id ? std::optional<ServerMessage>{Welcome{*peer_id}} : std::nullopt;
  }

  if (type == "peer-left") {
    auto peer_id = text(message, "peerId");
    return peer_id ? std::optional<ServerMessage>{PeerLeft{*peer_id}} : std::nullopt;
  }

  if (type == "room-closed") {
    auto reason = text(message, "reason");
    return reason ? std::optional<ServerMessage>{RoomClosed{*reason}} : std::nullopt;
  }

  if (type == "error") {
    auto code = text(message, "code");
    return code ? std::optional<ServerMessage>{Error{*code, text(message, "message").value_or("")}}
                : std::nullopt;
  }

  return std::nullopt;
}

}  // namespace

std::string hello(std::string_view client_id, const Profile& profile) {
  return json{{"clientId", client_id},
              {"profile", {{"color", profile.color}, {"nickname", profile.nickname}}},
              {"type", "hello"}}
      .dump();
}

std::string create_room() {
  return json{{"type", "create-room"}, {"visibility", "unlisted"}}.dump();
}

std::string stream_state(bool sharing) {
  return json{{"state", sharing ? "sharing" : "stopped"}, {"type", "stream-state"}}.dump();
}

std::string signal(std::string_view to, const SignalData& data) {
  return json{{"data", to_json(data)}, {"to", to}, {"type", "signal"}}.dump();
}

std::optional<ServerMessage> parse_server_message(std::string_view raw) {
  const auto message = json::parse(raw.begin(), raw.end(), nullptr, false);

  if (message.is_discarded() || !message.is_object()) {
    return std::nullopt;
  }

  const auto type = text(message, "type").value_or("");

  if (type == "room-created") {
    return room_created(message);
  }

  if (type == "room-joined") {
    return room_joined(message);
  }

  if (type == "peer-joined") {
    return peer_joined(message);
  }

  if (type == "signal") {
    return signal_message(message);
  }

  return single_field(message, type);
}

}  // namespace stream_lan::signaling
