# stream-lan-host

The native stream-lan host, in C++20. It captures the screen and system audio, encodes H.264 on the GPU, and streams to viewers in the browser. It serves the viewer web app and the signaling itself, so viewers need nothing but this process and a browser. On Linux, capture comes from the desktop portal (PipeWire) in shared memory and is converted on the CPU; `--source direct` (KMS) keeps frames on the GPU all the way to the VA-API encoder. On Windows, it comes from DXGI Desktop Duplication and WASAPI loopback, with NVENC or AMF reading the texture straight from VRAM. The Windows code has not been compiled or tested yet ([DECISIONS.md, section 13](../DECISIONS.md#13-host-nativo-fase-3)).

## Install

Prerequisites outside mise:

- **Windows:** Visual Studio 2022 or newer (the Build Tools are enough) with the "Desktop development with C++" workload, plus OpenSSL 3 where CMake finds it (`C:\Program Files\OpenSSL`). CMake downloads FFmpeg.
- **Linux (Ubuntu):** `sudo apt install build-essential libssl-dev libavcodec-dev libavutil-dev libswscale-dev libpipewire-0.3-dev libsystemd-dev libva-dev libdrm-dev`. For hardware encoding, the GPU's VA-API driver (`intel-media-va-driver` or `mesa-va-drivers`) or the NVIDIA driver.

The host embeds the viewer web app when it is built, so build that first, from the repo root: `mise exec -- pnpm build`. Without it the host still builds, and every page explains how to add it.

The commands run from `native/`:

```bash
mise exec -- cmake --preset windows                 # or: --preset linux
mise exec -- cmake --build --preset windows-debug   # or: linux-debug
```

The first `cmake --preset` downloads libdatachannel and its dependencies, and takes a few minutes.

## Quick start

Stream to a new room, and run the tests:

```bash
./build/linux/Debug/stream-lan-host
ctest --test-dir build/linux -C Debug --output-on-failure
```

The host opens one public room on port 3000: anyone who reaches this machine can open `http://<this machine's address>:3000/r/<code>` and watch. Port 3000 is also Caddy's, so stop Caddy or pass `--port`.

Every run, the desktop's picker asks what to share: one monitor or one application window. Closing it without a choice exits the host. The host prints the invite code, the room link, and a local control panel URL (`http://localhost:<port>/control?token=...`). Every 5 s, it prints fps, encode time, and bitrate.

## Control panel

In embedded mode (without `--server`), the host serves a local control panel at the `control panel:` URL printed on startup. It accepts requests only from loopback (`127.0.0.1` or `::1`) carrying the startup token, and lets you pause/resume streaming or reopen the picker (`Choose what to share`) without dropping viewers.

## Options

- `--source`: `screen` (default, asks for the screen), `direct` (first monitor, no picker), `test` (a test pattern in memory), or `test-gpu` (the same pattern coming from the GPU, Linux only).
- `--fps`, `--bitrate` (Mbit/s), `--slices` (slices per frame, so the encoder can work on them in parallel), `--no-audio`, and `--help`.
- `--port`: where viewers connect, for the web app and the signaling (default 3000).
- `--server <ws-url>`: join a separate signaling server instead, such as `ws://127.0.0.1:3001/ws` for `web/apps/server` with `pnpm dev`.

On Linux, `--source direct` reads the frame from the kernel (KMS) and needs `CAP_SYS_ADMIN`: `sudo setcap cap_sys_admin+p build/linux/Release/stream-lan-host`. To undo: `sudo setcap -r build/linux/Release/stream-lan-host`. Every new build drops the capability.

## Development

Contributor setup for Linux and Windows, code rules, and the PR flow: [CONTRIBUTING.md](../CONTRIBUTING.md).
