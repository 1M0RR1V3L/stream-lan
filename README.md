# stream-lan

Compartilhamento de tela e áudio do sistema P2P, com baixa latência, entre amigos na mesma rede local (LAN física ou ZeroTier).

- **Sinalização:** Node.js + Fastify + WebSocket (troca de SDP/ICE)
- **Mídia:** WebRTC direto entre host e espectadores (UDP)
- **Frontend:** React + Vite + Tailwind + TanStack Router (SPA)
- **Edge:** Caddy (build estático + proxy de `/ws`)
- **Monorepo:** pnpm workspaces

> **Status:** Fase 1 em andamento. Sinalização, salas e mídia WebRTC (mesh, H.264, player, stats) prontas; falta o teste pelo ZeroTier.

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
├── docker-compose.yml
├── Dockerfile
└── pnpm-workspace.yaml
```

## Próximos passos

- [ ] **Fase 0 (spike):** validar ICE pelo ZeroTier, medir latência real, testar áudio do sistema
- [ ] **Fase 1 (MVP web):** sessão completa de ponta a ponta: salas, transmissão com áudio, player, reconexão
- [ ] **Fase 2:** Docker, HTTPS real, lobby central, presets de qualidade, avaliar SFU
- [ ] **Fase 3:** host nativo (Rust), se as medições justificarem

Detalhes em [DECISIONS.md](DECISIONS.md#2-roadmap).
