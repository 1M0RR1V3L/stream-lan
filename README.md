# stream-lan

Compartilhamento de tela e áudio do sistema P2P, com baixa latência, entre amigos na mesma rede local (LAN física ou ZeroTier).

- **Sinalização:** Node.js + Fastify + WebSocket (troca de SDP/ICE)
- **Mídia:** WebRTC direto entre host e espectadores (UDP)
- **Frontend:** React + Vite + Tailwind + TanStack Router (SPA)
- **Edge:** Caddy (build estático + proxy de `/ws`)
- **Monorepo:** pnpm workspaces
- **Status:** Fase 1 em andamento. Sinalização, salas e mídia WebRTC (mesh, H.264, player, stats) prontas; falta o teste pelo ZeroTier.

## Instalação

Node, pnpm e Caddy vêm do `mise.toml`; nada é instalado globalmente.

```bash
mise install
mise exec -- pnpm install
```

## Início rápido

Na máquina de quem transmite, um comando por terminal:

```bash
mise exec -- pnpm build
mise exec -- pnpm --filter @stream-lan/server start  # sinalização em 127.0.0.1:3001
mise exec -- caddy run                                # SPA e /ws em :3000
```

O host abre `http://localhost:3000`; os espectadores abrem `http://<IP_DO_HOST>:3000`. Por que não há HTTPS na Fase 1: [DECISIONS.md](DECISIONS.md#9-infraestrutura).

## Documentação

| Documento | Conteúdo |
| :--- | :--- |
| [Decisões do Projeto](DECISIONS.md) | **Fonte de verdade.** Stack, arquitetura, salas, capacidade, infra, convenções e riscos do spike |

## Estrutura

```text
stream-lan/
├── packages/
│   ├── shared/        # Contrato Valibot (mensagens WebSocket, SDP/ICE, estado da sala) e IDs nanoid
│   └── ui/            # Componentes shadcn sobre Base UI
├── apps/
│   ├── server/        # Fastify, hexagonal por domínio: sessions, rooms, signaling, transport/ws
│   └── web/           # React + Vite + TanStack Router (captura de tela, player, controles de sala)
├── Caddyfile          # Edge (SPA + proxy de /ws)
├── mise.toml          # Versões de Node, pnpm e Caddy
└── pnpm-workspace.yaml
```

## Próximos passos

- [ ] **Fase 0 (spike):** validar ICE pelo ZeroTier, medir latência real, testar áudio do sistema
- [ ] **Fase 1 (MVP web):** sessão completa de ponta a ponta: salas, transmissão com áudio, player, reconexão
- [ ] **Fase 2:** Docker, HTTPS real, lobby central, presets de qualidade, avaliar SFU
- [ ] **Fase 3:** host nativo (Rust), se as medições justificarem

Detalhes em [DECISIONS.md](DECISIONS.md#2-roadmap).

## Desenvolvimento

```bash
mise exec -- pnpm dev    # servidor (tsx watch) e Vite, com /ws proxied para :3001
mise exec -- pnpm check  # formato, lint e tipos
mise exec -- pnpm test
```

- O hook de pre-push roda `check` e `test`; o CI roda os mesmos e o `build` em cada PR.
- Regras de código e arquitetura para agentes: [AGENTS.md](AGENTS.md).
