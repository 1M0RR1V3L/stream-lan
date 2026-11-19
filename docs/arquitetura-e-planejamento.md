# Documento de Arquitetura e Planejamento — Transmissão de Tela P2P (LAN / ZeroTier)

**Status:** Planejamento / Pré-MVP  
**Objetivo:** Construir uma ferramenta leve e de baixa latência para compartilhamento de tela e áudio do sistema entre amigos conectados em uma mesma rede local (LAN física ou rede privada virtual via ZeroTier).

---

## 1. Visão Geral e Arquitetura

A aplicação utiliza uma arquitetura **Híbrida (Sinalização Centralizada/Local + Mídia P2P)**:
* **Plano de Controle (Sinalização):** Um servidor leve gerencia as salas e intermedia a troca inicial de metadados de conexão (SDP e *ICE Candidates*) via WebSockets.
* **Plano de Dados (Mídia):** Após o *handshake*, o fluxo de vídeo e áudio trafega **diretamente ponto a ponto (P2P)** entre o transmissor (Host) e os espectadores (Peers) via **WebRTC (UDP)** através dos IPs virtuais do ZeroTier, eliminando gargalos de servidor e reduzindo o delay ao mínimo físico da rede.

### Estratégia de Hospedagem (Evolução)
1. **Fase 1 (Local / Host-Centric):** O próprio criador da transmissão inicia o servidor localmente na sua máquina de desenvolvimento e compartilha seu IP ZeroTier (ex.: `https://10.147.x.x:3000`) com os amigos.
2. **Fase 2 (Servidor Dedicado / Container):** O mesmo backend é empacotado via Docker e hospedado em um servidor fixo da rede ou VPS, permitindo um lobby persistente e lista de salas ativas sem depender do IP individual de quem transmite.

---

## 2. Métricas Técnicas Esperadas

Os valores abaixo consideram conexão P2P direta (sem *relay* do ZeroTier) e variam conforme a velocidade de upload do Host e o ping base entre os participantes:

| Métrica | Fase 1: MVP Web (WebRTC no Navegador) | Fase 2: Aplicação Nativa (Aceleração de Hardware) |
| :--- | :--- | :--- |
| **Latência (Delay Total)** | **80 ms – 200 ms** *(Ping base + ~40–60 ms do pipeline do navegador)* | **20 ms – 70 ms** *(Ping base + ~10–20 ms de captura/encode direto)* |
| **Resolução & FPS** | **1080p a 60 FPS** | **1080p a 1440p / 4K a 60–120 FPS** |
| **Taxa de Bits (Bitrate)** | **2 Mbps – 8 Mbps** *(Ajuste adaptativo pelo navegador)* | **10 Mbps – 50 Mbps** *(Controle manual conforme upload disponível)* |
| **Codecs** | VP8, VP9, H.264, AV1 | H.264 (AVC), H.265 (HEVC), AV1 via GPU (NVENC / AMF / QuickSync) |

---

## 3. Decisões de Stack Tecnológica

A escolha das tecnologias prioriza **baixo consumo de memória**, **tipagem compartilhada** e **reaproveitamento máximo de código** entre o MVP Web, o servidor futuro e o aplicativo nativo.

| Camada | Tecnologia Escolhida | Justificativa Técnica |
| :--- | :--- | :--- |
| **Linguagem Base** | **TypeScript** | Permite compartilhar contratos e interfaces de eventos WebSocket/WebRTC entre cliente e servidor. |
| **Backend (Sinalização)** | **Node.js + Fastify + `ws`** | Baixíssimo overhead (~30–50 MB de RAM), alta performance em I/O e capacidade de servir o build estático do frontend na mesma porta. |
| **Frontend (MVP Web)** | **React + Vite + Tailwind CSS** | Desenvolvimento rápido, bundle estático leve e interface 100% reaproveitável na etapa nativa. |
| **Transporte de Mídia** | **WebRTC Nativo (`RTCPeerConnection`)** | Padrão aberto, suporte nativo a UDP, controle de congestionamento embutido e captura via `getDisplayMedia()`. |
| **Gerenciamento de Repo** | **Monorepo (`pnpm workspaces`)** | Facilita a organização entre o código compartilhado, o servidor e o cliente web. |
| **Infraestrutura / Deploy** | **Docker** | Garante portabilidade imediata da máquina local para um servidor dedicado no futuro. |
| **Evolução Nativa** | **Tauri (Rust + Frontend React)** | Mantém toda a interface React/Tailwind já criada, substituindo apenas a captura de mídia por APIs nativas de sistema e GPU. |

