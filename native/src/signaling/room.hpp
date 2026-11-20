#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "signaling/messages.hpp"

namespace stream_lan::signaling {

using ConnectionId = std::uint64_t;

struct RoomSetup {
  std::string room_id;
  std::string invite_code;
  std::string host_peer_id;
  Profile host_profile;
  std::size_t max_viewers;
};

// What one call produced, for the caller to carry out after releasing its lock: the room
// never calls out, so a callback can never re-enter it.
struct Effects {
  std::vector<std::pair<ConnectionId, std::string>> frames;
  std::vector<ConnectionId> closes;
  std::vector<ServerMessage> to_host;
};

// The one public room a native host serves itself: the rules of the Fastify server
// (web/apps/server) that matter when the only host is this process. Not thread-safe.
class Room {
 public:
  Room(RoomSetup setup, std::function<std::string()> new_peer_id);

  Effects receive(ConnectionId from, std::string_view raw);
  Effects closed(ConnectionId connection);
  // A frame the host sends as if it were a client; only signals to viewers go anywhere.
  Effects from_host(std::string_view raw);
  // Broadcasts the updated stream state to every viewer when it changes.
  Effects set_stream_state(bool sharing);

  bool sharing() const { return sharing_; }
  std::size_t viewer_count() const { return viewers_.size(); }
  std::size_t max_viewers() const { return setup_.max_viewers; }

 private:
  struct Session {
    ConnectionId connection;
    std::string peer_id;
    Profile profile;
    bool viewer = false;
  };

  void hello(ConnectionId from, const Hello& hello, Effects& effects);
  const char* handle(Session& session, const ClientMessage& message, Effects& effects);
  const char* join(Session& session, const JoinRoom& join, Effects& effects);
  void release(const std::string& client_id, Effects& effects);
  void remove_viewer(const std::string& client_id, Effects& effects);
  void to_viewers(const std::string& frame, const std::string& except, Effects& effects);
  std::string room_state() const;
  std::string listed_rooms() const;
  const std::string& peer_id_for(const std::string& client_id);

  RoomSetup setup_;
  std::function<std::string()> new_peer_id_;
  // Keyed by clientId; only the newest socket for a clientId is in `connections_`.
  std::map<std::string, Session> sessions_;
  std::map<ConnectionId, std::string> connections_;
  // Outlives sessions, so a reconnecting viewer keeps the same peerId.
  std::map<std::string, std::string> peer_ids_;
  // clientIds in join order, the order the room state lists them.
  std::vector<std::string> viewers_;
  bool sharing_ = true;
};

}  // namespace stream_lan::signaling
