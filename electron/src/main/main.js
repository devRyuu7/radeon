// RADEON (Electron) — processo principal: janela, bandeja, atalho global, loops do motor e ponte com a interface.
'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, powerMonitor, Notification, shell, dialog,
  nativeImage, clipboard } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const win = require('./win');
const core = require('./core');
const { Motor } = require('./motor');
const { criarSocial } = require('./social');
const { criarMini } = require('./mini');
const { Presenca } = require('./discord');
const { Voz } = require('./voz');
const { Companheiro } = require('./companheiro');
const instalador = require('./instalador');
const { criarAtualizador } = require('./atualizador');
const steam = require('./steam');
const competitivo = require('./competitivo');

const RAIZ = path.join(__dirname, '..', '..');
const ICONE = path.join(RAIZ, 'assets', 'radeon.ico');
const ATALHO = 'Control+Alt+Shift+C';
const PASTA_EVENTOS_BASE = path.dirname(core.defaultEventsDir());
const SINAL_MOSTRAR = path.join(PASTA_EVENTOS_BASE, 'mostrar.sinal');
const BLENDER_STATUS = path.join(PASTA_EVENTOS_BASE, 'blender_status.json');
const APP_INFO = path.join(PASTA_EVENTOS_BASE, 'radeon_app.json');
const PASTA_ADDON = app.isPackaged ? path.join(process.resourcesPath, 'addon') : path.join(RAIZ, '..');
const ADDON_SRC = path.join(PASTA_ADDON, 'comissoes_addon.py');
const DOCS = app.isPackaged ? path.join(process.resourcesPath, 'docs') : path.join(RAIZ, '..');
function cfgAtualizacao() {
  for (const p of [path.join(RAIZ, 'atualizacao.json'), path.join(RAIZ, '..', 'atualizacao.json')]) {
    try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch (_) { /* proximo */ }
  }
  return { servidor: 'https://radeon-ranking.onrender.com', discord_app_id: '1579534725070987444', verificar_a_cada_min: 30 };
}
const ATT = cfgAtualizacao();

app.setAppUserModelId('RADEON.App');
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
let mini = null;
let discord = null;
let voz = null;
let comp = null;
let atualizador = null;
let ultimoEstado = null;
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
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}

function criarJanela() {
  const pos = motor.cfg.janela_pos;
  janela = new BrowserWindow({
    width: 1120, height: 820, minWidth: 940, minHeight: 700,
    x: pos ? pos[0] : undefined, y: pos ? pos[1] : undefined,
    backgroundColor: '#0c0c0e', show: false, icon: ICONE, title: 'RADEON',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0c0c0e', symbolColor: '#8c8c92', height: 38 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false,
      sandbox: true, backgroundThrottling: false },
  });
  janela.removeMenu();
  janela.loadFile(path.join(RAIZ, 'src', 'renderer', 'index.html'));
  janela.once('ready-to-show', () => { if (!process.argv.includes('--escondido')) janela.show(); });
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

/** Menu do overlay e da bandeja (o mesmo do app antigo). */
function menuItens() {
  const vis = motor.cfg.overlay_visivel !== false;
  return [
    { label: 'Abrir painel', click: mostrar },
    { label: `Concluir atual  (${ATALHO.replace(/Control/, 'Ctrl')})`, click: () => motor.concluirAtual('overlay') },
    { label: motor.pausa ? '▶ Voltar da pausa' : '⏸ Pausar o timer', click: () => motor.alternarPausa() },
    { label: '🏆 Ranking', click: () => { mostrar(); enviar('irPara', 'rank'); } },
    { label: '◉ Conversar com o RADEON', click: abrirConversa },
    { label: 'Instalar add-on no Blender', click: () => instalarAddon().catch((e) => mini.banner(`Erro: ${e.message}`, [], 10)) },
    { label: vis ? 'Esconder overlay' : 'Mostrar overlay', click: () => mini.acoes.setOverlay(!vis) },
    { type: 'separator' },
    { label: 'Sair do RADEON', click: () => { saindo = true; app.quit(); } },
  ];
}
function criarBandeja() {
  tray = new Tray(nativeImage.createFromPath(ICONE));
  tray.setToolTip('RADEON');
  const atualizar = () => tray.setContextMenu(Menu.buildFromTemplate(menuItens()));
  atualizar();
  tray.on('right-click', atualizar);
  tray.on('click', mostrar);
}

