// Pop-ups do RADEON no canto da tela (no lugar da notificacao do Windows). Empilham, somem sozinhos,
// pausam com o mouse em cima e nao roubam o foco.
'use strict';

(() => {
  const TIPOS = { ok: ['#22dd55', '✔', 'ENTREGA'], pergunta: ['var(--acc)', '?', 'CONFIRMAR'], rank: ['#ffcc33', '▲', 'RANKING'],
    aviso: ['#ff9f1a', '!', 'AVISO'], info: ['var(--acc)', 'i', 'VERTEX'], voz: ['var(--acc-claro)', '◉', 'FALANDO'] };
  const pilha = document.getElementById('pilha');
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
    card.innerHTML = `<div class="pp-ic">${ic}</div><button class="pp-x" title="Fechar">✕</button>
      <div class="pp-rot">${esc(p.rotulo || rot)}</div><div class="pp-tit">${esc(p.titulo)}</div>
      ${p.texto ? `<div class="pp-txt">${esc(p.texto)}</div>` : ''}<div class="bts"></div>
      ${p.seg ? `<i class="pp-tempo" style="animation:ppTempo ${p.seg}s linear forwards"></i>` : ''}`;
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
