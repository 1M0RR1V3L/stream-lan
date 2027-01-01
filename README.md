# stream-lan

Compartilhamento de tela e áudio do sistema P2P, com baixa latência, entre amigos na mesma rede local (LAN física ou ZeroTier). Quem assiste não instala nada, só abre o link no navegador.

> **Status:** a versão web funciona na LAN. Pelo ZeroTier, os espectadores ainda não conseguem entrar ([#7](https://github.com/1M0RR1V3L/stream-lan/issues/7)). O host nativo roda no Linux; o código para Windows ainda não foi testado.

## O que já faz

- **Salas** por link ou código de convite, privadas por padrão, com senha opcional e lobby para as públicas.
- **Transmissão** de tela, janela ou aba, de 144p até a resolução original, em até 60 FPS. Dá para trocar a fonte e a qualidade sem derrubar quem assiste.
- **Áudio do sistema**, sem nunca capturar o microfone físico. O suporte varia por navegador e sistema: [DECISIONS.md](DECISIONS.md#7-navegadores).
- **Player** com volume, tela cheia, Picture-in-Picture e estatísticas da conexão.
- **Reconexão** automática: se o host cair, a sala espera 60 s por ele.

Cada sala aceita 6 espectadores por padrão e 8 no máximo (`MAX_VIEWERS`), porque o host envia um vídeo para cada um.

## Como funciona

O servidor só apresenta os navegadores uns aos outros; vídeo e áudio vão direto do host para cada espectador.

- **Sinalização:** Node.js + Fastify + WebSocket (troca de SDP/ICE)
- **Mídia:** WebRTC direto entre host e espectadores (UDP)
- **Frontend:** React + Vite + Tailwind + TanStack Router (SPA)
- **Edge:** Caddy (build estático + proxy de `/ws`)
- **Host nativo:** C++20 + CMake, opcional, no lugar do navegador de quem transmite

## Instalação

Instale o [mise](https://mise.jdx.dev/getting-started.html) e clone o repositório. Node, pnpm, Caddy, CMake e Ninja vêm do `mise.toml`; nada é instalado globalmente. O compilador C++ do host nativo fica fora do mise (seção [Host nativo](#host-nativo)).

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

## Docker (servidor Linux)

Sobe a sinalização e o Caddy, com HTTP na porta 80 e HTTPS na 443:

```bash
docker compose up --build -d
```

Quem assiste abre `http://<IP_DO_SERVIDOR>`. Quem transmite de outra máquina abre `https://<IP_DO_SERVIDOR>`, porque o navegador só libera a captura de tela em página segura. O certificado é autoassinado, então o navegador mostra um aviso.

O build grava os IPs da máquina no seletor de link de convite: se o IP mudar, rode o comando de novo.

## Host nativo

O host nativo em C++ (`native/`) captura a tela e o áudio do sistema, codifica na GPU e serve ele mesmo a página e a sinalização, sem Node nem Caddy rodando. Os espectadores continuam no navegador. Build, opções e pré-requisitos: [native/README.md](native/README.md).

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
| [Host nativo](native/README.md) | Pré-requisitos, build, execução e opções do `stream-lan-host` |
| [Como contribuir](CONTRIBUTING.md) | Ambiente no Linux e no Windows, regras de código, commits e PRs |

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

- [ ] **Versão web:** fazer a conexão funcionar pelo ZeroTier ([#7](https://github.com/1M0RR1V3L/stream-lan/issues/7)) e medir a latência real
- [ ] **Servidor dedicado:** HTTPS com domínio real, qualidade escolhida por espectador, avaliar SFU
- [ ] **Host nativo:** testar no Windows, viewer nativo

Fases e detalhes em [DECISIONS.md](DECISIONS.md#2-roadmap).

## Desenvolvimento

```bash
mise exec -- pnpm dev    # servidor (tsx watch) e Vite, com /ws proxied para :3001
mise exec -- pnpm check  # formato, lint e tipos
mise exec -- pnpm test
```

- O hook de pre-push roda `check` e `test`; o CI roda os mesmos e o `build` em cada PR.
- Antes de abrir um PR, leia [CONTRIBUTING.md](CONTRIBUTING.md). Regras de código e arquitetura para agentes: [AGENTS.md](AGENTS.md).

## Licença

[MIT](LICENSE). As dependências mantêm as próprias licenças.
