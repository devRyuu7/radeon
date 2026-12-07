# RADEON

Organizador de comissões do Blender: fila de serviços, timer automático, overlay no canto da tela, metas diárias,
histórico, **conta com login** e **ranking** de foco, entregas e faturamento (R$, US$ ou Robux).

## Abrir

Dê **dois cliques em `RADEON.pyw`** (o `Comissoes 3D.pyw` antigo também funciona). Não abre janela de cmd.
- Na primeira vez aparece a tela de **entrar / criar conta**. O app só começa a contar tempo depois que você entra.
- Abre o painel e um **overlay** pequeno no canto superior direito (arraste para mudar de lugar).
- Fechar o painel = minimizar (o overlay continua). Para encerrar: botão **Sair**, ou clique direito no overlay › Sair.
- Dica: clique direito no `.pyw` › Enviar para › Área de trabalho (criar atalho).

## Instalar em outro PC e atualização automática

- **Baixar:** https://radeon-ranking.onrender.com/baixar
  (dois cliques; não precisa de administrador nem de Python). Instala em `%LOCALAPPDATA%\Programs\RADEON`,
  cria atalhos, aparece em "Aplicativos instalados" e tem desinstalador próprio (que pergunta se apaga seus dados).
- **Toda vez que abre**, a tela de carregamento confere o GitHub (`devRyuu7/radeon`, ramo `main`), baixa e instala o
  que mudou, liga o servidor do ranking e puxa seu perfil. Com o app aberto, ele confere a cada 30 min e mostra
  "Reiniciar agora" quando sai versão nova.
- Seus dados nunca são trocados (`dados.json`, `config.json`, `conta.json`, `voz.json`, `memoria.json`,
  `servidor/dados/`). Se a versão nova tiver erro de código ela é recusada; a anterior fica em `_versao_anterior/`.
- **Neste PC (pasta com git)** ele faz `git pull` sozinho só se você não tiver mudança local sem enviar.
- **Publicar uma versão:** `git commit` + `git push`. O Render pega o código e os apps se atualizam pelo
  servidor (só quem tem conta; o repositório é privado).
- **Instalador novo (raramente precisa):** `python empacotar/build.py` e `python empacotar/publicar_instalador.py`
  (manda pro Supabase; o link `/baixar` passa a entregar esse). Ou aba Actions › Instalador › Run workflow.
- O Windows pode avisar "O Windows protegeu o computador" (instalador sem assinatura digital):
  **Mais informações › Executar assim mesmo**.

## Tela FOCO (a primeira do app)

- O serviço de **agora** em letras grandes, o tempo nele, quanto falta da estimativa e o prazo.
- **Anel da meta do dia** à direita (fica verde quando você bate) e a sequência 🔥 de dias.
- **✔ ENTREGUEI** conclui e já mostra o próximo; **Próximo ▸** troca de serviço sem concluir.
- **Próximos na fila:** clique num para trabalhar nele agora.
- **+ Adicionar rápido:** escreva numa linha só e aperte Enter, ex.:
  `Ana dragão 850 sexta 12h`  ·  `Bruno rig robô 400 +2 5h`  ·  `Carla render garrafa 1.200,00 15/12 4h`
  (cliente · o que é · valor · prazo · horas). Ele mostra embaixo o que entendeu antes de você confirmar.

## Atalhos, sons e barra de status

- **Ctrl+N** adicionar rápido · **Ctrl+Enter** entregar a atual · **Ctrl+1…6** trocar de aba ·
  **Ctrl+Alt+Shift+C** entregar de qualquer lugar (até com o Blender em foco).
- **Sons:** entregar (com confete na tela), meta do dia batida, pausou por ócio, voltou a contar, comissão adicionada.
  Liga/desliga e volume em **Ajustes › Overlay e avisos**.
- **Barra de status** (rodapé): se o Blender está em foco, qual arquivo .blend está aberto e para qual comissão
  o tempo está indo, segundos de ócio, se o add-on está instalado e sua posição no ranking (clique para abrir).

## Instalar o add-on no Blender (Steam ou normal, é igual)

**Jeito fácil (1 clique):** no app, aba **AJUSTES › ⚡ Instalar no Blender** (ou clique direito no overlay ›
Instalar add-on no Blender; na primeira vez o próprio overlay oferece **⚡ Instalar agora**).
Depois **feche e abra o Blender** — o add-on liga sozinho. Na Vista 3D aperte **N** › aba **RADEON** ›
**Testar conexão**: em ~2 s aparece "Add-on do Blender conectado" no overlay.
O botão instala em todas as versões do Blender que você já abriu (inclusive o da Steam) e, quando o app
for atualizado, atualiza o add-on sozinho. Para tirar: **Remover do Blender**.

