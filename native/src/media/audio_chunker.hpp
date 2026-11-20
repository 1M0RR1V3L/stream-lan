#pragma once

#include <algorithm>
#include <cstddef>
#include <span>
#include <vector>

namespace stream_lan::media {

// Regroups the arbitrary buffers a capture API delivers into the fixed frames an Opus
// encoder takes, carrying the remainder over to the next push.
class AudioChunker {
 public:
  explicit AudioChunker(std::size_t frame_samples) : frame_samples_(frame_samples) {
    pending_.reserve(frame_samples);
  }

  template <typename OnFrame>
  void push(std::span<const float> samples, OnFrame&& on_frame) {
    while (!samples.empty()) {
      const std::size_t take = std::min(frame_samples_ - pending_.size(), samples.size());
      pending_.insert(pending_.end(), samples.begin(),
                      samples.begin() + static_cast<std::ptrdiff_t>(take));
      samples = samples.subspan(take);

      if (pending_.size() == frame_samples_) {
        on_frame(std::span<const float>(pending_));
        pending_.clear();
      }
    }
  }

 private:
  std::size_t frame_samples_;
  std::vector<float> pending_;
};

}  // namespace stream_lan::media
