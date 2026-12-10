// Previa da tela ao vivo "desafixada": a mesma previa do painel, numa janelinha propria por cima de tudo.
// Fica aberta com o Vertex minimizado; da pra arrastar, aumentar e diminuir. Fechar (ou "fixar") volta pra dentro do painel.
'use strict';

const { BrowserWindow, screen } = require('electron');
const path = require('path');

function criarPreviaSolta({ motor, icone, aoMudar }) {
  let win = null, sumiuSozinha = false;     // live acabou: fecha, mas lembra que era solta (a proxima ja abre solta)

  const vivo = () => !!(win && !win.isDestroyed());

  function boundsSalvos() {
    const b = motor.cfg.previa_solta_bounds;
    const area = screen.getPrimaryDisplay().workArea;
    const padrao = { width: 420, height: 270, x: area.x + area.width - 440, y: area.y + area.height - 290 };
    if (!b || !(b.width >= 220 && b.height >= 150)) return padrao;
    // ainda cabe em algum monitor? (monitor desligado = volta pro padrao)
    const ok = screen.getAllDisplays().some((d) => b.x >= d.workArea.x - 50 && b.y >= d.workArea.y - 50
      && b.x + 60 <= d.workArea.x + d.workArea.width && b.y + 40 <= d.workArea.y + d.workArea.height);
    return ok ? b : padrao;
  }

  function abrir() {
    if (vivo()) { win.showInactive(); return true; }
    win = new BrowserWindow({
      ...boundsSalvos(), minWidth: 220, minHeight: 150, frame: false, resizable: true, alwaysOnTop: true, skipTaskbar: true,
      maximizable: false, fullscreenable: false, show: false, backgroundColor: '#0c0c0e', icon: icone, title: 'Prévia ao vivo — Vertex',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true,
        backgroundThrottling: false, spellcheck: false },
    });
    win.setAlwaysOnTop(true, 'floating');
    win.removeMenu();
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.loadFile(path.join(__dirname, '..', 'renderer', 'previa_solta.html'));
    win.once('ready-to-show', () => { if (vivo()) win.showInactive(); });
    let salvar = null;
    const guardar = () => { clearTimeout(salvar); salvar = setTimeout(() => { if (vivo()) motor.setCfg('previa_solta_bounds', win.getBounds()); }, 400); };
    win.on('moved', guardar);
    win.on('resized', guardar);
    win.on('closed', () => { win = null; if (!sumiuSozinha) motor.setCfg('previa_solta', false); sumiuSozinha = false; aoMudar(); });
    motor.setCfg('previa_solta', true);
    aoMudar();
    return true;
  }

  function fechar() { if (vivo()) win.close(); else { motor.setCfg('previa_solta', false); aoMudar(); } return false; }

  return {
    abrir, fechar,
    get aberta() { return vivo(); },
    /** Manda o estado da tela (1x/s) pra janelinha; ninguem mais vendo = ela fecha sozinha. */
    estado(st) {
      const t0 = st && st.tela;
      if (!vivo() && motor.cfg.previa_solta && t0 && Array.isArray(t0.espectadores) && t0.espectadores.length) abrir();
      if (!vivo()) return;
      const t = st && st.tela;
      if (!(t && Array.isArray(t.espectadores) && t.espectadores.length)) { sumiuSozinha = true; win.destroy(); return; }
      win.webContents.send('estado', { tela: t });
    },
  };
}

module.exports = { criarPreviaSolta };
