# Tela ao vivo do RADEON (sem Crystal)

Transmissão da janela do Blender de um RADEON para o RADEON dos amigos, até 60 fps, feita dentro do app.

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
- `rotas`: servidores TURN, vindos da variável de ambiente `TELA_ROTAS` (JSON com a lista acima). Sem a variável,
  `rotas` é `[]` e só funciona conexão direta.
- `ping_url`: endereço HTTP(S) leve para medir o ping até aquela rota.

### Lista de amigos

- A atividade da presença ganha `tela_v` (inteiro). O app novo manda `{"tela": true, "tela_v": 2}`.
- Em `GET /api/v1/eu/amigos` cada amigo traz `tela` (como hoje), `tela_v` (0 se não mandou) e `sala` (Crystal, para o app antigo).

## Fluxo no app

1. Quem transmite liga **Transmitir minha tela** (aba Amigos). Com o Blender na frente, a presença manda
   `tela: true, tela_v: 2`. **Nada é capturado** até alguém pedir para assistir.
2. Quem assiste clica em **● Ver tela ao vivo**: abre a janela de assistir, que manda `pedido` (com a qualidade escolhida).
3. Quem transmite confere se é amigo, captura **só a janela do Blender** (`desktopCapturer`, até 60 fps,
   `contentHint = 'motion'`), cria uma conexão por espectador (máx. 3), manda `oferta`; troca `resposta` e `ice`.
4. Envio com `maxFramerate` 60, `degradationPreference = 'maintain-framerate'` (internet apertou: cai a resolução,
   não os FPS), e preferência por H.264 (compressão pela placa) > VP9 > VP8.
5. Acaba com `fim` (espectador fechou, Blender fechou, desligou a transmissão).

### Qualidades

| Nome | Resolução máx. | FPS | Bitrate máx. |
|---|---|---|---|
| `720p60` (padrão) | 1280×720 | 60 | 4 Mbps |
| `1080p60` | 1920×1080 | 60 | 8 Mbps |
| `1080p30` | 1920×1080 | 30 | 5 Mbps |
