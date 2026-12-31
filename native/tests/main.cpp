#include <cstdint>
#include <initializer_list>
#include <iostream>
#include <nlohmann/json.hpp>
#include <span>
#include <variant>
#include <vector>

#include "media/audio_chunker.hpp"
#include "media/h264.hpp"
#include "media/test_pattern.hpp"
#include "server/control_auth.hpp"
#include "signaling/messages.hpp"
#include "signaling/room.hpp"

namespace {

int failures = 0;

void check(bool ok, const char* what) {
  if (!ok) {
    std::cerr << "FAIL: " << what << '\n';
    ++failures;
  }
}

using namespace stream_lan;

media::Bytes bytes(std::initializer_list<int> values) {
  media::Bytes out;

  for (const int value : values) {
    out.push_back(static_cast<std::byte>(value));
  }

  return out;
}

void parses_the_viewer_answer() {
  const auto message = signaling::parse_server_message(
      R"({"type":"signal","from":"peer_a","data":{"kind":"description","description":{"type":"answer","sdp":"v=0"}}})");
  const auto* signal = message ? std::get_if<signaling::Signal>(&*message) : nullptr;
  const auto* answer = signal ? std::get_if<signaling::Description>(&signal->data) : nullptr;

  check(signal != nullptr && signal->from == "peer_a", "signal keeps the sender");
  check(answer != nullptr && answer->type == "answer" && answer->sdp == "v=0", "answer parsed");
}

void parses_a_candidate_without_mid() {
  const auto message = signaling::parse_server_message(
      R"({"type":"signal","from":"peer_a","data":{"kind":"candidate","candidate":{"candidate":"candidate:1 1 udp 1 10.0.0.2 5000 typ host","sdpMid":null,"sdpMLineIndex":null}}})");
  const auto* signal = message ? std::get_if<signaling::Signal>(&*message) : nullptr;
  const auto* candidate = signal ? std::get_if<signaling::Candidate>(&signal->data) : nullptr;

  check(candidate != nullptr && candidate->mid.empty(), "null sdpMid becomes empty");
}

void lists_viewers_already_in_the_room() {
  const auto message = signaling::parse_server_message(
      R"({"type":"room-joined","role":"host","room":{"viewers":[{"peerId":"peer_a"},{"peerId":"peer_b"}]}})");
  const auto* joined = message ? std::get_if<signaling::RoomJoined>(&*message) : nullptr;

  check(joined != nullptr && joined->role == "host", "room-joined role");
  check(joined != nullptr && joined->viewer_ids.size() == 2 && joined->viewer_ids[1] == "peer_b",
        "room-joined viewers");
}

void rejects_what_it_cannot_use() {
  check(!signaling::parse_server_message("not json"), "malformed json");
  check(!signaling::parse_server_message("[]"), "not an object");
  check(!signaling::parse_server_message(R"({"type":"host-returned"})"), "ignored type");
  check(!signaling::parse_server_message(R"({"type":"peer-left"})"), "missing peerId");
  check(
      !signaling::parse_server_message(R"({"type":"signal","from":"peer_a","data":{"kind":"x"}})"),
      "unknown signal kind");
}

void builds_frames_the_server_accepts() {
  const auto hello = nlohmann::json::parse(signaling::hello("cli_x", {"Native host", "#22c55e"}));
  check(hello["type"] == "hello" && hello["clientId"] == "cli_x", "hello fields");
  check(hello["profile"]["nickname"] == "Native host", "hello profile");

  const auto candidate =
      nlohmann::json::parse(signaling::signal("peer_a", signaling::Candidate{"candidate:1", ""}));
  check(candidate["to"] == "peer_a" && candidate["data"]["kind"] == "candidate", "signal fields");
  check(!candidate["data"]["candidate"].contains("sdpMid"), "empty mid is left out");
}

void finds_keyframes_in_annex_b() {
  // 4-byte start code + SPS, 3-byte start code + PPS, 4-byte start code + IDR slice.
  const auto key = media::video_frame(
      bytes({0, 0, 0, 1, 0x67, 0x42, 0, 0, 1, 0x68, 0xCE, 0, 0, 0, 1, 0x65, 0x88}));
  check(key && key->keyframe, "IDR marks a keyframe");
  check(media::nal_types(key->data) == std::vector<std::uint8_t>{7, 8, 5}, "every unit type");

  const auto delta = media::video_frame(bytes({0, 0, 0, 1, 0x41, 0x9A}));
  check(delta && !delta->keyframe, "P slice is not a keyframe");
  check(!media::video_frame(bytes({0x65, 0x88, 0, 0})), "no start code");
  check(!media::video_frame({}), "empty frame");
  // A start code as the last bytes has no header to read.
  check(media::nal_types(bytes({0, 0, 1})).empty(), "truncated unit");
}

void regroups_audio_into_fixed_frames() {
  media::AudioChunker chunker(4);
  std::vector<std::vector<float>> frames;
  const auto collect = [&](std::span<const float> frame) {
    frames.emplace_back(frame.begin(), frame.end());
  };

  const std::vector<float> first{1, 2, 3};
  const std::vector<float> second{4, 5, 6, 7, 8, 9};
  chunker.push(first, collect);
  check(frames.empty(), "a partial frame waits");
  chunker.push(second, collect);
  check(frames.size() == 2 && frames[0] == std::vector<float>{1, 2, 3, 4} &&
            frames[1] == std::vector<float>{5, 6, 7, 8},
        "frames keep order across pushes");
  chunker.push(std::vector<float>{10, 11, 12}, collect);
  check(frames.size() == 3 && frames[2] == std::vector<float>{9, 10, 11, 12},
        "remainder carries over");
}

void moves_the_test_pattern() {
  constexpr int width = 128;
  constexpr int height = 72;
  media::Bytes a(static_cast<std::size_t>(width * height * 4));
  media::Bytes b(a.size());
  media::paint_test_pattern(a, width, height, 0);
  media::paint_test_pattern(b, width, height, 1);

  check(a != b, "consecutive ticks differ");
  check(a[3] == std::byte{0xFF}, "x byte is opaque");
}

constexpr const char* kHello =
    R"({"type":"hello","clientId":"cli_a","profile":{"nickname":"Ana","color":"#123456"}})";
constexpr const char* kHelloB =
    R"({"type":"hello","clientId":"cli_b","profile":{"nickname":"Bia","color":"#abc"}})";
constexpr const char* kJoin = R"({"type":"join-room","inviteCode":"K7MP2QXD"})";

signaling::Room test_room(std::size_t max_viewers = 6) {
  int next = 0;
  return signaling::Room({"room_x", "K7MP2QXD", "peer_host", {"Host", "#22c55e"}, max_viewers},
                         [next]() mutable { return "peer_" + std::to_string(next++); });
}

nlohmann::json last_frame(const signaling::Effects& effects) {
  return effects.frames.empty() ? nlohmann::json{}
                                : nlohmann::json::parse(effects.frames.back().second);
}

std::string error_code(const signaling::Effects& effects) {
  const auto frame = last_frame(effects);
  return frame.value("type", "") == "error" ? frame.value("code", "") : "";
}

void room_refuses_what_the_server_refuses() {
  auto room = test_room(1);
  check(error_code(room.receive(1, kJoin)) == "hello-required", "join before hello");
  check(error_code(room.receive(1, "not json")) == "invalid-message", "malformed frame");
  check(error_code(room.receive(
            1,
            R"({"type":"hello","clientId":"cli_a","profile":{"nickname":"Ana","color":"red"}})")) ==
            "invalid-message",
        "color that is not hex");
  check(error_code(room.receive(
            1, R"({"type":"hello","clientId":"x","profile":{"nickname":"Ana","color":"#fff"}})")) ==
            "invalid-message",
        "clientId without prefix");
  check(error_code(room.receive(1, std::string(70 * 1024, ' '))) == "invalid-message",
        "frame over 64 KiB");

  room.receive(1, kHello);
  check(error_code(room.receive(1, R"({"type":"join-room","inviteCode":"K7MP2QX0"})")) ==
            "room-not-found",
        "wrong invite code");
  check(
      error_code(room.receive(1, R"({"type":"create-room","visibility":"listed"})")) == "not-host",
      "browsers cannot host here");
  check(
      error_code(room.receive(
          1,
          R"({"type":"signal","to":"peer_host","data":{"kind":"candidate","candidate":{"candidate":""}}})")) ==
          "not-in-room",
      "signal before joining");
  room.receive(1, kJoin);
  check(error_code(room.receive(1, kJoin)) == "already-in-room", "joining twice");
  room.receive(2, kHelloB);
  check(error_code(room.receive(2, kJoin)) == "room-full", "room at its limit");
}

void room_tells_the_host_and_the_viewers() {
  auto room = test_room();
  const auto welcome = last_frame(room.receive(1, kHello));
  check(welcome["type"] == "welcome" && welcome["peerId"] == "peer_0", "welcome with a peerId");

  const auto joined = room.receive(1, kJoin);
  const auto state = nlohmann::json::parse(joined.frames.front().second);
  check(state["type"] == "room-joined" && state["role"] == "viewer" &&
            state["room"]["host"]["peerId"] == "peer_host",
        "room-joined names the host");
  const auto* peer = joined.to_host.empty()
                         ? nullptr
                         : std::get_if<signaling::PeerJoined>(&joined.to_host.front());
  check(peer != nullptr && peer->peer_id == "peer_0", "host hears the join");

  room.receive(2, kHelloB);
  const auto second = room.receive(2, kJoin);
  check(second.frames.size() == 2 && second.frames[1].first == 1 &&
            nlohmann::json::parse(second.frames[1].second)["type"] == "peer-joined",
        "the first viewer hears about the second");

  const auto signal = room.receive(
      1,
      R"({"type":"signal","to":"peer_host","data":{"kind":"description","description":{"type":"answer","sdp":"v=0"}}})");
  const auto* answer =
      signal.to_host.empty() ? nullptr : std::get_if<signaling::Signal>(&signal.to_host.front());
  check(answer != nullptr && answer->from == "peer_0", "answer reaches the host");
  check(
      error_code(room.receive(
          1,
          R"({"type":"signal","to":"peer_1","data":{"kind":"candidate","candidate":{"candidate":""}}})")) ==
          "peer-not-found",
      "viewers never signal each other");

  const auto offer =
      room.from_host(signaling::signal("peer_1", signaling::Description{"offer", "v=0"}));
  check(offer.frames.size() == 1 && offer.frames[0].first == 2 &&
            nlohmann::json::parse(offer.frames[0].second)["from"] == "peer_host",
        "host offer reaches only its viewer");

  const auto left = room.closed(1);
  check(!left.to_host.empty() && std::holds_alternative<signaling::PeerLeft>(left.to_host[0]),
        "host hears the viewer leave");
  check(left.frames.size() == 1 && left.frames[0].first == 2, "the other viewer hears it too");
}

void newest_socket_wins() {
  auto room = test_room();
  room.receive(1, kHello);
  room.receive(1, kJoin);
  const auto again = room.receive(2, kHello);
  check(again.closes == std::vector<signaling::ConnectionId>{1}, "old socket is closed");
  check(!again.to_host.empty() && std::holds_alternative<signaling::PeerLeft>(again.to_host[0]),
        "old socket leaves the room");
  check(last_frame(again)["peerId"] == "peer_0", "same peerId after a reconnect");
  check(room.closed(1).to_host.empty(), "closing the replaced socket changes nothing");

  const auto repeat = room.receive(2, kHello);
  check(repeat.closes.empty() && repeat.to_host.empty(), "hello again on the same socket");
}

void room_broadcasts_stream_state_changes() {
  auto room = test_room();
  room.receive(1, kHello);
  room.receive(1, kJoin);
  room.receive(2, kHelloB);
  room.receive(2, kJoin);

  const auto paused = room.set_stream_state(false);
  check(paused.frames.size() == 2, "pause broadcasts to every viewer");
  check(paused.to_host.empty(), "pause needs no host notification");
  check(paused.frames[0].first == 1 && paused.frames[1].first == 2, "each viewer gets a frame");
  check(nlohmann::json::parse(paused.frames[0].second) ==
                nlohmann::json({{"state", "stopped"}, {"type", "stream-state"}}) &&
            nlohmann::json::parse(paused.frames[1].second) ==
                nlohmann::json({{"state", "stopped"}, {"type", "stream-state"}}),
        "pause sends stream-state stopped");

  check(room.set_stream_state(false).frames.empty(), "duplicate pause is a no-op");

  room.receive(
      3, R"({"type":"hello","clientId":"cli_c","profile":{"nickname":"Cris","color":"#654321"}})");
  const auto late_join = nlohmann::json::parse(room.receive(3, kJoin).frames.front().second);
  check(late_join["room"]["streamState"] == "stopped", "room state reports stopped after pause");

  const auto resumed = room.set_stream_state(true);
  check(resumed.frames.size() == 3, "resume broadcasts to every viewer");
  check(nlohmann::json::parse(resumed.frames[0].second) ==
            nlohmann::json({{"state", "sharing"}, {"type", "stream-state"}}),
        "resume sends stream-state sharing");

  room.receive(
      4, R"({"type":"hello","clientId":"cli_d","profile":{"nickname":"Dan","color":"#abcdef"}})");
  const auto after_resume = nlohmann::json::parse(room.receive(4, kJoin).frames.front().second);
  check(after_resume["room"]["streamState"] == "sharing",
        "room state reports sharing after resume");
}

void control_auth_checks_loopback_and_token() {
  constexpr std::string_view kToken = "secret_token_123";

  // Failure modes: wrong token, non-loopback address, missing token, empty expected token.
  check(!server::is_control_authorized("127.0.0.1", "token=wrong", "", kToken),
        "rejects wrong query token");
  check(!server::is_control_authorized("127.0.0.1", "", "wrong", kToken),
        "rejects wrong header token");
  check(!server::is_control_authorized("192.168.1.10", "token=secret_token_123", "", kToken),
        "rejects non-loopback IPv4");
  check(!server::is_control_authorized("10.0.0.5", "", "secret_token_123", kToken),
        "rejects LAN IP with header token");
  check(!server::is_control_authorized("127.0.0.2", "token=secret_token_123", "", kToken),
        "rejects non-127.0.0.1 loopback variant");
  check(!server::is_control_authorized("", "token=secret_token_123", "", kToken),
        "rejects empty remote address");
  check(!server::is_control_authorized("127.0.0.1", "", "", kToken), "rejects missing token");
  check(!server::is_control_authorized("127.0.0.1", "foo=1&not_token=secret_token_123", "", kToken),
        "rejects missing token when unrelated params match suffix");
  check(!server::is_control_authorized("127.0.0.1", "token=", "", kToken), "rejects empty token");
  check(!server::is_control_authorized("127.0.0.1", "token=", "", ""),
        "rejects empty expected token");

  // Valid cases: IPv4 loopback, IPv6 loopback, query parameter among others, header token.
  check(server::is_control_authorized("127.0.0.1", "token=secret_token_123", "", kToken),
        "allows IPv4 loopback with query token");
  check(server::is_control_authorized("::1", "foo=1&token=secret_token_123&bar=2", "", kToken),
        "allows IPv6 loopback with query token among params");
  check(server::is_control_authorized("127.0.0.1", "", "secret_token_123", kToken),
        "allows IPv4 loopback with header token");
}

}  // namespace

int main() {
  parses_the_viewer_answer();
  parses_a_candidate_without_mid();
  lists_viewers_already_in_the_room();
  rejects_what_it_cannot_use();
  builds_frames_the_server_accepts();
  finds_keyframes_in_annex_b();
  regroups_audio_into_fixed_frames();
  moves_the_test_pattern();
  room_refuses_what_the_server_refuses();
  room_tells_the_host_and_the_viewers();
  newest_socket_wins();
  room_broadcasts_stream_state_changes();
  control_auth_checks_loopback_and_token();

  std::cout << (failures == 0 ? "all checks passed\n" : "checks failed\n");

  return failures == 0 ? 0 : 1;
}
