// Pop-ups do RADEON no canto da tela (no lugar da notificacao do Windows). Empilham, somem sozinhos,
// pausam com o mouse em cima e nao roubam o foco.
'use strict';

(() => {
  const TIPOS = { ok: ['#22dd55', '✔', 'ENTREGA'], pergunta: ['var(--acc)', '?', 'CONFIRMAR'], rank: ['#ffcc33', '▲', 'RANKING'],
    aviso: ['#ff9f1a', '!', 'AVISO'], info: ['var(--acc)', 'i', 'VERTEX'], voz: ['var(--acc-claro)', '◉', 'FALANDO'] };
  const pilha = document.getElementById('pilha');
  // coroa (icone do "falando") e enfeite de fundo: grafite de coroa com pingos de spray + reticula
  const COROA = '<svg class="pp-coroa" viewBox="0 0 24 24"><path class="f" d="M3 8l4.5 4L12 4.5l4.5 7.5L21 8l-2 11H5z"/><path d="M3 8l4.5 4L12 4.5l4.5 7.5L21 8l-2 11H5z"/><circle cx="12" cy="15" r="1.3"/></svg>';
  const DECO = '<i class="pp-neon"></i><i class="pp-ht"></i>'
    + '<svg class="pp-graf" viewBox="0 0 80 60"><path d="M8 40 L6 12 L22 28 L38 4 L52 26 L72 10 L66 40 Z"/><path d="M10 50 C30 46 50 54 70 47"/>'
    + '<path class="pg" d="M22 40 L22 54 M52 40 L52 50 M66 40 L66 56"/><circle cx="22" cy="57" r="2"/><circle cx="66" cy="59" r="2"/></svg>';
  const acao = (n, ...a) => window.radeon.acao(n, ...a);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const medir = () => acao('popupTamanho', pilha.children.length ? Math.ceil(pilha.scrollHeight) : 0);
  new ResizeObserver(medir).observe(pilha);

  function fechar(card) {
    if (!card.isConnected || card.classList.contains('sai')) return;
    card.classList.add('sai');
    setTimeout(() => { card.remove(); medir(); }, 300);
  }

  window.radeon.on('popup', (p) => {
    if (p.tag) for (const c of pilha.querySelectorAll(`[data-tag="${CSS.escape(p.tag)}"]`)) c.remove();
    const [cor, ic, rot] = TIPOS[p.tipo] || TIPOS.info;
    const card = document.createElement('div');
    card.className = `pp-card ${p.tipo}`;
    card.style.setProperty('--c', cor);
    if (p.tag) card.dataset.tag = p.tag;
    card.innerHTML = `${DECO}<div class="pp-ic">${p.tipo === 'voz' || p.tipo === 'rank' ? COROA : ic}</div><button class="pp-x" title="Fechar">✕</button>
      <div class="pp-rot">${esc(p.rotulo || rot)}</div><div class="pp-tit">${esc(p.titulo)}</div>
      ${p.texto ? `<div class="pp-txt">${esc(p.texto)}</div>` : ''}<div class="bts"></div>
      ${Number(p.seg) > 0 ? `<i class="pp-tempo" style="animation:ppTempo ${Number(p.seg)}s linear forwards"></i>` : ''}`;
    const bts = card.querySelector('.bts');
    for (const [txt, nome, args, prim] of p.botoes || []) {
      const b = document.createElement('button');
      b.className = `btn${prim ? ' primario' : ''}`;
      b.textContent = txt;
      // responde ja ao apertar: a janelinha nao pega foco e muda de tamanho/lugar quando outro aviso entra ou sai;
      // se ela se mexer entre apertar e soltar, o "click" nunca chega (era o Aceitar/Recusar que nao respondia)
      let feito = false;
      const acionar = (e) => {
        e.stopPropagation(); e.preventDefault();
        if (feito) return;
        feito = true; fechar(card);
        if (nome) acao(nome, ...(args || []));
      };
      b.onpointerdown = (e) => { if (e.button === 0) acionar(e); };
      b.onclick = acionar;
      bts.appendChild(b);
    }
    if (!bts.children.length) bts.remove();
    card.querySelector('.pp-x').onpointerdown = (e) => { if (e.button === 0) { e.stopPropagation(); fechar(card); } };
    card.querySelector('.pp-x').onclick = (e) => { e.stopPropagation(); fechar(card); };
    card.onclick = () => { fechar(card); acao('popupClicou', p.id); };
    const barra = card.querySelector('.pp-tempo');
    if (barra) barra.addEventListener('animationend', () => fechar(card));
    pilha.appendChild(card);
    while (pilha.children.length > 4) pilha.firstElementChild.remove();
    medir();
  });
  window.radeon.on('popupFechar', (tag) => { for (const c of pilha.querySelectorAll(`[data-tag="${CSS.escape(tag)}"]`)) fechar(c); });
})();
