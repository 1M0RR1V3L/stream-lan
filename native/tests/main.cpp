#include <cstdint>
#include <initializer_list>
#include <iostream>
#include <nlohmann/json.hpp>
#include <variant>

#include "media/samples.hpp"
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
  check(!signaling::parse_server_message(R"({"type":"signal","from":"peer_a","data":{"kind":"x"}})"),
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

void splits_length_prefixed_units() {
  // SPS (type 7, 2 bytes) then IDR slice (type 5, 1 byte).
  const auto frame = media::video_frame(bytes({0, 0, 0, 2, 0x67, 0x42, 0, 0, 0, 1, 0x65}));

  check(frame && frame->keyframe, "IDR marks a keyframe");
  check(frame && frame->parameter_sets == bytes({0, 0, 0, 2, 0x67, 0x42}), "SPS kept with prefix");

  const auto delta = media::video_frame(bytes({0, 0, 0, 1, 0x41}));
  check(delta && !delta->keyframe && delta->parameter_sets.empty(), "P slice is not a keyframe");
}

void refuses_broken_frames() {
  check(!media::split_nal_units(bytes({0, 0, 0, 9, 0x65})), "length past the end");
  check(!media::split_nal_units(bytes({0, 0, 0, 0})), "empty unit");
  check(!media::split_nal_units(bytes({0, 0, 1})), "truncated prefix");
  check(!media::video_frame({}), "empty frame");
}

}  // namespace

int main() {
  parses_the_viewer_answer();
  parses_a_candidate_without_mid();
  lists_viewers_already_in_the_room();
  rejects_what_it_cannot_use();
  builds_frames_the_server_accepts();
  splits_length_prefixed_units();
  refuses_broken_frames();

  std::cout << (failures == 0 ? "all checks passed\n" : "checks failed\n");

  return failures == 0 ? 0 : 1;
}
