# Ranking do RADEON no Discord (bot com botões)

O servidor do RADEON pode manter, num canal do seu Discord, uma mensagem com a **imagem do ranking** no mesmo
visual da tela Ranking do app, com botões para trocar entre **Competitivo**, **Foco** e **Faturamento**
(e o período: este mês, mês passado, geral). Ele também **anuncia quem subiu** no top 10
("📈 **Fulano** subiu para **2º** no **Foco** (era 5º)").

- A mensagem fixa é atualizada sozinha a cada 10 min (só edita se algo mudou).
- Qualquer pessoa do servidor pode clicar nos botões; a imagem troca na hora.
- O comando **/ranking** posta uma mensagem nova com o ranking em qualquer canal onde o bot tenha acesso.
- Nenhum token vai para o GitHub nem para o app: tudo fica só nas variáveis do Render.

## Jeito simples: só o webhook (sem bot, 2 minutos)

Se você só quer o ranking aparecendo no canal (sem os botões), basta um **webhook**:

1. No Discord: **Configurações do canal › Integrações › Webhooks › Novo webhook** › **Copiar URL do webhook**.
2. No Render: **radeon-ranking › Environment › Add Environment Variable**
   - Key: `DISCORD_WEBHOOK_RANKING`
   - Value: o link do webhook (`https://discord.com/api/webhooks/...`)
3. No Render: **Settings › Build Command** = `pip install -r servidor/requirements.txt` e **Save** (precisa do Pillow
   para desenhar as imagens). Depois **Manual Deploy › Deploy latest commit**.

Pronto: uns 25 s depois de o servidor ligar, aparece **uma mensagem** com as 3 imagens (Competitivo, Foco do mês e
Faturamento do mês). Ela é **editada sozinha** a cada 10 min quando algo muda, e quem subir no top 10 ganha um aviso no canal.
Se apagarem a mensagem, ele posta outra.

> O link do webhook é uma senha do canal: quem tiver ele consegue postar lá. Não coloque no GitHub nem no app.
> Se ele vazar, apague o webhook no Discord e crie outro.

Quer os botões para trocar de aba pelo próprio Discord? Aí é o bot completo abaixo (o webhook pode ficar
configurado junto, mas com o bot ligado a mensagem fixa passa a ser a do bot).

---

Você faz isto **uma vez** (uns 15 minutos).

---

## 1. Criar a aplicação e o bot no Discord

1. Entre em <https://discord.com/developers/applications> e clique em **New Application**.
   Nome: `RADEON` (é o nome que aparece no Discord). Aceite os termos e clique em **Create**.
2. Na aba **General Information**, copie e guarde num bloco de notas:
   - **Application ID** → vai virar `DISCORD_APP_ID`
   - **Public Key** → vai virar `DISCORD_PUBLIC_KEY`
   (Se quiser, coloque o ícone do RADEON em *App Icon*.)
3. Na aba **Bot**:
   - clique em **Reset Token**, confirme e copie o token → vai virar `DISCORD_BOT_TOKEN`.
     **Esse token é uma senha**: não mande para ninguém, não cole no chat nem no GitHub.
   - deixe **Public Bot** desligado (só você adiciona o bot em servidores).
   - As opções de *Privileged Gateway Intents* podem ficar todas **desligadas** (o bot não lê mensagens).

## 2. Colocar o bot no seu servidor

1. Na aba **OAuth2 → URL Generator**, marque os escopos **`bot`** e **`applications.commands`**.
2. Em *Bot Permissions*, marque:
   - **Send Messages**
   - **Attach Files**
   - **Embed Links**
   - **Read Message History**
   - **View Channels**
3. Copie o link gerado lá embaixo, abra no navegador, escolha o seu servidor e clique em **Autorizar**.
4. Se o canal do ranking for privado, dê acesso ao cargo do bot nesse canal (Editar canal → Permissões).

## 3. Pegar o id do canal do ranking

1. No Discord: **Configurações do usuário → Avançado → Modo desenvolvedor** (ligue).
2. Clique com o botão direito no canal onde o ranking vai ficar (ex.: `#ranking`) → **Copiar ID do canal**.
   Isso vira `DISCORD_CANAL_RANKING`.

## 4. Configurar o Render

No painel do Render → serviço **radeon-ranking**:

1. **Settings → Build & Deploy → Build Command**: troque para

   ```
   pip install -r servidor/requirements.txt
   ```

   (o `render.yaml` já tem isso, mas o Render costuma manter o comando antigo que está salvo no painel —
   confira e troque na mão). Isso instala o **Pillow** (desenha a imagem) e o **PyNaCl** (confere a assinatura do Discord).
   Sem eles o servidor continua funcionando normal, só o bot fica desligado (aparece um aviso no log).
