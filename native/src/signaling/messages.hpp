#pragma once

#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

// The part of web/packages/shared/src/protocol.ts the host speaks. The server validates
// every client frame, so a drift here comes back as an `invalid-message` error.
namespace stream_lan::signaling {

struct Profile {
  std::string nickname;
  std::string color;
};

struct Description {
  std::string type;
  std::string sdp;
};

struct Candidate {
  std::string candidate;
  std::string mid;
};

using SignalData = std::variant<Description, Candidate>;

std::string hello(std::string_view client_id, const Profile& profile);
std::string create_room();
std::string stream_state(bool sharing);
std::string signal(std::string_view to, const SignalData& data);

struct Welcome {
  std::string peer_id;
};

struct RoomCreated {
  std::string room_id;
  std::string invite_code;
  std::string host_token;
};

struct RoomJoined {
  std::string role;
  std::vector<std::string> viewer_ids;
};

struct PeerJoined {
  std::string peer_id;
};

struct PeerLeft {
  std::string peer_id;
};

struct Signal {
  std::string from;
  SignalData data;
};

struct Error {
  std::string code;
  std::string message;
};

struct RoomClosed {
  std::string reason;
};

using ServerMessage =
    std::variant<Welcome, RoomCreated, RoomJoined, PeerJoined, PeerLeft, Signal, Error, RoomClosed>;

// Messages the host does not act on, and anything malformed, come back empty.
std::optional<ServerMessage> parse_server_message(std::string_view raw);

// What a browser sends the room this host serves itself (server/room.hpp).
struct Hello {
  std::string client_id;
  Profile profile;
};

struct ListRooms {};

struct JoinRoom {
  std::string invite_code;
};

struct LeaveRoom {};

struct SignalTo {
  std::string to;
  SignalData data;
};

// create-room, resume-host, stream-state and kick-peer: only a host may send them.
struct HostCommand {};

using ClientMessage = std::variant<Hello, ListRooms, JoinRoom, LeaveRoom, SignalTo, HostCommand>;

// Checks every field the way protocol.ts does; anything else comes back empty.
std::optional<ClientMessage> parse_client_message(std::string_view raw);

// A signal as the server forwards it to a browser.
std::string forwarded_signal(std::string_view from, const SignalData& data);

}  // namespace stream_lan::signaling
