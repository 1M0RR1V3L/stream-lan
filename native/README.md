# stream-lan-host

Host nativo do stream-lan, em C++20. Ele captura a tela e o áudio do sistema, codifica H.264 por hardware e transmite para os espectadores no navegador. No Linux, a captura vem do portal do desktop (PipeWire) e o quadro vai da GPU ao encoder VA-API sem passar pela CPU. No Windows, vem do DXGI Desktop Duplication e do loopback do WASAPI, com NVENC ou AMF lendo a textura direto da VRAM. O código do Windows ainda não foi compilado nem testado ([DECISIONS.md, seção 13](../DECISIONS.md#13-host-nativo-fase-3)).

## Instalação

Pré-requisitos fora do mise:

- **Windows:** Visual Studio 2022 ou mais novo (basta o Build Tools) com a carga "Desenvolvimento para desktop com C++". Também o OpenSSL 3, onde o CMake encontra (`C:\Program Files\OpenSSL`). O FFmpeg é baixado pelo CMake.
- **Linux (Ubuntu):** `sudo apt install build-essential libssl-dev libavcodec-dev libavutil-dev libswscale-dev libpipewire-0.3-dev libsystemd-dev libva-dev libdrm-dev`. Para o encode por hardware, o driver VA-API da GPU (`intel-media-va-driver` ou `mesa-va-drivers`) ou o driver da NVIDIA.

Os comandos rodam a partir de `native/`:

```bash
mise exec -- cmake --preset windows                 # ou: --preset linux
mise exec -- cmake --build --preset windows-debug   # ou: linux-debug
```

O primeiro `cmake --preset` baixa a libdatachannel e as dependências dela, e leva alguns minutos.

## Início rápido

Com o `pnpm dev` rodando, transmita para uma sala nova:

```bash
./build/linux/Debug/stream-lan-host
ctest --test-dir build/linux -C Debug --output-on-failure
```

Na primeira vez, o desktop pergunta qual tela ou janela compartilhar. A escolha fica salva em `~/.local/state/stream-lan/`, e as próximas execuções não perguntam de novo. O host imprime o código de convite: abra `/r/<código>` no app web. A cada 5 s, ele imprime fps, tempo de encode e bitrate.

## Opções

- `--source`: `screen` (padrão, pergunta a tela), `direct` (primeiro monitor, sem perguntar), `test` (padrão de teste na memória) ou `test-gpu` (o mesmo padrão saindo da GPU, só no Linux).
- `--fps`, `--bitrate` (Mbit/s), `--slices` (fatias por quadro, para o encoder paralelizar), `--no-audio`, `--server` e `--help`.

No Linux, `--source direct` lê o quadro do kernel (KMS) e precisa de `CAP_SYS_ADMIN`: `sudo setcap cap_sys_admin+p build/linux/Release/stream-lan-host`. Para desfazer: `sudo setcap -r build/linux/Release/stream-lan-host`. Cada novo build apaga a permissão.
