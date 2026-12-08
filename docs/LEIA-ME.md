# RADEON

Painel para artista 3D freelancer: timer de foco no Blender, fila de comissões com prazo e valor
(R$, US$ ou Robux), meta do dia, histórico, ranking competitivo com os amigos e um companheiro com voz.

## Instalar

- **Baixar:** <https://radeon-ranking.onrender.com/baixar> (ou a aba **Releases** do GitHub).
  Dois cliques, não precisa de administrador. Cria atalho na área de trabalho e no Iniciar e aparece em
  "Aplicativos instalados" com desinstalador próprio.
- O Windows pode avisar "O Windows protegeu o computador" (o instalador não é assinado):
  **Mais informações › Executar assim mesmo**.
- **Primeira vez:** o app confere se o add-on do RADEON está no Blender e oferece instalar, com barra de progresso.
  Depois aparece a tela de **entrar / criar conta**. O timer só começa a contar depois que você entra.
- Já usava o RADEON antigo (Python)? Na primeira abertura ele traz sozinho suas comissões, ajustes, conta e memória
  (nunca sobrescreve o que já existe).

## Atualização automática

- Ao abrir, o app pergunta ao servidor qual é a versão publicada. Se tiver uma nova, mostra a tela com a barra,
  baixa, instala e reabre sozinho. Com o app aberto ele confere de novo de tempos em tempos e reinicia sozinho
  em 15 s quando sai versão nova (seus dados ficam salvos).
- Só o código do app e o add-on são trocados. Seus dados **nunca** são tocados.
- Se a versão nova precisar de dependências novas, ele não troca nada e avisa para baixar o instalador novo.
- O add-on no Blender também é atualizado sozinho quando o app atualiza.

## As abas

Troque de aba com **Ctrl+1 … Ctrl+9**.

| Aba | O que tem |
|---|---|
| **Foco** | o serviço de agora em letras grandes, o tempo nele, quanto falta da estimativa e o prazo; anel da meta do dia; **Entreguei**, **Pausar**, próximos da fila e os últimos 7 dias |
| **Fila** | todas as comissões: arraste para reordenar, buscar, trabalhar, editar, entregar, remover |
| **Hoje e metas** | meta do dia, sequência 🔥, ritmo por prazo, últimos 14 dias, atrasos e risco |
| **Histórico** | horas reais × estimadas, diferença em % e R$/hora de cada comissão entregue |
| **Ranking** | competitivo (elos e RR), foco, entregas, faturamento e horas de Blender na Steam |
| **Amigos** | pedidos de amizade, quem está online e o que está fazendo, tela ao vivo |
| **Meu perfil** | seu cartão público, foto, capa, bio, cor, senha, sair e excluir a conta |
| **Ajustes** | trabalho e metas, Blender e entregas, avisos, Discord, voz, add-on, aparência e registro |
| **Painel** | só aparece para a conta do dono do RADEON (administração) |

### Adicionar rápido

Na aba Foco (ou **Ctrl+N** de qualquer aba), escreva numa linha só e aperte Enter:

```
Ana dragão 850 sexta 12h
Bruno rig robô 400 +2 5h
Carla render garrafa 1.200,00 15/12 4h
Diego modelo 50 usd +3 2h
```

É cliente · o que é · valor · prazo · horas. Ele mostra embaixo o que entendeu antes de você confirmar.
Moeda: `50 usd`, `$50`, `10.000 robux` (sem moeda = R$). Para preencher campo a campo, use **Fila › + Nova comissão**.

### Importar comissões de uma planilha

Para colocar muitas comissões de uma vez, use a caixa **Muitas comissões de uma vez?** no topo da aba **Fila**:

1. **Baixar planilha base** salva `RADEON-servicos.csv` (em Documentos, ou onde você escolher). Ela abre direto no Excel, já em colunas.
2. Apague as linhas que começam com `EXEMPLO` (se esquecer, tudo bem: o RADEON pula essas linhas) e preencha uma linha por serviço.
3. Salve como CSV e clique em **Importar planilha**. Antes de importar aparece uma prévia com cada linha marcada como **ok** ou **erro** (e o motivo). Só entram as linhas sem erro que estiverem marcadas. As que parecem já estar na fila aparecem como **repetida?** e começam desmarcadas.

