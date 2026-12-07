// RADEON (Electron) — processo principal: janela, bandeja, atalho global, loops do motor e ponte com a interface.
'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, globalShortcut, powerMonitor, Notification, shell, dialog,
  nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const win = require('./win');
const core = require('./core');
const { Motor } = require('./motor');
const { criarSocial } = require('./social');

const RAIZ = path.join(__dirname, '..', '..');
const ICONE = path.join(RAIZ, 'assets', 'radeon.ico');
const ATALHO = 'Control+Alt+Shift+C';
const PASTA_EVENTOS_BASE = path.dirname(core.defaultEventsDir());
const SINAL_MOSTRAR = path.join(PASTA_EVENTOS_BASE, 'mostrar.sinal');
const BLENDER_STATUS = path.join(PASTA_EVENTOS_BASE, 'blender_status.json');

app.setAppUserModelId('RADEON.App');
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// ---------------- pasta dos dados (na 1a vez traz os dados do RADEON antigo)
function pastaDados() {
  if (process.env.C3D_DATA_DIR) return process.env.C3D_DATA_DIR;
  const p = path.join(app.getPath('appData'), 'RADEON');
  fs.mkdirSync(p, { recursive: true });
  if (!fs.existsSync(path.join(p, 'dados.json'))) {
    const origens = [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'RADEON'), path.join(RAIZ, '..')];
    const de = origens.find((o) => fs.existsSync(path.join(o, 'dados.json')));
    if (de) {
      for (const f of ['dados.json', 'config.json', 'conta.json', 'projetos.json']) {
        try { if (fs.existsSync(path.join(de, f))) fs.copyFileSync(path.join(de, f), path.join(p, f)); } catch (_) { /* ok */ }
      }
      fs.writeFileSync(path.join(p, 'importado_de.txt'), de, 'utf-8');
    }
  }
  return p;
}

let janela = null;
let tray = null;
let motor = null;
let social = null;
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

function criarBandeja() {
  tray = new Tray(nativeImage.createFromPath(ICONE));
  tray.setToolTip('RADEON');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir o RADEON', click: mostrar },
    { label: `Entregar a atual (${ATALHO.replace(/Control/, 'Ctrl')})`, click: () => motor.concluirAtual('bandeja') },
    { type: 'separator' },
    { label: 'Sair', click: () => { saindo = true; app.quit(); } },
  ]));
  tray.on('click', mostrar);
}

function notificar(titulo, corpo) {
  if (!motor.cfg.notificacao_windows || !Notification.isSupported()) return;
  const n = new Notification({ title: titulo, body: corpo, icon: ICONE, silent: true });
  n.on('click', mostrar);
  n.show();
}

// ---------------- ligar o motor na interface
function ligarMotor() {
  motor.on('mudou', () => { dadosSujos = true; });
  motor.on('log', (l) => enviar('log', l));
  motor.on('som', (s) => { if (motor.cfg.sons) enviar('som', s); });
  motor.on('aviso', (msg) => enviar('aviso', msg));
  motor.on('meta', () => {
    enviar('festa', { tipo: 'meta', titulo: 'META DO DIA BATIDA', texto: 'O que vier agora é adiantamento.' });
    notificar('🔥 Meta do dia batida!', 'O que vier agora é adiantamento.');
  });
  motor.on('entregue', ({ c, resumo, prox }) => {
    enviar('festa', { tipo: 'entregue', titulo: 'ENTREGUE', texto: `${core.labelOf(c, 50)}\n${resumo}\n${prox}` });
    notificar(`${core.labelOf(c, 50)} — entregue`, `${resumo}\n${prox}`);
  });
  motor.on('perguntar', (p) => {
    enviar('perguntar', p);
    notificar(`Foi a entrega de “${p.label}”?`, p.motivo);
  });
  motor.on('procrastinando', (p) => {
    enviar('procrastinando', p);
    notificar('📵 Volta pro trabalho!', `Você está no ${p.onde} há ${core.fmtDur(p.seg)}.`);
  });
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
    blender = core.lerBlenderStatus(BLENDER_STATUS);
    const st = motor.estado();
    st.blender = blender;
    st.antigoAberto = antigo;
    enviar('estado', st);
    if (dadosSujos) { dadosSujos = false; enviar('dados', motor.dados()); }
    if (tray) tray.setToolTip(`RADEON · ${st.estado === 'ativo' ? `${st.verbo} · ` : ''}hoje ${core.fmtHm(st.hoje)}`);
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
  adicionarRapido: (t) => motor.adicionarRapido(t),
  previaRapida: (t) => { try { return core.parseQuick(t); } catch (e) { return { erro: e.message }; } },
  adicionar: (campos) => motor.adicionar(normalizar(campos)),
  editar: (cid, campos) => motor.editar(cid, normalizar(campos)),
  remover: (cid) => motor.remover(cid),
  reordenar: (ids) => motor.reordenar(ids),
  mover: (cid, d) => motor.mover(cid, d),
  trabalharEm: (cid) => motor.trabalharEm(cid),
  pular: () => motor.pular(),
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
  social = criarSocial({ motor, pasta, enviar, notificar, ocio: () => powerMonitor.getSystemIdleTime() });
  Object.assign(ACOES, social.acoes);
  ligarMotor();
  criarJanela();
  criarBandeja();
  globalShortcut.register(ATALHO, () => motor.concluirAtual('atalho'));
  iniciarLoops();
  social.iniciar();
  powerMonitor.on('suspend', () => motor.fechar());
  if (process.env.RADEON_PRINTS) tirarPrints(process.env.RADEON_PRINTS);
});

// teste: RADEON_PRINTS=pasta -> abre cada aba, salva um PNG e fecha (sem mexer em nada)
async function tirarPrints(pasta) {
  const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
  fs.mkdirSync(pasta, { recursive: true });
  await espera(3500);
  const abas = (process.env.RADEON_ABAS || 'foco,fila,hoje,hist,ajustes,rank').split(',');
  for (const aba of abas) {
    // "=codigo" roda JS na interface (ex.: =R.abrirPerfil('mika')) em vez de trocar de aba
    await janela.webContents.executeJavaScript(aba.startsWith('=') ? aba.slice(1) : `R.irPara(${JSON.stringify(aba)})`);
    await espera(aba.startsWith('=') ? 2500 : 1600);
    const img = await janela.webContents.capturePage();
    fs.writeFileSync(path.join(pasta, `${aba.startsWith('=') ? 'js' + abas.indexOf(aba) : aba}.png`), img.toPNG());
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
  if (social && !social._parou) {      // avisa o servidor que ficou offline antes de fechar (no max 2,5 s)
    e.preventDefault();
    social._parou = true;
    Promise.race([social.parar(), new Promise((ok) => setTimeout(ok, 2500))]).finally(() => app.quit());
  }
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  loops.forEach(clearInterval);
  if (motor) motor.fechar();
});
app.on('window-all-closed', () => app.quit());
