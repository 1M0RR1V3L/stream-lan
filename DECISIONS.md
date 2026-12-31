# Decisões do Projeto — stream-lan

Registro consolidado das decisões técnicas e de produto. Este arquivo **substitui** os documentos de `docs/` (planejamento original e análise técnica). Onde os dois divergiam, prevaleceu a análise. Ele foi escrito para se sustentar sozinho, inclusive depois que `docs/` for removida.

**Atualizado em:** 2026-11-20
**Status:** MVP em construção (`feat/mvp-scaffold`)

---

## 1. Objetivo

Compartilhar tela e áudio do sistema com baixa latência entre amigos na mesma rede (LAN física ou ZeroTier). A sinalização passa por um servidor leve e a mídia vai direto, P2P, via WebRTC. **Quem assiste não instala nada**, só abre o navegador.

---

## 2. Roadmap

| Fase | Conteúdo |
| :--- | :--- |
| **0. Spike** (1–2 dias) | WebSocket mínimo + uma página de host e uma de viewer. Valida os riscos da seção 11 antes de investir no resto. O código pode virar a base do `web/apps/server`. |
| **1. MVP web** | Tudo da lista abaixo funcionando de ponta a ponta, sem tela ou botão pela metade. Servidor e Caddy rodam na máquina do host. |
| **2. Servidor dedicado** | Docker + HTTPS real (DNS-01 no Caddy), para qualquer máquina poder transmitir. Lobby central, controle manual de bitrate e qualidade escolhida por viewer. SFU se o mesh não aguentar 6+ viewers. |
| **3. Host nativo** | Host em **C++** (`native/`), no Windows e no Linux desde o início: captura de tela e áudio, encode por GPU e WebRTC nativo. Os viewers continuam no navegador e a sinalização é a mesma da versão web. Detalhes na seção 13. |


### Escopo do MVP (Fase 1)

Critério: um grupo de amigos consegue fazer uma sessão inteira (criar, entrar, assistir com áudio, trocar o que está sendo mostrado, cair e voltar) sem sair do app e sem esbarrar em algo não implementado.

