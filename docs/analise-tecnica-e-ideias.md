# Análise Técnica e Ideias — stream-lan

Revisão do `arquitetura-e-planejamento.md`. Os itens estão em ordem de impacto: primeiro o que muda decisões, depois ajustes e ideias.

---

## 1. Veredito geral

A Fase 1 está bem desenhada: sinalização WebSocket com mídia WebRTC P2P é o caminho certo, e a stack (TS + Fastify + React/Vite + pnpm) é leve e adequada. Há **um problema estrutural na Fase 3** e alguns riscos que o documento não cobre (mDNS nos candidatos ICE, custo de encode no mesh). Também dá pra ganhar bastante latência ainda na Fase 1, sem app nativo.

---

## 2. O ponto crítico: a Fase 3 com Tauri não funciona como descrito

O documento diz: *"Tauri mantém a interface React, substituindo apenas a captura de mídia por APIs nativas"*. Na prática:

1. **O Tauri usa o webview do sistema operacional**, não um Chromium embutido:
   - Windows: WebView2 (Chromium), com WebRTC completo. OK.
   - Linux: **WebKitGTK, com WebRTC ausente ou desativado** na maioria das distros. A UI React funciona, a parte de mídia não.
2. **Capturar e codificar no Rust (NVENC) não conversa com o `RTCPeerConnection` do webview.** Não existe um jeito limpo de injetar frames H.264 já codificados no WebRTC do navegador. Se a captura e o encode são nativos, **o transporte também precisa ser nativo**, e no viewer o decode e a renderização também, porque desenhar vídeo decodificado em Rust dentro de um webview a 120 FPS é outro problema difícil.

Na prática, "trocar só a captura" vira "reescrever todo o pipeline de mídia". A UI React continua reaproveitável, mas o motivo de existir a Fase 3 está exatamente na parte que não se reaproveita.

### Alternativa recomendada: host nativo, viewers no navegador

```
[Host nativo (Rust)]                                   [Viewers]
 Windows Graphics Capture ─► NVENC/AMF/QSV (H.264/AV1)
          ─► WebRTC em Rust (str0m ou webrtc-rs) ═════► Chrome/Edge comum (decode por HW)
 UI de controle: Tauri + React (só controles)
```

- O ganho de latência do nativo vem quase todo do **lado do host** (captura sem cópias, encode por GPU, sem os limites de bitrate do Chrome). O decode no Chrome já usa aceleração de hardware.
- Os viewers **continuam sem instalar nada**, que é provavelmente o maior atrativo do projeto entre amigos.
- O protocolo de sinalização da Fase 1 continua o mesmo: o host nativo só precisa falar o mesmo JSON pelo WebSocket. Os contratos em `packages/shared` podem gerar tipos Rust (ex.: via JSON Schema, `typeshare` ou `ts-rs` no sentido inverso).
- Para capturar no Windows, prefira **Windows Graphics Capture (WGC)** à Desktop Duplication API. A WGC é mais moderna, captura janelas individuais e tem crates prontos (`windows-capture`).
- Caminho mais rápido para o encode: GStreamer (`webrtcbin` + `nvh264enc`) ou `ffmpeg` via bindings. Fazer NVENC "na mão" dá muito trabalho.

### Passo intermediário opcional: Electron

Se a ideia é só "ter um app" (ícone na bandeja, atalho global, áudio do sistema estável), o **Electron** roda o mesmo código WebRTC da Fase 1 sem mudar nada, com Chromium embutido em todas as plataformas e `desktopCapturer`. O custo é RAM, mas resolve o Linux de imediato. Use como ponte, não como destino.

---

## 3. Riscos que faltam no documento

### 3.1 Candidatos ICE com mDNS (`.local`) podem quebrar a conexão no ZeroTier
O Chrome esconde o IP local dos candidatos `host` atrás de um nome `xxxx.local` quando a página **não tem permissão de câmera ou microfone**. Os viewers nunca dão essa permissão. Se o mDNS não resolver entre as máquinas pela interface do ZeroTier, o ICE falha e a tela fica preta.
- **Mitigação:** rodar um **STUN mínimo no próprio servidor de sinalização**, dentro da rede ZeroTier (ex.: `node-stun`, ou `coturn` no Docker da Fase 2). O candidato `srflx` retornado já traz o IP ZeroTier real.
- **Teste cedo:** esse é o primeiro ponto a validar no protótipo. Anote no `chrome://webrtc-internals` quais pares de candidatos foram selecionados.