/** Aviso no canto da tela (pop-up do RADEON). Com o painel em foco, o aviso ja aparece la dentro. */
function notificar(titulo, corpo = '', tipo = 'info', opts = {}) {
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
  });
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
/** Rele a Steam e manda os minutos pro perfil quando mudarem (ou sempre, com forcar). */
async function steamEnviar(forcar = false) {
  const sb = motor.cfg.steam_blender;
  if (!sb) return;
  const c = steam.blenderNaSteam().contas.find((x) => x.id === sb.conta);
  const mudou = c && c.minutos !== sb.minutos;
  if (c) { sb.minutos = c.minutos; sb.nome = c.nome; sb.lido = core.nowIso(); }
  if (mudou) motor.salvarCfg();
  if (!(mudou || forcar) || !social || !social.conta.logado) return;
  await social.conta.api().atualizar(sb.mostrar ? { blender_steam_min: sb.minutos, steam_conta: String(sb.conta) } : { blender_steam_min: null });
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
  if (!fs.existsSync(ADDON_SRC)) throw new Error('arquivo do plugin não encontrado (reinstale o RADEON)');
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
  prog(100, 'Pronto! Reiniciando o RADEON…');
  if (!teste) setTimeout(() => ACOES.reiniciar(), 2800);
  return { versoes: vs, blenderAberto };
}

