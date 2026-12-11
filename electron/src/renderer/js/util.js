// Utilitarios da interface (sem Node): formatos, elementos, avisos, modal, confete.
'use strict';

const R = window.R = {
  estado: null, dados: null, aba: 'foco', paginas: {},
  async acao(nome, ...args) {
    const r = await window.radeon.acao(nome, ...args);
    if (!r.ok) throw new Error(r.erro);
    return r.valor;
  },
};

const pad = (n) => String(n).padStart(2, '0');
R.fmtHm = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 3600)}h${pad(Math.floor((s % 3600) / 60))}`; };
R.fmtDur = (s) => { s = Math.max(0, Math.floor(s || 0)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}min` : R.fmtHm(s); };
R.fmtMoney = (v) => {
  const [i, d] = (Number(v) || 0).toFixed(2).split('.');
  return `R$ ${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d}`;
};
R.fmtValor = (v, moeda = 'BRL') => {
  if (moeda === 'ROBUX') return `${Math.round(Number(v) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} Robux`;
  const s = R.fmtMoney(v);
  return moeda === 'USD' ? 'US$ ' + s.slice(3) : s;
};
R.fmtData = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
R.label = (c, max = 44) => {
  if (!c) return '—';
  const s = [c.cliente, c.descricao].filter(Boolean).join(' – ') || c.apelido || '(sem nome)';
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
};
const CORES = ['#ff1f3d', '#ff7a1a', '#c2185b', '#7c4dff', '#00a88f', '#2979ff', '#b8860b'];
R.corDe = (txt) => {
  let h = 0;
  for (const ch of String(txt || '?')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CORES[h % CORES.length];
};
R.avatar = (nome, cls = '') => {
  const n = String(nome || '?').trim() || '?';
  return `<div class="avatar ${cls}" style="background:${R.corDe(n)};color:${R.corDe(n)}"><span style="color:#fff">${R.esc(n[0].toUpperCase())}</span></div>`;
};
// selo de verificado: o servidor confirma que o nome e da pessoa (copia com letra parecida nao ganha)
R.selo = (x) => (x && x.verificado ? '<span class="selo-ok" title="Verificado: esse nome é dessa conta (o original)"><svg viewBox="0 0 24 24"><path d="M12 1.8l2.6 1.9 3.2-.2 1 3.1 2.6 1.9-1 3.1 1 3.1-2.6 1.9-1 3.1-3.2-.2L12 21.4l-2.6-1.9-3.2.2-1-3.1L2.6 14.7l1-3.1-1-3.1 2.6-1.9 1-3.1 3.2.2z"/><path class="v" d="M8 12.2l2.7 2.7L16.2 9.4"/></svg></span>' : '');
R.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
R.$ = (sel, raiz = document) => raiz.querySelector(sel);
R.$$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];
R.prazoChip = (c) => {
  const t = c.prazoTxt || '';
  const cls = /ATRASADO/.test(t) ? 'acc' : /HOJE|amanhã/.test(t) ? 'laranja' : '';
  const txt = t.replace(/^prazo /, '');
  return `<span class="chip ${cls}" title="${R.esc(txt)}">${R.esc(txt)}</span>`;
};

/** Numero que "corre" ate o valor novo. */
R.contar = (el, alvo, fmt = (v) => Math.round(v), ms = 700) => {
  const de = Number(el.dataset.v || 0);
  el.dataset.v = alvo;
  if (de === alvo) { el.textContent = fmt(alvo); return; }
  const t0 = performance.now();
  const passo = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(de + (alvo - de) * e);
    if (k < 1) requestAnimationFrame(passo);
  };
  requestAnimationFrame(passo);
};

// ---------------- avisos (toasts)
R.aviso = (titulo, texto = '', tipo = '', botoes = [], seg = 6) => {
  const box = document.createElement('div');
  box.className = `aviso ${tipo}`;
  box.innerHTML = `<b>${R.esc(titulo)}</b>${texto ? `<p>${R.esc(texto)}</p>` : ''}`;
  if (botoes.length) {
    const bts = document.createElement('div');
    bts.className = 'bts';
    for (const [txt, fn, prim] of botoes) {
      const b = document.createElement('button');
      b.className = `btn peq${prim ? ' primario' : ''}`;
      b.textContent = txt;
      b.onclick = () => { fechar(); fn && fn(); };
      bts.appendChild(b);
    }
    box.appendChild(bts);
  }
  const fechar = () => { box.classList.add('sai'); setTimeout(() => box.remove(), 300); };
  R.$('#avisos').appendChild(box);
  if (seg) setTimeout(fechar, seg * 1000);
  return fechar;
};
R.erro = (e) => R.aviso('Ops', e.message || String(e), 'mau');

