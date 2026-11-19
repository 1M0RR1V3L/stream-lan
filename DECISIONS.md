# Decisões do Projeto — stream-lan

Registro consolidado das decisões técnicas e de produto. Este arquivo **substitui** os documentos de `docs/` (planejamento original e análise técnica). Onde os dois divergiam, prevaleceu a análise. Ele foi escrito para se sustentar sozinho, inclusive depois que `docs/` for removida.

**Atualizado em:** 2026-11-19
**Status:** pré-MVP, sem código ainda

---

## 1. Objetivo

Compartilhar tela e áudio do sistema com baixa latência entre amigos na mesma rede (LAN física ou ZeroTier). A sinalização passa por um servidor leve e a mídia vai direto, P2P, via WebRTC. **Quem assiste não instala nada**, só abre o navegador.

---

## 2. Roadmap

| Fase | Conteúdo |
| :--- | :--- |
| **0. Spike** (1–2 dias) | WebSocket mínimo + uma página de host e uma de viewer. Valida os riscos da seção 11 antes de investir no resto. O código pode virar a base do `apps/server`. |
| **1. MVP web** | Monorepo, sinalização completa, salas, lobby, telas de host e viewer, ajustes de latência, overlay de stats, reconexão. Servidor roda na máquina do host. |
| **2. Servidor dedicado** | Docker + HTTPS real (DNS-01 no Caddy), lobby persistente, controles de bitrate/FPS. SFU se o mesh não aguentar 6+ viewers. |
| **3. Host nativo** | **Só se as medições da Fase 1 mostrarem que o navegador não basta.** Desenho: host em Rust (Windows Graphics Capture + encode por GPU + WebRTC em Rust, via `str0m` ou `webrtc-rs`), viewers continuam no navegador. |

> **Descartado:** "Tauri com tudo dentro" (o plano original da Fase 3). No Linux o Tauri usa WebKitGTK, que não tem WebRTC utilizável, e frames codificados em Rust não entram no `RTCPeerConnection` do webview. Trocar "só a captura" acabaria virando reescrever todo o pipeline de mídia. Tauri pode servir apenas como UI de controle do host nativo.

---

## 3. Stack e tooling

| Item | Decisão |
| :--- | :--- |
| Linguagem | TypeScript em tudo |
| Versões de ferramentas | **mise** (`mise.toml`), local, sem nada instalado globalmente: Node **26.13.1 LTS**, pnpm **12.21.0**, Caddy **2.11.9** e demais CLIs. Repetidas em `packageManager` e `engines` no `package.json` raiz, e precisam ser atualizadas nos dois lugares juntos |
| Monorepo | pnpm workspaces: `packages/shared`, `apps/server`, `apps/web` |
| Servidor | Fastify + `@fastify/websocket` (só sinalização) + STUN embutido. Escuta só em `127.0.0.1:3001`, atrás do Caddy |
| Edge | **Caddy** (`Caddyfile` na raiz): serve o build da SPA (`try_files` para `index.html`), proxy de `/ws` para o Fastify, compressão zstd/gzip, `/assets/*` com cache imutável e `index.html` com `no-cache` |
| Frontend | React + Vite + Tailwind CSS |
| Rotas | **TanStack Router** (`@tanstack/react-router` + `@tanstack/router-plugin` no Vite, rotas por arquivo). Build como SPA |
| Contratos | **Valibot**, mensagens como union discriminada por `type` (`v.variant`), em `packages/shared` |
| Lint / formatação | **Vite+** (`vite-plus`): `vp lint` e `vp fmt`, como no t3code |
| Testes | Vitest via `vp test` (`shared` e `server`). A parte de WebRTC é testada manualmente |
| Scripts | No `package.json` (`pnpm -r --parallel dev` etc.). O mise cuida só das versões, sem `[tasks]` |
| Dev | Vite faz proxy de `/ws` para o Fastify |

---

## 4. Arquitetura de mídia e sinalização

- **Topologia:** mesh. O host abre uma `RTCPeerConnection` por viewer.
- **Negociação:** padrão *Perfect Negotiation* (MDN), com o **host sempre como offerer**. Assim não há *glare*.
- **Codec:** H.264 primeiro via `setCodecPreferences`, que tem maior chance de usar encoder de hardware. Os outros ficam como fallback.
- **Reconexão desde o início:** reconexão automática do WebSocket e `restartIce()` quando a conexão cai ou a rede muda (sleep/wake, troca de rede).
- **Preparado para SFU:** a sinalização não deve assumir que o outro lado é sempre um navegador. Trocar mesh por SFU, ou host web por host nativo, não pode exigir reescrever o cliente viewer.

### Mensagens iniciais (proposta, a refinar no spike)

**Cliente → servidor:** `hello` (clientId, perfil) · `list-rooms` · `create-room` · `join-room` (código, senha?) · `leave-room` · `resume-host` (hostToken) · `signal` (offer / answer / ice para um peer)

**Servidor → cliente:** `welcome` · `room-list` · `room-created` (código, hostToken) · `room-joined` (estado da sala) · `peer-joined` · `peer-left` · `host-reconnecting` · `room-closed` · `signal` · `error` (código + mensagem)

