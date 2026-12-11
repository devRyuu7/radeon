// Janelinhas sempre no topo que nao roubam o foco do Blender: overlay (mini timer) e pop-ups do canto.
'use strict';

const { BrowserWindow, screen, Menu } = require('electron');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const LARG_OV = 342;          // 330 + margem da sombra
const LARG_PILULA = 190;      // ilha recolhida no canto
const LARG_PP = 404;

/** So mexe na janela se o tamanho/posicao mudou de verdade (cada SetWindowPos numa janela no topo atrapalha o Alt+Tab). */
function mudarBounds(w, b) {
  const a = w.getBounds();
  if (a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height) return;
  w.setBounds(b);
}

function janelinha(arquivo, opts) {
  const w = new BrowserWindow({
    frame: false, transparent: true, resizable: false, movable: true, minimizable: false, maximizable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false, hasShadow: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false },
    ...opts,
  });
  // nivel normal de "sempre no topo": o 'screen-saver' brigava com o seletor do Alt+Tab do Windows (relatos de Alt+Tab
  // travando); e nada de reafirmar o topo a toda hora, so quando a janelinha volta a aparecer
  w.setAlwaysOnTop(true);
  w.removeMenu();
  w.loadFile(path.join(RAIZ, 'src', 'renderer', 'mini', arquivo));
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  return w;
}

/**
 * @param {{motor, menuItens: () => Array, aoClicarPopup: (id) => void}} ctx
 */