// ---------------- imagens: aceita qualquer formato que o Chromium abre e devolve PNG (ou o GIF original, se couber)
R.prepararImagem = async (arquivo, { lado = 1024, bytes = 1024 * 1024, ladoMax = 2048 } = {}) => {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise((ok, falha) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => falha(new Error('Não consegui abrir essa imagem. Formatos como HEIC (foto de iPhone) ou PSD precisam ser salvos antes como PNG ou JPG.'));
      i.src = url;
    });
    let w = img.naturalWidth || img.width || 512, h = img.naturalHeight || img.height || 512;
    const gif = /gif/i.test(arquivo.type) || /\.gif$/i.test(arquivo.name || '');
    if (gif && arquivo.size <= bytes && w <= ladoMax && h <= ladoMax) {
      return { dados: new Uint8Array(await arquivo.arrayBuffer()), tipo: 'image/gif' };     // animacao preservada
    }
    let escala = Math.min(1, lado / Math.max(w, h));
    for (let tent = 0; tent < 8; tent++) {
      const cw = Math.max(1, Math.round(w * escala)), ch = Math.max(1, Math.round(h * escala));
      const cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      const g = cv.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, cw, ch);
      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
      if (blob && blob.size <= bytes) return { dados: new Uint8Array(await blob.arrayBuffer()), tipo: 'image/png' };
      escala *= 0.75;
    }
    throw new Error('Imagem pesada demais mesmo depois de diminuir. Tente outra.');
  } finally { URL.revokeObjectURL(url); }
};

// ---------------- modal
R.modal = (html, aoMontar) => {
  const m = R.$('#modal');
  m.innerHTML = `<div class="caixa cartao hud"><i class="risco-acc"></i><div class="fs-deco" aria-hidden="true"><i class="fs-ht"></i><i class="luz l1"></i><i class="luz l2"></i><i class="luz l3"></i><svg class="fs-coroa" viewBox="-4 -4 72 64"><defs><pattern id="ht-coroa" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="2.5" cy="2.5" r="1.1"/></pattern></defs><path class="fundo" d="M6 44 L4 14 L18 30 L30 6 L42 28 L58 12 L54 44 Z"/><path d="M6 44 L4 14 L18 30 L30 6 L42 28 L58 12 L54 44 Z"/><path d="M8 52 L54 51"/></svg><svg class="fs-spray" viewBox="0 0 120 60"><path d="M6 40 C30 10 50 50 74 22 C88 8 100 30 114 16"/><path class="pg" d="M40 34 L40 56 M74 22 L74 44"/></svg></div>${html}</div>`;
  m.classList.remove('escondido');
  const fechar = () => { m.classList.add('escondido'); m.innerHTML = ''; document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') fechar(); };
  document.addEventListener('keydown', esc);
  m.onclick = (e) => { if (e.target === m) fechar(); };
  aoMontar && aoMontar(m.firstElementChild, fechar);
  return fechar;
};
R.confirmar = (titulo, texto, sim = 'Confirmar') => new Promise((ok) => {
  R.modal(`<h3>${R.esc(titulo)}</h3><p class="mudo">${R.esc(texto)}</p>
    <div class="bts"><button class="btn" data-n>Cancelar</button><button class="btn primario" data-s>${R.esc(sim)}</button></div>`,
  (cx, fechar) => {
    cx.querySelector('[data-n]').onclick = () => { fechar(); ok(false); };
    cx.querySelector('[data-s]').onclick = () => { fechar(); ok(true); };
  });
});

// ---------------- festa (ENTREGUE / META) + confete
R.festa = (tipo, titulo, texto, elo = null) => {
  const f = R.$('#festa');
  f.className = `festa ${tipo}`;
  f.innerHTML = `<div class="txt">${elo && R.emblema ? `<div class="festa-emb">${R.emblema(elo, 170)}</div>` : ''}<h2>${R.esc(titulo)}</h2><p>${R.esc(texto || '')}</p></div>`;
  if (elo) f.style.setProperty('--ec', elo.cor); else f.style.removeProperty('--ec');
  clearTimeout(R._festa);
  R._festa = setTimeout(() => f.classList.add('escondido'), elo ? 4800 : 2700);
  R.confete(elo ? [elo.cor, elo.clara, '#ffffff'] : tipo === 'meta' ? ['#22dd55', '#ffcc33', '#dcdcdc'] : null);
};

R.confete = (cores) => {
  const cv = R.$('#confete');
  const ctx = cv.getContext('2d');
  cv.width = innerWidth; cv.height = innerHeight;
  const acc = getComputedStyle(document.documentElement).getPropertyValue('--acc').trim();
  cores = cores || [acc, '#dcdcdc', '#ffffff', '#8c8c92'];
  const ps = Array.from({ length: 160 }, () => ({
    x: innerWidth / 2 + (Math.random() - .5) * 120, y: innerHeight / 2,
    vx: (Math.random() - .5) * 18, vy: -Math.random() * 16 - 4, r: Math.random() * Math.PI,
    vr: (Math.random() - .5) * .4, w: 4 + Math.random() * 7, h: 2 + Math.random() * 4,
    c: cores[Math.floor(Math.random() * cores.length)], cruz: Math.random() < .2,
  }));
  const t0 = performance.now();
  const passo = (t) => {
    const k = (t - t0) / 2400;
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const p of ps) {
      p.vy += .45; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      if (p.cruz) { ctx.fillRect(-5, -1, 10, 2); ctx.fillRect(-1, -5, 2, 10); }
      else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (k < 1) requestAnimationFrame(passo); else ctx.clearRect(0, 0, cv.width, cv.height);
  };
  requestAnimationFrame(passo);
};
