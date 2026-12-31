extern "C" {
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_d3d11va.h>
}

#include <windows.h>

#include <avrt.h>
#include <d3d11.h>
#include <timeapi.h>

#include <array>
#include <cstdint>
#include <map>
#include <stdexcept>
#include <utility>

#include "platform/platform.hpp"
#include "platform/windows/com.hpp"

namespace stream_lan::platform {

namespace {

AVD3D11VADeviceContext* d3d11(AVBufferRef* device) {
  return static_cast<AVD3D11VADeviceContext*>(
      reinterpret_cast<AVHWDeviceContext*>(device->data)->hwctx);
}

// Holds FFmpeg's device lock, which guards the immediate context its encoders share.
class DeviceLock {
 public:
  explicit DeviceLock(AVD3D11VADeviceContext* device) : device_(device) {
    device_->lock(device_->lock_ctx);
  }
  ~DeviceLock() { device_->unlock(device_->lock_ctx); }
  DeviceLock(const DeviceLock&) = delete;
  DeviceLock& operator=(const DeviceLock&) = delete;

 private:
  AVD3D11VADeviceContext* device_;
};

// Converts a captured BGRA texture into one slice of the encoder's NV12 texture array
// with the GPU's video processor, the D3D11 twin of the VA-API importer on Linux.
class D3d11Importer final : public FrameImporter {
 public:
  D3d11Importer(AVBufferRef* device, int width, int height) : device_(d3d11(device)) {
    D3D11_VIDEO_PROCESSOR_CONTENT_DESC content{};
    content.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
    content.InputWidth = static_cast<UINT>(width);
    content.InputHeight = static_cast<UINT>(height);
    content.OutputWidth = static_cast<UINT>(width);
    content.OutputHeight = static_cast<UINT>(height);
    content.Usage = D3D11_VIDEO_USAGE_OPTIMAL_SPEED;
    check(device_->video_device->CreateVideoProcessorEnumerator(&content, &enumerator_),
          "D3D11 video processor");
    check(device_->video_device->CreateVideoProcessor(enumerator_.Get(), 0, &processor_),
          "D3D11 video processor");

    // Full-range RGB in, limited-range BT.709 out, matching the tags on the stream.
    D3D11_VIDEO_PROCESSOR_COLOR_SPACE input{};
    D3D11_VIDEO_PROCESSOR_COLOR_SPACE output{};
    output.YCbCr_Matrix = 1;
    output.Nominal_Range = static_cast<UINT>(D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235);

    const DeviceLock lock(device_);
    device_->video_context->VideoProcessorSetStreamColorSpace(processor_.Get(), 0, &input);
    device_->video_context->VideoProcessorSetOutputColorSpace(processor_.Get(), &output);
    // Driver "enhancements" (denoise, edge sharpening) cost time and change the picture.
    device_->video_context->VideoProcessorSetStreamAutoProcessingMode(processor_.Get(), 0, FALSE);
  }

  void import(const RawFrame& frame, AVFrame* surface) override {
    auto* source = static_cast<ID3D11Texture2D*>(frame.texture);

    if (source == nullptr) {
      throw std::runtime_error("a GPU import needs a D3D11 texture");
    }

    D3D11_VIDEO_PROCESSOR_STREAM stream{};
    stream.Enable = TRUE;
    stream.pInputSurface = input_view(source);
    ID3D11VideoProcessorOutputView* output =
        output_view(reinterpret_cast<ID3D11Texture2D*>(surface->data[0]),
                    static_cast<UINT>(reinterpret_cast<std::intptr_t>(surface->data[1])));

    const DeviceLock lock(device_);
    check(device_->video_context->VideoProcessorBlt(processor_.Get(), output, 0, 1, &stream),
          "D3D11 conversion");
  }

 private:
  // The capture draws into the same texture every frame, so one view is enough.
  ID3D11VideoProcessorInputView* input_view(ID3D11Texture2D* source) {
    if (source != input_texture_) {
      D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC desc{};
      desc.ViewDimension = D3D11_VPIV_DIMENSION_TEXTURE2D;
      input_.Reset();
      check(device_->video_device->CreateVideoProcessorInputView(source, enumerator_.Get(), &desc,
                                                                 &input_),
            "D3D11 input view");
      input_texture_ = source;
    }

    return input_.Get();
  }

  // The encoder's pool is one texture array that lives as long as this importer.
  ID3D11VideoProcessorOutputView* output_view(ID3D11Texture2D* target, UINT slice) {
    auto& view = outputs_[{target, slice}];

    if (!view) {
      D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC desc{};
      desc.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2DARRAY;
      desc.Texture2DArray.FirstArraySlice = slice;
      desc.Texture2DArray.ArraySize = 1;
      check(device_->video_device->CreateVideoProcessorOutputView(target, enumerator_.Get(), &desc,
                                                                  &view),
            "D3D11 output view");
    }

    return view.Get();
  }

  AVD3D11VADeviceContext* device_;
  ComPtr<ID3D11VideoProcessorEnumerator> enumerator_;
  ComPtr<ID3D11VideoProcessor> processor_;
  ID3D11Texture2D* input_texture_ = nullptr;
  ComPtr<ID3D11VideoProcessorInputView> input_;
  std::map<std::pair<ID3D11Texture2D*, UINT>, ComPtr<ID3D11VideoProcessorOutputView>> outputs_;
};

}  // namespace

std::string_view name() { return "windows"; }

std::span<const EncoderChoice> h264_encoders() {
  // NVENC and AMF read D3D11 textures, so Desktop Duplication frames never leave VRAM;
  // Quick Sync and Media Foundation read NV12 from memory here.
  static constexpr std::array choices{
      EncoderChoice{"h264_nvenc", "d3d11va"},
      EncoderChoice{"h264_amf", "d3d11va"},
      EncoderChoice{"h264_qsv", nullptr},
      EncoderChoice{"h264_mf", nullptr},
  };

  return choices;
}

void prepare_surfaces(AVBufferRef* frames) {
  auto* pool = reinterpret_cast<AVHWFramesContext*>(frames->data);

  // The video processor writes into these surfaces, so they must be render targets.
  if (pool->device_ctx->type == AV_HWDEVICE_TYPE_D3D11VA) {
    static_cast<AVD3D11VAFramesContext*>(pool->hwctx)->BindFlags |=
        static_cast<UINT>(D3D11_BIND_RENDER_TARGET);
  }
}

std::unique_ptr<FrameImporter> frame_importer(AVBufferRef* device, int width, int height) {
  if (reinterpret_cast<const AVHWDeviceContext*>(device->data)->type != AV_HWDEVICE_TYPE_D3D11VA) {
    return nullptr;
  }

  return std::make_unique<D3d11Importer>(device, width, height);
}

std::unique_ptr<Capture> capture_gpu_test_pattern(int /*width*/, int /*height*/, int /*fps*/,
                                                  OnFrame /*on_frame*/) {
  throw std::runtime_error("--source test-gpu exists on Linux only; use --source screen here");
}

void raise_thread_priority() {
  // 1 ms timer resolution keeps the capture and audio waits from oversleeping by 15 ms.
  static const bool timer = timeBeginPeriod(1) == TIMERR_NOERROR;
  static_cast<void>(timer);
  DWORD task = 0;

  // MMCSS gives the thread the scheduling class Windows reserves for capture work.
  if (AvSetMmThreadCharacteristicsW(L"Capture", &task) == nullptr) {
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
  }
}

}  // namespace stream_lan::platform
