// Cartoes de DM do Discord (so leitura): quem mandou + previa. Empilham (no max 4), somem sozinhos e nao recebem
// clique (a janela deixa o mouse passar). Texto entra sempre por textContent (nunca HTML).
'use strict';

(() => {
  const MAX = 4;
  const pilha = document.getElementById('pilha');
  const acao = (n, ...a) => window.radeon.acao(n, ...a);
  let ultimoTam = -1;

  const medir = () => {
    const h = pilha.children.length ? Math.ceil(pilha.scrollHeight) : 0;
    if (h !== ultimoTam) { ultimoTam = h; acao('dmTamanho', h); }
  };
  new ResizeObserver(medir).observe(pilha);

  // cor do avatar pelo nome (sempre a mesma pra mesma pessoa)
  const matiz = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
  const inicial = (s) => (Array.from(String(s).replace(/^@/, '').trim())[0] || '?').toUpperCase();

  function el(tag, cls, txt) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }

  function fechar(card) {
    if (!card.isConnected || card.classList.contains('sai')) return;
    if (card.dataset.anim === 'nenhuma') { card.remove(); medir(); return; }
    card.classList.add('sai');
    setTimeout(() => { card.remove(); medir(); }, 320);
  }

  function cartao(d, p) {
    const card = el('div', `dm-card anim-${p.anim}${p.teste ? ' teste' : ''}`);
    card.dataset.anim = p.anim;
    const av = el('div', 'dm-av', inicial(d.nome));
    av.style.setProperty('--h', matiz(d.nome));
    const radeon = d.origem === 'radeon';             // de onde veio: Discord (DM) ou RADEON (chat da tela ao vivo)
    if (radeon) card.classList.add('origem-radeon');
    if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(String(d.foto || ''))) {   // foto da pessoa
      const img = el('img', 'dm-foto');
      img.alt = '';
      img.src = d.foto;
      img.onerror = () => img.remove();
      av.appendChild(img);
    }
    av.appendChild(el('i', radeon ? 'dm-dc dm-rd' : 'dm-dc'));
    if (radeon && d.usuario) {
      // mensagem do RADEON: o cartao recebe clique (abre o perfil de quem mandou); o resto da janela deixa o mouse passar
      card.classList.add('clicavel');
      card.title = `Abrir o perfil de @${d.usuario}`;
      card.addEventListener('mouseenter', () => acao('dmMouse', true));
      card.addEventListener('mouseleave', () => acao('dmMouse', false));
      card.addEventListener('click', () => { acao('dmMouse', false); acao('dmAbrir', d.id); fechar(card); });
    }
    const cx = el('div', 'dm-cx');
    const topo = el('div', 'dm-topo');
    const rot = radeon ? `RADEON · ${d.rotulo || 'CHAT AO VIVO'}` : (p.teste ? 'TESTE · DISCORD · DM' : 'DISCORD · DM');
    topo.append(el('span', 'dm-rot', rot), el('span', 'dm-agora', 'agora'));
    cx.append(topo, el('div', 'dm-nome', d.nome), el('div', 'dm-txt', d.texto));
    const tempo = el('i', 'dm-tempo');
    tempo.style.animationDuration = `${p.seg}s`;
    tempo.addEventListener('animationend', () => fechar(card));
    card.append(av, cx, tempo);
    return card;
  }

  window.radeon.on('dm', (p) => {
    document.body.className = `dm lado-${p.lado} vert-${p.vert}`;
    const topo = p.vert === 'topo';           // em cima: a mais nova entra no topo; no meio/embaixo: entra embaixo
    for (const d of p.itens || []) {
      const c = cartao(d, p);
      if (topo) pilha.prepend(c); else pilha.append(c);
    }
    while (pilha.children.length > MAX) (topo ? pilha.lastElementChild : pilha.firstElementChild).remove();
    medir();
  });
  // saiu do foco: some tudo (menos o cartao de teste)
  window.radeon.on('dmLimpar', () => { for (const c of [...pilha.children]) if (!c.classList.contains('teste')) fechar(c); });
})();
