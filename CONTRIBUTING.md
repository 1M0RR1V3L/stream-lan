# Contributing

How to set up a Linux or Windows machine, change the web app or the native host, and open a pull request. Product and stack decisions live in [DECISIONS.md](DECISIONS.md); read it before proposing a change to either.

## Set up

mise pins Node, pnpm, Caddy, CMake, and Ninja (`mise.toml`), so nothing is installed globally. Install mise ([guide](https://mise.jdx.dev/getting-started.html)), then from the repo root:

```bash
mise install
mise exec -- pnpm install
```

`pnpm install` also installs the git hooks. The C++ compiler and the system libraries stay outside mise.

### Linux

1. Install the compiler and libraries: `sudo apt install build-essential libssl-dev libavcodec-dev libavutil-dev libswscale-dev libpipewire-0.3-dev libsystemd-dev libva-dev libdrm-dev`.
2. Install the GPU's VA-API driver (`intel-media-va-driver` or `mesa-va-drivers`), or the NVIDIA driver, for hardware encoding.
3. Install `clang-format` to format the native code.

### Windows

1. Install Visual Studio 2022 or newer (the Build Tools are enough) with the "Desktop development with C++" workload.
2. Add the "C++ Clang tools for Windows" component for `clang-format`.
3. Install OpenSSL 3 where CMake finds it (`C:\Program Files\OpenSSL`). CMake downloads FFmpeg.
4. To test the web app as the streaming host, open the Windows firewall as described in [README.md](README.md#firewall-no-windows-só-o-host).

Git checks files out with LF endings on every OS (`.gitattributes`); keep your editor on LF (`.editorconfig`).

## Web app and signaling server

```bash
mise exec -- pnpm dev    # server and Vite; leave it running in its own terminal
mise exec -- pnpm check  # format, lint, and types
mise exec -- pnpm fix    # apply the formatter and the lint fixes
mise exec -- pnpm test
```

- The linter is strict and warnings fail: split a file or function instead of raising a limit.
- React state hooks are banned in `web/apps/web`; page state comes from loaders, the URL, or form actions.
- WebRTC negotiation only runs in a browser, so test it by hand ([DECISIONS.md, section 11](DECISIONS.md#11-riscos-a-validar-no-spike-fase-0)). Keep the media logic that can be pure in plain functions with specs.

## Native host

Build and run steps: [native/README.md](native/README.md). Run `mise exec -- pnpm build` first, so the host embeds the viewer web app. From `native/`:

```bash
mise exec -- cmake --preset linux                    # or: --preset windows
mise exec -- cmake --build --preset linux-debug      # or: windows-debug
ctest --test-dir build/linux -C Debug --output-on-failure
git ls-files '*.cpp' '*.hpp' '*.c' '*.h' | xargs clang-format -i
```

- Only `src/platform/<os>/` may touch OS APIs, behind `src/platform/platform.hpp`. No platform `#ifdef` anywhere else.
- Warnings fail the build on both compilers (`/W4 /WX` on MSVC, `-Wall -Wextra -Wpedantic -Wconversion -Werror` on GCC and Clang).
- A change to `platform.hpp` needs both implementations. If you can only build one OS, say which one in the PR; CI builds the other.
- Sunshine is GPL-3.0: read it for design, never copy from it ([DECISIONS.md, section 13](DECISIONS.md#13-host-nativo-fase-3)).
- On Windows, the `clang-format` line needs Git Bash, which comes with Git for Windows.

## Commits and pull requests

1. Branch from `main`.
2. Stage files by name, never with `git add .` or `git add -A`.
3. Commit with Conventional Commits (`feat(server): ...`, `fix(native): ...`), small and focused.
4. Run `git commit` and `git push` through `mise exec --`, so the hooks find `pnpm`. Pre-commit formats the staged files; pre-push runs `check` and `test`. Never bypass them.
5. Open the PR against `main`. CI runs the web checks, tests, and build, plus the native build and tests on Linux and Windows.

Code, comments, commits, and UI strings are in American English. `DECISIONS.md` and the root `README.md` stay in Portuguese.