| Área | Funcionalidade |
| :--- | :--- |
| Perfil | Apelido + cor no primeiro acesso, editável depois |
| Sala | Criar (Private por padrão, Public opt-in, senha opcional); copiar link e código; entrar por link, por código ou pelo lobby (só salas Public); botão "Leave room"; estados "wrong password", "room full", "waiting for host", "host stopped sharing", "host reconnecting" e "room closed" |
| Host | Escolher tela, janela ou aba a 60 FPS, com mensagem clara se o seletor for cancelado ou a permissão negada; modo "Game"/"Text" (`contentHint`); qualidade com a escada do YouTube (resolução 144p, 240p, 360p, 480p, 720p, 1080p ou Source, que cobre telas maiores; 15, 30 ou 60 FPS), trocável ao vivo sem abrir o seletor de novo; trocar a fonte sem derrubar os viewers (`replaceTrack`); parar e encerrar a sala; ver quem está assistindo; remover um viewer |
| Áudio do host | Avisos da seção 7; sem captura ou seletor de microfone físico; quando a captura vier sem áudio, botão para ligar/desligar a fonte virtual de áudio do sistema (`stream-lan`), que no Linux/PipeWire roteia os streams de reprodução do desktop excluindo Discord e apps de voz (issues #13 e #18) |
| Viewer | Player com "Click to unmute" (autoplay começa mudo), volume, tela cheia e Picture-in-Picture; overlay de stats (seção 8) com atalho para abrir e fechar |
| Conexão | Reconexão automática do WebSocket, `restartIce()` e janela de 60 s para o host voltar. Depois de recarregar a página, o host reassume a sala sozinho (`resume-host` com o `hostToken` do `sessionStorage`). Se fechar a aba ou abrir o link em outra, o `join-room` com o mesmo `clientId` do host também devolve a sala dentro dos 60 s. Depois disso, a sala fecha |
| Infra | Sinalização e Caddy na máquina do host, sem STUN (seção 9); limite de viewers configurável |

> **Descartado:** "Tauri com tudo dentro" (o plano original da Fase 3). No Linux o Tauri usa WebKitGTK, que não tem WebRTC utilizável, e frames codificados em Rust não entram no `RTCPeerConnection` do webview. Trocar "só a captura" acabaria virando reescrever todo o pipeline de mídia. Tauri pode servir apenas como UI de controle do host nativo.

---

## 3. Stack e tooling

| Item | Decisão |
| :--- | :--- |
| Linguagem | TypeScript na versão web (`web/`); C++20 no host nativo (`native/`, seção 13) |
| Versões de ferramentas | **mise** (`mise.toml`), local, sem nada instalado globalmente: Node **24.22.3 LTS**, pnpm **12.21.0**, Caddy **2.11.9**, e CMake **4.4.5** e Ninja **1.13.2** para o host nativo. Repetidas em `packageManager` e `engines` no `package.json` raiz, e precisam ser atualizadas nos dois lugares juntos. Vite+ **1.5.0** fica só no `package.json` (`vite-plus` no catálogo) e roda com `pnpm exec vp`, para existir uma única cópia do Vitest |
| Monorepo | Dois projetos lado a lado: `web/` e `native/`. Em `web/`, pnpm workspaces: `web/packages/shared`, `web/packages/ui` (shadcn sobre Base UI, do template), `web/apps/server`, `web/apps/web`. O tooling do workspace (`package.json`, lockfile, `vite.config.ts`, hooks, Dockerfile) fica na raiz, para os comandos e os hooks continuarem rodando de lá. Base: template `meiazero/saas-ts-boilerplate`, sem Workers, D1 e Better Auth |
| Servidor | Fastify + `@fastify/websocket` (só sinalização). Escuta só em `127.0.0.1:3001`, atrás do Caddy |
| Arquitetura do servidor | Hexagonal, por domínio: `sessions`, `rooms` e `signaling`, cada um com `domain/`, `application/`, `ports.ts` e `adapters/`. O WebSocket é o adapter `transport/ws`, e `app.ts` é o único lugar que conhece todos os adapters |
| Build do servidor | Dev roda `src/` com `tsx watch` (hot reload). `vp pack` (tsdown) gera um ESM único em `dist/`, com `@stream-lan/shared` embutido |
| Edge | **Caddy** (`web/Caddyfile`, rodado da raiz com `caddy run --config web/Caddyfile`): serve o build da SPA (`try_files` para `index.html`), proxy de `/ws` para o Fastify, compressão zstd/gzip, `/assets/*` com cache imutável e `index.html` com `no-cache` |
| Frontend | React + Vite + Tailwind CSS |
| Rotas | **TanStack Router** (`@tanstack/react-router` + `@tanstack/router-plugin` no Vite, rotas por arquivo). Build como SPA |
| Contratos | **Valibot**, mensagens como union discriminada por `type` (`v.variant`), em `web/packages/shared` |
| Lint / formatação | **Vite+** (`vite-plus`): `vp lint` e `vp fmt`, como no t3code |
| Testes | Vitest via `vp test` (`shared`, `server` e as partes puras de `web`). A negociação WebRTC é testada manualmente e por um E2E em Chrome headless com captura falsa |
| Scripts | No `package.json`, via `vp run` (`dev`, `build`, `check`, `test`). O mise cuida só das versões, sem `[tasks]` |
| Hooks | `.vite-hooks/pre-commit` roda `pnpm exec vp staged`; `pre-push` roda `pnpm exec vp check` e `pnpm exec vp test run` |
| Dev | Vite faz proxy de `/ws` para o Fastify |

---

## 4. Arquitetura de mídia e sinalização

- **Topologia:** mesh. O host abre uma `RTCPeerConnection` por viewer.
- **Negociação:** padrão *Perfect Negotiation* (MDN), com o **host sempre como offerer**. Assim não há *glare*.
- **Codec:** H.264 primeiro via `setCodecPreferences`, que tem maior chance de usar encoder de hardware. Os outros ficam como fallback.
- **Reconexão desde o início:** reconexão automática do WebSocket e `restartIce()` quando a conexão cai ou a rede muda (sleep/wake, troca de rede).
- **Preparado para SFU:** a sinalização não deve assumir que o outro lado é sempre um navegador. Trocar mesh por SFU, ou host web por host nativo, não pode exigir reescrever o cliente viewer.

### Mensagens iniciais (proposta, a refinar no spike)

**Cliente → servidor:** `hello` (clientId, perfil) · `list-rooms` · `create-room` · `join-room` (inviteCode, senha?) · `leave-room` · `resume-host` (roomId, hostToken) · `stream-state` (sharing / stopped) · `kick-peer` (peerId) · `signal` (offer / answer / ice para um peerId)

**Servidor → cliente:** `welcome` · `room-list` · `room-created` (roomId, inviteCode, hostToken) · `room-joined` (estado da sala) · `peer-joined` · `peer-left` · `host-reconnecting` · `host-returned` · `room-closed` · `stream-state` · `kicked` · `signal` · `error` (código + mensagem)

---

## 5. Salas e usuários

### Salas (proposta C: dois eixos independentes)

| Campo | Valores | Efeito |
| :--- | :--- | :--- |
| `visibility` | `unlisted` (padrão) / `listed` | `listed` aparece no lobby, `unlisted` só pelo link ou código |
| `password` | opcional | Exigida no `join-room`, independente da visibilidade |

Na UI aparece como **Private / Public** + **Password (optional)**. **Private first:** no MVP toda sala nasce Private, e Public é opt-in.

- **IDs:** gerados com **nanoid**, com prefixo por domínio: `room_` (roomId), `cli_` (clientId), `htk_` (hostToken).
- **`clientId` é credencial, `peerId` é público.** O `clientId` só viaja no `hello`: quem o conhece assume a sessão. Os outros membros da sala veem apenas o `peerId` (`peer_` + HMAC do `clientId` com um segredo do processo), estável entre reconexões. `kick-peer`, `signal` e o estado da sala usam só o `peerId`.
- **ID da sala ≠ código de convite.** O `roomId` identifica a sala (repositório, sessões, `resume-host`) e nunca aparece na UI. O **código de convite** (exceção, sem prefixo) é só como as pessoas chegam nela: 8 caracteres em Crockford base32 (sem letras ambíguas), gerados com `customAlphabet` do nanoid. Exibido como `K7MP-2QXD`. Link: `/r/K7MP-2QXD`. O `join-room` aceita só o código, e o `resume-host` só o `roomId`.
- **Dono e transmissor são conceitos separados no modelo.** Na Fase 1 são sempre a mesma pessoa, o que deixa aberto o caminho para vários hosts por sala no futuro.
- **Quem cria recebe um `hostToken`** (guardado no `sessionStorage`) para reassumir a sala depois de cair, inclusive de outro perfil de navegador. No mesmo perfil o token não é necessário: o `clientId` é privado e fica no `localStorage`, então um `join-room` dele na própria sala devolve o papel de host.
- **Host caiu:** a sala espera **60 s** mostrando "host reconnecting…" aos viewers. Se o host não voltar, a sala fecha.
- **Estado:** em memória no servidor (`Map<roomId, Room>` mais um índice `inviteCode → roomId`).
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
- **Regra de zero microfone físico (issue #18):** o `stream-lan` compartilha apenas tela e áudio do conteúdo, nunca o microfone físico do host (os participantes conversam em call externa). A UI não expõe seletor de microfones, e o `getUserMedia` só aceita o dispositivo virtual gerenciado `stream-lan` — se ele não existir após a checagem de permissão, qualquer track de sondagem é encerrada imediatamente sem ser transmitida.
- **Fonte virtual Linux sem áudio de call (issues #13 e #18):** em vez de remapear `<sink>.monitor` manualmente no terminal (que misturava o Discord), `apps/server` cria e gerencia automaticamente a fonte virtual `stream-lan` no PipeWire (sem torná-la microfone padrão do sistema) e conecta nela apenas os streams `Stream/Output/Audio` ativos, excluindo aplicativos de voz (Discord, Vesktop, WebCord, ArmCord, TeamSpeak, Mumble) e nós virtuais/próprios.
- **Para o host Linux, a UI deve oferecer:** áudio de aba (padrão) ou a fonte virtual gerenciada `stream-lan` (com opção de remover o áudio sem parar o compartilhamento de tela).

**Avisos obrigatórios na UI do host:**
- compartilhar uma **janela** específica normalmente não captura áudio;
- quando a captura de tela inteira do próprio navegador incluir todo o áudio do sistema (`systemAudio`), avisar que participantes em call (Discord etc.) ouvirão a call duas vezes — esse aviso não se aplica ao áudio de aba nem à fonte virtual `stream-lan`, que já exclui apps de voz.

---

## 8. Latência

**Alvo:** 50–100 ms em LAN com o navegador. A estimativa original de 80–200 ms considerava os padrões do navegador sem ajuste.

| Ajuste | Lado | Efeito |
| :--- | :--- | :--- |
| `receiver.jitterBufferTarget = 0` (fallback: `playoutDelayHint`) | Viewer | Maior ganho isolado em LAN |
| `track.contentHint = "motion"` (jogo) / `"detail"` (texto) | Host | Prioriza FPS ou nitidez |
| `degradationPreference: "maintain-framerate"` | Host | Sob pressão, baixa a resolução em vez de travar o FPS |
| `maxBitrate` de 100 Mbps via `setParameters`, acima de qualquer stream | Host | Remove o limite conservador do screen share; quem decide o bitrate é o controle de congestionamento de cada viewer |
| `setCodecPreferences` com H.264 primeiro | Host | Encode por hardware, menos CPU no mesh |
| `getDisplayMedia` e `applyConstraints` com `frameRate` e `height: { max }` da qualidade escolhida | Host | Sem `frameRate` o Chrome costuma capturar a 30 FPS. `max` reduz a captura (e o custo do encode) sem ampliar uma janela menor |

**Overlay de stats no viewer (Fase 1), via `getStats()`:** RTT, FPS, bitrate, codec, `encoderImplementation`, `jitterBufferDelay`, `totalDecodeTime`, par de candidatos ICE (direto ou relay).

**Medição de ponta a ponta:** cronômetro em ms na tela do host + foto de celular enquadrando os dois monitores.

---

## 9. Infraestrutura

### HTTPS
- **Fase 1: sem HTTPS.** Só quem transmite precisa de contexto seguro (`getDisplayMedia`), e `localhost` já conta como seguro. O host abre `http://localhost:3000`, os viewers abrem `http://10.147.x.x:3000` (porta do Caddy).
- **Consequência:** na Fase 1, **quem transmite é sempre a máquina que roda o servidor**.
- **Fase 2:** domínio real apontando para o IP privado (`stream.dominio.com → 10.147.x.x`) com Let's Encrypt via DNS-01 no Caddy. Exige um binário com o módulo `caddy-dns` do provedor, compilado com `xcaddy` num estágio do Dockerfile (provedor: [PLACEHOLDER: provedor de DNS do domínio]). Certificado válido, sem instalar CA em nenhuma máquina. Alternativa: Tailscale com HTTPS do MagicDNS, se o grupo aceitar trocar de VPN.

### Sem STUN
- **Descartado:** STUN embutido. Seria mais uma dependência só para descobrir um IP que o app já conhece.
- **Por que não faz falta:** para a conexão sair, basta um dos lados anunciar um endereço alcançável. Quando o viewer manda o primeiro pacote ao IP do host, o host aprende o IP real do viewer pelo próprio pacote (candidato *peer-reflexive* do ICE), mesmo que o viewer tenha anunciado `xxxx.local`.
- **Fase 1:** o host é a máquina do servidor, então o viewer já sabe o IP do host: é o `location.hostname` da página (`http://10.147.x.x:3000` → `10.147.x.x`). Se o mDNS não resolver pelo ZeroTier, o viewer troca o `xxxx.local` dos candidatos do host por esse endereço antes de entregá-los ao `RTCPeerConnection`. Sem mudança no protocolo.
- **Fase 2 (host ≠ servidor):** o servidor manda no `welcome` o IP de cada cliente, que ele vê no WebSocket (o Caddy repassa em `X-Forwarded-For`), e cada lado troca o `.local` do outro por esse IP. Também sem dependência.
- **STUN público não serve:** ele responde com o IP de internet, não com o IP do ZeroTier.

### Docker
- **Fase 2**, não antes. Dockerfile multi-stage (servidor + build do front), com o Caddy da Fase 1 como edge.
- **Caddy e WebSocket:** sem timeout de inatividade por padrão (`stream_timeout`: "no timeout", docs do `reverse_proxy`). Um reload da config derrubaria todos os sockets de uma vez, por isso `stream_close_delay 5m`.
- **Não usar Docker Desktop no Windows para o servidor:** a VM com NAT faz o servidor ver o IP interno do Docker no lugar do IP dos clientes, e o IP mandado no `welcome` (Fase 2) sai errado.
- Em servidor Linux: `network_mode: host`, ou portas UDP mapeadas explicitamente, para um eventual SFU enxergar o IP real.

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

1. **ICE pelo ZeroTier com mDNS.** Sem permissão de câmera ou microfone, o Chrome esconde o IP local atrás de `xxxx.local`. Se o mDNS não resolver pela interface do ZeroTier, a conexão falha e a tela fica preta. Primeiro testar sem nada: o ZeroTier repassa multicast, e o mDNS pode resolver. Se travar em "Connecting…", aplicar a troca de `.local` por `location.hostname` da seção 9. Conferir o par de candidatos no overlay de stats (`Route`) ou em `chrome://webrtc-internals`.
2. **Latência real** com os ajustes da seção 8.
3. **Áudio do sistema** no Chromium/Windows (tela inteira e aba).
4. **6 viewers simultâneos:** FPS, CPU e se o encode é por hardware (`encoderImplementation`). Dá para simular com abas em 2 ou 3 máquinas.
5. **Relay do ZeroTier:** confirmar conexão direta (UDP 9993 liberada). Se cair no relay, o RTT sobe e a banda é limitada.

O resultado do item 4 decide se o SFU entra antes do previsto. Os itens 2 e 4 juntos servem de linha de base para medir o ganho do host nativo (Fase 3).

---

## 12. Fora do escopo da Fase 1

- Chat e reações (`RTCDataChannel`): o grupo já conversa na call. Laser/ponteiro remoto, QR code.
- Controle manual de bitrate e qualidade escolhida por cada viewer: Fase 2. O viewer pedir qualidade exige mensagem fora de SDP/ICE ou `RTCDataChannel`.
- Vários hosts na mesma sala, gravação local (`MediaRecorder`).
- Controle remoto (teclado e mouse), que exige host nativo.
- Descoberta automática de salas via mDNS/broadcast, que provavelmente será cortada, já que o lobby cobre isso.

---

## 13. Host nativo (Fase 3)

Decidido em 2026-11-20. Substitui o desenho anterior em Rust (`str0m`/`webrtc-rs`).

| Item | Decisão |
| :--- | :--- |
| Linguagem | **C++20** |
| Plataformas | **Windows e Linux** desde o primeiro commit. O CI compila os dois a cada PR |
| Build | **CMake** com `CMakePresets.json` (`windows`: Visual Studio, `linux`: Ninja Multi-Config). Warnings quebram o build (`/W4 /WX`, `-Wall -Wextra -Werror`), como na versão web |
| Compilador | Fora do mise: MSVC (Visual Studio 2022 ou mais novo) no Windows, GCC 13+ ou Clang 17+ no Linux |
| Estrutura | `native/src/platform/platform.hpp` é a única fronteira com o SO. Cada sistema compila sua própria implementação (`platform/windows/`, `platform/linux/`), e nenhum `#ifdef` de plataforma vaza para o resto do código |
| Viewers | O navegador continua sendo o viewer padrão, sem mudança. Depois vem um viewer nativo leve em C++ (`stream-lan-viewer`), que divide com o host o mesmo código de sinalização e WebRTC |
| WebRTC | **libdatachannel** (MPL-2.0): ICE, DTLS, SRTP, empacotamento RTP de H.264/H.265/AV1 e Opus, e cliente e servidor WebSocket |
| Dependências C++ | `FetchContent` do CMake, fixadas por commit ou hash. OpenSSL vem do sistema (`libssl-dev` no Linux, o OpenSSL da imagem no Windows) |
| Encode | **FFmpeg** (LGPL) para todos os encoders por hardware. No Linux vem da distro, porque o build precisa casar com a libva e o driver da GPU instalados. No Windows vem do build LGPL compartilhado da BtbN, fixado por hash. H.264 Constrained Baseline, o único perfil que todo navegador decodifica (RFC 7742), sem B-frames |
| Só C++ | Python e Go foram descartados como camada entre o C++ e a rede. Python não ganha latência (a mídia fica no C++), e o WebRTC dele (aiortc) só tem encode H.264 por hardware no Raspberry Pi. Go obrigaria a uma interface C e, no Windows, a uma DLL, porque o cgo não aceita MSVC (golang/go#20982) |

### Referência: Sunshine

- O [Sunshine](https://github.com/LizardByte/Sunshine) resolve em C++ exatamente a parte difícil: captura e encode por GPU no Windows e no Linux.
- **Licença GPL-3.0.** Ele serve de referência de arquitetura e de uso das APIs. Copiar código dele obriga o host nativo inteiro a ser GPL-3.0. Isso precisa ser decidido antes do primeiro trecho copiado.
- **Ele não usa WebRTC.** O Sunshine fala o protocolo do Moonlight, então a parte de WebRTC (ICE, DTLS, SRTP, empacotamento RTP) não vem dele.

### Camadas

Cada camada roda de ponta a ponta antes da próxima começar.

1. **Feito:** o host entra numa sala do servidor Fastify atual e transmite os samples pré-codificados da libdatachannel (H.264 + Opus) para o viewer no navegador. Valida a sinalização, o WebRTC e o empacotamento, ainda sem captura.
2. **Feito no Linux, escrito no Windows:** captura de tela e áudio do sistema, encode H.264 por hardware via FFmpeg, com keyframe no PLI do viewer e a cada viewer novo.
   - Linux: portal XDG + PipeWire (ou KMS com `--source direct`), áudio do monitor do PipeWire em Opus. O seletor do portal aparece a cada execução e aceita um monitor ou uma janela. O portal entrega memória compartilhada, convertida para NV12 pelo swscale: o COSMIC aceita DMA-BUF LINEAR e depois não consegue alocar, e falta a negociação de modificadores com `DONT_FIXATE`. No KMS e no `--source test-gpu`, o DMA-BUF vira superfície VA, o processador de vídeo da GPU converte para NV12 e o `h264_vaapi` codifica, sem cópia pela CPU.
   - Windows: DXGI Desktop Duplication, loopback do WASAPI e conversão no `ID3D11VideoProcessor` para a textura que o NVENC ou o AMF leem. Quick Sync e Media Foundation recebem NV12 da memória. Ainda não compilado: falta uma máquina Windows. O ponteiro do mouse não aparece, porque o Desktop Duplication o entrega à parte.
3. Viewer nativo recebendo H.264: jitter buffer curto, pedido de NACK, decode por hardware (D3D11VA, VA-API) e sincronia de áudio e vídeo.
4. **MVP feito:** sinalização e SPA embutidas no host, sem Node e sem Caddy. O civetweb (MIT) serve a SPA, compilada dentro do binário, e o `/ws` na mesma porta (3000 por padrão). Uma sala só, pública e sem senha. O navegador não pode criar sala nem expulsar ninguém. `--server` continua ligando o host a um servidor Fastify separado.
   - Painel de controle local em `/control?token=...` (restrito a loopback com token aleatório por execução) para trocar a fonte ou pausar/retomar a transmissão sem reiniciar o host.
5. H.265/AV1 só para o viewer nativo. Cada codec diferente na sala custa um encode a mais no host.

### Otimizações da captura e do encode

Comparadas com o Sunshine, em 2026-11-20.

| Item | Como ficou |
| :--- | :--- |
| Quadro sem mudança | A captura marca o quadro sem dano (metadado de dano do PipeWire, `LastPresentTime` do DXGI) e o host não codifica. Se um viewer pede keyframe com a tela parada, o host recodifica o último quadro |
| SEI | Desligado no VA-API (`sei=0`): nenhum navegador lê |
| Prioridade | As threads de captura e áudio pedem nice -10 ao rtkit no Linux, e MMCSS "Capture" no Windows |
| Fatias | `--slices N` divide o quadro para o encoder paralelizar |
| DSCP | A libdatachannel já marca o áudio como EF e o vídeo como AF42 |

### Em aberto

- **X11.** O Linux só captura no Wayland (portal) ou pelo KMS.
- **Correção de erros.** A libdatachannel não traz FEC nem invalidação de referência, e o navegador só pede NACK e PLI. Uma perda custa uma retransmissão ou um keyframe.
- **Adaptação de bitrate.** A libdatachannel traz `rembhandler`, mas não traz estimativa de banda por TWCC. Sem ela, a qualidade não se ajusta quando a rede oscila.
- **Contrato da sinalização em C++.** Hoje ele é Valibot, em `web/packages/shared`, e o espelho em C++ fica em `native/src/signaling/messages.cpp`. As duas cópias não podem divergir: gerar um JSON Schema a partir do Valibot, ou manter uma suíte de mensagens de exemplo que os dois lados validam.
