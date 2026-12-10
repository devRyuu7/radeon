// Previa da tela ao vivo: quadradinho flutuante dentro do RADEON enquanto alguem assiste a sua tela.
// Mostra a tela que esta saindo (baixa resolucao, poucos quadros: so para conferir) e quem esta vendo.
// Da pra ocultar (vira uma pilula "AO VIVO" no canto) e arrastar; lembra o estado e a posicao.
'use strict';

(() => {
  const R = window.R;
  const CHAVE = 'radeon.previa';
  const salvo = (() => { try { return JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch (_) { return {}; } })();
  const st = { solta: false, oculta: !!salvo.oculta, pos: salvo.pos || null, idx: 0, fonte: '', stream: null, abrindo: null, dados: null };
  const guardar = () => { try { localStorage.setItem(CHAVE, JSON.stringify({ oculta: st.oculta, pos: st.pos })); } catch (_) { /* ok */ } };

  const caixa = document.createElement('div');
  caixa.id = 'previa';
  caixa.className = 'previa';
  caixa.hidden = true;
  caixa.innerHTML = `
    <div class="pv-topo" title="Arraste para mover">
      <span class="pv-vivo"><i></i>AO VIVO</span><span class="pv-quem"></span>
      <span class="pv-mons"></span>
      <button class="pv-bt pv-chat" data-chat title="Abrir / minimizar o chat da transmissão"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/></svg><span>Chat</span></button>
      <button class="pv-bt" data-soltar title="Desafixar: janelinha própria por cima de tudo (fica com o Vertex minimizado)"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-8 8M10 5H5v14h14v-5"/></svg></button>
      <button class="pv-bt" data-ocultar title="Ocultar a prévia"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></svg></button>
    </div>
    <div class="pv-video"><video muted playsinline autoplay></video><span class="pv-aviso">abrindo a prévia…</span><div class="pv-olhos"></div></div>`;
  const pilula = document.createElement('button');
  pilula.className = 'previa-pilula';
  pilula.hidden = true;
  pilula.title = 'Mostrar a prévia da sua tela';
  pilula.innerHTML = '<i></i><span>AO VIVO</span><b></b>';
  document.body.append(caixa, pilula);
  const video = caixa.querySelector('video');
  const aviso = caixa.querySelector('.pv-aviso');

  // ---------------------------------------------------------------- captura (so enquanto a caixa aparece)
  function fecharStream() {
    if (st.stream) for (const t of st.stream.getTracks()) t.stop();
    st.stream = null; st.fonte = ''; video.srcObject = null;
  }
  async function abrir(id) {
    if (st.fonte === id && st.stream) return;
    fecharStream();
    st.fonte = id;
    aviso.textContent = 'abrindo a prévia…';
    aviso.hidden = false;
    const meu = (st.abrindo = Symbol('abrir'));
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
        chromeMediaSource: 'desktop', chromeMediaSourceId: String(id), maxWidth: 480, maxHeight: 270, maxFrameRate: 8 } } });
      if (meu !== st.abrindo || st.fonte !== id) { for (const t of s.getTracks()) t.stop(); return; }
      st.stream = s;
      video.srcObject = s;
      aviso.hidden = true;
    } catch (_) {
      if (meu === st.abrindo) { aviso.textContent = 'não deu para mostrar a prévia'; aviso.hidden = false; st.fonte = ''; }
    }
  }

  // ---------------------------------------------------------------- pintar a partir do estado (1x/s)
  const ativo = () => !!(st.dados && st.dados.espectadores && st.dados.espectadores.length);
  function pintar() {
    const d = st.dados || {};
    const quem = d.espectadores || [];
    const mons = d.previa || [];
    const ligado = ativo() && !st.solta;            // desafixada: quem mostra e a janelinha propria
    const visivel = ligado && !st.oculta && !document.hidden;
    caixa.hidden = !ligado || st.oculta;
    pilula.hidden = !ligado || !st.oculta;
    if (!ligado) { fecharStream(); return; }
    const txtQuem = quem.length === 1 ? `@${quem[0]}` : `${quem.length} pessoas`;
    caixa.querySelector('.pv-quem').textContent = `· ${txtQuem} ${quem.length === 1 ? 'está' : 'estão'} vendo`;
    caixa.querySelector('.pv-quem').title = quem.map((u) => '@' + u).join(', ');
    pilula.querySelector('b').textContent = String(quem.length);
    // fotos de quem esta vendo, por cima da previa
    const olhos = caixa.querySelector('.pv-olhos');
    const fotos = d.fotos || {};
    const kf = quem.map((u) => u + ':' + (fotos[u] ? fotos[u].length : 0)).join('|');
    if (olhos.dataset.k !== kf) {
      olhos.dataset.k = kf;
      olhos.innerHTML = quem.slice(0, 6).map((u) => `<span class="pv-olho" title="@${R.esc(u)} está vendo" style="background:${R.corDe(u)}"><b>${R.esc(u[0].toUpperCase())}</b>${
        fotos[u] && /^data:image\//.test(fotos[u]) ? `<img src="${R.esc(fotos[u])}" alt="">` : ''}</span>`).join('')
        + (quem.length > 6 ? `<span class="pv-olho mais">+${quem.length - 6}</span>` : '');
    }
    const bc = caixa.querySelector('[data-chat]');
    bc.classList.toggle('on', !!d.chatAberto);
    bc.querySelector('span').textContent = d.chatAberto ? 'Minimizar' : 'Chat';
    // botoes 1/2/... quando sai mais de uma tela
    if (st.idx >= mons.length) st.idx = 0;
    const box = caixa.querySelector('.pv-mons');
    const chave = mons.map((m) => m.id).join('|') + '#' + st.idx;
    if (box.dataset.k !== chave) {
      box.dataset.k = chave;
      box.innerHTML = mons.length > 1 ? mons.map((m, i) => `<button class="pv-m${i === st.idx ? ' on' : ''}" data-i="${i}" title="${R.esc(m.nome)}">${i + 1}</button>`).join('') : '';
    }
    if (visivel && mons[st.idx]) abrir(mons[st.idx].id);
    else fecharStream();
  }
  R.pintarPrevia = (tela, solta) => { st.dados = tela || null; st.solta = !!solta; pintar(); };
  document.addEventListener('visibilitychange', pintar);

  caixa.querySelector('.pv-mons').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-i]');
    if (b) { st.idx = Number(b.dataset.i) || 0; pintar(); }
  });
  caixa.querySelector('[data-chat]').addEventListener('click', () => { R.acao('alternarChatTela').catch(R.erro); });
  caixa.querySelector('[data-ocultar]').addEventListener('click', () => { st.oculta = true; guardar(); pintar(); });
  caixa.querySelector('[data-soltar]').addEventListener('click', () => { st.solta = true; pintar(); R.acao('previaSolta', true).catch(R.erro); });
  pilula.addEventListener('click', () => { st.oculta = false; guardar(); pintar(); });
  caixa.querySelector('.pv-video').addEventListener('dblclick', () => { st.oculta = true; guardar(); pintar(); });

  // ---------------------------------------------------------------- arrastar (fica dentro da janela)
  const prender = () => {
    if (!st.pos) { caixa.style.left = ''; caixa.style.top = ''; return; }
    const r = caixa.getBoundingClientRect();
    const x = Math.max(6, Math.min(innerWidth - r.width - 6, st.pos.x));
    const y = Math.max(44, Math.min(innerHeight - r.height - 30, st.pos.y));
    caixa.style.left = `${x}px`; caixa.style.top = `${y}px`; caixa.style.right = 'auto'; caixa.style.bottom = 'auto';
  };
  caixa.querySelector('.pv-topo').addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('button')) return;
    const r = caixa.getBoundingClientRect();
    const dx = ev.clientX - r.left, dy = ev.clientY - r.top;
    caixa.classList.add('arrastando');
    const mover = (e) => { st.pos = { x: e.clientX - dx, y: e.clientY - dy }; prender(); };
    const soltar = () => { caixa.classList.remove('arrastando'); removeEventListener('pointermove', mover); removeEventListener('pointerup', soltar); guardar(); };
    addEventListener('pointermove', mover);
    addEventListener('pointerup', soltar);
  });
  addEventListener('resize', prender);
  requestAnimationFrame(prender);
})();
