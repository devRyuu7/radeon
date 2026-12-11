// Aba FOCO: a comissao atual, o cronometro, a meta do dia e os widgets que a pessoa escolhe.
'use strict';

(() => {
  const pg = R.$('#pg-foco');
  const DIAS = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'];
  const ESTADO_TXT = {
    ativo: (e) => [`${e.verbo} · ${e.app}${e.peloArquivo ? ' · pelo arquivo' : ''}`, 'verde'],
    ocioso: () => ['pausado · ócio', 'laranja'],
    sem_comissao: (e) => [`${e.app} · fila vazia`, ''],
    distraido: (e) => [`procrastinando · ${e.onde}`, 'acc'],
    fora: () => ['fora do trabalho', ''],
    pausa: (e) => [`em pausa · ${R.fmtDur(e.pausaSeg || 0)}`, 'laranja'],
  };

  pg.innerHTML = `
    <div id="foco-antigo"></div>
    <div class="cartao hud hero entra" id="hero">
      <i class="risco-acc"></i><div class="scan"></div>
      <div class="hero-grade">
        <div>
          <div class="hero-topo">
            <span class="chip" id="f-estado">fora do trabalho</span>
            <span class="chip" id="f-prazo"></span>
            <span class="chip" id="f-blend"></span>
          </div>
          <div class="cliente" id="f-cliente"></div>
          <div class="kick mt">Tempo nesta comissão</div>
          <div class="relogio" id="f-relogio"></div>
          <div class="barra-prog" id="f-barra"><i></i></div>
          <div class="linha-info"><span id="f-est"></span><b id="f-falta"></b></div>
          <div class="numeros">
            <div><small>HOJE NELA</small><b id="f-hoje-nela">0h00</b></div>
            <div><small>VALOR</small><b id="f-valor">—</b></div>
            <div><small>R$/HORA PREVISTO</small><b id="f-rph">—</b></div>
          </div>
          <div class="acoes">
            <button class="btn primario grande" id="f-entregar">✔ Entreguei</button>
            <button class="btn" id="f-pular">Próximo ▸</button>
            <button class="btn" id="f-editar">Editar</button>
            <button class="btn" id="f-pausa" title="Para o timer (Ctrl+Alt+Shift+P)">⏸ Pausar</button>
          </div>
        </div>
        <div>
          <div class="anel" id="f-anel">
            <svg viewBox="0 0 120 120">
              <g id="f-tiques"></g>
              <circle class="trilha" cx="60" cy="60" r="50"/>
              <circle class="prog" id="f-prog" cx="60" cy="60" r="50" stroke-dasharray="314.16" stroke-dashoffset="314.16"/>
            </svg>
            <div class="anel-centro"><b id="f-hoje">0h00</b><span id="f-meta">sem meta</span><em id="f-pct"></em></div>
          </div>
          <div class="semana" id="f-semana"></div>
        </div>
      </div>
    </div>
    <div class="mt entra" id="f-alerta"></div>
    <div class="wg-cab mt entra"><div class="kick">Widgets <span class="mudo">escolha o que fica aqui</span></div>
      <button class="btn peq" id="wg-add">+ Widget</button></div>
    <div class="wg-grade entra" id="wg-grade"></div>`;

  // tiques do anel
  const tq = R.$('#f-tiques');
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const r1 = 58, r2 = i % 5 ? 56 : 54;
    tq.insertAdjacentHTML('beforeend',
      `<line class="tique" x1="${60 + r1 * Math.cos(a)}" y1="${60 + r1 * Math.sin(a)}" x2="${60 + r2 * Math.cos(a)}" y2="${60 + r2 * Math.sin(a)}"/>`);
  }

  // ---- relogio com digitos que "caem"
  const rel = R.$('#f-relogio');
  let relAntes = '';
  function relogio(seg) {
    seg = Math.max(0, Math.floor(seg));
    const txt = `${pad2(Math.floor(seg / 3600))}:${pad2(Math.floor((seg % 3600) / 60))}:${pad2(seg % 60)}`;
    if (txt === relAntes) return;
    if (rel.children.length !== txt.length) {
      rel.innerHTML = [...txt].map((ch, i) => ch === ':' ? '<span class="sep">:</span>'
        : `<span class="dig${i > 5 ? ' seg' : ''}">${ch}</span>`).join('');
    } else {
      [...txt].forEach((ch, i) => {
        const el = rel.children[i];
        if (ch !== ':' && el.textContent !== ch) {
          el.textContent = ch;
          el.classList.remove('muda'); void el.offsetWidth; el.classList.add('muda');
        }
      });
    }
    relAntes = txt;
  }
  function pad2(n) { return String(n).padStart(2, '0'); }

  // ---- acoes
  R.$('#f-entregar').onclick = () => R.entregarAtual();
  R.$('#f-pular').onclick = () => { R.som('clique'); R.acao('pular').catch(R.erro); };
  R.$('#f-editar').onclick = () => { const a = R.estado && R.estado.atual; if (a) R.editarComissao(a); };
  R.$('#f-pausa').onclick = () => { R.som('clique'); R.acao('pausar').catch(R.erro); };

  // ---- widgets: a pessoa escolhe o que aparece embaixo do timer (guardado neste PC)
  const WIDGETS = [
    { id: 'focos', nome: 'Focos do último mês', desc: 'os quadradinhos de foco do perfil, das últimas 5 semanas', tipo: 'Perfil' },
    { id: 'horas', nome: 'Horas por dia', desc: 'quanto você focou em cada dia (gráfico, barras, quadrados, pontos ou números)', tipo: 'Analítico' },
    { id: 'hoje', nome: 'Foco de hoje', desc: 'hora a hora: foco subindo, tempo perdido descendo', tipo: 'Analítico' },
    { id: 'ganhos', nome: 'Ganhos e ritmo', desc: 'quanto já recebeu, R$/hora e quantas entregou no tempo estimado', tipo: 'Analítico' },
    { id: 'rank', nome: 'Meu elo', desc: 'seu elo no rank competitivo, RR e quanto falta pra subir', tipo: 'Ranking' },
    { id: 'fila', nome: 'Próximos da fila', desc: 'as próximas comissões; clique pra trabalhar nelas', tipo: 'Comissões' },
  ];
  const lerWidgets = () => {
    try {
      const v = JSON.parse(localStorage.getItem('foco-widgets'));
      if (Array.isArray(v)) return v.filter((id) => WIDGETS.some((w) => w.id === id));
    } catch (_) { /* padrao */ }
    return ['focos', 'rank'];
  };
  let meus = lerWidgets(), ultimosDados = null, comp = null, compEm = 0;
  // tamanho de cada widget: p (1 coluna), m (2 colunas), g (linha inteira); o conteudo cresce junto
  let tams = (() => { try { return JSON.parse(localStorage.getItem('foco-wg-tam')) || {}; } catch (_) { return {}; } })();
  const tamDe = (id) => (['p', 'm', 'g'].includes(tams[id]) ? tams[id] : 'p');
  const isoDia = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const salvarWidgets = () => { localStorage.setItem('foco-widgets', JSON.stringify(meus)); pintarWidgets(true); };
  const grade = R.$('#wg-grade');

  // widget de elo maior: as ultimas entregas/metas com o RR que cada uma deu (e as punicoes)
  function partidasHtml(lista, n) {
    const itens = lista.slice(0, n).map((x) => {
      const quando = [R.fmtData(String(x.quando).slice(0, 10)), ...(x.motivos || [])].join(' · ');
      return `<div class="wg-partida ${x.delta < 0 ? 'perdeu' : ''} ${x.tipo}"><span class="d">${x.delta > 0 ? '+' : ''}${x.delta}</span>
        <div><b>${R.esc(x.titulo)}</b><small>${R.esc(quando)}</small></div><em>${x.rr} RR</em></div>`;
    }).join('');
    return `<div class="wg-partidas">${itens || '<div class="apagado">Entregue uma comissão pra começar a ganhar RR.</div>'}</div>`;
  }

  function corpoWidget(id, d, t = 'p') {
    if (id === 'focos') {
      const semanas = { p: 5, m: 26, g: 53 }[t];
      const desde = new Date(); desde.setDate(desde.getDate() - semanas * 7);
      const dias = Object.fromEntries(Object.entries(d.focoDias || {}).filter(([k]) => k >= isoDia(desde)));
      const vals = Object.values(dias);
      const total = vals.reduce((a, b) => a + b, 0);
      const quando = { p: 'no último mês', m: 'em 6 meses', g: 'no último ano' }[t];
      return `${R.heatmap(dias, semanas)}<div class="wg-rodape"><span>${R.fmtHm(total)} ${quando}</span><span>${vals.length} dia${vals.length === 1 ? '' : 's'} com foco</span></div>`;
    }
    if (id === 'horas' || id === 'hoje') {     // grafico analitico com troca de jeito (grafico, barras, quadrados, pontos, numeros)
      const chave = `wg-${id}`;
      let serie, o, rodape;
      if (id === 'hoje') {
        const hh = (R.estado && R.estado.hojeHoras) || { f: Array(24).fill(0), p: Array(24).fill(0) };
        const agora = new Date().getHours(), n = { p: 8, m: 12, g: 24 }[t];
        serie = Array.from({ length: Math.min(n, agora + 1) }, (_, i) => { const h = agora - Math.min(n, agora + 1) + 1 + i; return { rot: `${h}h`, f: hh.f[h] || 0, p: hh.p[h] || 0, agora: h === agora }; });
        o = { max: 3600, cada: t === 'g' ? 2 : 1, unidade: 'hora' };
        const sf = hh.f.reduce((a, b) => a + b, 0), sp = hh.p.reduce((a, b) => a + b, 0);
        rodape = `<span>foco ${R.fmtHm(sf)} · perdido ${R.fmtHm(sp)}</span><span>${sf + sp ? `${Math.round((sf / (sf + sp)) * 100)}% de rendimento` : 'ainda sem foco hoje'}</span>`;
      } else {
        const n = { p: 14, m: 30, g: 60 }[t];
        const proc = Object.fromEntries((d.dias || []).map((x) => [x.dia, x.procrastinacao || 0]));
        const lista = Array.from({ length: n }, (_, i) => { const dt = new Date(); dt.setDate(dt.getDate() - (n - 1 - i)); const k = isoDia(dt); return { k, dt, f: (d.focoDias || {})[k] || 0, p: proc[k] || 0 }; });
        serie = lista.map((x, i) => ({ rot: String(x.dt.getDate()), f: x.f, p: x.p, agora: i === n - 1, dica: `${R.fmtData(x.k)} · foco ${R.fmtHm(x.f)}${x.p ? ` · perdido ${R.fmtHm(x.p)}` : ''}` }));
        o = { max: Math.max(3600, ...lista.map((x) => x.f)), cada: n <= 14 ? 1 : n <= 30 ? 3 : 5, unidade: 'dia' };
        const com = lista.filter((x) => x.f > 0);
        const media = com.reduce((a, x) => a + x.f, 0) / Math.max(1, com.length);
        const melhor = lista.reduce((a, x) => (x.f > a.f ? x : a), lista[0]);
        rodape = `<span>média ${R.fmtHm(media)} · ${com.length}/${n} dias</span><span>${melhor.f ? `melhor: ${R.fmtData(melhor.k)} · ${R.fmtHm(melhor.f)}` : ''}</span>`;
      }
      return `${R.gaBotoes(chave)}<div class="wg-ga" data-ga-wg="${id}">${R.gaDesenhar(serie, R.gaModo(chave), o)}</div><div class="wg-rodape">${rodape}</div>`;
    }
    if (id === 'horas' && t !== 'p') {        // maior: 30 ou 60 dias, tirados do foco por dia
      const n = t === 'm' ? 30 : 60;
      const lista = Array.from({ length: n }, (_, i) => { const dt = new Date(); dt.setDate(dt.getDate() - (n - 1 - i)); return { k: isoDia(dt), dt, total: (d.focoDias || {})[isoDia(dt)] || 0 }; });
      const max = Math.max(3600, ...lista.map((x) => x.total));
      const comFoco = lista.filter((x) => x.total > 0);
      const media = comFoco.reduce((a, x) => a + x.total, 0) / Math.max(1, comFoco.length);
      const melhor = lista.reduce((a, x) => (x.total > a.total ? x : a), lista[0]);
      const rotulo = (x, i) => (x.dt.getDate() === 1 || i === 0 || i === n - 1 || (n <= 30 && i % 5 === 0) ? x.dt.getDate() : '');
      return `<div class="wg-barras longo">${lista.map((x, i) => `<div class="${i === n - 1 ? 'hoje' : ''}" title="${R.fmtData(x.k)} · ${R.fmtHm(x.total)}">
        <i style="height:${Math.max(2, (x.total / max) * 100)}%"></i><span>${rotulo(x, i)}</span></div>`).join('')}</div>
        <div class="wg-rodape"><span>média ${R.fmtHm(media)} · ${comFoco.length}/${n} dias</span><span>melhor: ${R.fmtData(melhor.k)} · ${R.fmtHm(melhor.total)}</span></div>`;
    }
    if (id === 'horas') {
      const max = Math.max(3600, ...d.dias.map((x) => Math.max(x.total, x.meta)));
      const comFoco = d.dias.filter((x) => x.total > 0);
      const media = comFoco.reduce((a, x) => a + x.total, 0) / Math.max(1, comFoco.length);
      return `<div class="wg-barras">${d.dias.map((x, i) => `<div class="${i === d.dias.length - 1 ? 'hoje' : ''}" title="${R.fmtData(x.dia)} · ${R.fmtHm(x.total)}">
        <i class="${x.meta > 0 && x.total >= x.meta ? 'ok' : ''}" style="height:${Math.max(2, (x.total / max) * 100)}%"></i><span>${DIAS[x.semana]}</span></div>`).join('')}</div>
        <div class="wg-rodape"><span>média ${R.fmtHm(media)} nos dias com foco</span><span>${d.streak > 1 ? `${d.streak} dias seguidos na meta` : ''}</span></div>`;
    }
    if (id === 'ganhos') {
      const h = d.historico || {};
      const num = (rot, val) => `<div><small>${rot}</small><b>${val}</b></div>`;
      return `<div class="wg-nums">${num('RECEBIDO', h.valor ? R.fmtMoney(h.valor) : '—')}${num('R$/HORA', h.rph ? R.fmtMoney(h.rph) : '—')}
        ${num('ENTREGUES', String(h.qtd || 0))}${num('NO TEMPO ESTIMADO', h.dentro_est == null ? '—' : `${Math.round(h.dentro_est * 100)}%`)}</div>
        <div class="wg-rodape"><span>foco no mês: ${R.fmtHm(d.focoMes || 0)}</span></div>`;
    }
    if (id === 'rank') {
      if (!comp) return '<div class="apagado">carregando seu elo…</div>';
      const e = R.eloDe(comp.rr), pos = ((R.conta || {}).posicoes || {}).competitivo;
      const pct = e.div ? e.rrDiv : 100;
      return `<div class="wg-elo" style="--ec:${e.cor};--el:${e.clara}">${R.emblema(e, 72)}
        <div><b>${R.esc(R.nomeElo(e))}</b><small>${e.div ? `${e.rrDiv} / 100 RR` : `${e.rrDiv.toLocaleString('pt-BR')} RR acima do topo`}${pos ? ` · #${pos} no geral` : ''}</small>
        <div class="cp-barra"><i style="width:${pct}%"></i></div>
        <small>${e.prox ? `faltam ${e.prox} RR pra ${R.esc(R.nomeElo(R.eloDe(comp.rr + e.prox)))}` : 'topo: agora é disputar o #1'}</small></div></div>
        ${t === 'p' ? '' : partidasHtml(comp.partidas || [], t === 'm' ? 5 : 10)}`;
    }
    if (id === 'fila') {
      const fila = d.fila.filter((c) => !c.atual).slice(0, 4);
      return `<div class="prox-lista">${fila.length ? fila.map((c) => `
        <div class="prox" data-id="${c.id}">${R.avatar(c.cliente || c.descricao)}
          <div><b>${R.esc(c.cliente || c.descricao)}</b><small>${R.esc([c.descricao, c.horas_est ? `${c.horas_est}h` : '', c.valor ? R.fmtValor(c.valor, c.moeda) : ''].filter(Boolean).join(' · '))}</small></div>
          ${R.prazoChip(c)}</div>`).join('') : '<div class="apagado">Nada depois desta. 🎉</div>'}</div>`;
    }
    return '';
  }

  ['wg-horas', 'wg-hoje'].forEach((k) => R.gaAoTrocar(k, () => pintarWidgets(true)));
  const NOMES_TAM = { hoje: { p: 'Foco de hoje · 8 horas', m: 'Foco de hoje · 12 horas', g: 'Foco de hoje · o dia todo' }, focos: { m: 'Focos dos últimos 6 meses', g: 'Focos do último ano' }, horas: { p: 'Horas por dia · 14 dias', m: 'Horas por dia · 30 dias', g: 'Horas por dia · 60 dias' },
    rank: { m: 'Meu elo · últimas entregas', g: 'Meu elo · histórico de RR' } };
  const nomeDe = (w, t) => (NOMES_TAM[w.id] && NOMES_TAM[w.id][t]) || w.nome;

  function pintarWidgets(forcar) {
    const d = ultimosDados;
    if (!d || (R.movendoWidget && R.movendoWidget())) return;   // nao refaz a grade no meio do arrasto
    if (meus.includes('rank') && Date.now() - compEm > 60000) {
      compEm = Date.now();
      R.acao('competitivo').then((r) => { comp = r; pintarWidgets(true); }).catch(() => {});
    }
    if (!meus.length) {
      const vazio = '<div class="cartao wg-vazio"><b>Nenhum widget aqui.</b><span>Clique em “+ Widget” pra colocar focos do mês, analítico, seu elo…</span></div>';
      if (grade.dataset.h !== vazio) { grade.dataset.h = vazio; grade.innerHTML = vazio; }
      return;
    }
    const html = meus.map((id) => {
      const w = WIDGETS.find((x) => x.id === id);
      return `<div class="cartao wg t-${tamDe(id)}" data-id="${id}"><div class="kick wg-pega" title="Segure e arraste pra mudar de lugar"><span class="wg-alca" aria-hidden="true">⠿</span>${R.esc(nomeDe(w, tamDe(id)))} <span class="wg-tipo">${w.tipo}</span>
        <span class="wg-tam" title="Tamanho do widget">${['p', 'm', 'g'].map((x) => `<button data-t="${x}" class="${tamDe(id) === x ? 'on' : ''}">${x.toUpperCase()}</button>`).join('')}</span>
        <button class="wg-x" title="Tirar este widget">✕</button></div><div class="wg-corpo">${corpoWidget(id, d, tamDe(id))}</div>
        <div class="wg-lado" title="Puxe pro lado pra aumentar ou diminuir"><i></i><b></b></div></div>`;
    }).join('');
    if (!forcar && grade.dataset.h === html) return;
    grade.dataset.h = html;
    grade.innerHTML = html;
    R.$$('.wg-x', grade).forEach((b) => {
      b.onclick = () => { meus = meus.filter((id) => id !== b.closest('.wg').dataset.id); R.som('clique'); salvarWidgets(); };
    });
    R.$$('.wg-tam button', grade).forEach((b) => {
      b.onclick = () => {
        const id = b.closest('.wg').dataset.id;
        if (tamDe(id) === b.dataset.t) return;
        R.som('clique'); tams = { ...tams, [id]: b.dataset.t };
        localStorage.setItem('foco-wg-tam', JSON.stringify(tams));
        flip(() => pintarWidgets(true));
      };
    });
    R.$$('.prox', grade).forEach((el) => { el.onclick = () => { R.som('clique'); R.acao('trabalharEm', el.dataset.id).catch(R.erro); }; });
  }

  // ---- mover: segura pelo titulo e arrasta; os outros abrem espaco na hora (animado) e ao soltar ele encaixa
  let arrasto = null;   // { el, fantasma, dx, dy, pid }
  const cartoes = () => R.$$('.wg', grade);
  function flip(mudar) {
    const antes = new Map(cartoes().map((c) => [c.dataset.id, c.getBoundingClientRect()]));   // por id: a grade pode ser refeita no meio
    mudar();
    for (const c of cartoes()) {
      const a = antes.get(c.dataset.id);
      if (!a || c === (arrasto && arrasto.el)) continue;
      const b = c.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(a.width - b.width) > 2) {        // mudou de tamanho: estica a partir do lado esquerdo, com um brilho
        c.animate([{ width: `${a.width}px`, height: `${a.height}px`, transform: `translate(${dx}px, ${dy}px)` },
          { width: `${b.width}px`, height: `${b.height}px`, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.33,1,.68,1)' });
        c.classList.remove('wg-cresceu'); void c.offsetWidth; c.classList.add('wg-cresceu');
        setTimeout(() => c.classList.remove('wg-cresceu'), 700);
      } else if (dx || dy) c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
  }
  grade.addEventListener('pointerdown', (e) => {
    const pega = e.target.closest('.wg-pega');
    if (!pega || e.button !== 0 || e.target.closest('.wg-x, .wg-tam, button')) return;
    const el = pega.closest('.wg');
    const r = el.getBoundingClientRect();
    e.preventDefault();
    const fantasma = el.cloneNode(true);
    fantasma.classList.add('wg-fantasma');
    Object.assign(fantasma.style, { width: `${r.width}px`, height: `${r.height}px`, left: `${r.left}px`, top: `${r.top}px` });
    document.body.appendChild(fantasma);
    el.classList.add('wg-vaga');
    arrasto = { el, fantasma, dx: e.clientX - r.left, dy: e.clientY - r.top, pid: e.pointerId };
    try { grade.setPointerCapture(e.pointerId); } catch { /* evento sintetico */ }
    document.body.classList.add('wg-movendo');
  });
  grade.addEventListener('pointermove', (e) => {
    if (!arrasto || e.pointerId !== arrasto.pid) return;
    const { el, fantasma } = arrasto;
    fantasma.style.left = `${e.clientX - arrasto.dx}px`;
    fantasma.style.top = `${e.clientY - arrasto.dy}px`;
    // cartao embaixo do mouse (o fantasma nao conta: pointer-events none)
    const sob = document.elementFromPoint(e.clientX, e.clientY);
    const alvo = sob && sob.closest('.wg');
    if (!alvo || alvo === el || !grade.contains(alvo) || alvo.getAnimations().length) return;
    const lista = cartoes();
    const iEl = lista.indexOf(el), iAlvo = lista.indexOf(alvo);
    flip(() => grade.insertBefore(el, iEl < iAlvo ? alvo.nextSibling : alvo));
  });
  function soltar(e) {
    if (!arrasto || (e && e.pointerId !== arrasto.pid)) return;
    const { el, fantasma } = arrasto;
    const r = el.getBoundingClientRect();
    const fr = fantasma.getBoundingClientRect();
    arrasto = null;
    document.body.classList.remove('wg-movendo');
    let feito = false;
    const fim = () => { if (feito) return; feito = true; fantasma.remove(); el.classList.remove('wg-vaga'); };
    setTimeout(fim, 260);          // garantia: janela escondida/minimizada pode nao rodar a animacao
    fantasma.animate([{ left: `${fr.left}px`, top: `${fr.top}px` }, { left: `${r.left}px`, top: `${r.top}px` }], { duration: 180, easing: 'ease-out', fill: 'forwards' })
      .finished.then(fim, fim);
    const ordem = cartoes().map((c) => c.dataset.id);
    if (ordem.join() !== meus.join()) {
      meus = ordem;
      localStorage.setItem('foco-widgets', JSON.stringify(meus));
      grade.dataset.h = '';          // a proxima pintura refaz o html na ordem nova
      R.som('clique');
    }
  }
  grade.addEventListener('pointerup', soltar);
  grade.addEventListener('pointercancel', soltar);
  // ---- aumentar puxando pro lado
  let puxando = null;   // { el, x0, w0, col, gap, ncol, pid, alvo }
  function tamPorLargura(w, col, gap, ncol) {
    const span = Math.max(1, Math.min(ncol, Math.round((w + gap) / (col + gap))));
    return span >= ncol && ncol > 2 ? 'g' : span >= 2 ? (ncol <= 2 ? 'g' : 'm') : 'p';
  }
  grade.addEventListener('pointerdown', (e) => {
    const lado = e.target.closest('.wg-lado');
    if (!lado || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const el = lado.closest('.wg'), r = el.getBoundingClientRect();
    const cs = getComputedStyle(grade);
    const cols = cs.gridTemplateColumns.split(' ').map(parseFloat).filter((x) => x > 0);
    puxando = { el, x0: e.clientX, w0: r.width, col: cols[0] || r.width, gap: parseFloat(cs.columnGap) || 14, ncol: cols.length || 1, pid: e.pointerId,
      max: grade.getBoundingClientRect().right - r.left, alvo: tamDe(el.dataset.id) };
    el.classList.add('wg-puxando');
    try { grade.setPointerCapture(e.pointerId); } catch { /* evento sintetico */ }
    document.body.classList.add('wg-esticando');
  }, true);
  grade.addEventListener('pointermove', (e) => {
    if (!puxando || e.pointerId !== puxando.pid) return;
    const p = puxando;
    const w = Math.max(p.col * 0.8, Math.min(p.max, p.w0 + e.clientX - p.x0));
    p.el.style.width = `${w}px`;
    const t = tamPorLargura(w, p.col, p.gap, p.ncol);
    if (t !== p.alvo) { p.alvo = t; R.som('clique'); }
    p.el.dataset.alvo = { p: 'PEQUENO', m: 'MÉDIO', g: 'GRANDE' }[t];
  }, true);
  function soltarLado(e) {
    if (!puxando || (e && e.pointerId !== puxando.pid)) return;
    const { el, alvo } = puxando;
    puxando = null;
    document.body.classList.remove('wg-esticando');
    const antes = el.getBoundingClientRect();
    el.classList.remove('wg-puxando'); el.style.width = ''; delete el.dataset.alvo;
    const id = el.dataset.id;
    if (alvo === tamDe(id)) {                       // nao mudou: volta pro tamanho dele, animado
      const depois = el.getBoundingClientRect();
      el.animate([{ width: `${antes.width}px` }, { width: `${depois.width}px` }], { duration: 300, easing: 'cubic-bezier(.33,1,.68,1)' });
      return;
    }
    tams = { ...tams, [id]: alvo };
    localStorage.setItem('foco-wg-tam', JSON.stringify(tams));
    // o proprio cartao parte da largura em que foi solto
    const larg0 = antes.width;
    flip(() => pintarWidgets(true));
    const novo = R.$(`.wg[data-id="${id}"]`, grade);
    if (novo) {
      const fim = novo.getBoundingClientRect();
      novo.getAnimations().forEach((a) => a.cancel());
      novo.animate([{ width: `${larg0}px` }, { width: `${fim.width}px` }], { duration: 420, easing: 'cubic-bezier(.33,1,.68,1)' });
      novo.classList.add('wg-cresceu'); setTimeout(() => novo.classList.remove('wg-cresceu'), 700);
    }
  }
  grade.addEventListener('pointerup', soltarLado, true);
  grade.addEventListener('pointercancel', soltarLado, true);
  R.movendoWidget = () => !!arrasto || !!puxando;

  R.$('#wg-add').onclick = () => {
    R.modal(`<h3 class="fs-tit">Widgets do Foco<small>escolha o que aparece embaixo do timer</small></h3>
      <div class="wg-lista">${WIDGETS.map((w) => `<button class="wg-op${meus.includes(w.id) ? ' on' : ''}" data-id="${w.id}">
        <span class="wg-tipo">${w.tipo}</span><b>${R.esc(w.nome)}</b><small>${R.esc(w.desc)}</small><i class="wg-marca"></i></button>`).join('')}</div>
      <div class="bts"><button class="btn primario" id="wg-ok">Pronto</button></div>`, (caixa, fechar) => {
      R.$$('.wg-op', caixa).forEach((b) => {
        b.onclick = () => {
          const id = b.dataset.id;
          meus = meus.includes(id) ? meus.filter((x) => x !== id) : [...meus, id];
          b.classList.toggle('on', meus.includes(id));
          R.som('clique'); salvarWidgets();
        };
      });
      R.$('#wg-ok', caixa).onclick = fechar;
    });
  };

  // ---- pintar com o estado (1x por segundo)
  R.paginas.foco = {
    estado(e) {
      const [txt, cls] = (ESTADO_TXT[e.estado] || ESTADO_TXT.fora)(e);
      const est = R.$('#f-estado');
      est.textContent = `● ${txt}`;
      est.className = `chip ${cls}`;
      R.$('#hero').classList.toggle('ao-vivo-on', e.estado === 'ativo');
      R.$('#hero').classList.toggle('em-pausa', e.estado === 'pausa');
      const bp = R.$('#f-pausa');
      bp.textContent = e.estado === 'pausa' ? '▶ Voltar' : '⏸ Pausar';
      bp.classList.toggle('primario', e.estado === 'pausa');
      const blend = R.$('#f-blend');
      const b = e.blender;
      blend.textContent = b ? `${b.projeto || 'não salvo'}${b.tris != null ? ` · ${b.tris.toLocaleString('pt-BR')} tris` : ''}` : '';
      blend.style.display = b ? '' : 'none';
      const c = e.atual;
      const cl = R.$('#f-cliente');
      const chave = c ? c.id : '';
      if (cl.dataset.id !== chave) {
        cl.dataset.id = chave;
        cl.innerHTML = c ? `${R.avatar(c.cliente || c.descricao)}<div><h2>${R.esc(c.cliente || c.descricao || '(sem nome)')}</h2>
          <p>${R.esc([c.descricao, c.tipo].filter(Boolean).join(' · '))}</p></div>`
          : `<div><h2>Fila vazia</h2><p>Adicione uma comissão aqui embaixo pra começar a contar.</p></div>`;
        cl.animate([{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 400, easing: 'ease-out' });
      }
      R.$('#f-entregar').disabled = !c;
      R.$('#f-editar').disabled = !c;
      R.$('#f-pular').disabled = !(c && e.proximo);
      relogio(c ? c.segundos : 0);
      const est_ = c ? Number(c.horas_est || 0) * 3600 : 0;
      const pct = est_ ? Math.min(1, c.segundos / est_) : 0;
      const barra = R.$('#f-barra');
      barra.firstElementChild.style.width = `${pct * 100}%`;
      barra.classList.toggle('ativa', e.estado === 'ativo');
      barra.classList.toggle('passou', !!(est_ && c.segundos > est_));
      R.$('#f-est').textContent = est_ ? `${Math.round(pct * 100)}% de ${R.fmtHm(est_)} estimadas` : 'sem estimativa de horas';
      R.$('#f-falta').textContent = est_ ? (c.segundos > est_ ? `passou ${R.fmtHm(c.segundos - est_)}` : `faltam ${R.fmtHm(est_ - c.segundos)}`) : '';
      const pz = R.$('#f-prazo');
      pz.textContent = c ? (c.prazo ? `prazo ${R.fmtData(c.prazo)}` : 'sem prazo') : '';
      pz.style.display = c ? '' : 'none';
      R.$('#f-hoje-nela').textContent = R.fmtHm(c ? (e.hojePor[c.id] || 0) : 0);
      R.$('#f-valor').textContent = c && c.valor ? R.fmtValor(c.valor, c.moeda) : '—';
      R.$('#f-rph').textContent = c && c.valor && c.horas_est && (c.moeda || 'BRL') === 'BRL' ? R.fmtMoney(c.valor / c.horas_est) : '—';
      // anel da meta
      const meta = e.meta || 0;
      const k = meta ? Math.min(1, e.hoje / meta) : 0;
      R.$('#f-prog').style.strokeDashoffset = 314.16 * (1 - k);
      R.$('#f-anel').classList.toggle('batida', meta > 0 && e.hoje >= meta);
      R.$('#f-hoje').textContent = R.fmtHm(e.hoje);
      R.$('#f-meta').textContent = e.folga ? 'dia de folga' : meta ? `de ${R.fmtHm(meta)}` : 'sem meta';
      R.$('#f-pct').textContent = meta ? (e.hoje >= meta ? 'META BATIDA ✔' : `${Math.round(k * 100)}%`) : '';
      // alerta
      const al = R.$('#f-alerta');
      let html = '';
      if (e.estado === 'distraido') html = `<div class="alerta mau">📵 Você está no ${R.esc(e.onde)} há ${R.fmtDur(e.procSeg)}. Volta pro ${R.esc(e.app)}!</div>`;
      else if (e.alertas.length) html = `<div class="alerta mau">⚠ ${R.esc(e.alertas.join('  ·  '))}</div>`;
      else if (meta && e.hoje < meta) html = `<div class="alerta bom">⚡ Faltam ${R.fmtHm(meta - e.hoje)} pra bater a meta de hoje. Bora!</div>`;
      else if (meta && e.hoje >= meta) html = `<div class="alerta ouro">🔥 Meta batida${e.streak > 1 ? ` · ${e.streak} dias seguidos` : ''}. O que vier agora é adiantamento.</div>`;
      if (al.dataset.h !== html) { al.dataset.h = html; al.innerHTML = html; }
      R.$('#foco-antigo').innerHTML = e.antigoAberto
        ? '<div class="alerta ouro banner-antigo">⚠ O RADEON antigo (Python) está aberto. Feche ele para o timer contar aqui (senão contaria em dobro).</div>' : '';
    },
    dados(d) {
      ultimosDados = d; pintarWidgets();
      // ultimos 7 dias
      const ult = d.dias.slice(-7);
      const max = Math.max(1, ...ult.map((x) => Math.max(x.total, x.meta)));
      R.$('#f-semana').innerHTML = ult.map((x, i) => {
        const cls = x.meta > 0 && x.total >= x.meta ? 'ok' : x.total > 0 ? 'parcial' : '';
        return `<div class="${i === 6 ? 'hoje' : ''}" title="${R.fmtData(x.dia)} · ${R.fmtHm(x.total)}"><i class="${cls}" style="height:${Math.max(3, (x.total / max) * 34)}px"></i><span>${DIAS[x.semana]}</span></div>`;
      }).join('');
    },
  };
})();
