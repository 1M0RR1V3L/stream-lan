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
#include "signaling/messages.hpp"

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

  std::cout << (failures == 0 ? "all checks passed\n" : "checks failed\n");

  return failures == 0 ? 0 : 1;
}
