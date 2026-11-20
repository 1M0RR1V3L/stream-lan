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

    if (!type ||
        (*type != "offer" && *type != "answer" && *type != "pranswer" && *type != "rollback")) {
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

constexpr std::size_t kMaxIdLength = 64;
constexpr std::size_t kMaxNickname = 32;
constexpr std::string_view kInviteAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
constexpr std::size_t kInviteLength = 8;

bool is_id(const std::optional<std::string>& value, std::string_view prefix) {
  return value && value->size() <= kMaxIdLength && value->starts_with(prefix);
}

// Valibot's hexColor: #RGB, #RGBA, #RRGGBB or #RRGGBBAA.
bool is_hex_color(const std::string& value) {
  const auto digits = value.size() - 1;

  return value.starts_with('#') && (digits == 3 || digits == 4 || digits == 6 || digits == 8) &&
         value.find_first_not_of("0123456789abcdefABCDEF", 1) == std::string::npos;
}

// JavaScript counts UTF-16 units: one per code point, two above the BMP (4-byte UTF-8).
std::size_t js_length(std::string_view value) {
  std::size_t units = 0;

  for (const char c : value) {
    const auto byte = static_cast<unsigned char>(c);
    units += (byte & 0xC0U) == 0x80U ? 0 : (byte >= 0xF0U ? 2 : 1);
  }

  return units;
}

std::optional<Profile> profile_of(const json* profile) {
  auto nickname = profile != nullptr ? text(*profile, "nickname") : std::nullopt;
  auto color = profile != nullptr ? text(*profile, "color") : std::nullopt;

  if (!nickname || !color || !is_hex_color(*color)) {
    return std::nullopt;
  }

  // ponytail: trims ASCII whitespace only, where JavaScript's trim also takes Unicode spaces.
  const auto first = nickname->find_first_not_of(" \t\n\r\f\v");
  const auto last = nickname->find_last_not_of(" \t\n\r\f\v");
  auto trimmed =
      first == std::string::npos ? std::string() : nickname->substr(first, last - first + 1);

  if (trimmed.empty() || js_length(trimmed) > kMaxNickname) {
    return std::nullopt;
  }

  return Profile{std::move(trimmed), std::move(*color)};
}

std::optional<ClientMessage> hello_message(const json& message) {
  auto client_id = text(message, "clientId");
  auto profile = profile_of(child(message, "profile"));

  if (!is_id(client_id, "cli_") || !profile) {
    return std::nullopt;
  }

  return Hello{std::move(*client_id), std::move(*profile)};
}

std::optional<ClientMessage> join_message(const json& message) {
  auto code = text(message, "inviteCode");

  if (!code || code->size() != kInviteLength ||
      code->find_first_not_of(kInviteAlphabet) != std::string::npos) {
    return std::nullopt;
  }

  return JoinRoom{std::move(*code)};
}

std::optional<ClientMessage> signal_to(const json& message) {
  auto to = text(message, "to");
  const auto* data = child(message, "data");
  auto parsed = data != nullptr ? signal_data(*data) : std::nullopt;

  if (!is_id(to, "peer_") || !parsed) {
    return std::nullopt;
  }

  return SignalTo{std::move(*to), std::move(*parsed)};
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

std::string forwarded_signal(std::string_view from, const SignalData& data) {
  return json{{"data", to_json(data)}, {"from", from}, {"type", "signal"}}.dump();
}

std::optional<ClientMessage> parse_client_message(std::string_view raw) {
  const auto message = json::parse(raw.begin(), raw.end(), nullptr, false);

  if (message.is_discarded() || !message.is_object()) {
    return std::nullopt;
  }

  const auto type = text(message, "type").value_or("");

  if (type == "hello") {
    return hello_message(message);
  }

  if (type == "join-room") {
    return join_message(message);
  }

  if (type == "signal") {
    return signal_to(message);
  }

  if (type == "list-rooms") {
    return ListRooms{};
  }

  if (type == "leave-room") {
    return LeaveRoom{};
  }

  if (type == "create-room" || type == "resume-host" || type == "stream-state" ||
      type == "kick-peer") {
    return HostCommand{};
  }

  return std::nullopt;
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
