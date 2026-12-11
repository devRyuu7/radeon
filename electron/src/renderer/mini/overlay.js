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
  const pilula = $('#pilula');

  // ---- ilha presa na borda (topo/baixo): pontinho -> pilula com o tempo -> clicou, ela desce e mostra tudo
  const doca = $('#doca');
  let modoDoca = null;                                     // null (flutuante) | 'topo' | 'baixo' | 'esquerda' | 'direita'
  let dcEstado = localStorage.getItem('doca-mini') === '1' ? 'mini' : 'pilula';   // 'mini' | 'pilula' | 'aberta'
  let dcVolta = dcEstado, tDcFechar = null;
  function medir() {
    if (modoDoca) {
      const r = doca.getBoundingClientRect();
      const lado = modoDoca === 'esquerda' || modoDoca === 'direita';   // folga pra sombra do lado de dentro da tela
      acao('docaTamanho', Math.ceil(r.width) + (lado ? 10 : 16), Math.ceil(r.height) + (lado ? 16 : 10));
    } else acao('overlayTamanho', Math.ceil(document.body.scrollHeight));
  }
  function dcMostrar(st, animar = true) {
    dcEstado = st;
    if (st !== 'aberta') { dcVolta = st; localStorage.setItem('doca-mini', st === 'mini' ? '1' : '0'); }
    $('#dc-mini').classList.toggle('escondido', st !== 'mini');
    $('#dc-pilula').classList.toggle('escondido', st !== 'pilula');
    caixa.classList.toggle('escondido', st !== 'aberta');
    caixa.classList.remove('entra', 'sai', 'dc-desce');
    if (animar) { const alvo = st === 'aberta' ? caixa : st === 'pilula' ? $('#dc-pilula') : $('#dc-mini'); alvo.classList.remove('dc-desce'); void alvo.offsetWidth; alvo.classList.add('dc-desce'); }
    requestAnimationFrame(medir);
  }
  function aplicarEstilo(est) {
    const novo = est === 'flutuante' ? null : ['baixo', 'esquerda', 'direita'].includes(est) ? est : 'topo';
    if (novo === modoDoca && document.body.dataset.estilo) return;
    const era = modoDoca;
    modoDoca = novo; document.body.dataset.estilo = novo || 'flutuante';
    document.body.classList.toggle('modo-doca', !!novo);
    document.body.classList.toggle('doca-baixo', novo === 'baixo');
    document.body.classList.toggle('doca-lado', novo === 'esquerda' || novo === 'direita');
    document.body.classList.toggle('doca-esq', novo === 'esquerda');
    document.body.classList.toggle('doca-dir', novo === 'direita');
    if (novo) {
      aberta = false; pilula.classList.add('escondido');
      doca.classList.remove('escondido');
      if (caixa.parentNode !== doca) doca.appendChild(caixa);
      dcMostrar(dcEstado === 'aberta' ? dcVolta : dcEstado, false);
    } else {
      doca.classList.add('escondido');
      if (caixa.parentNode !== document.body) document.body.insertBefore(caixa, doca.nextSibling);
      caixa.classList.add('escondido'); pilula.classList.remove('escondido'); aberta = false;
      if (era) acao('overlayVoltar');
      requestAnimationFrame(medir);
    }
  }
  $('#dc-mini').onclick = () => dcMostrar('pilula');
  $('#dc-pilula').addEventListener('click', () => dcMostrar('aberta'));
  $('#dc-recolher').onclick = () => dcMostrar('pilula');
  $('#dc-esconder').onclick = () => dcMostrar('mini');

  // ---- ilha: fica recolhida no canto (pilula). Abre ao passar o mouse, com aviso ou foco bom; fecha deslizando pro lado
  let aberta = false, segura = 0, tFechar = null, mouseDentro = false;
  function abrir() {
    clearTimeout(tFechar);
    if (modoDoca) { clearTimeout(tDcFechar); if (dcEstado !== 'aberta') dcMostrar('aberta'); return; }
    if (aberta) return;
    aberta = true;
    acao('overlayModo', 'aberta');
    pilula.classList.add('escondido');
    caixa.classList.remove('escondido', 'sai');
    caixa.classList.add('entra');
  }
  function fechar(daqui = 0) {
    clearTimeout(tFechar);
    if (modoDoca) {                 // aberta por aviso/foco bom ou clique: volta sozinha depois que o mouse sai
      clearTimeout(tDcFechar);
      tDcFechar = setTimeout(() => { if (dcEstado === 'aberta' && segura <= 0 && !mouseDentro) dcMostrar(dcVolta); }, Math.max(daqui, 900));
      return;
    }
    tFechar = setTimeout(() => {
      if (!aberta || segura > 0 || mouseDentro || drag) return;
      caixa.classList.remove('entra');
      caixa.classList.add('sai');                                   // desliza pro lado
      setTimeout(() => {
        if (segura > 0 || mouseDentro) { caixa.classList.remove('sai'); return; }
        aberta = false;
        caixa.classList.add('escondido'); caixa.classList.remove('sai');
        pilula.classList.remove('escondido');
        acao('overlayModo', 'canto');
      }, 380);
    }, daqui);
  }
  document.documentElement.addEventListener('mouseenter', () => { mouseDentro = true; clearTimeout(tDcFechar); if (!modoDoca) abrir(); });
  document.documentElement.addEventListener('mouseleave', () => { mouseDentro = false; fechar(modoDoca ? 5000 : 700); });
  window.radeon.on('focoBom', (f) => {
    $('#foco-pct').textContent = `FOCO ${f.pct}%`;
    $('#foco-txt').textContent = `${f.min} min no foco sem se distrair. Tá voando 🔥`;
    $('#foco').classList.remove('escondido');
    segura += 1; abrir();
    setTimeout(() => { segura -= 1; $('#foco').classList.add('escondido'); acao('bannerFechou'); fechar(0); }, 7000);
  });

  // ---- tamanho: a janela acompanha a altura do conteudo
  const ro = new ResizeObserver(() => medir());
  ro.observe(document.body); ro.observe(doca);

  // ---- arrastar (a janela nao pega foco: o Blender continua na frente)
  let drag = null;
  pilula.addEventListener('mousedown', (e) => { if (e.button === 0 && !modoDoca) drag = { x: e.screenX, y: e.screenY, moveu: false }; });
  caixa.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('button') || modoDoca) return;
    drag = { x: e.screenX, y: e.screenY, moveu: false };
  });
  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    const dx = e.screenX - drag.x, dy = e.screenY - drag.y;
    if (!drag.moveu && Math.abs(dx) + Math.abs(dy) < 3) return;
    drag.moveu = true; caixa.classList.add('arrastando'); pilula.classList.add('arrastando');
    drag.x = e.screenX; drag.y = e.screenY;
    acao('overlayMover', dx, dy);
  });
  window.addEventListener('mouseup', () => {
    if (drag && drag.moveu) acao('overlaySoltou');
    drag = null; caixa.classList.remove('arrastando'); pilula.classList.remove('arrastando');
  });
  caixa.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) acao('abrirPainel'); });
  const menu = () => acao('overlayMenu');
  $('#menu').onclick = menu;
  window.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(); });

  // ---- estado ao vivo
  window.radeon.on('estado', (e) => {
    aplicarEstilo(e.ovEstilo || 'topo');
    const st = $('#st');
    const fora = e.antigoAberto ? 'RADEON ANTIGO ABERTO · PAUSADO' : e.semConta ? 'ENTRE NA CONTA · PAUSADO' : null;
    const txt = fora || {
      distraido: `📵 PROCRASTINANDO · ${e.onde} · ${dur(e.procSeg)}`,
      ativo: `● ${String(e.verbo).toUpperCase()} · ${e.app}${e.peloArquivo ? ' · pelo arquivo' : ''}`,
      ocioso: '⏸ PAUSADO · ócio',
      pausa: `⏸ EM PAUSA · ${dur(e.pausaSeg || 0)}`,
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
    // pilula do canto: bolinha do estado + tempo + placar de foco
    $('#p-bola').className = `ov-bola ${fora ? '' : e.estado}`;
    $('#p-tempo').textContent = e.estado === 'pausa' ? `pausa ${dur(e.pausaSeg || 0)}` : c && (e.estado === 'ativo' || sec) ? ms(sec) : `hoje ${hm(e.hoje)}`;
    $('#p-foco').textContent = e.foco == null ? '' : `${e.foco}%`;
    $('#p-foco').className = e.foco == null ? '' : e.foco >= 80 ? 'bom' : e.foco < 50 ? 'ruim' : '';
    pilula.classList.toggle('distraido', e.estado === 'distraido' && !fora);
    const al = $('#alerta');
    const alertas = [...(e.suspeita ? [`🛡 ${e.suspeita}`] : []), ...(e.alertas || [])];
    al.textContent = alertas.join(' · ');
    al.classList.toggle('escondido', !alertas.length);
    // ilha presa: tempo contando + o que esta acontecendo do lado
    const travado = !!e.suspeita && !fora;
    const fase = fora ? 'fora' : travado ? 'travado' : e.estado === 'ativo' ? 'focado' : e.estado === 'distraido' ? 'procrastinando'
      : ['ocioso', 'pausa'].includes(e.estado) ? 'pausado' : e.estado === 'sem_comissao' ? 'fila vazia' : 'fora';
    const em = $('#dc-estado');
    em.textContent = fase.toUpperCase(); em.className = fase.replace(' ', '-');
    $('#dc-tempo').textContent = $('#p-tempo').textContent;
    $('#dc-bola').className = $('#dc-bola-m').className = $('#p-bola').className;
    $('#dc-foco').textContent = $('#p-foco').textContent; $('#dc-foco').className = $('#p-foco').className;
    $('#dc-ondas').classList.toggle('vivo', fase === 'focado');
    $('#dc-pilula').classList.toggle('distraido', fase === 'procrastinando' || travado);
  });

  // ---- aviso dentro do overlay
  let tBanner = null;
  window.radeon.on('banner', (b) => {
    clearTimeout(tBanner);
    const box = $('#banner');
    if (!b) { box.classList.add('escondido'); segura = 0; fechar(400); return; }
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
    segura += 1; abrir();
    const soltar = () => { if (segura > 0) segura -= 1; fechar(400); };
    bts.querySelectorAll('button').forEach((bt) => bt.addEventListener('click', soltar));
    if (b.seg) tBanner = setTimeout(() => { box.classList.add('escondido'); acao('bannerFechou'); soltar(); }, b.seg * 1000);
  });
})();
