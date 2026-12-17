// RADEON (Electron) — processo principal: janela, bandeja, atalho global, loops do motor e ponte com a interface.
'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, powerMonitor, Notification, shell,
  nativeImage, screen, session } = require('electron');
const fs = require('fs');
const path = require('path');
const win = require('./win');
const { Seguranca } = require('./seguranca');
let seguranca = null;
const core = require('./core');
const { criarAcoes } = require('./acoes');
const { Motor } = require('./motor');
const { criarSocial } = require('./social');
const { criarTela } = require('./tela');
const { criarPreviaSolta } = require('./previa_solta');
const { cotacoes } = require('./cotacoes');
const { criarSegundoPlano } = require('./segundo_plano');
const { criarTemaJanelas } = require('./tema_janelas');
const { criarMini, janelinha, mudarBounds } = require('./mini');
const { criarDms } = require('./dms');
const { Presenca } = require('./discord');
const { Voz } = require('./voz');
const { Companheiro } = require('./companheiro');
const instalador = require('./instalador');
const { criarAtualizador } = require('./atualizador');
const steam = require('./steam');
const competitivo = require('./competitivo');

const RAIZ = path.join(__dirname, '..', '..');
// o icone fica dentro de src/ porque o update automatico so troca src/ (assets/ so muda com o instalador)
const ICONE = [path.join(__dirname, '..', 'icones', 'vertex.ico'), path.join(RAIZ, 'assets', 'vertex.ico'), path.join(RAIZ, 'assets', 'radeon.ico')]
  .find((p) => fs.existsSync(p));
const ATALHO = 'Control+Alt+Shift+C';
const PASTA_EVENTOS_BASE = path.dirname(core.defaultEventsDir());
const SINAL_MOSTRAR = path.join(PASTA_EVENTOS_BASE, 'mostrar.sinal');
const BLENDER_STATUS = path.join(PASTA_EVENTOS_BASE, 'blender_status.json');
const APP_INFO = path.join(PASTA_EVENTOS_BASE, 'radeon_app.json');
const PASTA_ADDON = app.isPackaged ? path.join(process.resourcesPath, 'addon') : path.join(RAIZ, '..', 'addon');
const ADDON_SRC = path.join(PASTA_ADDON, 'comissoes_addon.py');
const DOCS = app.isPackaged ? path.join(process.resourcesPath, 'docs') : path.join(RAIZ, '..', 'docs');
function cfgAtualizacao() {
  for (const p of [path.join(RAIZ, 'atualizacao.json'), path.join(RAIZ, '..', 'atualizacao.json'),
    path.join(RAIZ, '..', 'legacy', 'atualizacao.json')]) {
    try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch (_) { /* proximo */ }
  }
  return { servidor: 'https://vertexinc.fly.dev', discord_app_id: '1579534725070987444', verificar_a_cada_min: 30 };
}
const ATT = cfgAtualizacao();

app.setAppUserModelId('RADEON.App');   // id antigo de proposito: nao quebra atalho fixado nem as notificacoes de quem ja instalou
app.setName('Vertex');
// cache do Chromium separado dos dados do RADEON (que ficam em %APPDATA%\RADEON)
if (!process.env.C3D_DATA_DIR) app.setPath('userData', path.join(app.getPath('appData'), 'RADEON', '_electron'));
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// ---------------- pasta dos dados (na 1a vez traz os dados do RADEON antigo)
function pastaDados() {
  if (process.env.C3D_DATA_DIR) return process.env.C3D_DATA_DIR;
  const p = path.join(app.getPath('appData'), 'RADEON');
  fs.mkdirSync(p, { recursive: true });
  const origens = [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'RADEON'), path.join(RAIZ, '..')];
  const de = origens.find((o) => fs.existsSync(path.join(o, 'dados.json')));
  if (de) {      // traz do RADEON antigo o que ainda nao tem aqui (nunca sobrescreve)
    let trouxe = false;
    for (const f of ['dados.json', 'config.json', 'conta.json', 'projetos.json', 'memoria.json', 'voz.json']) {
      try {
        if (!fs.existsSync(path.join(p, f)) && fs.existsSync(path.join(de, f))) { fs.copyFileSync(path.join(de, f), path.join(p, f)); trouxe = true; }
      } catch (_) { /* ok */ }
    }
    if (trouxe) fs.writeFileSync(path.join(p, 'importado_de.txt'), de, 'utf-8');
  }
  return p;
}

let janela = null;
let tray = null;
let motor = null;
let social = null;
let tela = null;
let mini = null;
let dms = null;                  // cartoes de DM do Discord (dms.js)
let discord = null;
let voz = null;
let comp = null;
let atualizador = null;
let segPlano = null;             // aberto com o Windows (segundo_plano.js)
let ultimoEstado = null;
let previaSolta = null;            // previa da live desafixada (janelinha propria)
// placar de foco: % do tempo trabalhando (vs procrastinando/parado) nos ultimos 20 min
const FOCO_JANELA = 20 * 60, FOCO_BOM = 80;
const focoAmostras = [];
let focoUltimoAviso = Date.now();
function placarFoco(st) {
  const conta = ['ativo', 'distraido', 'ocioso'].includes(st.estado) && !st.antigoAberto && !st.semConta;
  focoAmostras.push(conta ? st.estado : null);
  if (focoAmostras.length > FOCO_JANELA) focoAmostras.shift();
  const v = focoAmostras.filter(Boolean);
  if (v.length < 120) return null;                                  // menos de 2 min contando: sem placar
  const ativo = v.filter((e) => e === 'ativo').length;
  const pct = Math.round((ativo / v.length) * 100);
  // a cada 20 min: se o foco ta bom, a ilha aparece e avisa
  if (Date.now() - focoUltimoAviso >= FOCO_JANELA * 1000) {
    focoUltimoAviso = Date.now();
    if (pct >= FOCO_BOM && ativo >= 12 * 60 && st.estado === 'ativo') mini.focoBom({ pct, min: Math.round(ativo / 60) });
  }
  return pct;
}
let saindo = false;
let dadosSujos = true;
const loops = [];

function enviar(canal, dados) {
  if (janela && !janela.isDestroyed()) janela.webContents.send(canal, dados);
}

function mostrar() {
  if (!janela) return;
  if (segPlano && segPlano.dormindo) segPlano.acordarManual();
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}

/** Abre o painel no perfil de alguem (clique no cartao do chat ao vivo). */
function abrirPerfilDe(usuario) {
  mostrar();
  enviar('abrirPerfil', String(usuario || '').replace(/^@/, '').slice(0, 40));
}