| Coluna | Como preencher |
|---|---|
| Cliente | nome de quem encomendou |
| Serviço | o que é (ex.: dragão low poly) |
| Tipo | modelo, rig, textura, render, animação, cenário, personagem ou outro (vazio = modelo) |
| Valor | `850`, `R$ 1.234,56`, `1234.56`, `US$ 50`, `5000 robux`, `1,5k` |
| Moeda | `BRL`, `USD` ou `ROBUX`. Vazio = a moeda que aparece no valor (senão R$) |
| Horas estimadas | `12`, `3h30`, `2,5`, `3:15`, `90 min` |
| Prazo (dd/mm/aaaa) | `20/12/2026`, `2026-12-20`, `hoje`, `amanhã`, `sexta`, `+7` (dias). Vazio = sem prazo |
| Observações | qualquer anotação (aparece ao passar o mouse no nome, na Fila) |

O separador pode ser `;`, `,` ou tab, as colunas podem estar em qualquer ordem e os nomes podem variar (ex.: *Preço*, *Descrição*, *Data*, *Obs*, ou em inglês). Colunas que o RADEON não conhece são ignoradas.
**Arquivo .xlsx não entra direto**: no Excel use *Arquivo › Salvar como › CSV UTF-8 (delimitado por vírgulas)*; no Google Planilhas, *Arquivo › Fazer download › CSV*.

**Dica:** você pode pedir para uma IA (ChatGPT, Claude…) montar essa planilha pra você: cole suas conversas com clientes ou suas anotações e peça para ela preencher nas colunas da planilha base. Depois é só importar. O link **Copiar prompt para IA** copia um pedido pronto, com as colunas e os formatos certos. Quando a IA responder, use **Colar CSV** para colar o texto direto (sem precisar salvar arquivo).

## Atalhos

| Atalho | O que faz |
|---|---|
| **Ctrl+Alt+Shift+C** | entregar a comissão atual, de qualquer lugar (até com o Blender em foco) |
| **Ctrl+Alt+Shift+P** | pausar / voltar a contar, de qualquer lugar |
| **Ctrl+N** | adicionar rápido |
| **Ctrl+Enter** | entregar a atual (com o painel aberto) |
| **Ctrl+1 … Ctrl+9** | trocar de aba |

O ícone na bandeja do Windows (clique direito) também tem: abrir painel, entregar, pausar, ranking, conversar,
instalar o add-on, mostrar/esconder o overlay e **Sair do RADEON**.

## Overlay e pop-ups

- **Overlay:** mini timer sempre no topo, no canto da tela: o que você está fazendo, tempo na comissão, dia × meta
  e o próximo. Arraste para mover; se sumir da tela, **Ajustes › Recentralizar overlay**.
  A cada 20 min, se o seu foco estiver bom, ele se abre e avisa.
- **Pop-ups:** avisos no canto da tela no estilo do app (entregou, confirmar entrega, subiu de elo, amigo online…).
  Não roubam o foco do Blender e pausam com o mouse em cima. Liga/desliga e **Testar pop-up** em Ajustes.
- **Sons:** entregar, meta batida, pausou por ócio, voltou a contar, comissão adicionada. Volume em Ajustes.
- **O X só minimiza** (Ajustes): fechar a janela deixa o RADEON na bandeja contando.
- **Abrir junto com o Windows** (Ajustes, vem ligado): o RADEON abre escondido na bandeja quando o PC liga e fica
  calado; só aparece e fala quando você abre o Blender, o ZBrush ou o Substance Painter (ou clica no ícone da bandeja).

## Como o timer funciona

- Conta só com o `blender.exe` em primeiro plano **e** com mouse/teclado em uso.
  Ficou parado olhando o modelo menos que o limite de ócio (padrão 120 s)? Conta.
  Passou do limite? Pausa e descarta o tempo parado.