2. **Environment → Add Environment Variable**, uma por uma:

   | Variável | Valor |
   |---|---|
   | `DISCORD_APP_ID` | Application ID (passo 1) |
   | `DISCORD_PUBLIC_KEY` | Public Key (passo 1) |
   | `DISCORD_BOT_TOKEN` | token do bot (passo 1) |
   | `DISCORD_CANAL_RANKING` | id do canal (passo 3) |
   | `DISCORD_INTERVALO_MIN` | *(opcional)* minutos entre atualizações da mensagem fixa; padrão `10` |
   | `DISCORD_AVISOS` | *(opcional)* `0` para não anunciar quem subiu; padrão ligado |

3. Clique em **Save Changes** e depois em **Manual Deploy → Deploy latest commit** (ou espere o deploy automático).
4. No **Logs** do Render deve aparecer `bot do Discord ligado` na linha do "Servidor do RADEON rodando".
   Se aparecer `Aviso: bot do Discord ...`, a mensagem diz o que falta.

## 5. Ligar os botões (Interactions Endpoint URL)

1. Volte no Developer Portal → sua aplicação → **General Information**.
2. Em **Interactions Endpoint URL**, cole:

   ```
   https://radeon-ranking.onrender.com/api/v1/discord/interacoes
   ```

   (se o seu endereço do Render for outro, troque o começo).
3. Clique em **Save Changes**. O Discord testa o endereço na hora: o servidor precisa estar **acordado** e já com
   as variáveis do passo 4. Se der erro, abra `https://radeon-ranking.onrender.com/api/v1` no navegador
   (isso acorda o servidor), espere carregar e salve de novo.

## 6. Registrar o comando /ranking

No seu PC, na pasta do RADEON (PowerShell):

```powershell
$env:DISCORD_APP_ID = "cole o Application ID"
$env:DISCORD_BOT_TOKEN = "cole o token do bot"
python servidor\discord_registrar.py --servidor ID_DO_SEU_SERVIDOR
```

- `ID_DO_SEU_SERVIDOR`: botão direito no ícone do servidor → **Copiar ID do servidor** (com o modo desenvolvedor ligado).
  Com `--servidor` o comando aparece na hora, só nesse servidor. Sem ele, vale em todo servidor onde o bot estiver,
  mas pode levar alguns minutos para aparecer.
- O script só mostra `Pronto: /ranking registrado ...`; ele nunca imprime o token.
- Feche o PowerShell depois (as variáveis somem junto).

## Pronto

- Uns 30 segundos depois do servidor subir, o bot posta a **mensagem fixa** no canal do ranking e passa a
  editá-la a cada 10 minutos. Se alguém apagar essa mensagem, o bot posta outra sozinho.
- Os botões da mensagem fixa mudam o que ela mostra para todo mundo (ela guarda a última aba escolhida).
- O primeiro ciclo só "tira uma foto" do ranking; os anúncios de quem subiu começam a partir do segundo
  (para não anunciar todo mundo de uma vez). No máximo 5 anúncios por vez e 1 por hora para a mesma pessoa na mesma aba.

## Problemas comuns

- **"Esta interação falhou" ao clicar:** o servidor grátis do Render **dorme** depois de 15 min sem uso e leva
  até 1 min para acordar; o Discord só espera 3 segundos. Enquanto o app de alguém estiver aberto o servidor fica
  acordado. Para ele nunca dormir, use um serviço de ping grátis (ex.: UptimeRobot ou cron-job.org) chamando
  `https://radeon-ranking.onrender.com/api/v1` a cada 10 min — ou um plano pago do Render.
  Enquanto o servidor dorme, a mensagem fixa também não é atualizada.
- **Não aparece a mensagem fixa:** confira `DISCORD_BOT_TOKEN`, `DISCORD_CANAL_RANKING` e se o bot tem
  *Ver canal / Enviar mensagens / Anexar arquivos* nesse canal. O log do Render mostra `[discord] painel: ...` com o motivo.
- **O Discord não aceita a Interactions Endpoint URL:** o servidor estava dormindo, ou falta `DISCORD_PUBLIC_KEY`,
  ou o Build Command não instalou o Pillow (veja o log).
- **Trocar o canal:** mude `DISCORD_CANAL_RANKING` no Render; o bot posta uma mensagem nova no canal novo.
- **Token vazou?** Developer Portal → Bot → **Reset Token**, e cole o novo no Render.

## Como funciona (técnico)

- `POST /api/v1/discord/interacoes` confere a assinatura Ed25519 (`X-Signature-Ed25519` + `X-Signature-Timestamp`)
  com a `DISCORD_PUBLIC_KEY`; assinatura errada = 401. PING → `{"type": 1}`.
- Clique em botão (`custom_id` = `rank:<aba>:<período>:<x>`) → responde na hora com tipo 7 (UPDATE_MESSAGE:
  botões com a aba nova destacada) e, logo em seguida, edita a mensagem com o PNG novo
  (`PATCH /webhooks/{app}/{token}/messages/@original`, multipart).
- `/ranking` → tipo 5 ("pensando…") e a mensagem com imagem + botões chega em seguida.
- A imagem é desenhada com Pillow em `servidor/bot_discord/imagem.py`; o estado (id da mensagem fixa, último
  retrato do ranking, anúncios recentes) fica na tabela `discord_estado` do banco.
- Testes: `python servidor/teste_discord.py`.
