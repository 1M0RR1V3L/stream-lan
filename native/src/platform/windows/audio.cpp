#include <windows.h>
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <mmreg.h>

#include <chrono>
#include <cstdint>
#include <memory>
#include <thread>
#include <vector>

#include "platform/platform.hpp"
#include "platform/windows/com.hpp"

namespace stream_lan::platform {

namespace {

using std::chrono::steady_clock;

constexpr DWORD kRate = 48'000;
constexpr WORD kChannels = 2;
constexpr WORD kSampleBits = 32;
// Shared-mode buffer, in 100 ns units: 20 ms.
constexpr REFERENCE_TIME kBuffer = 200'000;
constexpr DWORD kWaitMs = 10;
// Silence shorter than this is jitter, not a gap.
constexpr std::uint64_t kGapFrames = kRate / 50;

// Records what the default speakers play: WASAPI loopback, converted by Windows to
// 48 kHz float stereo whatever the device mixes at.
class LoopbackCapture final : public Capture {
 public:
  explicit LoopbackCapture(OnAudio on_audio) : on_audio_(std::move(on_audio)) {
    ComPtr<IMMDeviceEnumerator> devices;
    check(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                           IID_PPV_ARGS(&devices)),
          "audio devices");
    ComPtr<IMMDevice> speakers;
    check(devices->GetDefaultAudioEndpoint(eRender, eConsole, &speakers), "default speakers");
    check(speakers->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr,
                             reinterpret_cast<void**>(client_.GetAddressOf())),
          "audio client");

    WAVEFORMATEX format{};
    format.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
    format.nChannels = kChannels;
    format.nSamplesPerSec = kRate;
    format.wBitsPerSample = kSampleBits;
    format.nBlockAlign = kChannels * kSampleBits / 8;
    format.nAvgBytesPerSec = kRate * format.nBlockAlign;
    const DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
                        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    check(client_->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, kBuffer, 0, &format, nullptr),
          "audio loopback");

    event_.reset(CreateEventW(nullptr, FALSE, FALSE, nullptr));
    check(event_ ? S_OK : HRESULT_FROM_WIN32(GetLastError()), "audio event");
    check(client_->SetEventHandle(event_.get()), "audio event");
    check(client_->GetService(IID_PPV_ARGS(&capture_)), "audio loopback");
    check(client_->Start(), "audio loopback");
    thread_ = std::jthread([this](const std::stop_token& stop) { run(stop); });
  }

  ~LoopbackCapture() override {
    thread_.request_stop();
    thread_.join();
    client_->Stop();
  }

 private:
  void run(const std::stop_token& stop) {
    const ComApartment apartment;
    const auto start = steady_clock::now();

    while (!stop.stop_requested()) {
      WaitForSingleObject(event_.get(), kWaitMs);
      drain();
      fill_gap(start);
    }
  }

  void drain() {
    BYTE* data = nullptr;
    UINT32 frames = 0;
    DWORD flags = 0;

    // AUDCLNT_S_BUFFER_EMPTY is a success code too, hence the comparison with S_OK.
    while (capture_->GetBuffer(&data, &frames, &flags, nullptr, nullptr) == S_OK) {
      const std::size_t count = static_cast<std::size_t>(frames) * kChannels;

      if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0) {
        silence_.assign(count, 0.0F);
        on_audio_(silence_);
      } else {
        on_audio_({reinterpret_cast<const float*>(data), count});
      }

      delivered_ += frames;
      capture_->ReleaseBuffer(frames);
    }
  }

  // Loopback goes quiet when nothing plays, but the audio track counts samples for its
  // timestamps, so a gap becomes silence to keep audio in step with the video.
  void fill_gap(steady_clock::time_point start) {
    const auto expected = static_cast<std::uint64_t>(
        std::chrono::duration<double>(steady_clock::now() - start).count() * kRate);

    if (expected > delivered_ + kGapFrames) {
      silence_.assign(static_cast<std::size_t>(expected - delivered_) * kChannels, 0.0F);
      on_audio_(silence_);
      delivered_ = expected;
    }
  }

  // Declared first, so COM outlives every interface below.
  ComApartment apartment_;
  OnAudio on_audio_;
  ComPtr<IAudioClient> client_;
  ComPtr<IAudioCaptureClient> capture_;
  std::unique_ptr<void, decltype(&CloseHandle)> event_{nullptr, &CloseHandle};
  std::vector<float> silence_;
  std::uint64_t delivered_ = 0;
  std::jthread thread_;
};

}  // namespace

std::unique_ptr<Capture> capture_system_audio(OnAudio on_audio) {
  return std::make_unique<LoopbackCapture>(std::move(on_audio));
}

}  // namespace stream_lan::platform
