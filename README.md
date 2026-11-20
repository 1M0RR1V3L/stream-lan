# stream-lan

Compartilhamento de tela e áudio do sistema P2P, com baixa latência, entre amigos na mesma rede local (LAN física ou ZeroTier).

- **Sinalização:** Node.js + Fastify + WebSocket (troca de SDP/ICE)
- **Mídia:** WebRTC direto entre host e espectadores (UDP)
- **Frontend:** React + Vite + Tailwind + TanStack Router (SPA)
- **Edge:** Caddy (build estático + proxy de `/ws`)
- **Monorepo:** dois projetos: `web/` (pnpm workspaces) e `native/` (host nativo em C++, CMake)
- **Status:** Fase 1 em andamento. Sinalização, salas e mídia WebRTC (mesh, H.264, player, stats) prontas; falta o teste pelo ZeroTier.

## Instalação

Node, pnpm, Caddy, CMake e Ninja vêm do `mise.toml`; nada é instalado globalmente. O compilador C++ do host nativo fica fora do mise (seção [Host nativo](#host-nativo)).

```bash
mise install
mise exec -- pnpm install
```

## Início rápido

Na máquina de quem transmite, um comando por terminal:

```bash
mise exec -- pnpm build
mise exec -- pnpm --filter @stream-lan/server start  # sinalização em 127.0.0.1:3001
mise exec -- caddy run --config web/Caddyfile         # SPA e /ws em :3000
```

O host abre `http://localhost:3000`; os espectadores abrem `http://<IP_DO_HOST>:3000`. Por que não há HTTPS na Fase 1: [DECISIONS.md](DECISIONS.md#9-infraestrutura).

## Firewall no Windows (só o host)

Quem assiste não configura nada: o navegador dele abre todas as conexões, e o Windows deixa as respostas voltarem. Só a máquina de quem transmite precisa liberar duas entradas. Se o amigo recebe *timeout* ao abrir o link, é isto.

| Entrada | Porta | Por quê |
| :--- | :--- | :--- |
| TCP | `5173` (`pnpm dev`) e `3000` (Caddy) | A página e o `/ws`. O servidor de sinalização (`3001`) só escuta em `127.0.0.1` e não precisa de regra |
| UDP do navegador | aleatória | Vídeo e áudio do WebRTC saem do navegador do host, por portas que mudam a cada conexão |

No PowerShell **como administrador**:

```powershell
New-NetFirewallRule -DisplayName "stream-lan (página)" -Direction Inbound -Protocol TCP -LocalPort 5173,3000 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "stream-lan (WebRTC, Chrome)" -Direction Inbound -Program "C:\Program Files\Google\Chrome\Application\chrome.exe" -Protocol UDP -Action Allow -Profile Private
```

As regras valem para o perfil **Private**, então a rede usada (Wi-Fi, Ethernet, ZeroTier) precisa estar nele:

```powershell
Get-NetConnectionProfile                                              # mostra o perfil de cada rede
Set-NetConnectionProfile -InterfaceAlias "Wi-Fi" -NetworkCategory Private
```

- **Mude o perfil e crie as regras juntos.** As regras que o Windows cria sozinho (o aviso "Permitir acesso" do Node) costumam valer só para o perfil em que a rede estava. Trocar a rede de Public para Private sem as regras acima bloqueia quem antes entrava.
- **Outro navegador:** troque o `-Program` pelo caminho do executável (Edge: `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`).
- **A regra TCP é por porta, não por programa,** porque o Node que roda o Vite e o Caddy vêm de caminhos diferentes conforme a instalação.
- **Desfazer:** `Remove-NetFirewallRule -DisplayName "stream-lan*"`.

## Documentação

| Documento | Conteúdo |
| :--- | :--- |
| [Decisões do Projeto](DECISIONS.md) | **Fonte de verdade.** Stack, arquitetura, salas, capacidade, infra, convenções e riscos do spike |

## Estrutura

```text
stream-lan/
├── web/                 # Versão web (TypeScript)
│   ├── packages/
│   │   ├── shared/      # Contrato Valibot (mensagens WebSocket, SDP/ICE, estado da sala) e IDs nanoid
│   │   └── ui/          # Componentes shadcn sobre Base UI
│   ├── apps/
│   │   ├── server/      # Fastify, hexagonal por domínio: sessions, rooms, signaling, transport/ws
│   │   └── web/         # React + Vite + TanStack Router (captura de tela, player, controles de sala)
│   ├── caddy/           # Rotas compartilhadas e o Caddyfile da imagem Docker
│   ├── Caddyfile        # Edge local (SPA + proxy de /ws)
│   └── tsconfig.json    # Base que todo pacote TypeScript estende
├── native/              # Host nativo (C++20, CMake): captura e encode no Windows e no Linux
│   └── src/platform/    # Um backend por SO, atrás de platform.hpp
├── Dockerfile           # Imagens do servidor e do Caddy (contexto na raiz, por causa do workspace)
├── compose.yaml
├── mise.toml            # Versões de Node, pnpm, Caddy, CMake e Ninja
├── package.json         # Scripts do workspace web, rodados da raiz
└── pnpm-workspace.yaml
```

## Próximos passos

- [ ] **Fase 0 (spike):** validar ICE pelo ZeroTier, medir latência real, testar áudio do sistema
- [ ] **Fase 1 (MVP web):** sessão completa de ponta a ponta: salas, transmissão com áudio, player, reconexão
- [ ] **Fase 2:** Docker, HTTPS real, lobby central, presets de qualidade, avaliar SFU
- [ ] **Fase 3:** host nativo em C++ (`native/`), no Windows e no Linux

Detalhes em [DECISIONS.md](DECISIONS.md#2-roadmap).

## Desenvolvimento

```bash
mise exec -- pnpm dev    # servidor (tsx watch) e Vite, com /ws proxied para :3001
mise exec -- pnpm check  # formato, lint e tipos
mise exec -- pnpm test
```

- O hook de pre-push roda `check` e `test`; o CI roda os mesmos e o `build` em cada PR.
- Regras de código e arquitetura para agentes: [AGENTS.md](AGENTS.md).

## Host nativo

Fica em `native/`. Ele captura a tela e o áudio do sistema, codifica H.264 por hardware e transmite para os espectadores no navegador. No Linux, a captura vem do portal do desktop (PipeWire) e o quadro vai da GPU ao encoder VA-API sem passar pela CPU. No Windows, vem do DXGI Desktop Duplication e do loopback do WASAPI, com NVENC ou AMF lendo a textura direto da VRAM. O código do Windows ainda não foi compilado nem testado (DECISIONS.md, seção 13).

Pré-requisitos fora do mise:

- **Windows:** Visual Studio 2022 ou mais novo (basta o Build Tools) com a carga "Desenvolvimento para desktop com C++". Também o OpenSSL 3, onde o CMake encontra (`C:\Program Files\OpenSSL`). O FFmpeg é baixado pelo CMake.
- **Linux (Ubuntu):** `sudo apt install build-essential libssl-dev libavcodec-dev libavutil-dev libswscale-dev libpipewire-0.3-dev libsystemd-dev libva-dev libdrm-dev`. Para o encode por hardware, o driver VA-API da GPU (`intel-media-va-driver` ou `mesa-va-drivers`) ou o driver da NVIDIA.

```bash
cd native
mise exec -- cmake --preset windows                 # ou: --preset linux
mise exec -- cmake --build --preset windows-debug   # ou: linux-debug
```

O primeiro `cmake --preset` baixa a libdatachannel e as dependências dela, e leva alguns minutos.

Com o `pnpm dev` rodando, transmita para uma sala nova:

```bash
./build/linux/Debug/stream-lan-host
ctest --test-dir build/linux -C Debug --output-on-failure
```

Na primeira vez, o desktop pergunta qual tela ou janela compartilhar. A escolha fica salva em `~/.local/state/stream-lan/`, e as próximas execuções não perguntam de novo. O host imprime o código de convite: abra `/r/<código>` no app web. A cada 5 s, ele imprime fps, tempo de encode e bitrate. Opções:

- `--source`: `screen` (padrão, pergunta a tela), `direct` (primeiro monitor, sem perguntar), `test` (padrão de teste na memória) ou `test-gpu` (o mesmo padrão saindo da GPU, só no Linux).
- `--fps`, `--bitrate` (Mbit/s), `--slices` (fatias por quadro, para o encoder paralelizar), `--no-audio`, `--server` e `--help`.

No Linux, `--source direct` lê o quadro do kernel (KMS) e precisa de `CAP_SYS_ADMIN`: `sudo setcap cap_sys_admin+p build/linux/Release/stream-lan-host`. Para desfazer: `sudo setcap -r build/linux/Release/stream-lan-host`. Cada novo build apaga a permissão.