/** Foto de um amigo como data: URL (para os cartoes, que nao carregam nada de fora). Cache de 10 min; '' se nao tiver. */
const fotos = new Map();         // usuario -> {em, url}
/** Foto que ja esta no cache (sincrono, pro estado de 1 s); se nao tem, busca em segundo plano e devolve ''. */
function fotoJa(usuario) {
  const c = fotos.get(String(usuario || '').replace(/^@/, ''));
  if (!c) fotoDe(usuario).catch(() => {});
  return c ? c.url : '';
}
async function fotoDe(usuario) {
  usuario = String(usuario || '').replace(/^@/, '');
  const c = fotos.get(usuario);
  if (c && Date.now() - c.em < 10 * 60 * 1000) return c.url;
  let url = '';
  try {
    const amigos = social ? await social.listaAmigos() : [];
    const a = amigos.find((x) => x.usuario === usuario);
    const s = social ? social.info().servidor : '';
    const caminho = a && a.avatar ? String(a.avatar) : '';
    const abs = /^https?:\/\//i.test(caminho) ? caminho : caminho && s ? s + caminho : '';
    if (abs) {
      const r = await fetch(abs, { signal: AbortSignal.timeout(2500), headers: { 'User-Agent': 'RADEON-App/2.0' } });
      const tipo = String(r.headers.get('content-type') || '').split(';')[0].trim();
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && /^image\/(png|jpeg|webp|gif)$/.test(tipo) && buf.length < 400 * 1024) url = `data:${tipo};base64,${buf.toString('base64')}`;
    }
  } catch (_) { /* sem foto: fica a letra */ }
  fotos.set(usuario, { em: Date.now(), url });
  if (fotos.size > 100) fotos.delete(fotos.keys().next().value);
  return url;
}

