# stream-lan-host

The native stream-lan host, in C++20. It captures the screen and system audio, encodes H.264 on the GPU, and streams to viewers in the browser. On Linux, capture comes from the desktop portal (PipeWire), and frames go from the GPU to the VA-API encoder without crossing the CPU. On Windows, it comes from DXGI Desktop Duplication and WASAPI loopback, with NVENC or AMF reading the texture straight from VRAM. The Windows code has not been compiled or tested yet ([DECISIONS.md, section 13](../DECISIONS.md#13-host-nativo-fase-3)).

## Install

Prerequisites outside mise:

- **Windows:** Visual Studio 2022 or newer (the Build Tools are enough) with the "Desktop development with C++" workload, plus OpenSSL 3 where CMake finds it (`C:\Program Files\OpenSSL`). CMake downloads FFmpeg.
- **Linux (Ubuntu):** `sudo apt install build-essential libssl-dev libavcodec-dev libavutil-dev libswscale-dev libpipewire-0.3-dev libsystemd-dev libva-dev libdrm-dev`. For hardware encoding, the GPU's VA-API driver (`intel-media-va-driver` or `mesa-va-drivers`) or the NVIDIA driver.

The commands run from `native/`:

```bash
mise exec -- cmake --preset windows                 # or: --preset linux
mise exec -- cmake --build --preset windows-debug   # or: linux-debug
```

The first `cmake --preset` downloads libdatachannel and its dependencies, and takes a few minutes.

## Quick start

With `pnpm dev` running, stream to a new room:

```bash
./build/linux/Debug/stream-lan-host
ctest --test-dir build/linux -C Debug --output-on-failure
```

The first time, the desktop asks which screen or window to share. The choice is saved in `~/.local/state/stream-lan/`, and later runs do not ask again. The host prints the invite code: open `/r/<code>` in the web app. Every 5 s, it prints fps, encode time, and bitrate.

## Options

- `--source`: `screen` (default, asks for the screen), `direct` (first monitor, no picker), `test` (a test pattern in memory), or `test-gpu` (the same pattern coming from the GPU, Linux only).
- `--fps`, `--bitrate` (Mbit/s), `--slices` (slices per frame, so the encoder can work on them in parallel), `--no-audio`, `--server`, and `--help`.

On Linux, `--source direct` reads the frame from the kernel (KMS) and needs `CAP_SYS_ADMIN`: `sudo setcap cap_sys_admin+p build/linux/Release/stream-lan-host`. To undo: `sudo setcap -r build/linux/Release/stream-lan-host`. Every new build drops the capability.

## Development

Contributor setup for Linux and Windows, code rules, and the PR flow: [CONTRIBUTING.md](../CONTRIBUTING.md).
