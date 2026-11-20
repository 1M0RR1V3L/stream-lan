#ifndef STREAM_LAN_SPA_PARAMS_H
#define STREAM_LAN_SPA_PARAMS_H

#include <spa/pod/builder.h>
#include <stdint.h>

// SPA's pod builder macros are C (compound literals), which C++ in pedantic mode
// rejects, so every pod is built in spa_params.c.
#ifdef __cplusplus
extern "C" {
#endif

const struct spa_pod* stream_lan_video_format(struct spa_pod_builder* builder, uint32_t fps);
const struct spa_pod* stream_lan_video_buffers(struct spa_pod_builder* builder);
const struct spa_pod* stream_lan_audio_format(struct spa_pod_builder* builder);

// Fills the negotiated SPA video format and size; returns 0 on success.
int stream_lan_parse_video(const struct spa_pod* param, uint32_t* format, uint32_t* width,
                           uint32_t* height);

#ifdef __cplusplus
}
#endif

#endif