- **Outros programas de trabalho** (Substance, ZBrush…): coloque o nome do .exe ou do título em Ajustes,
  separados por vírgula.
- **Só contar o blender.exe** (ligado por padrão) ignora abas com "Blender" no título do navegador.
- **Qual comissão recebe o tempo:** se o **apelido** da comissão aparece no nome do `.blend` aberto
  (`dragao` → `Dragao_v3.blend`), vai para ela; senão vai para a **atual (★)** da fila.
- **Pausa:** botão **Pausar** na aba Foco, no menu da bandeja ou **Ctrl+Alt+Shift+P**.
  Em pausa longa ele lembra a cada 15 min.
- **Procrastinação:** se você ficar no YouTube, TikTok etc. no meio do trabalho por alguns minutos, ele dá uma bronca.
  Em Ajustes dá para desligar, mudar os minutos e liberar apps (ex.: `discord`).

## Metas e entrega

- **Meta do dia** = horas por dia de trabalho necessárias para cumprir **todos** os prazos da fila
  (ou a meta mínima, se for maior). Ajuste os **dias de trabalho**, a meta mínima e o máximo por dia em Ajustes.
- **Conclusão automática** (Ajustes › Blender e entregas), cada uma com *Perguntar / Concluir sozinho / Ignorar*:
  - **Render terminou** e **Exportou** (FBX, glTF…): padrão *Perguntar*, para render de teste não concluir nada.
  - **Pasta de entregas:** arquivo novo nela conclui a comissão cujo apelido está no nome do arquivo (ou a atual).
    Padrão *Concluir sozinho*.
  - **Marcar como entregue** no add-on: sempre conclui.
- Entregou sem querer? **Desfazer** no pop-up que aparece logo depois.

## Add-on do Blender

**Jeito fácil:** Ajustes › **⚡ Instalar no Blender** (ou clique direito no ícone da bandeja › Instalar add-on).
Depois **feche e abra o Blender**: o add-on liga sozinho. Na Vista 3D aperte **N** › aba **RADEON** ›
**Testar conexão**: em ~2 s o overlay mostra "Add-on do Blender conectado".

- Instala em todas as versões do Blender que você já abriu (inclusive o da Steam).
- Para tirar: Ajustes › **Remover**.
- Se o Blender mudar de versão (ex.: 4.5 → 5.0), o app avisa ao abrir e oferece instalar na versão nova.

