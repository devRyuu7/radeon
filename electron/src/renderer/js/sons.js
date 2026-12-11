// Sons sintetizados na hora (WebAudio): nada de arquivo .wav.
'use strict';

(() => {
  let ctx = null;
  const ac = () => (ctx = ctx || new AudioContext());
  const VOLUME = { baixo: 0.05, 'médio': 0.11, alto: 0.2 };

  function nota(freq, ini, dur, tipo = 'square', vol = 0.1, desliza = 0) {
    const a = ac();
    const o = a.createOscillator();
    const g = a.createGain();
    const f = a.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 3200;
    o.type = tipo;
    o.frequency.setValueAtTime(freq, a.currentTime + ini);
    if (desliza) o.frequency.exponentialRampToValueAtTime(freq * desliza, a.currentTime + ini + dur);
    g.gain.setValueAtTime(0, a.currentTime + ini);
    g.gain.linearRampToValueAtTime(vol, a.currentTime + ini + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + ini + dur);
    o.connect(f).connect(g).connect(a.destination);
    o.start(a.currentTime + ini);
    o.stop(a.currentTime + ini + dur + 0.05);
  }

  const SONS = {
    clique: (v) => nota(1800, 0, 0.03, 'square', v * 0.5),
    adicionar: (v) => { nota(660, 0, 0.08, 'square', v); nota(990, 0.07, 0.12, 'square', v); },
    entregue: (v) => [523, 659, 784, 1046].forEach((f, i) => nota(f, i * 0.08, 0.22, 'square', v)),
    meta: (v) => { [392, 523, 659, 784, 1046, 1318].forEach((f, i) => nota(f, i * 0.07, 0.3, 'sawtooth', v * 0.7)); },
    aviso: (v) => { nota(880, 0, 0.12, 'triangle', v * 1.4); nota(660, 0.14, 0.18, 'triangle', v * 1.4); },
    pausa: (v) => nota(520, 0, 0.35, 'triangle', v, 0.5),
    voltou: (v) => nota(380, 0, 0.25, 'triangle', v, 2),
    erro: (v) => nota(160, 0, 0.3, 'sawtooth', v),
  };

  // som de mensagem nova na Comunidade: volume proprio (Ajustes > Avisos), 0 = mudo
  R.volumeChat = () => { const t = localStorage.getItem('com-som-vol'); const v = Number(t); return t !== null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.6; };
  R.setVolumeChat = (v) => localStorage.setItem('com-som-vol', String(Math.min(1, Math.max(0, v))));
  let ultimoChat = 0;
  R.somChat = (forcar = false) => {
    const v = R.volumeChat();
    if (!v || (!forcar && Date.now() - ultimoChat < 1200)) return;   // rajada de mensagens = um som so
    ultimoChat = Date.now();
    try {
      const a = ac(), t = a.currentTime, g0 = 0.22 * v;
      // duas notas limpas (sino de vidro) com um brilho por cima: curto e redondo
      [[1046.5, 0, 0.5], [1568, 0.085, 0.6]].forEach(([f, ini, dur]) => {
        for (const [mult, ganho, tipo] of [[1, 1, 'sine'], [2.01, 0.18, 'sine'], [3, 0.06, 'triangle']]) {
          const o = a.createOscillator(), g = a.createGain();
          o.type = tipo; o.frequency.setValueAtTime(f * mult, t + ini);
          g.gain.setValueAtTime(0, t + ini);
          g.gain.linearRampToValueAtTime(g0 * ganho, t + ini + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, t + ini + dur);
          o.connect(g).connect(a.destination);
          o.start(t + ini); o.stop(t + ini + dur + 0.05);
        }
      });
    } catch (_) { /* sem audio */ }
  };

  R.som = (nome) => {
    const cfg = R.dados && R.dados.cfg;
    if (cfg && !cfg.sons) return;
    const v = VOLUME[(cfg && cfg.volume_sons) || 'médio'] || 0.11;
    try { (SONS[nome] || SONS.clique)(v); } catch (_) { /* sem audio */ }
  };
})();
