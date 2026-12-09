# Tela ao vivo do RADEON (sem Crystal)

Transmissão da **tela inteira** (todos os monitores, lado a lado) de um RADEON para o RADEON dos amigos, até 60 fps, feita dentro do app.

- **Vídeo:** WebRTC do Chromium (Electron). Captura, compressão (placa de vídeo quando der) e envio rodam no PC.
  O vídeo vai **direto de PC para PC**. Só passa por um servidor de retransmissão (TURN) quando a rede bloqueia a
  conexão direta.
- **Servidor do RADEON:** só faz a **sinalização** (troca de oferta/resposta/candidatos entre os dois PCs, só entre
  amigos) e entrega a lista de servidores STUN/TURN. Tudo na memória, nada vai para o banco.
- **Ping personalizado:** o app mede o ping até cada rota de retransmissão e usa a de menor ping (ou a que a pessoa
  escolher). Durante a transmissão, quem assiste vê ping, FPS, resolução, codec, bitrate e se está direto ou retransmitido.
- O Crystal saiu do app: um amigo que ainda transmite pelo app antigo aparece com o aviso "peça para atualizar o RADEON".
  O servidor continua mandando o campo `sala` só para os apps antigos não quebrarem.

## Protocolo de sinalização (servidor)

Todas as rotas exigem **sessão** (`Authorization: Bearer <token da sessão>`; token de API `c3d_` não serve).
Nada é gravado no banco: as mensagens ficam numa fila na memória por destinatário.

### `POST /api/v1/tela/sinal`

```json
{"para": "amigo_3d", "sessao": "a1B2c3", "tipo": "oferta", "dados": {"sdp": "..."}}
```

- `para`: usuário de destino. Precisa ser **amigo aceito** de quem manda, senão `403`.
- `sessao`: 1 a 64 caracteres `[A-Za-z0-9_-]`. Identifica uma transmissão entre os dois.
- `tipo`: `pedido` (quem assiste pede), `oferta`, `resposta`, `ice`, `qualidade`, `recusa`, `fim`.
- `dados`: objeto JSON ou `null`. O corpo inteiro tem limite (64 KB); acima disso `413`.
- Fila por destinatário: no máximo 200 mensagens; a mais velha sai. Cada mensagem expira em 60 s.
- Limite por remetente: 600 sinais por minuto (acima: `429`).
- Resposta `201`: `{"ok": true, "id": 123}`.

### `GET /api/v1/tela/sinais?desde=<id>&espera=<s>`

- Devolve as mensagens para mim com `id > desde`: `{"sinais": [{"id", "de", "sessao", "tipo", "dados", "em"}], "ultimo": <maior id>}`.
- `espera` (0 a 25 s, padrão 0): se não houver nada, segura a resposta até chegar algo ou acabar o tempo (long-poll).
- `ultimo` é o maior id já criado no servidor (mesmo sem mensagem para mim), para o cliente usar no próximo `desde`.
  Ids crescem sempre enquanto o servidor está no ar; se o servidor reiniciar e `desde` for maior que o `ultimo`
  atual, devolve tudo o que houver para mim (o cliente se recupera sozinho).

### `GET /api/v1/tela/ice`

```json
{"ice_servers": [{"urls": ["stun:stun.l.google.com:19302"]}],
 "rotas": [{"id": "gru", "nome": "São Paulo", "ping_url": "https://...", "ice_servers": [{"urls": ["turn:..."], "username": "...", "credential": "..."}]}]}
```

- `ice_servers`: STUN públicos, sempre.
- `rotas`: servidores TURN, vindos da variável de ambiente `TELA_ROTAS` (JSON com a lista acima) e/ou do TURN da
  Cloudflare (rota `cloudflare`, abaixo). Sem nenhum dos dois, `rotas` é `[]` e só funciona conexão direta.
- `ping_url`: endereço HTTP(S) leve para medir o ping até aquela rota.

### TURN da Cloudflare (retransmissão)