---

## 5. Salas e usuários

### Salas (proposta C: dois eixos independentes)

| Campo | Valores | Efeito |
| :--- | :--- | :--- |
| `visibility` | `unlisted` (padrão) / `listed` | `listed` aparece no lobby, `unlisted` só pelo link ou código |
| `password` | opcional | Exigida no `join-room`, independente da visibilidade |

Na UI aparece como **Private / Public** + **Password (optional)**. **Private first:** no MVP toda sala nasce Private, e Public é opt-in.

- **IDs:** gerados com **nanoid**, com prefixo por domínio: `cli_` (clientId), `htk_` (hostToken).
- **Código da sala (exceção, sem prefixo):** 8 caracteres em Crockford base32 (sem letras ambíguas), gerados com `customAlphabet` do nanoid. Exibido como `K7MP-2QXD`. Link: `/r/K7MP-2QXD`.
- **Dono e transmissor são conceitos separados no modelo.** Na Fase 1 são sempre a mesma pessoa, o que deixa aberto o caminho para vários hosts por sala no futuro.
- **Quem cria recebe um `hostToken`** (guardado no `sessionStorage`) para reassumir a sala depois de cair.
- **Host caiu:** a sala espera **60 s** mostrando "host reconnecting…" aos viewers. Se o host não voltar, a sala fecha.
- **Estado:** em memória no servidor (`Map<code, Room>`).
- **Lobby já na Fase 1**, mas enquanto o servidor roda na máquina do host ele só lista as salas daquele servidor.

### Usuários

- **Sem conta.** Perfil local: apelido + cor/avatar gerado + `clientId` (`cli_` + nanoid, gerado no navegador), tudo no `localStorage`.
- O `clientId` reconhece a mesma pessoa entre reconexões. Se um dia existirem contas, esse perfil é migrado para elas.

---

## 6. Capacidade

- **Meta:** pelo menos **6 viewers**.
- **Limite configurável no servidor:** padrão **6**, máximo **8**. A UI mostra "room is full" ao atingir o limite.
- **Custo no mesh:** o host faz **um encode e um upload por viewer**.

| Qualidade por viewer | Upload do host com 6 viewers |
| :--- | :--- |
| 720p60 a ~4 Mbps | ~24 Mbps |
| 1080p60 a ~8 Mbps | ~48 Mbps |
| 1080p60 a ~20 Mbps | ~120 Mbps (só LAN física) |

- **O gargalo provável é o encode, não a banda.** GPUs de consumo limitam quantas sessões de encode por hardware rodam ao mesmo tempo. Passando do limite, o navegador volta para encode por software e o FPS despenca.
- **Plano B:** SFU (LiveKit ou mediasoup). **Atenção:** o SFU só alivia o upload se rodar em **outra máquina** com bom upload. Na máquina do host ele reduz o encode para 1, mas o upload continua ×N.

---

## 7. Navegadores

Foco em **Chromium e Firefox**, com progressive enhancement: cada recurso é detectado antes de usar, e o que faltar degrada sem quebrar.

| | Chromium | Firefox | Safari |
| :--- | :--- | :--- | :--- |
| Assistir | ✅ | ✅ | ✅ (inclui iOS) |
| Transmitir tela | ✅ | ✅ | ✅ (só desktop) |
| Áudio do sistema | ✅ (tela inteira no Windows ou aba; Linux: ver abaixo) | ❌ | ❌ |
| Ajustes finos de latência | ✅ | parcial | parcial |

### Áudio do sistema com host Linux

Testado em 2026-11-19: Chrome 158, Wayland (COSMIC), PipeWire. Tom de 440 Hz tocado fora do navegador, pico medido na track capturada.

| Rota | Resultado |
| :--- | :--- |
| Áudio de aba, sem flag | ✅ track "Tab audio" |
| Tela inteira, sem flag | ❌ sem track de áudio. No código do Chromium, `kPulseaudioLoopbackForScreenShare` vem desligada por padrão |
| Tela inteira com `chrome://flags/#pulseaudio-loopback-for-screen-share` + `systemAudio: "include"` | ✅ track "System Audio" |
| Microfone virtual: `pactl load-module module-remap-source master=<sink>.monitor`, capturado com `getUserMedia` | ✅ a fonte aparece como microfone. Os monitores do PipeWire não aparecem direto no `enumerateDevices` |

- **Não coberto:** a rota com flag foi testada via XWayland (`--ozone-platform=x11`). No Wayland nativo a tela é escolhida no seletor do portal, o que ainda falta testar.
- **Risco da flag:** a issue 515427046 do Chromium descreve um double-free no serviço de áudio do Linux, que roda fora do sandbox, alcançável pelo `getDisplayMedia` com o loopback ligado.
- **Para o host Linux, a UI deve oferecer:** áudio de aba (padrão) ou o microfone virtual.

**Avisos obrigatórios na UI do host:**
- compartilhar uma **janela** específica normalmente não captura áudio;
- se o host estiver em call (Discord etc.), os viewers vão ouvir a call duas vezes.

---

## 8. Latência

