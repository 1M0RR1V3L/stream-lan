#include "platform/linux/spa_params.h"

#include <spa/param/audio/format-utils.h>
#include <spa/buffer/buffer.h>
#include <spa/param/buffers.h>
#include <spa/param/video/format-utils.h>

const struct spa_pod* stream_lan_video_format(struct spa_pod_builder* builder, uint32_t fps) {
  struct spa_rectangle size = SPA_RECTANGLE(1920, 1080);
  struct spa_rectangle min_size = SPA_RECTANGLE(1, 1);
  struct spa_rectangle max_size = SPA_RECTANGLE(8192, 8192);
  struct spa_fraction rate = SPA_FRACTION(fps, 1);
  struct spa_fraction min_rate = SPA_FRACTION(0, 1);
  struct spa_fraction max_rate = SPA_FRACTION(360, 1);

  // Packed 32-bit RGB in shared memory: what every portal offers without DMA-BUF modifiers.
  return spa_pod_builder_add_object(
      builder, SPA_TYPE_OBJECT_Format, SPA_PARAM_EnumFormat, SPA_FORMAT_mediaType,
      SPA_POD_Id(SPA_MEDIA_TYPE_video), SPA_FORMAT_mediaSubtype, SPA_POD_Id(SPA_MEDIA_SUBTYPE_raw),
      SPA_FORMAT_VIDEO_format,
      SPA_POD_CHOICE_ENUM_Id(5, SPA_VIDEO_FORMAT_BGRx, SPA_VIDEO_FORMAT_BGRx,
                             SPA_VIDEO_FORMAT_BGRA, SPA_VIDEO_FORMAT_RGBx, SPA_VIDEO_FORMAT_RGBA),
      SPA_FORMAT_VIDEO_size, SPA_POD_CHOICE_RANGE_Rectangle(&size, &min_size, &max_size),
      SPA_FORMAT_VIDEO_framerate, SPA_POD_CHOICE_RANGE_Fraction(&rate, &min_rate, &max_rate));
}

const struct spa_pod* stream_lan_video_buffers(struct spa_pod_builder* builder) {
  return spa_pod_builder_add_object(
      builder, SPA_TYPE_OBJECT_ParamBuffers, SPA_PARAM_Buffers, SPA_PARAM_BUFFERS_dataType,
      SPA_POD_Int((1 << SPA_DATA_MemPtr) | (1 << SPA_DATA_MemFd)));
}

const struct spa_pod* stream_lan_audio_format(struct spa_pod_builder* builder) {
  struct spa_audio_info_raw info = {0};
  info.format = SPA_AUDIO_FORMAT_F32;
  info.rate = 48000;
  info.channels = 2;
  info.position[0] = SPA_AUDIO_CHANNEL_FL;
  info.position[1] = SPA_AUDIO_CHANNEL_FR;

  return spa_format_audio_raw_build(builder, SPA_PARAM_EnumFormat, &info);
}

int stream_lan_parse_video(const struct spa_pod* param, uint32_t* format, uint32_t* width,
                           uint32_t* height) {
  struct spa_video_info_raw info = {0};

  if (spa_format_video_raw_parse(param, &info) < 0) {
    return -1;
  }

  *format = info.format;
  *width = info.size.width;
  *height = info.size.height;

  return 0;
}