function criarMini(ctx) {
  const { motor } = ctx;
  let ov = null, pp = null, ovAltura = 200, bannerTemp = false, ovLarg = LARG_PILULA;
  const cliques = new Map();      // id do pop-up -> funcao ao clicar
  let nPopup = 0;

  // ---------------- overlay
  function posInicial() {
    const a = screen.getPrimaryDisplay().workArea;
    const pos = motor.cfg.overlay_pos;
    if (Array.isArray(pos) && screen.getAllDisplays().some((d) => {
      const b = d.workArea; return pos[0] >= b.x - 200 && pos[0] < b.x + b.width && pos[1] >= b.y - 20 && pos[1] < b.y + b.height;
    })) return { x: Math.round(pos[0]), y: Math.round(pos[1]) };
    return { x: a.x + a.width - LARG_OV - 10, y: a.y + 6 };
  }
  function criarOverlay() {
    const { x, y } = posInicial();
    ov = janelinha('overlay.html', { width: ovLarg, height: ovAltura, x: x + LARG_OV - ovLarg, y, title: 'Vertex - overlay' });
    // aberto com o Windows e ainda dormindo: a ilha so aparece quando o RADEON acordar
    ov.once('ready-to-show', () => { if (motor.cfg.overlay_visivel !== false && !(ctx.dormindo && ctx.dormindo())) ov.showInactive(); });
    ov.on('closed', () => { ov = null; });
  }
  function mostrarOverlay(v) {
    if (!ov) return;
    if (v) { if (!ov.isVisible()) { ov.showInactive(); ov.setAlwaysOnTop(true); } } else ov.hide();
  }
  function recentralizar() {
    motor.cfg.overlay_pos = null; motor.salvarCfg();
    if (ov) { const { x, y } = posInicial(); ov.setPosition(x + LARG_OV - ovLarg, y); }
  }
  /** Aviso dentro do overlay (aparece mesmo com o overlay escondido, e some depois). */
  function banner(texto, botoes = [], seg = 15) {
    if (!ov) return;
    if (!ov.isVisible()) { bannerTemp = true; ov.showInactive(); }
    ov.webContents.send('banner', { texto, botoes, seg });
  }
  function bannerFechou() {
    if (bannerTemp && motor.cfg.overlay_visivel === false && ov) ov.hide();
    bannerTemp = false;
  }

  // ---------------- pop-ups
  function criarPopups() {
    const a = screen.getPrimaryDisplay().workArea;
    pp = janelinha('popup.html', { width: LARG_PP, height: 10, x: a.x + a.width - LARG_PP - 6, y: a.y + a.height - 10, title: 'Vertex - avisos' });
    pp.setIgnoreMouseEvents(false);
    pp.on('closed', () => { pp = null; });
  }
  function popupTamanho(h) {
    if (!pp) return;
    const a = screen.getPrimaryDisplay().workArea;
    if (!h) { pp.hide(); return; }
    h = Math.min(Math.ceil(h), a.height - 20);
    mudarBounds(pp, { x: a.x + a.width - LARG_PP - 6, y: a.y + a.height - h - 6, width: LARG_PP, height: h });
    if (!pp.isVisible()) { pp.showInactive(); pp.setAlwaysOnTop(true); }
  }
  /**
   * botoes: [[texto, nomeDaAcao, [args], primario], ...]  (a acao roda no processo principal)
   */
  function popup(titulo, texto = '', tipo = 'info', { botoes = [], seg = 8, tag = null, aoClicar = null, rotulo = '' } = {}) {
    if (!pp) return;
    const id = ++nPopup;
    if (aoClicar) cliques.set(id, aoClicar);
    if (cliques.size > 30) cliques.delete(cliques.keys().next().value);
    pp.webContents.send('popup', { id, titulo, texto, tipo, botoes, seg, tag, rotulo });
  }
  const fecharPopup = (tag) => { if (pp) pp.webContents.send('popupFechar', tag); };

  // ---------------- ilha presa na borda (topo, baixo, esquerda ou direita)
  const docaAtiva = () => (motor.cfg.overlay_estilo || 'topo') !== 'flutuante';
  function docaBounds(w, h) {
    const d = screen.getPrimaryDisplay();
    const a = d.workArea;
    const e = motor.cfg.overlay_estilo;
    if (e === 'esquerda' || e === 'direita') {     // nas laterais: no meio da altura, encostada na borda
      const y = Math.round(a.y + (a.height - h) / 2);
      return { x: e === 'esquerda' ? a.x : a.x + a.width - w, y, width: w, height: h };
    }
    const x = Math.round(a.x + (a.width - w) / 2);
    const y = e === 'baixo' ? a.y + a.height - h : d.bounds.y;
    return { x, y, width: w, height: h };
  }

  // ---------------- acoes das janelinhas
  const acoes = {
    docaTamanho: (w, h) => {
      if (!ov || !docaAtiva()) return;
      w = Math.max(30, Math.min(460, Math.ceil(Number(w) || 0)));
      h = Math.max(8, Math.min(600, Math.ceil(Number(h) || 0)));
      mudarBounds(ov, docaBounds(w, h));
    },
    overlayVoltar: () => {           // saiu da ilha presa: volta pra onde a flutuante estava
      if (!ov || docaAtiva()) return;
      ovLarg = LARG_PILULA;
      const { x, y } = posInicial();
      ov.setBounds({ x: x + LARG_OV - ovLarg, y, width: ovLarg, height: ovAltura });
    },
    overlayTamanho: (h) => {
      if (docaAtiva()) return;
      ovAltura = Math.max(60, Math.min(600, Math.ceil(h)));
      if (ov) { const [x, y] = ov.getPosition(); mudarBounds(ov, { x, y, width: ovLarg, height: ovAltura }); }
    },
    // 'canto' (pilula) ou 'aberta': a borda direita fica parada, entao ela cresce/encolhe pro lado de dentro
    overlayModo: (modo) => {
      if (docaAtiva()) return;
      const nova = modo === 'aberta' ? LARG_OV : LARG_PILULA;
      if (!ov || nova === ovLarg) return;
      const [x, y] = ov.getPosition();
      ov.setBounds({ x: x + ovLarg - nova, y, width: nova, height: ovAltura });
      ovLarg = nova;
    },
    overlayMover: (dx, dy) => { if (ov && !docaAtiva()) { const [x, y] = ov.getPosition(); ov.setPosition(Math.round(x + dx), Math.round(y + dy)); } },
    overlaySoltou: () => { if (ov && !docaAtiva()) { const [x, y] = ov.getPosition(); motor.cfg.overlay_pos = [x + ovLarg - LARG_OV, y]; motor.salvarCfg(); } },
    overlayMenu: () => { if (ov) Menu.buildFromTemplate(ctx.menuItens()).popup({ window: ov }); },
    bannerFechou,
    popupTamanho,
    popupClicou: (id) => { const fn = cliques.get(id); cliques.delete(id); if (fn) fn(); },
    setOverlay: (v) => { motor.cfg.overlay_visivel = !!v; motor.salvarCfg(); mostrarOverlay(!!v); return !!v; },
    recentralizarOverlay: () => recentralizar(),
  };

  /** Foco bom: a ilha sai do canto, avisa e volta animando pro lado. */
  function focoBom(f) {
    if (!ov) return;
    if (!ov.isVisible()) { bannerTemp = true; ov.showInactive(); }
    ov.webContents.send('focoBom', f);
  }
  function enviarEstado(st) {
    if (ov && !ov.isDestroyed() && ov.isVisible()) ov.webContents.send('estado', { ...st, ovEstilo: motor.cfg.overlay_estilo || 'topo' });
  }
  function fechar() { for (const w of [ov, pp]) if (w && !w.isDestroyed()) w.destroy(); }

  criarOverlay();
  criarPopups();
  return { acoes, enviarEstado, focoBom, banner, popup, fecharPopup, mostrarOverlay, fechar,
    get overlay() { return ov; }, get popups() { return pp; } };
}

module.exports = { criarMini, janelinha, mudarBounds };