**Alvo:** 50–100 ms em LAN com o navegador. A estimativa original de 80–200 ms considerava os padrões do navegador sem ajuste.

| Ajuste | Lado | Efeito |
| :--- | :--- | :--- |
| `receiver.jitterBufferTarget = 0` (fallback: `playoutDelayHint`) | Viewer | Maior ganho isolado em LAN |
| `track.contentHint = "motion"` (jogo) / `"detail"` (texto) | Host | Prioriza FPS ou nitidez |
| `degradationPreference: "maintain-framerate"` | Host | Sob pressão, baixa a resolução em vez de travar o FPS |
| `maxBitrate` alto via `setParameters` | Host | Remove o limite conservador do screen share |
| `setCodecPreferences` com H.264 primeiro | Host | Encode por hardware, menos CPU no mesh |
| `getDisplayMedia({ video: { frameRate: 60 } })` | Host | Sem isso o Chrome costuma capturar a 30 FPS |

**Overlay de stats no viewer (Fase 1), via `getStats()`:** RTT, FPS, bitrate, codec, `encoderImplementation`, `jitterBufferDelay`, `totalDecodeTime`, par de candidatos ICE (direto ou relay).

**Medição de ponta a ponta:** cronômetro em ms na tela do host + foto de celular enquadrando os dois monitores.

---

## 9. Infraestrutura

### HTTPS
- **Fase 1: sem HTTPS.** Só quem transmite precisa de contexto seguro (`getDisplayMedia`), e `localhost` já conta como seguro. O host abre `http://localhost:3000`, os viewers abrem `http://10.147.x.x:3000` (porta do Caddy).
- **Consequência:** na Fase 1, **quem transmite é sempre a máquina que roda o servidor**.
- **Fase 2:** domínio real apontando para o IP privado (`stream.dominio.com → 10.147.x.x`) com Let's Encrypt via DNS-01 no Caddy. Exige um binário com o módulo `caddy-dns` do provedor, compilado com `xcaddy` num estágio do Dockerfile (provedor: [PLACEHOLDER: provedor de DNS do domínio]). Certificado válido, sem instalar CA em nenhuma máquina. Alternativa: Tailscale com HTTPS do MagicDNS, se o grupo aceitar trocar de VPN.

### STUN
- Embutido no servidor de sinalização, dentro da rede ZeroTier. Garante um candidato `srflx` com o IP ZeroTier real (ver risco 11.1).

### Docker
- **Fase 2**, não antes. Dockerfile multi-stage (servidor + build do front), com o Caddy da Fase 1 como edge.
- **Caddy e WebSocket:** sem timeout de inatividade por padrão (`stream_timeout`: "no timeout", docs do `reverse_proxy`). Um reload da config derrubaria todos os sockets de uma vez, por isso `stream_close_delay 5m`.
- **Não usar Docker Desktop no Windows para o servidor:** a VM com NAT faz o STUN responder com o IP interno do Docker e quebra o ICE.
- Em servidor Linux: `network_mode: host`, ou portas UDP mapeadas explicitamente, para o STUN e um eventual SFU enxergarem o IP real.

### Banco de dados
- **Nenhum por enquanto.** Salas ficam em memória (são efêmeras como as conexões), perfis ficam no `localStorage` e a mídia nunca passa pelo servidor.
- **Quando precisar** (salas persistentes, perfis sincronizados, histórico): **SQLite** via `node:sqlite`, num volume do Docker. Postgres ou Redis só com várias instâncias do servidor, o que não está previsto.

---

## 10. Convenções

- **Git:** nomes de branch e mensagens de commit em **inglês** (ex.: `chore/project-setup`, `feat: add room signaling`).
- **Código:** em inglês.
- **UI:** em inglês.

---

## 11. Riscos a validar no spike (Fase 0)

1. **ICE pelo ZeroTier com mDNS.** Sem permissão de câmera ou microfone, o Chrome esconde o IP local atrás de `xxxx.local`. Se o mDNS não resolver pela interface do ZeroTier, a conexão falha e a tela fica preta. Validar que o STUN embutido resolve isso e conferir o par de candidatos em `chrome://webrtc-internals`.
2. **Latência real** com os ajustes da seção 8.
3. **Áudio do sistema** no Chromium/Windows (tela inteira e aba).
4. **6 viewers simultâneos:** FPS, CPU e se o encode é por hardware (`encoderImplementation`). Dá para simular com abas em 2 ou 3 máquinas.
5. **Relay do ZeroTier:** confirmar conexão direta (UDP 9993 liberada). Se cair no relay, o RTT sobe e a banda é limitada.

O resultado do item 4 decide se o SFU entra antes do previsto. Os itens 2 e 4 juntos decidem se a Fase 3 vale o esforço.

---

## 12. Fora do escopo da Fase 1

- Chat e reações (`RTCDataChannel`), laser/ponteiro remoto, presets de qualidade, QR code, Picture-in-Picture.
- Vários hosts na mesma sala, gravação local (`MediaRecorder`).
- Controle remoto (teclado e mouse), que exige host nativo.
- Descoberta automática de salas via mDNS/broadcast, que provavelmente será cortada, já que o lobby cobre isso.