Jeito manual (se preferir): Blender › Edit › Preferences › Add-ons › setinha ▾ no canto › **Install from Disk…** ›
`comissoes_addon.py` › marque **RADEON (conector)**.

O add-on avisa o app quando: um **render termina**, você **exporta FBX ou glTF** (testado) ou clica em **Marcar como entregue**.
OBJ/STL/USD são exportadores internos do Blender: o add-on tenta detectar, mas não é garantido — para esses,
use a **pasta de entregas** (veja abaixo) ou o botão **Marcar como entregue**.
O Blender da Steam atualiza sozinho; se mudar de versão (ex.: 4.5 → 5.0), instale o add-on de novo na versão nova.

## Como testar (5 minutos)

0. **Add-on:** AJUSTES › ⚡ Instalar no Blender, depois feche e abra o Blender.
1. **Fila:** no painel › FILA › **+ Nova comissão**. Ex.: Cliente `Teste`, Prazo `+3`, Horas `2`, Apelido `teste`.
2. **Timer:** no Blender, salve um arquivo como `teste_v1.blend`. Clique no Blender e mexa o mouse:
   o overlay mostra **● CONTANDO · pelo arquivo** e o tempo sobe.
3. **Fora do Blender:** clique em outra janela (navegador) → **○ FORA DO BLENDER**, o tempo para.
4. **Ócio:** em AJUSTES ponha "Pausar depois de" = `15` seg. Deixe o Blender em foco sem tocar em nada:
   depois de 15 s vira **⏸ PAUSADO · ócio** (e esses segundos parados não contam). Volte para 120 depois.
5. **Add-on:** no Blender aperte **F12** (render). O overlay pergunta "Render terminado… Concluir?".
   Clique **Agora não** (ou **Concluir** e depois **Desfazer**).
6. **Concluir:** **Ctrl+Alt+Shift+C** (funciona até com o Blender em foco), ou o botão no painel/overlay.
   Aparece o pop-up do RADEON no canto da tela "entregue — Próximo: X" e a fila avança.
   Dá para **Desfazer** pelo overlay.

Testes automáticos (opcional): `python teste_core.py` e `python servidor/teste_servidor.py` nesta pasta.

## Como funciona

- **Timer:** conta só com a janela do `blender.exe` em primeiro plano e com mouse/teclado em uso.
  Ficou parado olhando o modelo menos que o limite de ócio? Conta. Passou do limite? Pausa e descarta o tempo parado.
- **Qual comissão:** se o **apelido** aparece no nome do `.blend` aberto (`dragao` → `Dragao_v3.blend`), o tempo vai para ela;
  senão vai para a **atual (★)** da fila.
- **Conclusão automática** (AJUSTES › Conclusão automática; clique no botão para trocar *perguntar → concluir sozinho → ignorar*):
  - Render terminou / Exportou: padrão **perguntar** (renders de teste não concluem nada sozinhos).
  - **Pasta de entregas:** arquivo novo nela conclui a comissão cujo apelido está no nome do arquivo (ou a atual).
  - **Marcar como entregue** no add-on: sempre conclui.
- **Metas:** a meta do dia = horas por dia de trabalho necessárias para cumprir **todos** os prazos da fila
  (ou a meta mínima, se maior). A aba HOJE mostra progresso, sequência 🔥 de dias batendo a meta, atrasos e risco.
- **Histórico:** horas reais × estimadas, diferença em % e **R$/hora** de cada comissão entregue.
- **Discord (opcional):** cole o link do webhook em AJUSTES › Discord › SALVAR. Ele fica só no `config.json` deste PC.
- **Moedas:** cada comissão tem valor em **R$, US$ ou Robux** (no adicionar rápido: `50 usd`, `$50`, `10.000 robux`).
  Os totais convertem para reais (US$ 5,40 · Robux pela taxa DevEx; as taxas vêm do servidor).
- **Pop-ups:** avisos no canto da tela no estilo do app (entregou, confirmar entrega, subiu no ranking).
  Passe o mouse em cima para pausar; liga/desliga e **Testar pop-up** em AJUSTES › Overlay e avisos.