### 3.2 No mesh, o custo não é só upload: é encode também
Cada `RTCPeerConnection` **codifica o vídeo separadamente**. Com 4 viewers, o host faz 4 encodes de 1080p60 ao mesmo tempo. Em encoder por software (VP8/VP9) isso derruba o FPS antes de a banda acabar.
- Força **H.264** via `setCodecPreferences` no host, porque é o codec com maior chance de usar encoder de hardware no Chrome/Windows.
- Para mais de 4 viewers, a saída é um **SFU** (o host envia uma vez e o servidor replica). Na Fase 2, com servidor dedicado, vale avaliar **LiveKit** (Go, self-hosted, com SDK JS pronto) ou **mediasoup** (Node, combina com a stack). Em LAN/ZeroTier o salto extra custa poucos ms.

### 3.3 Escopo real da exigência de HTTPS
O `getDisplayMedia()` exige contexto seguro, mas **só quem transmite precisa dele**. O `RTCPeerConnection` funciona em HTTP.
- **Fase 1:** o host abre `http://localhost:3000` (que já é contexto seguro) e os viewers abrem `http://10.147.x.x:3000`. **Não é preciso certificado.** Isso remove o `mkcert` do caminho crítico do MVP.
- **Fase 2 (servidor dedicado, qualquer um transmite):** em vez de certificado autoassinado, que obriga a instalar uma CA em cada máquina, use um **domínio real apontando para o IP privado** (`stream.seudominio.com → A 10.147.x.x`) com Let's Encrypt via **DNS-01** (Caddy faz isso sozinho). O certificado é válido e nenhum amigo vê aviso.
- Outra opção: o **Tailscale** tem HTTPS automático com MagicDNS (`*.ts.net`). Vale considerar se o grupo aceitar trocar de VPN.

### 3.4 Outros
- **Wake/sleep e troca de rede:** implementar reconexão do WebSocket e **ICE restart** (`restartIce()`) desde o início. Isso evita muito "sai e entra de novo".
- **Áudio:** `systemAudio: "include"` só funciona de forma confiável ao compartilhar a **tela inteira no Windows** ou uma **aba**. Ao compartilhar uma janela específica, normalmente não há áudio. Isso precisa aparecer na UI para não parecer bug.
- **Eco:** se o host está em call (Discord) e compartilha o áudio do sistema, os viewers ouvem a call duas vezes. Vale um aviso ou documentação.

---

## 4. Ganhos de latência ainda na Fase 1 (baratos e com grande efeito)

A estimativa de 80–200 ms é realista **com os padrões do navegador**. Boa parte disso vem do *jitter buffer* do receptor e de escolhas conservadoras do encoder, e dá para ajustar:

| Ajuste | Onde | Efeito |
| :--- | :--- | :--- |
| `receiver.jitterBufferTarget = 0` (ou o antigo `playoutDelayHint = 0`) | Viewer | Reduz o buffer de reprodução, o maior ganho isolado em LAN |
| `track.contentHint = "motion"` (jogo) ou `"detail"` (texto/código) | Host | Diz ao encoder se deve priorizar FPS ou nitidez |
| `degradationPreference: "maintain-framerate"` em `setParameters` | Host | Sob pressão, baixa a resolução em vez de travar o FPS |
| `maxBitrate` em 15–30 Mbps via `setParameters` | Host | O Chrome limita a banda do screen share por padrão. Em LAN dá para soltar |
| `setCodecPreferences` com H.264 primeiro | Host | Encoder de hardware, menos CPU no mesh |
| `getDisplayMedia({ video: { frameRate: 60 } })` | Host | Sem isso o Chrome costuma capturar a 30 FPS |

Com esses ajustes, **50–100 ms em LAN com o navegador** é um alvo plausível. Medir isso **antes** de decidir se a Fase 3 vale o esforço muda o roadmap: talvez o web já seja "bom o suficiente" para assistir, e o nativo só se justifique para jogos competitivos ou controle remoto.

**Como medir a latência de ponta a ponta:** mostre um cronômetro em milissegundos na tela do host e tire uma foto com o celular enquadrando o monitor do host e o do viewer ao mesmo tempo. Também dá para expor no overlay do viewer o `jitterBufferDelay`, o `totalDecodeTime` e o `roundTripTime` do `getStats()`.

