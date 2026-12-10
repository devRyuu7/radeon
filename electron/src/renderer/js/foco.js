// Aba FOCO: a comissao atual, o cronometro, a meta do dia e o adicionar rapido.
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
    <div class="grade g2 mt entra">
      <div class="cartao">
        <div class="kick">Próximos na fila <span class="dir">clique para trabalhar nele</span></div>
        <div class="prox-lista" id="f-prox"></div>
      </div>
      <div class="cartao">
        <div class="kick">Adicionar rápido <span class="dir">Ctrl+N</span></div>
        <div class="rapido">
          <input type="text" id="f-rapido" placeholder="Ana dragão 850 sexta 12h" spellcheck="false">
          <button class="btn primario" id="f-add">+</button>
        </div>
        <div class="previa-rapida" id="f-previa"></div>
        <div class="exemplos">cliente · o que é · valor · prazo · horas — e Enter<br>
          <code>Bruno rig robô 400 +2 5h</code> · <code>Carla render garrafa 1.200,00 15/12 4h</code></div>
      </div>
    </div>`;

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
  const inp = R.$('#f-rapido');
  const previa = R.$('#f-previa');
  let tPrevia = null;
  inp.addEventListener('input', () => {
    clearTimeout(tPrevia);
    tPrevia = setTimeout(async () => {
      const t = inp.value.trim();
      if (!t) { previa.innerHTML = ''; return; }
      const p = await R.acao('previaRapida', t);
      if (p.erro) { previa.innerHTML = `<span class="chip acc">${R.esc(p.erro)}</span>`; return; }
      const ch = [['cliente', p.cliente], ['', p.descricao], ['', p.tipo], ['acc', p.valor ? R.fmtValor(p.valor, p.moeda) : ''],
        ['laranja', p.prazo ? R.fmtData(p.prazo) : ''], ['', p.horas_est ? `${+p.horas_est.toFixed(2)}h` : ''],
        ['apagado', p.apelido ? `#${p.apelido}` : '']];
      previa.innerHTML = ch.filter(([, v]) => v).map(([c, v]) => `<span class="chip ${c}">${R.esc(v)}</span>`).join('');
    }, 120);
  });
  async function adicionar() {
    const t = inp.value.trim();
    if (!t) return;
    try {
      const c = await R.acao('adicionarRapido', t);
      inp.value = ''; previa.innerHTML = '';
      R.som('adicionar');
      R.aviso('Na fila', R.label(c), 'ok', [], 3);
    } catch (e) { R.som('erro'); R.erro(e); }
  }
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') adicionar(); });
  R.$('#f-add').onclick = adicionar;
  R.$$('.exemplos code', pg).forEach((c) => { c.onclick = () => { inp.value = c.textContent; inp.dispatchEvent(new Event('input')); inp.focus(); }; });
  R.focarRapido = () => { inp.focus(); inp.select(); };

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
      // proximos
      const fila = d.fila.filter((c) => !c.atual).slice(0, 4);
      R.$('#f-prox').innerHTML = fila.length ? fila.map((c) => `
        <div class="prox" data-id="${c.id}">${R.avatar(c.cliente || c.descricao)}
          <div><b>${R.esc(c.cliente || c.descricao)}</b><small>${R.esc([c.descricao, c.horas_est ? `${c.horas_est}h` : '', c.valor ? R.fmtValor(c.valor, c.moeda) : ''].filter(Boolean).join(' · '))}</small></div>
          ${R.prazoChip(c)}</div>`).join('') : '<div class="apagado">Nada depois desta. 🎉</div>';
      R.$$('.prox', pg).forEach((el) => { el.onclick = () => { R.som('clique'); R.acao('trabalharEm', el.dataset.id).catch(R.erro); }; });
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