- **n8n (automações):** o app manda eventos (entregou, adicionou, meta, ranking) pro seu Webhook do n8n e o n8n
  pode criar comissões na sua fila. Ajustes › N8N · AUTOMAÇÕES. Passo a passo em `N8N.md`; fluxos prontos em `n8n/`.

## Conta, perfil e ranking

- **Conta:** usuário + senha (mín. 6). A senha é guardada no servidor com hash (PBKDF2); o token da sessão
  fica no `conta.json` deste PC e nunca aparece na tela. **Sair da conta**: aba Ranking › Sair da conta.
- **Perfil (estilo GitHub):** foto, nome, bio, cor, conta do **Roblox** (só o nome: a foto do Roblox aparece sozinha),
  quadradinhos do foco de cada dia do último ano, sequências e totais. Clique em qualquer pessoa do ranking para ver o perfil.
- **Discord da conta:** um webhook (opcional) que avisa quando você sobe no ranking. Ele nunca volta para a tela.
- **Ranking:** este mês, mês passado ou geral, por **foco**, **entregas** ou **faturamento** (em R$, US$ ou Robux).
  O app manda seus números sozinho a cada 5 min e na hora que você entrega.
- **Servidor:** por padrão é o deste PC (`http://127.0.0.1:8765`) e o app liga ele sozinho, escondido.
  Para jogar com amigos, hospede a pasta `servidor` num serviço com **HTTPS** e troque o endereço em "trocar"
  na tela de entrar. API para integrar: `servidor/API.md`. Página pública do ranking: abra o endereço do servidor no navegador.
- Os números do ranking são enviados pelo próprio app de cada pessoa — é um ranking entre amigos, não uma prova.

## Voz do RADEON (o companheiro)

- **O que ele faz:** fala com você de vez em quando: boas-vindas, entregas, meta batida, "tá ficando daora",
  sugestão de pausa, quem tá perto de você no ranking. Também faz perguntas (como te chamar, o que quer melhorar,
  dúvidas, objetivo...) e vai lembrando das respostas.
- **Conversar:** botão **◉ Conversar** no topo (ou no menu do overlay). Sem IA ele responde sobre o seu dia, fila,
  prazos, faturamento, ranking e dicas, usando os seus dados.
- **Voz:** usa o **Fish Audio** (cole a chave `sk-fish-...` em Ajustes › VOZ DO RADEON). Sem chave, usa a voz do Windows.
  A voz é sorteada pelo nome da conta e fica sempre a mesma: nome masculino → voz de homem, feminino → voz de mulher
  (e ele fala "bem-vindo"/"bem-vinda"). Dá para forçar masculina/feminina no botão **Voz**. Frases repetidas ficam em
  `voz_cache/`, então não gastam crédito de novo.
- **Frequência:** pouco / normal / bastante. **Falar comigo** desliga a voz; **🔇 Calar** corta a fala na hora.
- **IA (opcional):** com uma chave da API do Claude (`sk-ant-...`) em Ajustes ele conversa sobre qualquer assunto.
  O app instala o pacote `anthropic` sozinho ao salvar a chave.
- O que ele aprende fica em `memoria.json`, só neste PC. Se outra conta entrar neste PC, ele começa do zero.

## Arquivos

| Arquivo | O que é |
|---|---|
| `RADEON.pyw` | abre o app (`Comissoes 3D.pyw` é o atalho antigo) |
| `carregamento.py`, `atualizador.py`, `atualizacao.json` | tela de carregamento e atualização pelo GitHub |
| `empacotar/` | gera o `RADEON.exe` e o instalador personalizado (`build.py`) |
| `comissoes_addon.py` | add-on do Blender |
| `dados.json` | suas comissões e horas (faça backup de vez em quando) |
| `config.json` | ajustes (inclui o webhook; não compartilhe) |
| `conta.json` | sua sessão no ranking (não compartilhe) |
| `servidor/` | servidor do ranking (`rank_server.py`), página pública e a documentação da API |
| `N8N.md`, `n8n/` | guia do n8n e fluxos prontos para importar |
| `voz.json` | chaves do Fish Audio e da IA (não compartilhe) |
| `memoria.json`, `voz_cache/` | o que o RADEON aprendeu sobre você e as falas já geradas |
| `servidor/dados/` | banco do servidor (contas e estatísticas) |
| `%APPDATA%\Comissoes3D\eventos` | pasta onde o add-on deixa os avisos para o app |
| `erro.log` | só aparece se der erro |
