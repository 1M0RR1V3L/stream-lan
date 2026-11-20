#ifndef STREAM_LAN_SPA_PARAMS_H
#define STREAM_LAN_SPA_PARAMS_H

#include <spa/pod/builder.h>
#include <stdint.h>

// SPA's pod builder macros are C (compound literals), which C++ in pedantic mode
// rejects, so every pod is built in spa_params.c.
#ifdef __cplusplus
extern "C" {
#endif

struct spa_buffer;

// Shared-memory packed RGB, what every portal can deliver.
const struct spa_pod* stream_lan_video_format(struct spa_pod_builder* builder, uint32_t fps);
// The same RGB as a DMA-BUF with one fixed modifier, so the frame never leaves the GPU.
const struct spa_pod* stream_lan_video_format_dmabuf(struct spa_pod_builder* builder, uint32_t fps,
                                                     uint32_t spa_format, uint64_t modifier);
const struct spa_pod* stream_lan_video_buffers(struct spa_pod_builder* builder, int dmabuf);
// Asks the compositor to mark which regions changed in each frame.
const struct spa_pod* stream_lan_video_damage(struct spa_pod_builder* builder);
const struct spa_pod* stream_lan_audio_format(struct spa_pod_builder* builder);

// Fills the negotiated SPA video format, size and modifier; returns 0 on success.
// `has_modifier` is 1 when the DMA-BUF format won the negotiation.
int stream_lan_parse_video(const struct spa_pod* param, uint32_t* format, uint32_t* width,
                           uint32_t* height, uint64_t* modifier, int* has_modifier);

// 1: the compositor listed damage, 0: it listed none, -1: the buffer has no damage meta.
int stream_lan_frame_changed(struct spa_buffer* buffer);

#ifdef __cplusplus
}
#endif

#endif