Com `CF_TURN_KEY_ID` e `CF_TURN_API_TOKEN` no servidor, `GET /api/v1/tela/ice` ganha a rota
`{"id": "cloudflare", "nome": "Cloudflare (relay)", "ping_url": "https://speed.cloudflare.com/__down?bytes=0", ...}`.

- O servidor pede credenciais curtas (`POST https://rtc.live.cloudflare.com/v1/turn/keys/<id>/credentials/generate-ice-servers`,
  `{"ttl": 86400}`) e guarda na memória; renova quando faltam menos de 2 h. O token da chave **nunca** vai para o app,
  só o usuário/senha temporários do TURN (e só para quem está logado com sessão).
- Só vão as URLs `turn:`/`turns:` (o STUN já está na lista base), sem as de porta 53.
- Cloudflare fora do ar: continua com as credenciais velhas enquanto valem; depois disso a rota some (STUN e
  conexão direta continuam) e o servidor espera 1 min, 2, 4... (máx. 15) antes de tentar de novo. Timeout de 5 s.
- O log mostra só o status HTTP, nunca o token nem a credencial.

**Configurar:** no painel da Cloudflare, **Realtime > TURN Server > Create** (dê um nome, ex. `radeon`). Copie o
**Turn Token ID** e o **API Token** (o token aparece uma vez só). No Render, em **Environment** do `radeon-ranking`,
crie `CF_TURN_KEY_ID` (o Token ID) e `CF_TURN_API_TOKEN` (o API Token) e salve (o serviço reinicia). Pode conviver
com `TELA_ROTAS`: as rotas de lá vêm primeiro e o app escolhe pelo ping.

### Lista de amigos

- A atividade da presença ganha `tela_v` (inteiro). O app novo manda `{"tela": true, "tela_v": 2}`.
- Em `GET /api/v1/eu/amigos` cada amigo traz `tela` (como hoje), `tela_v` (0 se não mandou) e `sala` (Crystal, para o app antigo).

## Fluxo no app

1. Quem transmite liga **Transmitir minha tela** (botão no topo do app, aba Amigos ou menu da bandeja). Ligado,
   logado e não invisível, a presença manda `tela: true, tela_v: 2` (não depende mais do Blender estar na frente).
   **Nada é capturado** até alguém pedir para assistir.
2. Quem assiste clica em **● Ver tela ao vivo**: abre a janela de assistir, que manda `pedido` (com a qualidade escolhida).
3. Quem transmite confere se é amigo e captura **a tela inteira**: `desktopCapturer.getSources({types: ['screen']})`
   dá uma fonte por monitor; elas são casadas com `screen.getAllDisplays()` (`display_id` = `display.id`) e ordenadas
   da esquerda para a direita. Cria uma conexão por espectador (máx. 3), manda `oferta`; troca `resposta` e `ice`.
   O pop-up "@fulano está vendo sua tela" aparece e o botão do topo fica vermelho, **● AO VIVO · N** (clicar desliga
   e derruba todo mundo na hora).
4. Envio com `maxFramerate` 60, `degradationPreference = 'maintain-framerate'` (internet apertou: cai a resolução,
   não os FPS), `contentHint = 'motion'` e preferência por H.264 (compressão pela placa) > VP9 > VP8.
5. Acaba com `fim` (espectador fechou, desligou a transmissão, a captura acabou). Saiu o último espectador: a janela
   que transmite fecha em 3 s e a captura para.

### Vários monitores (quadro composto)

- **1 monitor:** a trilha da captura vai direto para o WebRTC, cabendo na caixa da qualidade (1920×1080 em 720p60 =
  1280×720), exatamente como era com a janela do Blender.
