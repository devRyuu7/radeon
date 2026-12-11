// Aba HOJE E METAS: meta do dia, sequencia, ritmo por prazo, ultimos 14 dias e fases do trabalho.
'use strict';

(() => {
  const pg = R.$('#pg-hoje');
  const SEM = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
  const FASE_COR = { modelagem: '#ff1f3d', escultura: '#ff9f1a', pintura: '#c2185b', textura: '#7c4dff', materiais: '#00a88f',
    render: '#2979ff', uv: '#ffcc33', referencias: '#8c8c92', teste: '#22dd55', outro: '#5a5a62' };
  pg.innerHTML = `
    <div class="cab entra"><h1><small>01 · Trabalho</small>Hoje e metas</h1></div>
    <div class="grade g4 entra">
      <div class="cartao hud tile"><small>Meta de hoje</small><b id="h-meta">—</b><span id="h-meta-sub"></span></div>
      <div class="cartao hud tile"><small>Sequência</small><b id="h-seq">0</b><span>dias batendo a meta</span></div>
      <div class="cartao hud tile"><small>Ganho no mês</small><b id="h-mes">R$ 0,00</b><span id="h-mes-sub"></span></div>
      <div class="cartao hud tile"><small>Ganho por hora</small><b id="h-hora">—</b><span>no mês, pelo foco contado</span></div>
    </div>
    <div class="cartao mt entra"><div class="kick">Últimos 14 dias <span class="dir">listrado = procrastinação · tracejado = meta</span></div>
      ${R.gaBotoes('analitico')}<div class="grafico" id="h-graf"></div></div>
    <div class="grade hoje-baixo mt entra">
      <div class="cartao"><div class="kick">Ritmo por prazo <span class="dir">horas/dia para entregar tudo em dia</span></div><div id="h-prazos"></div></div>
      <div class="cartao"><div class="kick">Onde foi o tempo hoje</div><div class="fases" id="h-fases"></div><div class="legenda" id="h-leg"></div></div>
    </div>`;

  const TAXAS = { BRL: 1, USD: 5.4, ROBUX: 0.0189 };
  const hojeKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  R.paginas.hoje = {
    estado(e) {
      R.$('#h-meta').textContent = e.folga ? 'folga' : e.meta ? R.fmtHm(e.meta) : '—';
      R.$('#h-meta-sub').textContent = e.meta && e.hoje < e.meta ? `faltam ${R.fmtHm(e.meta - e.hoje)}` : e.meta ? 'batida ✔' : 'sem prazos na fila';
      R.contar(R.$('#h-seq'), e.streak);
      const tot = Object.values(e.hojeFases).reduce((a, b) => a + b, 0);
      const chave = JSON.stringify(Object.entries(e.hojeFases).map(([k, v]) => [k, Math.round(v / 60)]));
      const fz = R.$('#h-fases');
      if (fz.dataset.k !== chave) {
        fz.dataset.k = chave;
        fz.innerHTML = tot ? Object.entries(e.hojeFases).sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `<i style="flex-grow:${v};background:${FASE_COR[k] || '#5a5a62'}" title="${k}: ${R.fmtHm(v)}"></i>`).join('')
          : '<i style="flex-grow:1;background:var(--card2)"></i>';
        R.$('#h-leg').innerHTML = tot ? Object.entries(e.hojeFases).sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `<span style="--c:${FASE_COR[k] || '#5a5a62'}">${k} · ${R.fmtHm(v)}</span>`).join('')
          : '<span class="apagado">Nada contado ainda hoje.</span>';
      }
    },
    dados(d) {
      // ganho do mes (convertido pra R$) e quanto rendeu cada hora de foco
      const taxas = { ...TAXAS, ...(d.cfg.taxas_brl || {}) };
      const mes = hojeKey().slice(0, 7);
      const doMes = (d.feitas || []).filter((c) => String(c.concluido || '').slice(0, 7) === mes);
      const brl = doMes.reduce((s, c) => s + Number(c.valor || 0) * (taxas[c.moeda] ?? 1), 0);
      const focoMes = d.focoMes || 0;
      R.$('#h-mes').textContent = R.fmtMoney(brl);
      R.$('#h-mes-sub').textContent = `${doMes.length} entrega${doMes.length === 1 ? '' : 's'} no mês`;
      R.$('#h-hora').textContent = focoMes >= 600 ? `${R.fmtMoney(brl / (focoMes / 3600))}/h` : '—';
      const max = Math.max(3600, ...d.dias.map((x) => Math.max(x.total, x.meta)));
      const g = R.$('#h-graf');
      // mesmo jeito escolhido no Analitico (grafico, quadrados, pontos, numeros); "barras" e o grafico classico com a meta
      const modo = R.gaModo('analitico');
      g.classList.toggle('ga-no-lugar', modo !== 'barras');
      if (modo !== 'barras') {
        g.innerHTML = R.gaDesenhar(d.dias.map((x, i) => ({ rot: SEM[x.semana], f: x.total, p: x.procrastinacao || 0, agora: i === d.dias.length - 1,
          dica: `${R.fmtData(x.dia)} · ${R.fmtHm(x.total)}${x.meta ? ` / meta ${R.fmtHm(x.meta)}` : ''}${x.procrastinacao ? ` · perdido ${R.fmtHm(x.procrastinacao)}` : ''}` })),
        modo, { max, cada: 1, unidade: 'dia' });
      } else g.innerHTML = d.dias.map((x, i) => {
        const cls = !x.trabalha && !x.total ? 'folga' : x.meta > 0 && x.total >= x.meta ? 'ok' : x.total > 0 ? 'parcial' : '';
        const h = (x.total / max) * 100;
        const proc = x.total ? Math.min(100, (x.procrastinacao / Math.max(x.total, 1)) * 100) : 0;
        return `<div class="col${i === d.dias.length - 1 ? ' hoje' : ''}">
          <div class="dica">${R.fmtData(x.dia)} · ${R.fmtHm(x.total)}${x.meta ? ` / ${R.fmtHm(x.meta)}` : ''}</div>
          <div class="area">${x.meta ? `<div class="metalinha" style="bottom:${(x.meta / max) * 100}%"></div>` : ''}
          <div class="bar ${cls}" data-h="${h}"><div class="proc" style="height:${proc}%"></div></div></div>
          <span>${SEM[x.semana]}</span></div>`;
      }).join('');
      requestAnimationFrame(() => R.$$('.bar', g).forEach((b) => { b.style.height = `${b.dataset.h}%`; }));
      const ls = d.metas.linhas;
      R.$('#h-prazos').innerHTML = ls.length ? ls.map((l) => {
        const crit = l.id === d.metas.critico;
        const pct = d.metas.necessario ? (l.ritmo / d.metas.necessario) * 100 : 0;
        const quando = l.dias < 0 ? `atrasada ${-l.dias}d` : l.dias === 0 ? 'hoje' : `em ${l.dias}d`;
        return `<div class="prazo-linha${crit ? ' critico' : ''}"><b>${R.esc(l.label)}</b>
          <span class="mudo">${R.fmtData(l.prazo)} · ${quando}</span>
          <div class="barrinha"><i style="width:${pct}%"></i></div>
          <span class="num">${R.fmtHm(l.ritmo)}/dia</span></div>`;
      }).join('') : '<div class="apagado" style="padding:14px 0">Nenhuma comissão com prazo na fila.</div>';
    },
  };
  R.gaAoTrocar('analitico', () => { if (R.dados) R.paginas.hoje.dados(R.dados); });
})();