---

## 4. Estrutura Inicial do Projeto

```text
stream-lan/
├── packages/
│   └── shared/              # Contratos TypeScript (eventos WebSocket, payloads SDP/ICE, estado da sala)
├── apps/
│   ├── server/              # Servidor Fastify (API + WebSocket de sinalização + entrega do build web)
│   └── web/                 # Aplicação React + Vite (Captura de tela, player de vídeo, controles de sala)
├── docker-compose.yml       # Orquestração para deploy futuro em servidor
├── Dockerfile               # Build único combinando server + frontend estático
└── pnpm-workspace.yaml      # Configuração do monorepo
```

---

## 5. Riscos Técnicos e Pontos de Atenção

1. **Exigência de Contexto Seguro (HTTPS) nos Navegadores:**
   * A API `navigator.mediaDevices.getDisplayMedia()` só funciona em `localhost` ou sob **HTTPS**. Ao acessar a sala pelo IP virtual do ZeroTier (`10.147.x.x`), o navegador bloqueará a captura de tela caso seja servido via HTTP puro.
   * **Mitigação:** Configurar certificados locais autoassinados (ex.: `mkcert` ou plugin `@vitejs/plugin-basic-ssl` / Fastify HTTPS) tanto no ambiente local quanto no servidor futuro.
2. **Consumo de Upload em Topologia Mesh:**
   * Em P2P puro, o Host envia um fluxo de vídeo independente para cada espectador conectado (`Upload necessário = Bitrate × Nº de Espectadores`).
   * **Mitigação:** Ideal para grupos pequenos (2 a 4 amigos). Adicionar seletor de qualidade/bitrate no cliente para adequar à banda de upload disponível.
3. **Captura de Áudio do Sistema:**
   * Navegadores baseados em Chromium (Chrome, Edge, Brave) oferecem o suporte mais estável para captura de áudio do sistema (`systemAudio: "include"`). No Linux/macOS, a captura via navegador pode se limitar a abas específicas, reforçando a importância da fase nativa futura.
4. **Conexão Direta no ZeroTier (Evitar Relay):**
   * Garantir que as portas UDP do ZeroTier (padrão `9993`) não estejam bloqueadas por firewalls restritivos para evitar que o tráfego caia nos servidores *Relay* públicos (o que elevaria o ping e limitaria a banda).

---

## 6. Roadmap de Desenvolvimento

### Fase 1: Protótipo Funcional (MVP Web Local)
- [ ] Inicializar monorepo com `pnpm`, TypeScript, `apps/server` (Fastify + `ws`) e `apps/web` (React + Vite).
- [ ] Configurar servidor com suporte a HTTPS local para liberar `getDisplayMedia()` na rede ZeroTier.
- [ ] Implementar protocolo básico de sinalização (`create-room`, `join-room`, `offer`, `answer`, `ice-candidate`).
- [ ] Criar tela do Host (seleção de tela/áudio, preview local, link/ID da sala, contador de espectadores).
- [ ] Criar tela do Espectador (player em tela cheia, controle de volume, indicador de ping/FPS via `RTCPeerConnection.getStats()`).

### Fase 2: Migração para Servidor Dedicado e Melhorias Web
- [ ] Criar `Dockerfile` multi-stage para empacotar backend e frontend em uma única imagem leve.
- [ ] Adicionar suporte a múltiplas salas simultâneas e lobby de visualização na rede.
- [ ] Implementar controles manuais de restrição de bitrate e framerate (`RTCRtpSender.setParameters()`).

### Fase 3: Aplicações Nativas (Desktop)
- [ ] Encapsular o frontend React em **Tauri** (Windows / Linux).
- [ ] Substituir a captura web por captura nativa de baixa latência (*Windows Desktop Duplication API* / *PipeWire* no Linux) e codificação acelerada por hardware (NVENC/VAAPI).
- [ ] Implementar descoberta automática de salas na rede ZeroTier via UDP Broadcast / mDNS.