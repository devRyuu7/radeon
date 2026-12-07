// Overlay (mini timer sempre no topo): o que esta fazendo, tempo na comissao, dia x meta, proximo. Arraste para mover.
'use strict';

(() => {
  const $ = (s) => document.querySelector(s);
  const pad = (n) => String(n).padStart(2, '0');
  const hm = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 3600)}h${pad(Math.floor((s % 3600) / 60))}`; };
  const ms = (s) => { s = Math.max(0, Math.floor(s || 0)); return s >= 3600 ? `${Math.floor(s / 3600)}h${pad(Math.floor((s % 3600) / 60))}m` : `${Math.floor(s / 60)}m${pad(s % 60)}s`; };
  const dur = (s) => (s < 60 ? `${Math.floor(s)}s` : s < 3600 ? `${Math.floor(s / 60)}min` : hm(s));
  const label = (c, max = 60) => {
    if (!c) return '';
    const s = [c.cliente, c.descricao].filter(Boolean).join(' – ') || c.apelido || '(sem nome)';
    return s.length <= max ? s : s.slice(0, max - 1) + '…';
  };
  const acao = (n, ...a) => window.radeon.acao(n, ...a);
  const caixa = $('#caixa');

  // ---- tamanho: a janela acompanha a altura do conteudo
  new ResizeObserver(() => acao('overlayTamanho', Math.ceil(document.body.scrollHeight))).observe(document.body);

  // ---- arrastar (a janela nao pega foco: o Blender continua na frente)
  let drag = null;
  caixa.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    drag = { x: e.screenX, y: e.screenY, moveu: false };
  });
  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    const dx = e.screenX - drag.x, dy = e.screenY - drag.y;
    if (!drag.moveu && Math.abs(dx) + Math.abs(dy) < 3) return;
    drag.moveu = true; caixa.classList.add('arrastando');
    drag.x = e.screenX; drag.y = e.screenY;
    acao('overlayMover', dx, dy);
  });
  window.addEventListener('mouseup', () => {
    if (drag && drag.moveu) acao('overlaySoltou');
    drag = null; caixa.classList.remove('arrastando');
  });
  caixa.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) acao('abrirPainel'); });
  const menu = () => acao('overlayMenu');
  $('#menu').onclick = menu;
  window.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(); });

  // ---- estado ao vivo
  window.radeon.on('estado', (e) => {
    const st = $('#st');
    const fora = e.antigoAberto ? 'RADEON ANTIGO ABERTO · PAUSADO' : e.semConta ? 'ENTRE NA CONTA · PAUSADO' : null;
    const txt = fora || {
      distraido: `📵 PROCRASTINANDO · ${e.onde} · ${dur(e.procSeg)}`,
      ativo: `● ${String(e.verbo).toUpperCase()} · ${e.app}${e.peloArquivo ? ' · pelo arquivo' : ''}`,
      ocioso: '⏸ PAUSADO · ócio',
      sem_comissao: `● ${e.app} aberto · fila vazia`,
    }[e.estado] || '○ FORA DO TRABALHO · pausado';
    st.textContent = txt;
    st.className = `ov-st ${fora ? '' : e.estado}`;
    caixa.classList.toggle('distraido', e.estado === 'distraido' && !fora);
    const c = e.atual;
    $('#rot').textContent = e.estado === 'ativo' ? 'TRABALHANDO EM' : 'ATUAL';
    $('#cur').textContent = c ? label(c) : 'Nenhuma comissão na fila — abra o painel e adicione';
    const sec = c ? c.segundos : 0;
    const est = c ? Number(c.horas_est || 0) * 3600 : 0;
    $('#tempo').textContent = ms(sec);
    $('#est').textContent = est ? `/ ${hm(est)} est.` : '';
    const bc = $('#b-cur');
    bc.style.width = `${est ? Math.min(100, (sec / est) * 100) : 0}%`;
    bc.className = est && sec > est ? 'passou' : '';
    $('#hoje').textContent = e.folga ? `${hm(e.hoje)} · folga` : `${hm(e.hoje)} / meta ${hm(e.meta)}`;
    $('#seq').textContent = e.streak ? `🔥 ${e.streak}` : '';
    const bd = $('#b-dia');
    bd.style.width = `${e.meta ? Math.min(100, (e.hoje / e.meta) * 100) : 0}%`;
    bd.className = e.meta && e.hoje >= e.meta ? 'ok' : '';
    $('#prox').textContent = `PRÓXIMO: ${e.proximo ? label(e.proximo, 50) : '—'}`;
    const al = $('#alerta');
    al.textContent = (e.alertas || []).join(' · ');
    al.classList.toggle('escondido', !(e.alertas || []).length);
  });

  // ---- aviso dentro do overlay
  let tBanner = null;
  window.radeon.on('banner', (b) => {
    clearTimeout(tBanner);
    const box = $('#banner');
    if (!b) { box.classList.add('escondido'); return; }
    $('#banner-txt').textContent = b.texto;
    const bts = $('#banner-bts');
    bts.innerHTML = '';
    for (const [rot, nome, args, prim] of b.botoes || []) {
      const bt = document.createElement('button');
      bt.className = `btn${prim ? ' primario' : ''}`;
      bt.textContent = rot;
      bt.onclick = () => { box.classList.add('escondido'); if (nome) acao(nome, ...(args || [])); acao('bannerFechou'); };
      bts.appendChild(bt);
    }
    bts.classList.toggle('escondido', !(b.botoes || []).length);
    box.classList.remove('escondido');
    if (b.seg) tBanner = setTimeout(() => { box.classList.add('escondido'); acao('bannerFechou'); }, b.seg * 1000);
  });
})();
