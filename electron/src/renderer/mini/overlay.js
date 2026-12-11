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
      acao('docaTamanho', Math.ceil(r.width) + (lado ? 14 : 28), Math.ceil(r.height) + (lado ? 28 : 14));   // folga = a sombra inteira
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
  const ZOOM = { p: 0.85, m: 1, g: 1.25 };
  function aplicarTamanho(t) {
    const z = ZOOM[t] || 1;
    if (doca.style.zoom !== String(z)) { doca.style.zoom = String(z); requestAnimationFrame(medir); }
  }
  let suprimirClique = false;      // soltou de um arrasto: o clique que vem junto nao abre/fecha nada
  $('#dc-mini').onclick = () => { if (!suprimirClique) dcMostrar('pilula'); };
  $('#dc-pilula').addEventListener('click', () => { if (!suprimirClique) dcMostrar('aberta'); });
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
  // passou o mouse em cima: abre sozinha (na ilha, depois de um tiquinho pra nao abrir so de passar reto)
  let tHover = null;
  document.documentElement.addEventListener('mouseenter', () => {
    mouseDentro = true; clearTimeout(tDcFechar); clearTimeout(tHover);
    if (!modoDoca) { abrir(); return; }
    tHover = setTimeout(() => { if (mouseDentro && !drag) abrir(); }, 220);
  });
  document.documentElement.addEventListener('mouseleave', () => { mouseDentro = false; clearTimeout(tHover); if (!drag) fechar(modoDoca ? 1200 : 700); });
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
  // ilha ou solta: arrastou pra perto de uma borda, a borda do monitor acende e ela gruda; largou no meio, fica ali
  let drag = null;
  const pegar = (e) => {
    if (e.button !== 0 || e.target.closest('.ov-menu, .btn, #banner')) return;
    drag = { x: e.screenX, y: e.screenY, ox: e.clientX, oy: e.clientY, moveu: false };   // ox/oy: onde clicou dentro dela
  };
  for (const el of [pilula, caixa, $('#dc-pilula'), $('#dc-mini')]) el.addEventListener('mousedown', pegar);
  function soltar() {
    if (drag && drag.moveu) { acao('overlaySoltou'); suprimirClique = true; setTimeout(() => { suprimirClique = false; }, 60); }
    drag = null; document.body.classList.remove('arrastando'); caixa.classList.remove('arrastando'); pilula.classList.remove('arrastando');
  }
  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    if (!(e.buttons & 1)) { soltar(); return; }          // o botao ja foi solto fora (o mouseup se perdeu): para de arrastar
    const dx = e.screenX - drag.x, dy = e.screenY - drag.y;
    if (!drag.moveu && Math.abs(dx) + Math.abs(dy) < 4) return;
    if (!drag.moveu) { acao('arrastarInicio', drag.ox, drag.oy); clearTimeout(tHover); clearTimeout(tDcFechar); }
    drag.moveu = true; document.body.classList.add('arrastando'); caixa.classList.add('arrastando'); pilula.classList.add('arrastando');
    drag.x = e.screenX; drag.y = e.screenY;
    acao('overlayMover', dx, dy);
  });
  window.addEventListener('mouseup', soltar);
  window.addEventListener('blur', soltar);
  caixa.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) acao('abrirPainel'); });
  const menu = () => acao('overlayMenu');
  $('#menu').onclick = menu;
  window.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(); });

  // ---- estado ao vivo
  // ---- analitico do dia: minutos focados (sobe) x perdidos (desce) por hora, guardado no proprio overlay
  const hojeK = () => 'an-' + new Date().toISOString().slice(0, 10);
  let an = null, anK = '', anUlt = 0, anSalvo = 0;
  const hist = [];                 // rendimento (%) a cada 30 s, pro grafico da perda
  let histUlt = 0, eraRuim = false, rendAntes = null;
  function carregarAn() {
    const k = hojeK();
    if (k === anK && an) return;
    anK = k;
    try { an = JSON.parse(localStorage.getItem(k) || 'null'); } catch { an = null; }
    if (!an || !Array.isArray(an.f)) an = { f: Array(24).fill(0), p: Array(24).fill(0) };
    for (const key of Object.keys(localStorage)) if (key.startsWith('an-') && key !== k) localStorage.removeItem(key);
  }
  const soma = (v) => v.reduce((a, b) => a + b, 0);
  const rend = () => { const f = soma(an.f), p = soma(an.p); return f + p > 0 ? Math.round((f / (f + p)) * 100) : null; };
  const mins = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.round(s / 60)}m`);
  // jeito de mostrar o analitico: grafico, barras, quadrados, pontos ou numeros (fica salvo)
  let anModo = localStorage.getItem('an-modo') || 'grafico';
  function pintarModos() { document.querySelectorAll('#g-modos button').forEach((b) => b.classList.toggle('on', b.dataset.m === anModo)); }
  document.querySelectorAll('#g-modos button').forEach((b) => {
    b.onclick = (ev) => { ev.stopPropagation(); anModo = b.dataset.m; localStorage.setItem('an-modo', anModo); pintarModos(); if (an) desenharAn(); requestAnimationFrame(medir); };
  });
  pintarModos();
  function svgModo(modo, horas, agora) {
    const w = 240 / 8, x0 = (i) => i * w + (8 - horas.length) * w;
    const f = (hr) => Math.min(3600, an.f[hr] || 0), p = (hr) => Math.min(3600, an.p[hr] || 0);
    const rot = horas.map((hr, i) => `<text x="${x0(i) + w / 2}" y="60" class="g-h">${hr}h</text>`).join('');
    if (modo === 'quadrados') {           // cada hora = coluna de 6 quadradinhos de 10 min: laranja foco, vermelho perdido
      return horas.map((hr, i) => {
        const nf = Math.round(f(hr) / 600), np = Math.min(6 - nf, Math.round(p(hr) / 600));
        return Array.from({ length: 6 }, (_, k) => {
          const cls = k < nf ? 'g-qf' : k < nf + np ? 'g-qp' : 'g-q0';
          return `<rect x="${x0(i) + 8}" y="${44 - k * 8}" width="14" height="6.5" rx="1.5" class="${cls}${hr === agora && k < nf ? ' agora' : ''}"/>`;
        }).join('');
      }).join('') + rot;
    }
    if (modo === 'pontos') {              // ponto de foco em cima, perdido embaixo; tamanho = minutos
      let s = '<line x1="0" y1="30" x2="240" y2="30" class="g-meio"/>';
      horas.forEach((hr, i) => {
        const cx = x0(i) + w / 2;
        if (f(hr)) s += `<circle cx="${cx}" cy="${28 - (f(hr) / 3600) * 20}" r="${2 + (f(hr) / 3600) * 4}" class="g-f${hr === agora ? ' agora' : ''}"/>`;
        else s += `<circle cx="${cx}" cy="30" r="1.2" class="g-q0"/>`;
        if (p(hr)) s += `<circle cx="${cx}" cy="${32 + (p(hr) / 3600) * 16}" r="${2 + (p(hr) / 3600) * 3}" class="g-p"/>`;
      });
      return s + rot;
    }
    if (modo === 'grafico') {             // linha com area: foco sobe, perdido desce
      const pts = (fn, sinal, alt) => horas.map((hr, i) => [x0(i) + w / 2, 30 + sinal * (fn(hr) / 3600) * alt]);
      const linha = (ps) => ps.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
      const pf = pts(f, -1, 26), pp = pts(p, 1, 20);
      const area = (ps) => `${linha(ps)} L${ps[ps.length - 1][0]},30 L${ps[0][0]},30 Z`;
      return `<defs><linearGradient id="g-gf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7a1a" stop-opacity=".55"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/></linearGradient>
        <linearGradient id="g-gp" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#e5484d" stop-opacity=".5"/><stop offset="1" stop-color="#e5484d" stop-opacity="0"/></linearGradient></defs>
        <line x1="0" y1="30" x2="240" y2="30" class="g-meio"/>
        <path d="${area(pf)}" fill="url(#g-gf)"/><path d="${area(pp)}" fill="url(#g-gp)"/>
        <path d="${linha(pf)}" class="g-lf"/><path d="${linha(pp)}" class="g-lp"/>
        ${pf.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${horas[i] === agora ? 2.6 : 1.6}" class="g-f${horas[i] === agora ? ' agora' : ''}"/>`).join('')}${rot}`;
    }
    return null;                          // barras: desenho classico abaixo
  }
  function numerosHtml(agora) {
    const f = soma(an.f), p = soma(an.p), r = rend();
    const melhor = an.f.reduce((m, v, i) => (v > an.f[m] ? i : m), 0);
    const pior = an.p.reduce((m, v, i) => (v > an.p[m] ? i : m), 0);
    const ativas = an.f.filter((v) => v > 60).length;
    const n = (rot, val, cls = '') => `<div class="${cls}"><small>${rot}</small><b>${val}</b></div>`;
    return n('RENDIMENTO', r == null ? '—' : `${r}%`, r == null ? '' : r >= 80 ? 'bom' : r < 60 ? 'ruim' : 'meh')
      + n('FOCO', mins(f)) + n('PERDIDO', mins(p), p ? 'ruim' : '')
      + n('MELHOR HORA', an.f[melhor] ? `${melhor}h · ${mins(an.f[melhor])}` : '—')
      + n('HORAS COM FOCO', String(ativas))
      + n('ONDE MAIS VACILOU', an.p[pior] ? `${pior}h · ${mins(an.p[pior])}` : 'nada 👊', an.p[pior] ? 'ruim' : 'bom')
      + n('AGORA', `${agora}h · ${mins(an.f[agora] || 0)}`);
  }
  function desenharAn() {
    const agora = new Date().getHours();
    const horas = Array.from({ length: 8 }, (_, i) => agora - 7 + i).filter((x) => x >= 0);
    const w = 240 / 8;
    const num = anModo === 'numeros';
    $('#g-svg').classList.toggle('escondido', num); $('#g-num').classList.toggle('escondido', !num);
    if (num) { $('#g-num').innerHTML = numerosHtml(agora); }
    const outro = num ? '' : svgModo(anModo, horas, agora);
    let svg = '<line x1="0" y1="30" x2="240" y2="30" class="g-meio"/>';
    if (!num && outro == null) horas.forEach((hr, i) => {
      const x = i * w + (8 - horas.length) * w + 7;
      const hf = an.f[hr] > 0 ? Math.max(1.5, (Math.min(3600, an.f[hr]) / 3600) * 27) : 0;
      const hp = an.p[hr] > 0 ? Math.max(1.5, (Math.min(3600, an.p[hr]) / 3600) * 22) : 0;
      svg += `<rect x="${x}" y="${30 - hf}" width="16" height="${hf}" rx="2" class="g-f${hr === agora ? ' agora' : ''}"/>`;
      svg += `<rect x="${x}" y="30" width="16" height="${hp}" rx="2" class="g-p"/>`;
      svg += `<text x="${x + 8}" y="60" class="g-h">${hr}h</text>`;
    });
    if (!num) $('#g-svg').innerHTML = outro == null ? svg : outro;
    const r = rend();
    $('#g-rend').textContent = r == null ? '—' : `${r}%`;
    $('#g-rend').className = r == null ? '' : r >= 80 ? 'bom' : r < 60 ? 'ruim' : 'meh';
    $('#g-foco').textContent = mins(soma(an.f)); $('#g-perd').textContent = mins(soma(an.p));
  }
  function contarAn(e, ruim) {
    const t = Date.now();
    if (e.hojeHoras && Array.isArray(e.hojeHoras.f)) {       // o app guarda o dia inteiro: o grafico ja abre cheio
      an = { f: e.hojeHoras.f, p: e.hojeHoras.p };
    } else {                                                  // app sem o dado por hora: conta aqui mesmo
      carregarAn();
      const dt = anUlt ? Math.min(5, (t - anUlt) / 1000) : 0;
      anUlt = t;
      const hr = new Date().getHours();
      if (ruim) an.p[hr] += dt; else if (e.estado === 'ativo') an.f[hr] += dt;
      if (t - anSalvo > 10000) { anSalvo = t; localStorage.setItem(anK, JSON.stringify(an)); }
    }
    if (t - histUlt > 30000 || !hist.length) { histUlt = t; const r = rend(); if (r != null) { hist.push(r); if (hist.length > 40) hist.shift(); } }
    desenharAn();
  }
  // ---- a seguranca agiu: abre sozinha e mostra que vacilou, com a perda no rendimento
  function vacilo(e, ruim, travado) {
    const box = $('#vacilo');
    if (ruim && !eraRuim) {
      rendAntes = hist.length ? hist[hist.length - 1] : rend();
      segura += 1; abrir();
      setTimeout(() => { segura = Math.max(0, segura - 1); fechar(1200); }, 8000);
    }
    eraRuim = ruim;
    box.classList.toggle('escondido', !ruim);
    if (!ruim) return;
    const agoraR = rend();
    $('#vacilo-txt').textContent = travado ? 'Automação detectada: o foco travou e não conta tempo.'
      : `${e.onde || 'Distração'} · ${dur(e.procSeg || 0)} perdidos`;
    const menos = rendAntes != null && agoraR != null ? agoraR - rendAntes : 0;
    $('#vacilo-menos').textContent = agoraR == null ? '' : `rendimento ${agoraR}%${menos < 0 ? ` (${menos}%)` : ''}`;
    const pts = [...hist.slice(-24), agoraR ?? 100];
    const lo = Math.min(...pts, 50), hi = 100;
    const path = pts.map((v, i) => `${i ? 'L' : 'M'}${((i / Math.max(1, pts.length - 1)) * 200).toFixed(1)} ${(2 + (1 - (v - lo) / (hi - lo || 1)) * 26).toFixed(1)}`).join(' ');
    $('#vacilo-svg').innerHTML = `<path d="${path} L200 30 L0 30 Z" class="v-area"/><path d="${path}" class="v-linha"/>`;
  }

  window.radeon.on('estado', (e) => {
    if (e.soEstilo) { aplicarEstilo(e.ovEstilo || 'topo'); aplicarTamanho(e.ovTamanho); return; }
    aplicarEstilo(e.ovEstilo || 'topo');
    aplicarTamanho(e.ovTamanho);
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
    const alertas = [...(e.alertas || [])];      // a suspeita ja aparece no carimbo de vacilou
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
    const ruim = !fora && (fase === 'procrastinando' || travado);
    contarAn(e, ruim);
    vacilo(e, ruim, travado);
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
