// Janelinha da previa desafixada: mostra a tela que esta saindo (baixa resolucao, poucos quadros) e quem esta vendo.
'use strict';

(() => {
  const $ = (s) => document.querySelector(s);
  const video = $('video');
  const aviso = $('#ps-aviso');
  let stream = null, fonte = '', abrindo = null, idx = 0;

  function fecharStream() {
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = null; fonte = ''; video.srcObject = null;
  }
  async function abrir(id) {
    if (fonte === id && stream) return;
    fecharStream();
    fonte = id;
    aviso.textContent = 'abrindo a prévia…';
    aviso.hidden = false;
    const meu = (abrindo = Symbol('abrir'));
    try {
      // um pouco mais nitida que a do painel (a janelinha pode ficar grande), ainda leve
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
        chromeMediaSource: 'desktop', chromeMediaSourceId: String(id), maxWidth: 960, maxHeight: 540, maxFrameRate: 12 } } });
      if (meu !== abrindo || fonte !== id) { for (const t of s.getTracks()) t.stop(); return; }
      stream = s;
      video.srcObject = s;
      aviso.hidden = true;
    } catch (_) {
      if (meu === abrindo) { aviso.textContent = 'não deu para mostrar a prévia'; aviso.hidden = false; fonte = ''; }
    }
  }

  window.radeon.on('estado', (e) => {
    const t = (e && e.tela) || {};
    const quem = Array.isArray(t.espectadores) ? t.espectadores : [];
    const mons = Array.isArray(t.previa) ? t.previa : [];
    $('#ps-quem').textContent = quem.length === 1 ? `@${quem[0]} está vendo` : `${quem.length} pessoas vendo`;
    $('#ps-quem').title = quem.map((u) => '@' + u).join(', ');
    if (idx >= mons.length) idx = 0;
    const box = $('#ps-mons');
    const chave = mons.map((m) => m.id).join('|') + '#' + idx;
    if (box.dataset.k !== chave) {
      box.dataset.k = chave;
      box.textContent = '';
      if (mons.length > 1) mons.forEach((m, i) => {
        const b = document.createElement('button');
        b.className = `ps-m${i === idx ? ' on' : ''}`;
        b.textContent = String(i + 1);
        b.title = String(m.nome || `Tela ${i + 1}`);
        b.onclick = () => { idx = i; box.dataset.k = ''; };
        box.appendChild(b);
      });
    }
    if (mons[idx]) abrir(mons[idx].id); else fecharStream();
  });

  $('#ps-fixar').onclick = () => window.radeon.acao('previaSolta', false);
  $('#ps-fechar').onclick = () => window.radeon.acao('previaSolta', false);
  addEventListener('beforeunload', fecharStream);
})();