Jeito manual: Blender › Edit › Preferences › Add-ons › ▾ › **Install from Disk…** › `comissoes_addon.py`
(fica em `resources\addon\` na pasta do RADEON instalado) › marque **RADEON (conector)**.

O add-on avisa o app quando um **render termina**, você **exporta FBX ou glTF** ou clica em **Marcar como entregue**,
e manda o nome do projeto para o Discord. OBJ/STL/USD são exportadores internos do Blender: o add-on tenta detectar,
mas não é garantido. Para esses, use a **pasta de entregas** ou **Marcar como entregue**.

## Conta, perfil e ranking

- **Conta:** usuário + senha (mín. 6). A senha fica no servidor com hash; o token da sessão fica no `conta.json`
  deste PC e nunca aparece na tela.
- **Recuperar senha pelo e-mail e verificação em 2 etapas:** em desenvolvimento.
- **Perfil (estilo GitHub):** foto, capa, nome, bio, cor, conta do **Roblox** (só o nome: a foto aparece sozinha),
  quadradinhos do foco de cada dia, sequências e totais. Clique em qualquer pessoa do ranking para ver o perfil.
  Nome de exibição, conta do Roblox e conta da Steam só podem estar em uma conta do RADEON.
- **Ranking:** este mês, mês passado ou geral, por:
  - **Competitivo:** 9 elos (Ferro, Bronze, Prata, Ouro, Platina, Diamante, Lendário, Mítico e RADEON),
    3 divisões cada, 100 RR por divisão. Cada comissão entregue é uma "partida": ganha RR pelas horas de foco,
    por entregar no prazo e dentro da estimativa; **perde** RR se atrasar. Bater a meta do dia também dá RR.
    Quanto mais alto o elo, menos RR por vitória e mais por derrota. Contra farm: comissão quase sem foco vale pouco
    e, depois da 3ª entrega no mesmo dia, cada uma vale metade.
  - **Foco**, **Entregas**, **Faturamento** (em R$, US$ ou Robux).
  - **Blender (Steam):** horas de Blender da Steam, lidas dos arquivos da Steam neste PC (sem login nem chave).
    Você escolhe a conta da Steam e se quer mostrar; só os minutos saem do PC.
- O app manda seus números sozinho de tempos em tempos e na hora que você entrega.
  É um ranking entre amigos, não uma prova: os números vêm do app de cada pessoa.
- **Moedas:** os totais convertem para reais (US$ e Robux pela taxa DevEx; as taxas vêm do servidor).

## Amigos

- Mande e aceite pedidos de amizade, veja quem está online e o que cada um está fazendo, ao vivo.
- Aviso quando um amigo fica online (dá para desligar).
- **Transmitir minha tela:** só para amigos e só se você ligar. Mostra a **tela inteira**: com 2, 3 ou mais monitores,
  o amigo vê todos lado a lado (e pode dar zoom num monitor só: botões **Todos | 1 | 2…** ou teclas 0–9).
  Liga e desliga no botão **TRANSMITIR TELA** no topo do RADEON (em qualquer aba), em Amigos › Transmitir minha tela
  ou no menu da bandeja. Ligado, o botão mostra **● TRANSMITINDO**; com alguém assistindo fica vermelho,
  **● AO VIVO · N**, e um pop-up avisa quem entrou. Clicar nele para tudo e desliga. Invisível = ninguém assiste.
  Nada é capturado até um amigo pedir para assistir. Quem é seu amigo vê o botão **● Ver tela ao vivo** e assiste
  dentro do próprio RADEON, até 60 fps, vendo ping, FPS, resolução e se a conexão é direta ou retransmitida. A janela
  de assistir se ajusta à proporção da imagem (sem faixa preta) e tem **Preencher / Ajustar** (tecla F).
  O vídeo vai direto do seu PC para o do amigo. Você escolhe a qualidade máxima (720p60, 1080p60 ou 1080p30) e a
  rota (automática = a de menor ping). Detalhes técnicos em [TELA.md](TELA.md).

## Discord

- **Status no perfil do Discord** ("Jogando RADEON · Modelando dragao_v3"): funciona com o Discord aberto,
  sem token. Em Ajustes dá para esconder o nome do projeto ou o "Procrastinando 👀".
- **Webhook:** cole o link em Ajustes para mandar um resumo a cada entrega (e **Enviar resumo ao Discord** na hora).
  Ele fica só no `config.json` deste PC.
- **DMs do Discord enquanto trabalho** (Ajustes › DMs do Discord, vem desligado): quando alguém te manda uma
  mensagem direta, aparece um cartãozinho no lado da tela oposto ao overlay com quem mandou e o começo da mensagem.
  É só leitura (não dá pra responder por ali) e só aparece **enquanto o timer está contando**; fora do foco nada
  aparece e nada fica guardado pra depois (no máximo as DMs do último minuto, se você voltar ao foco logo em seguida).
  Mensagens de servidor e de grupo não aparecem. Dá pra escolher a posição, a animação e quanto tempo o cartão fica
  na tela, e **Testar** mostra um cartão de exemplo.
  - **Como funciona:** o RADEON lê as notificações que o próprio Discord mostra no Windows (o banco de notificações
    do Windows, só leitura). Não pede token nem login do Discord.
  - **Precisa:** o Discord do PC aberto e com as notificações ligadas no Discord (Configurações › Notificações ›
    Ativar notificações na área de trabalho) **e** no Windows (Configurações › Sistema › Notificações › Discord).
    Se o Discord estiver em foco na tela, ele não manda notificação, e então o cartão também não aparece.
  - Se alguém tiver parênteses no nome (ex.: "Ana (ela/dela)"), a DM pode não aparecer: o RADEON trata esse
    formato como mensagem de grupo, pra nunca mostrar mensagem de servidor por engano.

## Voz do RADEON (o companheiro)

- **O que ele faz:** fala com você de vez em quando: boas-vindas, entregas, meta batida, elogios, sugestão de pausa,
  quem está perto de você no ranking. Também faz perguntas (como te chamar, o que quer melhorar, objetivo…) e
  vai lembrando das respostas em `memoria.json`, só neste PC.
- **Conversar:** botão **◉ Conversar** (no app ou na bandeja). Sem IA ele responde sobre o seu dia, fila, prazos,
  faturamento, ranking e dicas, usando os seus dados.
- **Voz:** a voz realista (Fish Audio) já vem no RADEON e funciona com a sua conta, sem chave. Sem internet
  ele usa a voz do Windows. A voz automática é escolhida pelo nome da conta; em **🔎 Procurar voz** você escolhe
  outra da biblioteca do Fish. Frases repetidas ficam em `voz_cache/` e não são geradas de novo.
- **Quanto ele fala:** pouco / normal / bastante. **Falar comigo** desliga a voz; **🔇 Calar** corta na hora.
- **Usar IA na conversa:** com uma chave do Claude (`sk-ant-…`) ou do Vercel AI Gateway (`vck_…`) ele conversa sobre
  qualquer assunto. A chave fica em `voz.json`.

## n8n (automações)

O app manda eventos (entregou, adicionou, meta, subiu no ranking) para um Webhook do n8n, e o n8n pode criar
comissões na sua fila. Passo a passo em [N8N.md](N8N.md); fluxos prontos na pasta `n8n/` do repositório.

## Aparência

Cor de destaque, imagem no topo (com a força da imagem) e opacidade da janela, em Ajustes › Aparência.

## Seus arquivos

Tudo fica em `%APPDATA%\RADEON` (Ajustes › Registro › **abrir pasta dos dados**). Faça backup de vez em quando.

| Arquivo | O que é |
|---|---|
| `dados.json` | suas comissões e horas |
| `projetos.json` | tempo de foco por projeto (fora das comissões) |
| `config.json` | ajustes (inclui o webhook do Discord; não compartilhe) |
| `conta.json` | sua sessão no servidor (não compartilhe) |
| `voz.json` | ajustes da voz e a chave da IA, se tiver (não compartilhe) |
| `memoria.json`, `voz_cache/` | o que o RADEON aprendeu sobre você e as falas já geradas |
| `_electron/` | cache da janela do app (pode apagar com o app fechado) |
| `%APPDATA%\Comissoes3D\eventos` | onde o add-on do Blender deixa os avisos para o app |

Desinstalar o RADEON **não** apaga essa pasta.

## Para quem desenvolve

```
cd electron
npm install
npm start                          # abre o app a partir do código (não se atualiza sozinho: use git pull)
npm test                           # testes do app
npm run empacotar                  # gera electron/dist/RADEON-Instalador.exe
python servidor/teste_servidor.py  # testes do servidor (na pasta de cima)
```

- `electron/` é o app (Electron), `addon/` o add-on do Blender, `servidor/` o servidor do ranking (Python),
  `site/` o site de download, `n8n/` os fluxos prontos e `legacy/` o app antigo em Python (não é mais usado).
- **Publicar:** `push` no `main` faz o servidor (Render) entregar a versão nova a todo mundo que abrir o app.
- **Instalador novo:** `git tag vX.Y.Z` + `git push origin vX.Y.Z` (ou Actions › Instalador › Run workflow).
- Servidor online: [DEPLOY.md](DEPLOY.md) · API: [API.md](API.md).
- **Testar as DMs do Discord sem o banco de verdade:** `node test/wpn_ficticio.js <arquivo.db> criar` cria um banco de
  notificações de mentira e `node test/wpn_ficticio.js <arquivo.db> dm "Nome" "texto"` insere um toast do Discord.
  Rode o app com `RADEON_WPN_DB=<arquivo.db>` (e `RADEON_DM_FOCO=1` para fingir que está em foco).