---

## 5. Ajustes de stack e de organização

- **Contratos compartilhados com validação em runtime:** em `packages/shared`, defina as mensagens com **Zod** (ou Valibot, que é menor) como *discriminated union* (`type: "join-room" | "offer" | ...`). Assim os tipos TS e a validação no servidor saem da mesma definição, e um JSON Schema pode ser gerado para o host nativo em Rust no futuro.
- **Fastify:** use `@fastify/websocket` (baseado no `ws`) e `@fastify/static` para servir o build do Vite. O resultado é um processo e uma porta, como o documento prevê.
- **Padrão de negociação:** use o **"Perfect Negotiation"** do MDN. Com o host sempre como *offerer* e uma `RTCPeerConnection` por viewer, o modelo fica simples e sem *glare*.
- **Estado da sala:** fica em memória no servidor (`Map<roomId, Room>`). Não é preciso banco de dados até a Fase 2, e talvez nem lá.
- **Dev:** `pnpm -r --parallel dev`, com o Vite fazendo proxy de `/ws` para o Fastify durante o desenvolvimento.
- **mDNS/broadcast para descoberta (Fase 3):** o ZeroTier é L2 e suporta broadcast e multicast, então funciona. Mas com o lobby do servidor da Fase 2 isso perde quase toda a utilidade. É candidato a ser cortado.

---

## 6. Ideias de funcionalidades

**Baratas (só DataChannel ou UI):**
- **Chat e reações** via `RTCDataChannel` (sem passar pelo servidor).
- **Ponteiro/laser remoto:** o viewer clica e um ponto aparece no overlay do player de todos, útil para "olha ali". O host vê esse ponto num preview.
- **Presets de qualidade:** "Jogo (60 FPS, motion)", "Código/Texto (detail, 30 FPS, nitidez)", "Filme (áudio prioritário)".
- **Overlay de stats** opcional no viewer (ping, FPS, bitrate, codec, par de candidatos ICE, *relay* ou direto).
- **Link e QR code** para entrar na sala, com senha simples opcional.
- **Picture-in-Picture** nativo do navegador no viewer.
- **Indicador "conexão via relay ZeroTier"**, deduzido do RTT alto. Isso economiza muita depuração.

**Médias:**
- **Vários hosts na mesma sala** (cada um compartilha a própria tela e o viewer escolhe qual assistir, como uma grade de streams).
- **Watch party:** sala persistente na Fase 2 com o "quem está transmitindo agora" no lobby.
- **Gravação local** no host com `MediaRecorder`.

**Grandes (justificam a Fase 3):**
- **Controle remoto** (teclado e mouse do viewer injetados no host). Exige app nativo no host, por segurança e por causa da injeção de input.
- **Captura de janela de jogo em tela cheia exclusiva**, que o navegador não pega bem.

---

## 7. Roadmap revisado (sugestão)

**Fase 0, Spike (1–2 dias):** um HTML único com dois arquivos e sinalização copia-e-cola ou WebSocket mínimo. Objetivo: validar o ICE pelo ZeroTier (risco 3.1), medir a latência real e testar o áudio do sistema. Se isso funcionar, o resto é engenharia conhecida.

**Fase 1, MVP:** como no documento, mas:
- **sem HTTPS** (host em `localhost`);
- com STUN embutido no servidor;
- com os ajustes de latência da seção 4;
- com reconexão e ICE restart.

**Fase 2:** Docker + Caddy (HTTPS real via DNS-01) + lobby de salas. Avaliar SFU (LiveKit/mediasoup) se o grupo passar de 4 viewers.

**Fase 3:** só se as medições da Fase 1 mostrarem que o navegador não basta. Seguir o desenho "**host nativo em Rust + WebRTC, viewers no navegador**", não "Tauri com tudo dentro".

---

## 8. Referências para estudar / comparar

- **Sunshine + Moonlight:** streaming nativo de baixa latência open source (referência para captura e encode na Fase 3, mas 1:1 e com cliente instalado).
- **Parsec:** referência de UX de baixa latência.
- **MDN:** *Perfect Negotiation*, `getDisplayMedia`, `RTCRtpSender.setParameters`.
- **str0m** (Rust, WebRTC sans-IO) e **webrtc-rs**.
- **LiveKit** e **mediasoup** (SFU).
- `chrome://webrtc-internals`: ferramenta de depuração indispensável desde o dia 1.