/** Cor do fundo do tema (noite/dia) -> barra dos botoes do Windows (minimizar/maximizar/fechar) na mesma cor. */
function corDoFundo() {
  const dia = motor.cfg.tema_modo === 'dia';
  const c = dia ? motor.cfg.fundo_dia : motor.cfg.fundo_noite;
  return { dia, fundo: /^#[0-9a-f]{6}$/i.test(c || '') ? c : dia ? '#eceef1' : '#0c0c0e' };
}
function pintarTopoJanela() {
  if (!janela || janela.isDestroyed()) return;
  const { dia, fundo } = corDoFundo();
  try { janela.setTitleBarOverlay({ color: fundo, symbolColor: dia ? '#3a3a42' : '#8c8c92', height: 38 }); } catch (_) { /* sem overlay */ }
  janela.setBackgroundColor(fundo);
}

function criarJanela() {
  const pos = motor.cfg.janela_pos;
  janela = new BrowserWindow({
    // Vertex: abre mais largo (cabe na tela)
    width: Math.min(1400, screen.getPrimaryDisplay().workAreaSize.width - 40),
    height: Math.min(840, screen.getPrimaryDisplay().workAreaSize.height - 40), minWidth: 940, minHeight: 700,
    x: pos ? pos[0] : undefined, y: pos ? pos[1] : undefined,
    backgroundColor: '#0c0c0e', show: false, icon: ICONE, title: 'Vertex Inc.',
    titleBarStyle: 'hidden',       // Vertex: cantos arredondados do Windows 11
    titleBarOverlay: { color: '#0c0c0e', symbolColor: '#8c8c92', height: 38 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false,
      sandbox: true, backgroundThrottling: false },
  });
  janela.removeMenu();
  pintarTopoJanela();
  janela.loadFile(path.join(RAIZ, 'src', 'renderer', 'index.html'));
  janela.once('ready-to-show', () => { if (!(segPlano && segPlano.dormindo)) janela.show(); });
  janela.on('close', (e) => {
    if (!saindo && motor.cfg.x_minimiza) { e.preventDefault(); janela.hide(); return; }
    const [x, y] = janela.getPosition();
    motor.cfg.janela_pos = [x, y];
    motor.salvarCfg();
    if (!saindo) { saindo = true; app.quit(); }
  });
  janela.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  janela.webContents.on('will-navigate', (e) => e.preventDefault());
}

// ---------------- tela ao vivo: botao do topo, bandeja e overlay ligam/desligam "Transmitir minha tela"
/** Estado para o botao do topo: ligado (ajuste), disponivel (amigos podem assistir) e quem esta assistindo agora. */
function estadoTela() {
  const logado = !!(social && social.conta.logado);
  return { logado, ligado: true, modo: motor.cfg.tela_pedidos || 'perguntar', disponivel: !!(social && social.podeTransmitir()),
    espectadores: tela ? tela.espectadoresAgora() : [], previa: tela ? tela.telasSaindo() : [],
    chatAberto: !!(tela && tela.chatAberto()),
    fotos: Object.fromEntries((tela ? tela.espectadoresAgora() : []).map((u) => [u, fotoJa(u)])) };
}
/** Para na hora quem estiver vendo a tela (botao AO VIVO do topo e bandeja). */
async function alternarTela() {
  if (tela) await tela.pararTransmissao('desligou');
  dadosSujos = true;
  return { cfg: motor.cfg, tela: estadoTela() };
}
// ---------------- pedido para ver a tela: pop-up Aceitar/Recusar (30 s; sem resposta = null)
const pedidosTela = new Map();
function perguntarTela(de) {
  return new Promise((ok) => {
    const id = `tela-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const fim = (v) => {
      clearTimeout(t); pedidosTela.delete(id);
      try { mini.fecharPopup(id); } catch (_) { /* ok */ }
      try { enviar('pedidoTelaFim', id); } catch (_) { /* ok */ }
      ok(v);
    };
    const t = setTimeout(() => fim(null), 30000);
    pedidosTela.set(id, fim);
    if (!mini) return;
    const som = motor.cfg.tela_som !== false ? ' e ouve o som do PC' : '';
    mini.popup(`@${de} quer ver sua tela`, `Se aceitar, a pessoa vê a sua tela inteira (todos os monitores)${som} até você parar.`, 'info',
      { seg: 30, tag: id, rotulo: 'TELA AO VIVO', botoes: [['Aceitar', 'telaResponder', [id, true], true], ['Recusar', 'telaResponder', [id, false], false]] });
    // o mesmo pedido dentro da janela do RADEON (janela normal: o clique sempre chega); responder num fecha o outro
    try { enviar('pedidoTela', { id, de: String(de) }); } catch (_) { /* ok */ }
  });
}

/** Menu do overlay e da bandeja (o mesmo do app antigo). */
function menuItens() {
  const vis = motor.cfg.overlay_visivel !== false;
  const tl = estadoTela();
  const n = tl.espectadores.length;
  const itemTela = !tl.logado || !n ? [] : [{
    label: `● Ao vivo · ${n} assistindo (clique para parar)`,
    click: () => alternarTela().catch((e) => motor.log('tela:', e.message)),
  }];
  return [
    { label: 'Abrir painel', click: mostrar },
    { label: `Concluir atual  (${ATALHO.replace(/Control/, 'Ctrl')})`, click: () => motor.concluirAtual('overlay') },
    { label: motor.pausa ? '▶ Voltar da pausa' : '⏸ Pausar o timer', click: () => motor.alternarPausa() },
    { label: '🏆 Ranking', click: () => { mostrar(); enviar('irPara', 'rank'); } },
    { label: '◉ Conversar com o Vertex', click: abrirConversa },
    { label: 'Instalar add-on no Blender', click: () => instalarAddon().catch((e) => mini.banner(`Erro: ${e.message}`, [], 10)) },
    { label: vis ? 'Esconder overlay' : 'Mostrar overlay', click: () => mini.acoes.setOverlay(!vis) },
    ...itemTela,
    { type: 'separator' },
    { label: 'Sair do Vertex', click: () => { saindo = true; app.quit(); } },
  ];
}
function criarBandeja() {
  tray = new Tray(nativeImage.createFromPath(ICONE));
  tray.setToolTip('Vertex Inc.');
  const atualizar = () => tray.setContextMenu(Menu.buildFromTemplate(menuItens()));
  atualizar();
  tray.on('right-click', atualizar);
  tray.on('click', mostrar);
}

/** Aviso no canto da tela (pop-up do RADEON). Com o painel em foco, o aviso ja aparece la dentro. */
function notificar(titulo, corpo = '', tipo = 'info', opts = {}) {
  if (segPlano && segPlano.dormindo) return;      // aberto com o Windows: calado ate abrir um programa de trabalho
  if (!motor.cfg.notificacao_windows) return;
  if (janela && janela.isFocused() && !opts.sempre) return;
  if (mini) { mini.popup(titulo, corpo, tipo, { aoClicar: mostrar, ...opts }); return; }
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: titulo, body: corpo, icon: ICONE, silent: true });
  n.on('click', mostrar);
  n.show();
}

// ---------------- ligar o motor na interface
function ligarMotor() {
  motor.on('mudou', () => { dadosSujos = true; });
  motor.on('log', (l) => enviar('log', l));
  motor.on('som', (s) => { if (motor.cfg.sons) enviar('som', s); });
  motor.on('aviso', (msg) => {
    enviar('aviso', msg);
    if (/Add-on do Blender conectado/.test(msg)) mini.banner(`✔ ${msg}`, [], 8);
  });
  motor.on('meta', () => {
    enviar('festa', { tipo: 'meta', titulo: 'META DO DIA BATIDA', texto: 'O que vier agora é adiantamento.' });
    mini.banner('🔥 META DO DIA BATIDA!\nO que vier agora é adiantamento.', [], 10);
    comp.aoMeta();
  });
  motor.on('entregue', ({ c, resumo, prox, nxt }) => {
    enviar('festa', { tipo: 'entregue', titulo: 'ENTREGUE', texto: `${core.labelOf(c, 50)}\n${resumo}\n${prox}` });
    notificar(`${core.labelOf(c, 50)} — entregue`, `${resumo}\n${prox}`, 'ok',
      { botoes: [['Desfazer', 'desfazer', [], false]], seg: 12 });
    comp.aoEntregar(motor.store.get(c.id) || c, nxt);
    setTimeout(conferirElo, 3200);              // depois da festa de ENTREGUE
  });
  motor.on('meta', () => setTimeout(conferirElo, 3200));
  motor.on('perguntar', (p) => {
    enviar('perguntar', p);
    notificar(`Foi a entrega de “${p.label}”?`, p.motivo, 'pergunta', { seg: 60, tag: `perg-${p.cid}`,
      botoes: [['✔ Concluir', 'concluir', [p.cid, p.origem], true], ['Agora não', null, [], false]] });
  });
  motor.on('procrastinando', (p) => {
    enviar('procrastinando', p);
    comp.aoProcrastinar(p.onde, p.seg, p.aviso);
    // da 2a bronca em diante: poe o app de 3D de volta na frente (da pra desligar nos Ajustes)
    if (p.aviso >= 2 && (motor.cfg.trazer_blender ?? true)) {
      setTimeout(() => {
        const app3d = seguranca.trazerApp3D();
        if (app3d) notificar(`Abri o ${app3d} de volta pra você`, `${Math.floor(p.seg / 60)} min em ${p.onde}. Bora terminar o que falta.`, 'aviso', { sempre: true, seg: 10 });
      }, 4000);
    }
  });
  motor.on('suspeita', (s) => {
    enviar('suspeita', s);
    // punicao: programa de terceiro (automacao) aberto tira RR e uma patente; no maximo uma a cada 2 h
    let punido = false;
    if (String(s.motivo || '').startsWith('prog:')) {          // so programa aberto (o do mouse parado pode ser engano)
      const d = motor.store.data;
      d.punicoes = Array.isArray(d.punicoes) ? d.punicoes : [];
      const ult = d.punicoes[d.punicoes.length - 1];
      if (!ult || !(Date.now() - (ult.em || 0) < 2 * 3600 * 1000)) {
        d.punicoes.push({ quando: core.nowIso(), em: Date.now(), motivo: String(s.texto || 'automação').slice(0, 120) });
        motor.store.dirty = true; motor.salvar();
        punido = true;
        try { conferirElo(); } catch (_) { /* o aviso de elo e so enfeite */ }
      }
    }
    notificar(punido ? `Punido: −${competitivo.RR_PUNICAO} RR 🛡` : 'Foco travado 🛡',
      punido ? `${s.texto} · você caiu uma patente no competitivo.` : s.texto, 'aviso', { sempre: true, seg: 14, tag: 'suspeita' });
  });
  motor.on('suspeitaFim', () => enviar('suspeita', null));
  motor.on('voltou', (p) => comp.aoVoltar(p.onde, p.seg, p.app));
  motor.on('fase', ({ classe, c }) => comp.aoMudarFase(classe, c));
}

// ---------------- voz (toca na janela do painel) e companheiro
const tocando = new Map();     // gen -> resolve
function criarVozEComp(pasta) {
  voz = new Voz(pasta, {
    tocar: (wav, gen) => new Promise((ok) => {
      if (!janela || janela.isDestroyed()) { ok(); return; }
      const t = setTimeout(() => { tocando.delete(gen); ok(); }, 120000);
      tocando.set(gen, () => { clearTimeout(t); tocando.delete(gen); ok(); });
      janela.webContents.send('falar', { gen, wav });
    }),
    calar: () => { enviar('calar', null); for (const fn of [...tocando.values()]) fn(); },
    servidor: () => (social && social.conta.logado ? (t, vid) => social.conta.api().voz(t, vid) : null),
    log: (m) => motor.log(m),
  });
  comp = new Companheiro(pasta, {
    motor, voz, get social() { return social; },
    ui: {
      popup: (...a) => mini.popup(...a),
      fecharPopup: (tag) => mini.fecharPopup(tag),
      conversaAberta: () => conversaAberta,
      conversa: (quem, texto) => enviar('conversa', { quem, texto }),
      abrirConversa: () => abrirConversa(),
    },
  });
}
let conversaAberta = false;
function abrirConversa() {
  mostrar();
  enviar('abrirConversa', null);
}

// ---------------- Discord Rich Presence
function iniciarDiscord() {
  const cid = String(motor.cfg.discord_app_id || ATT.discord_app_id || '').trim();
  if (!/^\d+$/.test(cid)) return;
  const serv = social.conta.servidor.startsWith('https://') ? `${social.conta.servidor}/` : '';
  discord = new Presenca(cid, { botaoUrl: serv, log: (m) => motor.log(m) });
  discord.iniciar();
  loops.push(setInterval(() => { try { discord.atualizar(motor.infoDiscord()); } catch (_) { /* ok */ } }, 5000));
  // Discord aberto no PC: o nome vai pro perfil sozinho (pra saber quem e quem)
  loops.push(setInterval(() => { try { social.informarDiscord(discord.info().conta); } catch (_) { /* ok */ } }, 30000));
}

// ---------------- add-on do Blender
function registrarApp() {
  // testes (dados de teste ou prints) nao podem trocar qual RADEON o add-on abre
  if (process.env.C3D_DATA_DIR || process.env.RADEON_PRINTS) return;
  try {
    fs.mkdirSync(PASTA_EVENTOS_BASE, { recursive: true });
    const cmd = app.isPackaged ? [process.execPath] : [process.execPath, RAIZ];
    core.atomicWriteJson(APP_INFO, { cmd, pasta: app.isPackaged ? path.dirname(process.execPath) : RAIZ, app: 'electron',
      versao: app.getVersion() });
  } catch (e) { motor.log('não consegui registrar o app para o add-on:', e.message); }
}
async function instalarAddon() {
  if (!fs.existsSync(ADDON_SRC)) throw new Error('arquivo do add-on não encontrado');
  const vs = instalador.instalar(ADDON_SRC);
  if (!vs.length) throw new Error('Não achei o Blender neste PC. Abra o Blender uma vez e tente de novo.');
  const aberto = await instalador.blenderAberto();
  const msg = `✔ Add-on instalado no Blender ${vs.join(', ')}.\n${aberto ? 'Feche e abra o Blender de novo: o add-on liga sozinho (tecla N › aba RADEON).'
    : 'Abra o Blender: o add-on já liga sozinho (tecla N › aba RADEON).'}`;
  motor.log(msg.replace('\n', ' '));
  mini.banner(msg, [], 15);
  return msg;
}
function addonStatus() {
  const vs = instalador.versoes(), inst = instalador.instaladoEm(), velho = instalador.desatualizado(ADDON_SRC);
  return { versoes: vs, instalado: inst, desatualizado: velho, arquivo: fs.existsSync(ADDON_SRC) };
}
// ---------------- rank competitivo: avisa quando sobe ou cai de elo/divisao
function conferirElo() {
  try {
    const r = competitivo.calcular(motor.store);
    const agora = { i: r.elo.indice, d: r.elo.div || 4, nome: r.nome };
    const antes = motor.cfg.comp_elo;
    if (!antes || antes.i !== agora.i || antes.d !== agora.d) {
      motor.cfg.comp_elo = agora;
      motor.salvarCfg();
      if (!antes) return;                                  // primeira vez: so guarda
      const subiu = agora.i > antes.i || (agora.i === antes.i && agora.d > antes.d);
      const mudouElo = agora.i !== antes.i;
      if (subiu) {
        enviar('festa', { tipo: 'elo', titulo: mudouElo ? `NOVO ELO: ${r.nome.toUpperCase()}` : `SUBIU PARA ${r.nome.toUpperCase()}`,
          texto: `${r.rr} RR · ${r.elo.prox ? `faltam ${r.elo.prox} RR para a próxima divisão` : 'topo do ranking competitivo'}`, elo: r.elo });
        notificar(`Subiu para ${r.nome}!`, `${r.rr} RR no rank competitivo`, 'rank', { seg: 10 });
        enviar('som', 'meta');
      } else {
        notificar(`Caiu para ${r.nome}`, 'Entrega atrasada custa RR. Entregue a próxima no prazo pra voltar.', 'aviso', { seg: 10 });
      }
    }
  } catch (e) { motor.log('rank competitivo:', e.message); }
}

// ---------------- Blender da Steam: le as horas deste PC e (se a pessoa quiser) mostra no perfil
function steamInfo() {
  const r = steam.blenderNaSteam();
  return { ...r, escolhida: motor.cfg.steam_blender || null };
}
async function steamUsar(conta, mostrar = true) {
  const r = steam.blenderNaSteam();
  const c = r.contas.find((x) => x.id === String(conta));
  if (!c) throw new Error('Essa conta da Steam não tem o Blender neste PC.');
  const antes = motor.cfg.steam_blender;
  if (antes && antes.conta !== c.id && social && social.conta.logado) await social.conta.api().atualizar({ blender_steam_min: null }).catch(() => {});
  motor.cfg.steam_blender = { conta: c.id, nome: c.nome, minutos: c.minutos, mostrar: !!mostrar, lido: core.nowIso() };
  motor.salvarCfg();
  try { await steamEnviar(true); } catch (e) {
    // essa Steam ja e de outra conta (ou outro erro do servidor): volta como estava
    motor.cfg.steam_blender = antes || null; motor.salvarCfg();
    throw e;
  }
  return steamInfo();
}
async function steamTirar() {
  const tinha = motor.cfg.steam_blender;
  motor.cfg.steam_blender = null;
  motor.salvarCfg();
  if (tinha && social && social.conta.logado) await social.conta.api().atualizar({ blender_steam_min: null }).catch(() => {});
  return steamInfo();
}
/**
 * Rele a Steam (+ o Blender aberto agora) e manda os minutos pro perfil/ranking quando mudarem (ou sempre, com forcar).
 * `enviado` guarda o que o servidor ja tem: se o envio falhar (sem internet, servidor dormindo), tenta de novo na proxima.
 */
let steamEnviando = false;
async function steamEnviar(forcar = false) {
  const sb = motor.cfg.steam_blender;
  if (!sb || steamEnviando) return;
  const c = steam.blenderNaSteam().contas.find((x) => x.id === sb.conta);
  if (c) {
    const min = steam.minutosAoVivo(c, steam.blenderSteamAbertoDesde());
    if (min !== sb.minutos || c.nome !== sb.nome) { sb.minutos = min; sb.nome = c.nome; sb.lido = core.nowIso(); motor.salvarCfg(); }
  }
  const valor = sb.mostrar ? sb.minutos : null;
  if (!forcar && sb.enviado === valor) return;
  if (!social || !social.conta.logado) return;
  steamEnviando = true;
  try {
    await social.conta.api().atualizar(sb.mostrar ? { blender_steam_min: sb.minutos, steam_conta: String(sb.conta) } : { blender_steam_min: null });
    if (motor.cfg.steam_blender === sb) { sb.enviado = valor; motor.salvarCfg(); }
  } finally { steamEnviando = false; }
}

// ---------------- primeira vez: plugin RADEON no Blender (as "dependencias")
function setupEstado() {
  const versoes = instalador.versoes(), inst = instalador.instaladoEm();
  const faltam = versoes.filter((v) => !inst.includes(v));
  return { ok: versoes.length > 0 && !faltam.length, versoes, faltam };
}
function conferirAddon() {
  try {
    const velho = instalador.desatualizado(ADDON_SRC);
    if (velho.length) { instalador.instalar(ADDON_SRC); motor.log(`Add-on atualizado no Blender ${velho.join(', ')}.`); }
    if (process.env.C3D_DATA_DIR || process.env.RADEON_PRINTS) return;      // testes: nao mexe no Blender de verdade
    if (!fs.existsSync(ADDON_SRC)) return;
    const s = setupEstado();
    if (!s.ok) enviar('setup', s);                                          // aviso + barra + reinicia sozinho
  } catch (e) { motor.log('erro checando o add-on:', e.message); }
}
async function setupInstalar() {
  const teste = !!(process.env.C3D_DATA_DIR || process.env.RADEON_PRINTS);   // testes: so simula (nao mexe no Blender, nao reinicia)
  const prog = (p, txt) => enviar('setupProg', { p, txt });
  const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
  if (!fs.existsSync(ADDON_SRC)) throw new Error('arquivo do plugin não encontrado (reinstale o Vertex)');
  prog(5, 'Procurando o Blender…'); await espera(500);
  const vs = instalador.versoes();
  if (!vs.length) throw new Error('Não achei o Blender neste PC. Abra o Blender uma vez e tente de novo.');
  prog(15, `Blender ${vs.join(', ')} encontrado`); await espera(500);
  for (let i = 0; i < vs.length; i++) {
    prog(15 + (70 * i) / vs.length, `Instalando o plugin no Blender ${vs[i]}…`);
    if (!teste) instalador.instalarEm(ADDON_SRC, vs[i]);
    await espera(350);
  }
  prog(88, 'Conferindo a instalação…'); await espera(400);
  const s = setupEstado();
  if (!s.ok) throw new Error(`Não consegui instalar no Blender ${s.faltam.join(', ')}. Feche o Blender e tente de novo.`);
  const blenderAberto = await instalador.blenderAberto();
  motor.log(`Plugin instalado no Blender ${vs.join(', ')} (primeira vez).`);
  prog(100, 'Pronto! Reiniciando o Vertex…');
  if (!teste) setTimeout(() => ACOES.reiniciar(), 2800);
  return { versoes: vs, blenderAberto };
}

// ---------------- atualizacao
const ABRIU_EM = Date.now();
// o admin pode pedir pra todo mundo reiniciar agora (ex.: logo depois de uma atualizacao): o servidor guarda um
// horario, e cada app que ve um horario mais novo do que o ultimo que aplicou reinicia sozinho.
async function conferirComandoAdmin() {
  try {
    const r = await fetch(`${require('./conta').servidorAtual(ATT.servidor)}/api/v1/app/comando`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return;
    const d = await r.json();
    if (!d.reiniciar_apos || d.reiniciar_apos === motor.cfg.reiniciar_aplicado) return;
    motor.cfg.reiniciar_aplicado = d.reiniciar_apos; motor.salvarCfg();
    if (process.env.C3D_DATA_DIR || process.env.RADEON_PRINTS) return;      // testes: nao reinicia de verdade
    motor.log('Reinício pedido pelo admin.');
    mini.popup('Vertex', 'Pediram pra reiniciar o app agora. Reiniciando em 15s… (seus dados ficam salvos)', 'aviso',
      { seg: 15, tag: 'cmdreiniciar', botoes: [['Reiniciar agora', 'reiniciar', [], true]] });
    setTimeout(() => ACOES.reiniciar(), 15000);
  } catch (_) { /* sem internet agora: tenta nos proximos 60s */ }
}

async function conferirAtualizacao(manual = false) {
  if (!atualizador || !atualizador.podeAtualizar()) return manual ? { msg: 'Esta cópia roda do código: atualize com git pull.' } : null;
  try {
    const v = await atualizador.verificar();
    if (!v.nova) return { msg: 'Você já está na versão mais nova.' };
    // acabou de abrir: mostra a tela de atualizacao com a barra, baixa e reabre sozinho
    const naTela = !manual && Date.now() - ABRIU_EM < 5 * 60000;
    if (naTela) { mostrar(); enviar('att', { de: (v.local || '').slice(0, 7), para: v.sha.slice(0, 7) }); }
    let r;
    try {
      r = await atualizador.atualizar(v.sha, naTela ? (p, txt) => enviar('attProg', { p, txt }) : undefined);
    } catch (e) {
      if (naTela) enviar('attProg', { p: 0, txt: `Não deu pra atualizar agora: ${e.message}`, erro: true });
      throw e;
    }
    if (naTela && !r.ok) enviar('attProg', { p: 0, txt: r.msg, erro: true });
    if (r.ok && naTela) {
      motor.log(`Atualizado para ${v.sha.slice(0, 7)}: reabrindo.`);
      setTimeout(() => ACOES.reiniciar(), 2200);
    } else if (r.ok && !manual) {
      motor.log(`Atualizado para ${v.sha.slice(0, 7)}: reiniciando em 15 s.`);
      mini.popup('Vertex atualizado', 'Versão nova instalada. O Vertex reinicia sozinho em 15 segundos (seus dados ficam salvos).', 'info',
        { seg: 15, tag: 'att', botoes: [['Reiniciar agora', 'reiniciar', [], true]] });
      setTimeout(() => ACOES.reiniciar(), 15000);
    } else if (r.ok) {
      mini.popup('Atualização do Vertex', 'Saiu uma versão nova e ela já foi baixada. Reinicie para usar: seus dados continuam iguais.', 'info',
        { seg: 0, tag: 'att', botoes: [['Reiniciar agora', 'reiniciar', [], true], ['Depois', null, [], false]] });
    } else if (r.instalador) {
      const sv = require('./conta').servidorAtual(ATT.servidor);
      mini.popup('Atualização do Vertex', `${r.msg} Baixe em ${sv}/baixar`, 'aviso',
        { seg: 0, tag: 'att', botoes: [['Baixar', 'abrirLink', [`${sv}/baixar`], true]] });
    }
    return r;
  } catch (e) {
    if (manual) throw e;
    return null;
  }
}

function antigoAberto() {
  return win.appAntigoAberto();
}

function iniciarLoops() {
  let blender = null;
  loops.push(setInterval(() => {
    const antigo = antigoAberto();
    motor.pausado = antigo || !social.conta.logado;
    try { motor.tick(); } catch (e) { motor.log('erro no timer:', e.message); }
    try { if (!motor.pausado) comp.tick(); } catch (e) { motor.log('erro no companheiro:', e.message); }
    blender = core.lerBlenderStatus(BLENDER_STATUS);
    const st = motor.estado();
    st.blender = blender;
    st.antigoAberto = antigo;
    st.semConta = !social.conta.logado;
    st.foco = placarFoco(st);
    st.tela = estadoTela();
    if (previaSolta) { previaSolta.estado(st); st.previaSolta = previaSolta.aberta; }
    ultimoEstado = st;
    enviar('estado', st);
    mini.enviarEstado(st);
    if (dms) { try { dms.tick(st); } catch (e) { motor.log('erro nas DMs:', e.message); } }
    if (dadosSujos) { dadosSujos = false; enviar('dados', motor.dados()); }
    if (tray) tray.setToolTip(`Vertex · ${st.estado === 'pausa' ? 'em pausa · ' : st.estado === 'ativo' ? `${st.verbo} · ` : ''}hoje ${core.fmtHm(st.hoje)}`);
    // pausa longa: lembra a cada 15 min
    if (st.estado === 'pausa' && st.pausaSeg >= 15 * 60 && st.pausaSeg % (15 * 60) === 0) {
      mini.popup(`Em pausa há ${core.fmtDur(st.pausaSeg)}`, 'O timer está parado. Bora voltar?', 'aviso',
        { seg: 30, tag: 'pausa', botoes: [['▶ Voltar', 'pausar', [], true], ['Mais um pouco', null, [], false]] });
    }
  }, 1000));
  loops.push(setInterval(() => {
    if (fs.existsSync(SINAL_MOSTRAR)) {
      try { fs.unlinkSync(SINAL_MOSTRAR); } catch (_) { /* ok */ }
      mostrar();
    }
    motor.lerEventos();
  }, 2000));
  loops.push(setInterval(() => motor.olharPasta(), 4000));
  loops.push(setInterval(() => { dadosSujos = true; }, 15000));     // tempos da fila andando
}

// ---------------- acoes que a interface pode pedir (tabela em acoes.js; aqui so o contexto mutavel)
const ctx = {
  get janela() { return janela; },
  get motor() { return motor; },
  get social() { return social; },
  get mini() { return mini; },
  get discord() { return discord; },
  get voz() { return voz; },
  get comp() { return comp; },
  get atualizador() { return atualizador; },
  tocando, DOCS, ATT,
  mostrar, abrirConversa, instalarAddon, setupInstalar, setupEstado, addonStatus,
  conferirAtualizacao, steamInfo, steamUsar, steamTirar,
  sair: () => { saindo = true; app.quit(); },
  setConversaAberta: (v) => { conversaAberta = v; },
};
const ACOES = criarAcoes(ctx);

// as janelinhas (overlay, pop-up, DMs, previa solta) so podem pedir estas acoes; o resto (conta, senha, ajustes,
// instalar addon...) so a janela principal. Uma janelinha comprometida nao vira a janela principal.
const ACOES_MINI = new Set(['docaTamanho', 'overlayTamanho', 'overlayVoltar', 'overlayModo', 'bannerFechou', 'overlaySoltou',
  'arrastarInicio', 'overlayMover', 'abrirPainel', 'overlayMenu', 'popupTamanho', 'popupClicou', 'abrirConversa', 'telaResponder',
  'desfazer', 'concluir', 'reiniciar', 'abrirLink', 'pausar', 'dmTamanho', 'dmMouse', 'dmAbrir', 'alternarChatTela', 'previaSolta']);
ipcMain.handle('acao', async (e, nome, ...args) => {
  const fn = typeof nome === 'string' && Object.hasOwn(ACOES, nome) ? ACOES[nome] : null;     // nada herdado (constructor...)
  if (!fn) throw new Error(`ação desconhecida: ${nome}`);
  const principal = janela && !janela.isDestroyed() && e.sender === janela.webContents;
  if (!principal && !ACOES_MINI.has(nome)) throw new Error(`ação não permitida aqui: ${nome}`);
  try {
    return { ok: true, valor: await fn(...args) };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
});

// ---------------- vida do app
// app instalado aberto com porta de depuracao: qualquer programa do PC controlaria o app (e a conta). Fecha.
if (app.isPackaged && process.argv.some((a) => /^--(remote-debugging-(port|pipe)|inspect(-brk)?)(=|$)/.test(a))) app.exit(0);

app.whenReady().then(() => {
  // nenhuma janela pede camera, microfone, localizacao, notificacao do Chromium etc. (a tela ao vivo usa a particao dela).
  // Unica excecao: a previa dos monitores (so video da tela, pedido pelas paginas do proprio app).
  const doApp = (url) => /^file:/i.test(String(url || ''));
  const PERM_OK = ['clipboard-sanitized-write'];
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, det) => {
    const soVideo = perm === 'media' && Array.isArray(det && det.mediaTypes) && det.mediaTypes.length > 0
      && det.mediaTypes.every((t) => t === 'video');
    cb((soVideo || PERM_OK.includes(perm)) && doApp(wc && wc.getURL()));
  });
  // id do PC em todo pedido ao servidor (ban pra sempre pega o computador, nao so a conta)
  require('./dispositivo').idDoPc().then((id) => { require('./conta').Api.dispositivo = id; }).catch(() => {});
  session.defaultSession.setPermissionCheckHandler((wc, perm, origem) =>
    (perm === 'media' || PERM_OK.includes(perm)) && doApp(origem || (wc && wc.getURL())));
  // teste da tela ao vivo: transmite e assiste no mesmo processo (sem servidor, sem login) e fecha sozinho
  if (process.env.RADEON_TELA_TESTE) { require('./tela_teste').rodar(pastaDados(), ICONE); return; }
  const pasta = pastaDados();
  seguranca = new Seguranca({ log: (m) => motor && motor.log(m) });
  motor = new Motor(pasta, {
    janela: () => win.janelaEmFoco(),
    ocio: () => powerMonitor.getSystemIdleTime(),
    seguranca: (agora, idle) => seguranca.checar(agora, idle),
  });
  motor.log(`Vertex (Electron) iniciado · dados em ${pasta}`);
  if (!win.disponivel()) motor.log('⚠ não consegui ler a janela em foco (koffi) — o timer não vai contar.');
  criarVozEComp(pasta);
  social = criarSocial({ motor, pasta, enviar, notificar, ocio: () => powerMonitor.getSystemIdleTime(),
    janelaEmFoco: () => win.janelaEmFoco(), abrirLink: (u) => { if (/^https?:\/\//i.test(String(u))) shell.openExternal(u); }, popup: (...a) => mini.popup(...a),
    ao: { subiu: (s) => comp.aoSubir(s), entrou: (perfil) => { comp.definirDono(perfil); comp.boasVindas(); } } });
  Object.assign(ACOES, social.acoes);
  tela = criarTela({
    api: () => social.conta.api(), logado: () => social.conta.logado, servidor: () => social.conta.servidor,
    podeTransmitir: () => social.podeTransmitir(),
    modoPedidos: () => motor.cfg.tela_pedidos || 'perguntar', perguntar: (de) => perguntarTela(de),
    eu: () => social.info().usuario,
    // chat da tela ao vivo: cada mensagem vira notificacao (clique abre o chat / a janela da live)
    // no cartao lateral das DMs, com a etiqueta RADEON (sem ele, cai na notificacao normal)
    // com a foto de quem mandou; clicar no cartao abre o perfil dessa pessoa
    avisarChat: async (titulo, texto, abrir, nome, usuario) => {
      if (segPlano && segPlano.dormindo) return;
      const foto = usuario ? await fotoDe(usuario) : '';
      if (dms) { try { dms.avisarRadeon(nome || titulo, texto, 'CHAT AO VIVO', { usuario, foto }); return; } catch (_) { /* cai na notificacao */ } }
      notificar(titulo, texto, 'info', { seg: 10, tag: 'tela-chat', sempre: true, aoClicar: usuario ? () => abrirPerfilDe(usuario) : abrir });
    },
    amigos: () => social.listaAmigos(), cfg: () => motor.cfg, setCfg: (k, v) => motor.setCfg(k, v),
    log: (...m) => motor.log(...m), icone: ICONE,
    avisar: (titulo, texto) => notificar(titulo, texto, 'info', { seg: 8, tag: 'tela', sempre: true }),
  });
  Object.assign(ACOES, tela.acoes);
  ACOES.alternarTela = () => alternarTela();
  ACOES.abrirChatTela = () => tela.abrirChat();
  ACOES.alternarChatTela = () => tela.alternarChat();
  // previa da live numa janelinha propria (fica com o Vertex minimizado; arrasta e redimensiona)
  previaSolta = criarPreviaSolta({ motor, icone: ICONE, aoMudar: () => { if (ultimoEstado) enviar('estado', { ...ultimoEstado, previaSolta: previaSolta.aberta }); } });
  ACOES.cotacoes = (forcar) => cotacoes(!!forcar);
  ACOES.previaSolta = (on) => (on ? previaSolta.abrir() : previaSolta.fechar());
  // ping ate o servidor do RADEON (rodape): 1 amostra, ms ou null se nao respondeu
  ACOES.ping = async () => {
    const s = social && social.info().servidor;
    if (!/^https?:\/\//i.test(String(s || ''))) return null;
    const t0 = performance.now();
    try {
      const r = await fetch(`${s}/api/v1/tela/ping`, { cache: 'no-store', signal: AbortSignal.timeout(4000), headers: { 'User-Agent': 'RADEON-App/2.0' } });
      await r.arrayBuffer();
      return r.ok ? Math.round(performance.now() - t0) : null;
    } catch (_) { return null; }
  };
  ACOES.telaResponder = (id, sim) => { const f = pedidosTela.get(id); if (f) f(sim === true); return true; };       // botao do topo (true/false; outra coisa = inverte)
  // abre com o Windows escondido e so acorda (mostra a janela e fala) quando abrir Blender, ZBrush ou Substance Painter
  segPlano = criarSegundoPlano({ app, ligado: () => motor.cfg.iniciar_com_windows !== false,
    janelaEmFoco: () => win.janelaEmFoco(),
    log: (...m) => { motor.log(...m); if (process.env.RADEON_SEGUNDO_PLANO_TESTE) console.log('[segundo plano]', ...m); },
    aoAcordar: (motivo) => {
      if (janela && !janela.isDestroyed() && !janela.isVisible()) janela.showInactive();
      if (mini && motor.cfg.overlay_visivel !== false) mini.mostrarOverlay(true);
      if (!/bandeja/.test(motivo)) setTimeout(() => comp.boasVindas(), 1500);
    } });
  if ((!process.env.C3D_DATA_DIR && !process.env.RADEON_PRINTS) || process.env.RADEON_SEGUNDO_PLANO_TESTE) segPlano.iniciar();
  else segPlano.parar();
  const setCfgBase = ACOES.setCfg;
  const temaJanelas = criarTemaJanelas(() => motor.cfg.tema_cor);   // a cor de destaque vale tambem nas janelinhas
  ACOES.setCfg = (k, v) => {
    const r = setCfgBase(k, v);
    if (k === 'iniciar_com_windows') segPlano.aplicarLogin();
    if (k === 'tema_cor') temaJanelas.atualizar();
    if (['tema_modo', 'fundo_noite', 'fundo_dia'].includes(k)) pintarTopoJanela();
    return r;
  };
  criarJanela();
  mini = criarMini({ motor, menuItens, dormindo: () => segPlano.dormindo });
  // enquanto dorme, nada de pop-up nem voz
  const popupBase = mini.popup;
  mini.popup = (...a) => (segPlano.dormindo ? undefined : popupBase(...a));
  const dizerBase = comp.dizer.bind(comp);
  comp.dizer = (...a) => (segPlano.dormindo ? undefined : dizerBase(...a));
  Object.assign(ACOES, mini.acoes);
  dms = criarDms({ motor, janelinha, mudarBounds, overlay: () => mini.overlay, log: (m) => motor.log(m), abrirPerfil: abrirPerfilDe });
  Object.assign(ACOES, dms.acoes);
  ligarMotor();
  criarBandeja();
  globalShortcut.register('Control+Alt+Shift+P', () => motor.alternarPausa());
  setTimeout(conferirComandoAdmin, 8000);
  loops.push(setInterval(conferirComandoAdmin, 60000));
  if (!globalShortcut.register(ATALHO, () => motor.concluirAtual('atalho'))) motor.log(`⚠ o atalho ${ATALHO} já está em uso por outro programa.`);
  iniciarLoops();
  social.iniciar();
  registrarApp();
  iniciarDiscord();
  atualizador = app.isPackaged ? criarAtualizador({ pastaApp: app.getAppPath(), pastaAddon: PASTA_ADDON, servidor: () => require('./conta').servidorAtual(ATT.servidor), log: (m) => motor.log(m) }) : null;
  setTimeout(conferirAddon, 2500);
  setTimeout(() => steamEnviar().catch(() => {}), 15000);
  setTimeout(conferirElo, 4000);
  setInterval(() => steamEnviar().catch(() => {}), 5 * 60 * 1000);     // ranking da Steam acompanha (Blender aberto conta ao vivo)
  // toda vez que abre, ja confere e baixa sozinho; se o servidor estiver acordando (Render), tenta de novo
  const tentarAtt = async (n = 0) => { if ((await conferirAtualizacao(false)) === null && n < 4) setTimeout(() => tentarAtt(n + 1), 20000); };
  // primeiro descobre qual servidor oficial esta de pe (se um cair, o app usa o outro)
  require('./conta').escolherOficial().catch(() => {}).finally(() => setTimeout(() => tentarAtt(), 500));
  loops.push(setInterval(() => { require('./conta').escolherOficial().catch(() => {}); }, 15 * 60000));
  loops.push(setInterval(() => conferirAtualizacao(false), Math.max(5, Math.min(10, Number(ATT.verificar_a_cada_min) || 10)) * 60000));
  // o admin pode escolher o tempo de ocio de cada pessoa (vem no /eu); sem isso vale o fixo do sistema
  const aplicarOcio = (p) => {
    const sem = !!p && Number(p.ocio_seg) === -1;      // o admin tirou o ocio do dono: parado continua contando
    if (motor.semOcio !== sem) { motor.semOcio = sem; motor.log(sem ? 'tempo de ócio: desligado' : 'tempo de ócio: ligado'); }
    const s = p && Number(p.ocio_seg) >= 15 ? Number(p.ocio_seg) : core.CFG_FIXA.ocio_seg;
    if (motor.cfg.ocio_seg !== s) { motor.cfg.ocio_seg = s; motor.log(`tempo de ócio: ${s}s`); }
  };
  loops.push(setInterval(() => { if (social.conta.logado) social.conta.api().eu().then(aplicarOcio).catch(() => {}); }, 10 * 60000));
  if (social.conta.logado) {
    social.conta.api().eu().then((p) => { aplicarOcio(p); comp.definirDono(p); }).catch(() => comp.definirDono({}))
      .finally(() => setTimeout(() => { if (!segPlano.dormindo) comp.boasVindas(); }, 2500));
  }
  janela.setOpacity(Math.max(60, Math.min(100, Number(motor.cfg.janela_opacidade) || 100)) / 100);
  powerMonitor.on('suspend', () => motor.fechar());
  if (process.env.RADEON_PRINTS) tirarPrints(process.env.RADEON_PRINTS);
});

// teste: RADEON_PRINTS=pasta -> abre cada aba, salva um PNG e fecha (sem mexer em nada)
async function tirarPrints(pasta) {
  const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
  fs.mkdirSync(pasta, { recursive: true });
  await espera(3500);
  const abas = (process.env.RADEON_ABAS || 'foco,fila,hoje,hist,ajustes,rank').split(process.env.RADEON_SEP || ',');
  for (const aba of abas) {
    // "=codigo" roda JS na interface (ex.: =R.abrirPerfil('mika')) em vez de trocar de aba
    await janela.webContents.executeJavaScript(aba.startsWith('=') ? aba.slice(1) : `R.irPara(${JSON.stringify(aba)})`);
    await espera(aba.startsWith('=') ? 2500 : 1600);
    const img = await janela.webContents.capturePage();
    fs.writeFileSync(path.join(pasta, `${aba.startsWith('=') ? 'js' + abas.indexOf(aba) : aba}.png`), img.toPNG());
  }
  if (process.env.RADEON_MINI) {
    mini.popup('Foi a entrega de “Ana – dragão”?', 'Render terminou (dragao_v3.blend)', 'pergunta', { seg: 60,
      botoes: [['✔ Concluir', null, [], true], ['Agora não', null, [], false]] });
    mini.popup('E aí! Bora terminar esse dragão hoje?', '', 'voz', { seg: 60, botoes: [['Conversar', null, [], false]] });
    mini.banner('✔ Add-on do Blender conectado · dragao_v3.blend', [], 30);
    await espera(1800);
    fs.writeFileSync(path.join(pasta, 'overlay.png'), (await mini.overlay.webContents.capturePage()).toPNG());
    fs.writeFileSync(path.join(pasta, 'popups.png'), (await mini.popups.webContents.capturePage()).toPNG());
    await janela.webContents.executeJavaScript('R.abrirConversa()');
    await espera(1500);
    fs.writeFileSync(path.join(pasta, 'conversa.png'), (await janela.webContents.capturePage()).toPNG());
  }
  if (process.env.RADEON_ILHA) {            // teste: ilha no canto -> aviso de foco -> volta pro canto
    const ov = mini.overlay.webContents;
    mini.enviarEstado({ ...(ultimoEstado || {}), estado: 'ativo', verbo: 'modelando', app: 'Blender', foco: 92 });
    await espera(1200);
    fs.writeFileSync(path.join(pasta, 'ilha_canto.png'), (await ov.capturePage()).toPNG());
    mini.focoBom({ pct: 92, min: 18 });
    await espera(1500);
    fs.writeFileSync(path.join(pasta, 'ilha_foco.png'), (await ov.capturePage()).toPNG());
    await espera(9000);
    fs.writeFileSync(path.join(pasta, 'ilha_volta.png'), (await ov.capturePage()).toPNG());
  }
  if (process.env.RADEON_FESTA) {
    await janela.webContents.executeJavaScript(`R.festa('entregue','ENTREGUE','Ana – dragão\\n2h10 de trabalho')`);
    await espera(700);
    fs.writeFileSync(path.join(pasta, 'festa.png'), (await janela.webContents.capturePage()).toPNG());
  }
  if (process.env.RADEON_DMS) {             // teste: foto da janelinha de DMs (ex.: depois de =R.acao('dmTestar'))
    await espera(Number(process.env.RADEON_DMS) || 1500);
    const w = dms && dms.janela;
    if (w && !w.isDestroyed()) fs.writeFileSync(path.join(pasta, 'dms.png'), (await w.webContents.capturePage()).toPNG());
    else console.log('[dms] janela nao existe');
  }
  saindo = true;
  app.quit();
}

app.on('second-instance', mostrar);
app.on('before-quit', (e) => {
  saindo = true;
  if (segPlano) segPlano.parar();
  if (social && !social._parou) {      // avisa o servidor e o Discord antes de fechar (no max 2,5 s)
    e.preventDefault();
    social._parou = true;
    Promise.race([Promise.all([tela ? tela.parar() : null, social.parar(), discord ? discord.parar() : null]), new Promise((ok) => setTimeout(ok, 2500))])
      .finally(() => app.quit());
  }
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  loops.forEach(clearInterval);
  if (mini) mini.fechar();
  if (dms) dms.fechar();
  if (voz) voz.calar();
  if (motor) motor.fechar();
});
app.on('window-all-closed', () => app.quit());
