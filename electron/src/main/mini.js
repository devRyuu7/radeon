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
  const telaDoOverlay = () => (ov && !ov.isDestroyed() ? screen.getDisplayMatching(ov.getBounds()) : screen.getPrimaryDisplay());
  /** ancora = onde ao longo da borda: inicio (esquerda/cima), meio ou fim (direita/baixo) */
  const aoLongo = (ini, tam, n, anc) => Math.round(anc === 'inicio' ? ini : anc === 'fim' ? ini + tam - n : ini + (tam - n) / 2);
  function docaBounds(w, h) {
    const d = telaDoOverlay();
    const a = d.workArea;
    const e = motor.cfg.overlay_estilo, anc = motor.cfg.overlay_ancora || 'meio';
    if (e === 'esquerda' || e === 'direita') {     // nas laterais: encostada na borda
      return { x: e === 'esquerda' ? a.x : a.x + a.width - w, y: aoLongo(a.y, a.height, h, anc), width: w, height: h };
    }
    const y = e === 'baixo' ? a.y + a.height - h : d.bounds.y;
    return { x: aoLongo(a.x, a.width, w, anc), y, width: w, height: h };
  }

  // ---------------- arrastar: perto de uma borda, a borda do monitor acende e, soltando, ela gruda ali
  const PERTO = 70;
  let bd = null, arrastando = false, grudar = null;
  function bordaPerto() {
    if (!ov) return null;
    const b = ov.getBounds(), d = screen.getDisplayMatching(b), a = d.workArea;
    const dist = { topo: b.y - d.bounds.y, baixo: a.y + a.height - (b.y + b.height), esquerda: b.x - a.x, direita: a.x + a.width - (b.x + b.width) };
    const lado = Object.keys(dist).sort((x, y) => dist[x] - dist[y])[0];
    if (dist[lado] > PERTO) return null;
    const lat = lado === 'esquerda' || lado === 'direita';
    const c = lat ? (b.y + b.height / 2 - a.y) / a.height : (b.x + b.width / 2 - a.x) / a.width;
    return { lado, ancora: c < 1 / 3 ? 'inicio' : c > 2 / 3 ? 'fim' : 'meio' };
  }
  // a janela segue o cursor de verdade (lido do sistema) e fica presa no PONTO ONDE A PESSOA CLICOU dentro dela
  // (ox, oy). Antes o ponto de partida era lido so quando o arrasto "comecava" (depois do mouse andar uns pixels e da
  // mensagem chegar aqui): a cada arrastada ela ficava uns pixels pra tras e ia se afastando do mouse.
  let dragIni = null, tDrag = null;
  function seguirCursor() {
    if (!ov || !dragIni) return;
    const c = screen.getCursorScreenPoint();
    const x = Math.round(c.x - dragIni.ox), y = Math.round(c.y - dragIni.oy);
    const [ax, ay] = ov.getPosition();
    if (ax !== x || ay !== y) ov.setPosition(x, y);
    const g = bordaPerto();
    if (JSON.stringify(g) !== JSON.stringify(grudar)) { grudar = g; if (bd && !bd.isDestroyed()) bd.webContents.send('borda', g); }
  }
  function pararSeguir() { clearInterval(tDrag); tDrag = null; }
  function arrastarInicio(ox, oy) {
    arrastando = true; grudar = null;
    if (ov && !dragIni) {
      const c = screen.getCursorScreenPoint(), [x, y] = ov.getPosition(), [w, h] = ov.getSize();
      const z = ov.webContents.getZoomFactor() || 1;
      ox = Number(ox) * z; oy = Number(oy) * z;
      // ponto do clique dentro da janela; se nao veio (ou veio fora dela), usa onde o cursor esta agora
      if (!(Number.isFinite(ox) && Number.isFinite(oy) && ox >= 0 && oy >= 0 && ox <= w && oy <= h)) { ox = c.x - x; oy = c.y - y; }
      dragIni = { ox, oy };
      pararSeguir(); tDrag = setInterval(seguirCursor, 16);
    }
    if (bd && !bd.isDestroyed()) return;
    const d = telaDoOverlay();
    bd = janelinha('borda.html', { ...d.bounds, title: 'Vertex - borda' });
    bd.setIgnoreMouseEvents(true);
    bd.once('ready-to-show', () => { if (bd && !bd.isDestroyed()) { bd.showInactive(); if (ov) ov.moveTop(); } });
    bd.on('closed', () => { bd = null; });
  }
  function arrastarMover() { if (dragIni) seguirCursor(); }
  function arrastarFim() {
    if (dragIni) seguirCursor();
    pararSeguir(); dragIni = null;
    arrastando = false;
    if (bd && !bd.isDestroyed()) bd.destroy();
    bd = null;
    if (!ov) return;
    const g = bordaPerto();
    if (g) {                                    // gruda na borda
      motor.cfg.overlay_estilo = g.lado; motor.cfg.overlay_ancora = g.ancora;
      const b = ov.getBounds(); mudarBounds(ov, docaBounds(b.width, b.height));
    } else {                                    // largou no meio: fica solto ali
      const [x, y] = ov.getPosition();
      const largura = docaAtiva() ? LARG_PILULA : ovLarg;
      motor.cfg.overlay_estilo = 'flutuante';
      motor.cfg.overlay_pos = [x - LARG_OV + largura, y];
    }
    motor.salvarCfg();
    ov.webContents.send('estado', { soEstilo: true, ovEstilo: motor.cfg.overlay_estilo, ovTamanho: motor.cfg.overlay_tamanho || 'm' });
  }

  // ---------------- acoes das janelinhas
  const acoes = {
    docaTamanho: (w, h) => {
      if (!ov || !docaAtiva() || arrastando) return;
      w = Math.max(30, Math.min(640, Math.ceil(Number(w) || 0)));
      h = Math.max(8, Math.min(800, Math.ceil(Number(h) || 0)));
      mudarBounds(ov, docaBounds(w, h));
    },
    overlayVoltar: () => {           // saiu da ilha presa: volta pra onde a flutuante estava
      if (!ov || docaAtiva()) return;
      ovLarg = LARG_PILULA;
      const { x, y } = posInicial();
      if (arrastando) return;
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
      if (dragIni) dragIni.ox += nova - ovLarg;     // abriu/fechou no meio do arrasto: a borda direita fica, o ponto pego anda junto
      ovLarg = nova;
    },
    arrastarInicio: (ox, oy) => arrastarInicio(ox, oy),
    overlayMover: () => arrastarMover(),
    overlaySoltou: () => arrastarFim(),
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
    if (ov && !ov.isDestroyed() && ov.isVisible()) ov.webContents.send('estado', { ...st, ovEstilo: motor.cfg.overlay_estilo || 'topo', ovTamanho: motor.cfg.overlay_tamanho || 'm' });
  }
  function fechar() { pararSeguir(); for (const w of [ov, pp, bd]) if (w && !w.isDestroyed()) w.destroy(); }

  criarOverlay();
  criarPopups();
  return { acoes, enviarEstado, focoBom, banner, popup, fecharPopup, mostrarOverlay, fechar,
    get overlay() { return ov; }, get popups() { return pp; } };
}

module.exports = { criarMini, janelinha, mudarBounds };
