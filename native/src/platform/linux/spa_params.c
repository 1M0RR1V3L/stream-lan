#include "platform/linux/spa_params.h"

#include <spa/buffer/buffer.h>
#include <spa/buffer/meta.h>
#include <spa/param/audio/format-utils.h>
#include <spa/param/buffers.h>
#include <spa/param/param.h>
#include <spa/param/video/format-utils.h>

const struct spa_pod* stream_lan_video_format(struct spa_pod_builder* builder, uint32_t fps) {
  struct spa_rectangle size = SPA_RECTANGLE(1920, 1080);
  struct spa_rectangle min_size = SPA_RECTANGLE(1, 1);
  struct spa_rectangle max_size = SPA_RECTANGLE(8192, 8192);
  struct spa_fraction rate = SPA_FRACTION(fps, 1);
  struct spa_fraction min_rate = SPA_FRACTION(0, 1);
  // Capped at the stream rate: a 120 Hz monitor would otherwise double frames and bitrate.
  struct spa_fraction max_rate = SPA_FRACTION(fps, 1);

  // Packed 32-bit RGB in shared memory: what every portal offers without DMA-BUF modifiers.
  return spa_pod_builder_add_object(
      builder, SPA_TYPE_OBJECT_Format, SPA_PARAM_EnumFormat, SPA_FORMAT_mediaType,
      SPA_POD_Id(SPA_MEDIA_TYPE_video), SPA_FORMAT_mediaSubtype, SPA_POD_Id(SPA_MEDIA_SUBTYPE_raw),
      SPA_FORMAT_VIDEO_format,
      SPA_POD_CHOICE_ENUM_Id(5, SPA_VIDEO_FORMAT_BGRx, SPA_VIDEO_FORMAT_BGRx, SPA_VIDEO_FORMAT_BGRA,
                             SPA_VIDEO_FORMAT_RGBx, SPA_VIDEO_FORMAT_RGBA),
      SPA_FORMAT_VIDEO_size, SPA_POD_CHOICE_RANGE_Rectangle(&size, &min_size, &max_size),
      SPA_FORMAT_VIDEO_framerate, SPA_POD_CHOICE_RANGE_Fraction(&rate, &min_rate, &max_rate));
}

const struct spa_pod* stream_lan_video_format_dmabuf(struct spa_pod_builder* builder, uint32_t fps,
                                                     uint32_t spa_format, uint64_t modifier) {
  struct spa_rectangle size = SPA_RECTANGLE(1920, 1080);
  struct spa_rectangle min_size = SPA_RECTANGLE(1, 1);
  struct spa_rectangle max_size = SPA_RECTANGLE(8192, 8192);
  struct spa_fraction rate = SPA_FRACTION(fps, 1);
  struct spa_fraction min_rate = SPA_FRACTION(0, 1);
  // Capped at the stream rate: a 120 Hz monitor would otherwise double frames and bitrate.
  struct spa_fraction max_rate = SPA_FRACTION(fps, 1);
  struct spa_pod_frame frame;

  spa_pod_builder_push_object(builder, &frame, SPA_TYPE_OBJECT_Format, SPA_PARAM_EnumFormat);
  spa_pod_builder_add(builder, SPA_FORMAT_mediaType, SPA_POD_Id(SPA_MEDIA_TYPE_video),
                      SPA_FORMAT_mediaSubtype, SPA_POD_Id(SPA_MEDIA_SUBTYPE_raw),
                      SPA_FORMAT_VIDEO_format, SPA_POD_Id(spa_format), 0);
  // A mandatory modifier makes the producer pick this entry only if it can export DMA-BUFs.
  spa_pod_builder_prop(builder, SPA_FORMAT_VIDEO_modifier, SPA_POD_PROP_FLAG_MANDATORY);
  spa_pod_builder_long(builder, (int64_t)modifier);
  spa_pod_builder_add(
      builder, SPA_FORMAT_VIDEO_size, SPA_POD_CHOICE_RANGE_Rectangle(&size, &min_size, &max_size),
      SPA_FORMAT_VIDEO_framerate, SPA_POD_CHOICE_RANGE_Fraction(&rate, &min_rate, &max_rate), 0);

  return spa_pod_builder_pop(builder, &frame);
}

const struct spa_pod* stream_lan_video_buffers(struct spa_pod_builder* builder, int dmabuf) {
  const int types = dmabuf ? ((1 << SPA_DATA_DmaBuf) | (1 << SPA_DATA_MemPtr))
                           : ((1 << SPA_DATA_MemPtr) | (1 << SPA_DATA_MemFd));

  return spa_pod_builder_add_object(builder, SPA_TYPE_OBJECT_ParamBuffers, SPA_PARAM_Buffers,
                                    SPA_PARAM_BUFFERS_dataType, SPA_POD_Int(types));
}

const struct spa_pod* stream_lan_video_damage(struct spa_pod_builder* builder) {
  const int region = (int)sizeof(struct spa_meta_region);

  return spa_pod_builder_add_object(builder, SPA_TYPE_OBJECT_ParamMeta, SPA_PARAM_Meta,
                                    SPA_PARAM_META_type, SPA_POD_Id(SPA_META_VideoDamage),
                                    SPA_PARAM_META_size,
                                    SPA_POD_CHOICE_RANGE_Int(region * 16, region, region * 16));
}

int stream_lan_frame_changed(struct spa_buffer* buffer) {
  struct spa_meta* meta = spa_buffer_find_meta(buffer, SPA_META_VideoDamage);
  struct spa_meta_region* region;

  if (meta == NULL) {
    return -1;
  }

  spa_meta_for_each(region, meta) {
    if (!spa_meta_region_is_valid(region)) {
      break;
    }

    if (region->region.size.width > 0 && region->region.size.height > 0) {
      return 1;
    }
  }

  return 0;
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
                           uint32_t* height, uint64_t* modifier, int* has_modifier) {
  struct spa_video_info_raw info = {0};

  if (spa_format_video_raw_parse(param, &info) < 0) {
    return -1;
  }

  *format = info.format;
  *width = info.size.width;
  *height = info.size.height;
  *modifier = info.modifier;
  *has_modifier = spa_pod_find_prop(param, NULL, SPA_FORMAT_VIDEO_modifier) != NULL;

  return 0;
}
