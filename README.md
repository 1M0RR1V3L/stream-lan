# stream-lan

Compartilhamento de tela e áudio do sistema P2P, com baixa latência, entre amigos na mesma rede local (LAN física ou ZeroTier).

- **Sinalização:** Node.js + Fastify + WebSocket (troca de SDP/ICE)
- **Mídia:** WebRTC direto entre host e espectadores (UDP)
- **Frontend:** React + Vite + Tailwind + TanStack Router (SPA)
- **Edge:** Caddy (build estático + proxy de `/ws`)
- **Monorepo:** pnpm workspaces

> **Status:** planejamento / pré-MVP. Ainda não há código.

## Documentação

| Documento | Conteúdo |
| :--- | :--- |
| [Decisões do Projeto](DECISIONS.md) | **Fonte de verdade.** Stack, arquitetura, salas, capacidade, infra, convenções e riscos do spike |
| [Arquitetura e Planejamento](docs/arquitetura-e-planejamento.md) | Visão geral, stack, métricas esperadas, riscos e roadmap original |
| [Análise Técnica e Ideias](docs/analise-tecnica-e-ideias.md) | Revisão da arquitetura, riscos adicionais, ajustes de latência, ideias e roadmap revisado |

## Estrutura planejada

```text
stream-lan/
├── packages/
│   └── shared/        # Contratos TypeScript (eventos WebSocket, payloads SDP/ICE, estado da sala)
├── apps/
│   ├── server/        # Fastify (WebSocket de sinalização + STUN)
│   └── web/           # React + Vite + TanStack Router (captura de tela, player, controles de sala)
├── docs/              # Arquitetura, análises e decisões
├── Caddyfile          # Edge (SPA + proxy de /ws)
├── docker-compose.yml
├── Dockerfile
└── pnpm-workspace.yaml
```

## Próximos passos

- [ ] **Fase 0 (spike):** validar ICE pelo ZeroTier, medir latência real, testar áudio do sistema
- [ ] **Fase 1 (MVP web):** monorepo, sinalização, telas de host e espectador
- [ ] **Fase 2:** Docker, HTTPS real, lobby de salas, avaliar SFU
- [ ] **Fase 3:** host nativo (Rust), se as medições justificarem

Detalhes em [docs/analise-tecnica-e-ideias.md](docs/analise-tecnica-e-ideias.md#7-roadmap-revisado-sugestão).