// ---------------- atualizacao
const ABRIU_EM = Date.now();
// o admin pode pedir pra todo mundo reiniciar agora (ex.: logo depois de uma atualizacao): o servidor guarda um
// horario, e cada app que ve um horario mais novo do que o ultimo que aplicou reinicia sozinho.
async function conferirComandoAdmin() {
  try {
    const r = await fetch(`${ATT.servidor}/api/v1/app/comando`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return;
    const d = await r.json();
    if (!d.reiniciar_apos || d.reiniciar_apos === motor.cfg.reiniciar_aplicado) return;
    motor.cfg.reiniciar_aplicado = d.reiniciar_apos; motor.salvarCfg();
    if (process.env.C3D_DATA_DIR || process.env.RADEON_PRINTS) return;      // testes: nao reinicia de verdade
    motor.log('Reinício pedido pelo admin.');
    mini.popup('RADEON', 'Pediram pra reiniciar o app agora. Reiniciando em 15s… (seus dados ficam salvos)', 'aviso',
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
      mini.popup('RADEON atualizado', 'Versão nova instalada. O RADEON reinicia sozinho em 15 segundos (seus dados ficam salvos).', 'info',
        { seg: 15, tag: 'att', botoes: [['Reiniciar agora', 'reiniciar', [], true]] });
      setTimeout(() => ACOES.reiniciar(), 15000);
    } else if (r.ok) {
      mini.popup('Atualização do RADEON', 'Saiu uma versão nova e ela já foi baixada. Reinicie para usar: seus dados continuam iguais.', 'info',
        { seg: 0, tag: 'att', botoes: [['Reiniciar agora', 'reiniciar', [], true], ['Depois', null, [], false]] });
    } else if (r.instalador) {
      mini.popup('Atualização do RADEON', `${r.msg} Baixe em ${ATT.servidor}/baixar`, 'aviso',
        { seg: 0, tag: 'att', botoes: [['Baixar', 'abrirLink', [`${ATT.servidor}/baixar`], true]] });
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
    ultimoEstado = st;
    enviar('estado', st);
    mini.enviarEstado(st);
    if (dadosSujos) { dadosSujos = false; enviar('dados', motor.dados()); }
    if (tray) tray.setToolTip(`RADEON · ${st.estado === 'pausa' ? 'em pausa · ' : st.estado === 'ativo' ? `${st.verbo} · ` : ''}hoje ${core.fmtHm(st.hoje)}`);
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

// ---------------- acoes que a interface pode pedir
const ACOES = {
  // janela / sistema
  abrirPainel: () => mostrar(),
  abrirConversa: () => abrirConversa(),
  reiniciar: () => { app.relaunch(); saindo = true; app.quit(); },
  copiar: (t) => { clipboard.writeText(String(t || '')); return true; },
  abrirDoc: (nome) => { if (['LEIA-ME.md', 'N8N.md'].includes(nome)) return shell.openPath(path.join(DOCS, nome)); return ''; },
  testarPopup: () => { mini.popup('Pop-up do RADEON funcionando', 'É assim que os avisos aparecem no canto da tela.', 'info', { seg: 8 }); return true; },
  escolherImagem: async () => {
    const r = await dialog.showOpenDialog(janela, { properties: ['openFile'], filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'bmp', 'avif', 'svg', 'ico', 'apng'] }, { name: 'Todos os arquivos', extensions: ['*'] }] });
    if (r.canceled) return '';
    const dest = path.join(motor.pasta, `fundo${path.extname(r.filePaths[0]).toLowerCase()}`);
    for (const f of fs.readdirSync(motor.pasta)) if (/^fundo\.\w+$/.test(f)) { try { fs.unlinkSync(path.join(motor.pasta, f)); } catch (_) { /* ok */ } }
    fs.copyFileSync(r.filePaths[0], dest);
    motor.setCfg('fundo_imagem', dest);
    return dest;
  },
  imagemFundo: () => {
    const p = motor.cfg.fundo_imagem;
    if (!p || !fs.existsSync(p)) return '';
    const ext = path.extname(p).slice(1).toLowerCase();
    const mime = { jpg: 'jpeg', jfif: 'jpeg', svg: 'svg+xml', ico: 'x-icon', apng: 'apng' }[ext] || ext;
    return `data:image/${mime};base64,${fs.readFileSync(p).toString('base64')}`;
  },
  setOpacidade: (v) => { v = Math.max(60, Math.min(100, Number(v) || 100)); motor.setCfg('janela_opacidade', v); janela.setOpacity(v / 100); return v; },
  // n8n e Discord
  salvarN8n: (url) => {
    url = String(url || '').trim();
    if (url && !core.validN8n(url)) throw new Error('Isso não parece a URL de um Webhook do n8n (http:// ou https://).');
    motor.cfg.n8n_url = url;
    if (url && !motor.cfg.n8n_segredo) motor.cfg.n8n_segredo = `rdn_${crypto.randomBytes(18).toString('base64url')}`;
    motor.salvarCfg();
    return { url, temSegredo: !!motor.cfg.n8n_segredo };
  },
  copiarSegredoN8n: () => {
    if (!motor.cfg.n8n_segredo) throw new Error('o segredo é criado quando você salva a URL');
    clipboard.writeText(motor.cfg.n8n_segredo);
    return 'segredo copiado (cabeçalho X-RADEON-Segredo)';
  },
  resumoDiscord: () => {
    const url = motor.cfg.webhook_url;
    if (!core.validWebhook(url)) throw new Error('Configure o webhook do Discord em AJUSTES.');
    const m = motor.metas;
    const s = core.resumoHistorico(motor.store, motor.cfg.taxas_brl);
    return core.sendWebhook(url, '📊 Resumo — RADEON', [['Hoje', `${core.fmtHm(motor.store.dia().total)} / meta ${core.fmtHm(m.meta)}`],
      ['Sequência', `${motor.streak} dias`], ['Na fila', String(motor.store.fila().length)], ['Atual', core.labelOf(motor.store.atual(), 60)],
      ['Entregues', String(s.qtd)], ['R$/hora médio', s.rph ? core.fmtMoney(s.rph) : '—']]);
  },
  discordInfo: () => {
    const cid = String(motor.cfg.discord_app_id || ATT.discord_app_id || '');
    if (!/^\d+$/.test(cid)) return { txt: 'falta o Application ID do app RADEON no Discord', cor: 'laranja' };
    if (!motor.cfg.discord_presence) return { txt: 'desligado', cor: '' };
    if (!discord) return { txt: 'ligando…', cor: '' };
    const i = discord.info();
    return ({ conectado: { txt: `conectado${i.usuario ? ` como ${i.usuario}` : ''} · aparece no seu perfil`, cor: 'verde' },
      sem_discord: { txt: 'Discord fechado: liga sozinho quando você abrir', cor: '' },
      erro: { txt: i.erro, cor: 'acc' } })[i.estado] || { txt: 'conectando…', cor: '' };
  },
  // voz e conversa
  vozInfo: () => voz.info(),
  buscarVozes: (busca, idioma, pagina) => require('./voz').buscarVozesFish(busca, idioma, pagina),
  usarVoz: (v) => { voz.usarVoz(v); voz.calar(); return voz.info(); },
  setVoz: (k, v) => {
    if (!['ligada', 'genero_voz', 'voz_id', 'frequencia', 'ia_ligada', 'fish_modelo'].includes(k)) throw new Error('ajuste desconhecido');
    voz.cfg[k] = v; voz.salvar();
    if (k === 'ligada' && !v) voz.calar();
    return voz.info();
  },
  salvarChaveIa: (k) => {
    k = String(k || '').trim();
    if (k && !/^(sk-ant-|vck_)/.test(k)) throw new Error('isso não parece uma chave do Claude (sk-ant-…) nem do Vercel AI Gateway (vck_…)');
    voz.cfg.ia_key = k; voz.cfg.ia_ligada = !!k; voz.salvar();
    return voz.info();
  },
  testarVoz: () => { voz.calar(); const n = comp.nome; voz.falar(`Oi${n ? `, ${n}` : ''}! Essa é a minha voz. Bora trabalhar?`, true); return true; },
  calar: () => { voz.calar(); return true; },
  vozAcabou: (gen) => { const fn = tocando.get(gen); if (fn) fn(); return true; },
  conversaAberta: (v) => { conversaAberta = !!v; return true; },
  conversaHistorico: () => comp.historico(),
  conversar: (texto) => comp.responder(texto),
  // add-on
  instalarAddon: () => instalarAddon(),
  setupInstalar: () => setupInstalar(),
  setupConferir: () => setupEstado(),
  removerAddon: () => instalador.remover(),
  addonStatus: () => addonStatus(),
  // overlay e atualizacao
  verificarAtualizacao: () => conferirAtualizacao(true),
  forcarReinicioTodos: () => social.forcarReinicioTodos(),
  trocarSenhaAdmin: (usuario, senha) => social.trocarSenhaAdmin(usuario, senha),
  versaoApp: () => ({ versao: app.getVersion(), sha: atualizador ? atualizador.versaoLocal() : '', empacotado: app.isPackaged }),
  // tela ao vivo
  abrirMinhaSala: () => social.abrirMinhaSala(false),
  adicionarRapido: (t) => motor.adicionarRapido(t),
  steamInfo: () => steamInfo(),
  competitivo: () => ({ ...competitivo.calcular(motor.store), elos: competitivo.ELOS, rr_div: competitivo.RR_DIV, rr_topo: competitivo.RR_TOPO }),
  steamUsar: (conta, mostrar) => steamUsar(conta, mostrar),
  steamTirar: () => steamTirar(),
  previaRapida: (t) => { try { return core.parseQuick(t); } catch (e) { return { erro: e.message }; } },
  adicionar: (campos) => motor.adicionar(normalizar(campos)),
  // comissao que ja foi feita antes do RADEON: entra direto no historico (e no ranking daquele mes)
  adicionarPassada: (campos) => {
    const c = normalizar(campos);
    const dia = core.fromIso(String(c.concluido || '').slice(0, 10)) || core.fromIso(core.parseDate(String(c.concluido || '')) || '');
    if (!dia) throw new Error('Data de entrega inválida.');
    if (dia > core.today()) throw new Error('A data de entrega não pode ser no futuro.');
    if (!String(c.cliente || '').trim() && !String(c.descricao || '').trim()) throw new Error('Coloque o cliente ou o que foi feito.');
    const horas = Math.max(0, Number(c.horas) || 0);
    delete c.horas;
    const nova = motor.adicionar({ ...c, status: 'feito', concluido: `${core.isoDate(dia)}T12:00:00`, origem: 'anterior',
      segundos: Math.round(horas * 3600) }, 'comissão anterior');
    if (social) setTimeout(() => social.enviarStats(), 1500);
    return nova;
  },
  editar: (cid, campos) => motor.editar(cid, normalizar(campos)),
  remover: (cid) => motor.remover(cid),
  reordenar: (ids) => motor.reordenar(ids),
  mover: (cid, d) => motor.mover(cid, d),
  trabalharEm: (cid) => motor.trabalharEm(cid),
  pular: () => motor.pular(),
  pausar: () => motor.alternarPausa(),
  concluir: (cid, origem) => !!motor.concluir(cid, origem || 'manual'),
  concluirAtual: () => !!motor.concluirAtual('manual'),
  desfazer: () => motor.desfazer(),
  reabrir: (cid) => motor.reabrir(cid),
  setCfg: (k, v) => { if (k in core.DEFAULT_CFG) motor.setCfg(k, v); return motor.cfg; },
  dados: () => motor.dados(),
  escolherPasta: async () => {
    const r = await dialog.showOpenDialog(janela, { properties: ['openDirectory'] });
    return r.canceled ? '' : r.filePaths[0];
  },
  abrirPasta: (p) => shell.openPath(p || motor.pasta),
  abrirLink: (u) => { if (/^https?:\/\//.test(u)) shell.openExternal(u); },
  testarWebhook: () => core.validWebhook(motor.cfg.webhook_url)
    ? core.sendWebhook(motor.cfg.webhook_url, '🔔 Teste do RADEON', [['Status', 'funcionando']]) : 'webhook inválido',
  testarN8n: () => core.validN8n(motor.cfg.n8n_url)
    ? core.sendN8n(motor.cfg.n8n_url, 'teste', { msg: 'teste do RADEON' }, motor.cfg.n8n_segredo) : 'URL inválida',
  sair: () => { saindo = true; app.quit(); },
};

function normalizar(c) {
  const out = { ...c };
  if ('valor' in out) out.valor = typeof out.valor === 'number' ? out.valor : core.parseMoney(String(out.valor));
  if ('horas_est' in out) out.horas_est = typeof out.horas_est === 'number' ? out.horas_est : core.parseHours(String(out.horas_est));
  if ('prazo' in out && out.prazo && !core.fromIso(out.prazo)) out.prazo = core.parseDate(out.prazo);
  if ('segundos' in out) out.segundos = Math.max(0, Number(out.segundos) || 0);
  if (!out.apelido && out.descricao) out.apelido = core.norm(String(out.descricao).split(/\s+/)[0]).replace(/[^a-z0-9]/g, '');
  return out;
}

ipcMain.handle('acao', async (_e, nome, ...args) => {
  const fn = ACOES[nome];
  if (!fn) throw new Error(`ação desconhecida: ${nome}`);
  try {
    return { ok: true, valor: await fn(...args) };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
});

// ---------------- vida do app
app.whenReady().then(() => {
  const pasta = pastaDados();
  motor = new Motor(pasta, {
    janela: () => win.janelaEmFoco(),
    ocio: () => powerMonitor.getSystemIdleTime(),
  });
  motor.log(`RADEON 2 (Electron) iniciado · dados em ${pasta}`);
  if (!win.disponivel()) motor.log('⚠ não consegui ler a janela em foco (koffi) — o timer não vai contar.');
  criarVozEComp(pasta);
  social = criarSocial({ motor, pasta, enviar, notificar, ocio: () => powerMonitor.getSystemIdleTime(),
    janelaEmFoco: () => win.janelaEmFoco(), abrirLink: (u) => shell.openExternal(u), popup: (...a) => mini.popup(...a),
    ao: { subiu: (s) => comp.aoSubir(s), entrou: (perfil) => { comp.definirDono(perfil); comp.boasVindas(); } } });
  Object.assign(ACOES, social.acoes);
  criarJanela();
  mini = criarMini({ motor, menuItens });
  Object.assign(ACOES, mini.acoes);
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
  atualizador = app.isPackaged ? criarAtualizador({ pastaApp: app.getAppPath(), pastaAddon: PASTA_ADDON, servidor: () => ATT.servidor, log: (m) => motor.log(m) }) : null;
  setTimeout(conferirAddon, 2500);
  setTimeout(() => steamEnviar().catch(() => {}), 15000);
  setTimeout(conferirElo, 4000);
  setInterval(() => steamEnviar().catch(() => {}), 30 * 60 * 1000);
  // toda vez que abre, ja confere e baixa sozinho; se o servidor estiver acordando (Render), tenta de novo
  const tentarAtt = async (n = 0) => { if ((await conferirAtualizacao(false)) === null && n < 4) setTimeout(() => tentarAtt(n + 1), 20000); };
  setTimeout(() => tentarAtt(), 1500);
  loops.push(setInterval(() => conferirAtualizacao(false), Math.max(5, Math.min(10, Number(ATT.verificar_a_cada_min) || 10)) * 60000));
  if (social.conta.logado) {
    social.conta.api().eu().then((p) => comp.definirDono(p)).catch(() => comp.definirDono({}))
      .finally(() => setTimeout(() => comp.boasVindas(), 2500));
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
  saindo = true;
  app.quit();
}

app.on('second-instance', mostrar);
app.on('before-quit', (e) => {
  saindo = true;
  if (social && !social._parou) {      // avisa o servidor e o Discord antes de fechar (no max 2,5 s)
    e.preventDefault();
    social._parou = true;
    Promise.race([Promise.all([social.parar(), discord ? discord.parar() : null]), new Promise((ok) => setTimeout(ok, 2500))])
      .finally(() => app.quit());
  }
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  loops.forEach(clearInterval);
  if (mini) mini.fechar();
  if (voz) voz.calar();
  if (motor) motor.fechar();
});
app.on('window-all-closed', () => app.quit());