- **2+ monitores:** cada monitor é capturado já reduzido para o tamanho que ocupa no quadro e desenhado num canvas,
  lado a lado (largura = soma dos monitores, **sem margem**; altura = a do monitor mais alto, os mais baixos ficam
  centralizados). O canvas vira **uma trilha só** (`MediaStreamTrackProcessor` → canvas → `MediaStreamTrackGenerator`;
  sem isso, `<video>` + `canvas.captureStream`), então há um encoder só. Cada quadro recebido é desenhado e fechado na
  hora (segurar `VideoFrame` trava o capturador); o quadro composto sai quando algo mudou, no máximo `fps` vezes por
  segundo e no mínimo 1 vez por segundo.
- A qualidade vira **orçamento de pixels**: 720p60 = 1280×720 px no total, 1080p60/1080p30 = 1920×1080 px. O quadro é
  reduzido por igual até caber (lados pares). Ex.: 2×1080p em 720p60 → 1810×508; 3×1080p em 1080p60 → 3324×622.
  A redução por espectador (`scaleResolutionDownBy`) também usa a raiz da razão de pixels.
- A `oferta` leva `layout`: a posição de cada monitor no quadro em frações (`[{x, y, l, a}]`, 0..1). Quem assiste
  valida e usa para o zoom num monitor (**Todos | 1 | 2 | 3**, teclas 0–9) com CSS `object-view-box`.
- Monitor entrou/saiu/mudou de resolução com gente assistindo (`screen` `display-added/removed/metrics-changed`, ou
  a trilha de um monitor acabou): a lista é refeita. Mesmo layout → `replaceTrack` sem renegociar; layout diferente →
  oferta nova para cada espectador. Sem monitor nenhum → `fim` com motivo `erro`.

### Janela de assistir

- Quando o vídeo chega (ou muda a resolução, ou o zoom troca de monitor) a página manda a proporção para o processo
  principal, que faz `setAspectRatio` e ajusta a janela dentro da área útil do monitor (sem faixa preta sobrando;
  redimensionar na mão mantém a proporção).
- **Preencher** (padrão, `object-fit: cover`, sem borda, corta as pontas se a proporção não bater, ex. tela cheia) ou
  **Ajustar** (`contain`, imagem inteira). Botão na barra ou tecla F; fica salvo em `tela_preencher`.

### Qualidades

Com 1 monitor a resolução é a caixa máxima; com vários, é o total de pixels do quadro composto.

| Nome | Resolução máx. | FPS | Bitrate máx. |
|---|---|---|---|
| `720p60` (padrão) | 1280×720 | 60 | 4 Mbps |
| `1080p60` | 1920×1080 | 60 | 8 Mbps |
| `1080p30` | 1920×1080 | 30 | 5 Mbps |

## Reinicio de ICE e qualidade (v 4)

- O `pedido` e a `oferta` levam `v: 4`. Com os dois lados em v 4, uma queda depois de conectar nao fecha a conexao:
  quem transmite manda uma `oferta` nova com `reinicio: true` e `n` (numero da negociacao) na MESMA conexao, 2,5 s depois
  de `disconnected` ou na hora em `failed`. Ate 3 tentativas (esperas 0/2/5 s, 8 s de prazo cada); acabou: fecha como antes.
- Quem assiste responde na mesma conexao (o video nao fecha) e devolve `n` na `resposta`; resposta com `n` velho e ignorada.
  Se perceber a queda primeiro, pede o reinicio com `qualidade` + `reiniciarIce: true` (app antigo so reaplica a qualidade).
- A cada 2 s quem assiste manda pelo canal de dados `{t: 'q', rtt, jitter, perda, cong, fps}`. Quem transmite adapta so
  o envio daquele espectador (`adaptarEnvio`): 2 relatorios ruins seguidos (perda > 5% ou travamento junto com perda/jitter)
  descem a taxa x0,7 ate 800 kbps e depois a resolucao; 10 s bons sobem de volta, nunca acima do preset.
- Travamento sozinho nao conta: a captura so manda quadro quando a tela muda, e o Chromium chama isso de "freeze".
- Teste: `RADEON_TELA_TESTE=1 RADEON_TELA_REINICIO=1` forca um reinicio e confere que o video continua e o ICE trocou.
