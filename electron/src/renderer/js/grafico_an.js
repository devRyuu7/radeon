// Grafico analitico com 5 jeitos de ver (grafico, barras, quadrados, pontos, numeros).
// Usado no painel ao vivo do Analitico e nos widgets de horas. Foco sobe (laranja), tempo perdido desce (vermelho).
'use strict';

(() => {
  const MODOS = [['grafico', 'Gráfico'], ['barras', 'Barras'], ['quadrados', 'Quadrados'], ['pontos', 'Pontos'], ['numeros', 'Números']];
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dur = (s) => (R.fmtDur ? R.fmtDur(Math.round(s)) : `${Math.round(s)}s`);

  /** qual modo esta escolhido pra esta chave (fica salvo) */
  R.gaModo = (chave) => { const m = localStorage.getItem(`ga-${chave}`); return MODOS.some((x) => x[0] === m) ? m : 'grafico'; };

  /** botoes de troca de modo. Clique: salva e chama aoTrocar(modo) */
  R.gaBotoes = (chave) => `<div class="ga-modos" data-ga="${esc(chave)}">${MODOS.map(([m, nome]) =>
    `<button type="button" data-m="${m}" class="${R.gaModo(chave) === m ? 'on' : ''}">${nome}</button>`).join('')}</div>`;
  const ouvintes = {};
  R.gaAoTrocar = (chave, fn) => { (ouvintes[chave] = ouvintes[chave] || []).push(fn); };
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('.ga-modos button');
    if (!b) return;
    ev.stopPropagation();
    const box = b.parentElement, chave = box.dataset.ga;
    localStorage.setItem(`ga-${chave}`, b.dataset.m);
    document.querySelectorAll(`.ga-modos[data-ga="${CSS.escape(chave)}"] button`).forEach((x) => x.classList.toggle('on', x.dataset.m === b.dataset.m));
    if (R.som) R.som('clique');
    (ouvintes[chave] || []).forEach((fn) => fn(b.dataset.m));
  }, true);

  /**
   * serie: [{ rot, f, p, dica, agora }]  (f e p em segundos)
   * o: { max (segundos que enchem a coluna), cada (rotulo a cada N colunas), unidade ('min'|'hora'|'dia') }
   */
  R.gaDesenhar = (serie, modo, o = {}) => {
    const n = serie.length || 1;
    const max = o.max || Math.max(1, ...serie.map((x) => Math.max(x.f || 0, x.p || 0)));
    if (modo === 'numeros') return numeros(serie, o);
    // poucas colunas espalham pela largura toda; a barra/quadrado fica com largura fixa no meio da coluna
    const W = Math.max(600, n * 12), cw = W / n, H = 86, mid = 54, sobe = 48, desce = 22;
    const bw = Math.min(cw - 4, 14), bx = (i) => i * cw + (cw - bw) / 2;
    const fr = (v) => Math.min(1, (v || 0) / max);
    const cx = (i) => i * cw + cw / 2;
    const cada = o.cada || Math.max(1, Math.ceil(n / 12));
    let s = `<line x1="0" y1="${mid}" x2="${W}" y2="${mid}" class="ga-meio"/>`;
    const dica = (x) => `<title>${esc(x.dica || `${x.rot} · foco ${dur(x.f)}${x.p ? ` · perdido ${dur(x.p)}` : ''}`)}</title>`;
    if (modo === 'grafico') {
      const pf = serie.map((x, i) => [cx(i), mid - fr(x.f) * sobe]), pp = serie.map((x, i) => [cx(i), mid + fr(x.p) * desce]);
      const linha = (ps) => ps.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
      const area = (ps) => `${linha(ps)} L${ps[ps.length - 1][0]},${mid} L${ps[0][0]},${mid} Z`;
      s += `<path d="${area(pf)}" class="ga-af"/><path d="${area(pp)}" class="ga-ap"/><path d="${linha(pf)}" class="ga-lf"/><path d="${linha(pp)}" class="ga-lp"/>`;
      serie.forEach((x, i) => { if (x.agora || n <= 31) s += `<circle cx="${cx(i)}" cy="${pf[i][1]}" r="${x.agora ? 2.8 : 1.5}" class="ga-f${x.agora ? ' agora' : ''}">${dica(x)}</circle>`; });
      serie.forEach((x, i) => { s += `<rect x="${i * cw}" y="0" width="${cw}" height="${H - 12}" class="ga-alvo">${dica(x)}</rect>`; });
    } else if (modo === 'quadrados') {
      const N = 6, q = (sobe + desce) / N;
      serie.forEach((x, i) => {
        const nf = Math.round(fr(x.f) * N), np = Math.min(N - nf, Math.round(fr(x.p) * N));
        for (let k = 0; k < N; k++) {
          const cls = k < nf ? 'ga-qf' : k < nf + np ? 'ga-qp' : 'ga-q0';
          s += `<rect x="${bx(i)}" y="${mid + desce - (k + 1) * q + 1}" width="${bw}" height="${q - 2}" rx="1.5" class="${cls}${x.agora && k < nf ? ' agora' : ''}">${dica(x)}</rect>`;
        }
      });
    } else if (modo === 'pontos') {
      serie.forEach((x, i) => {
        if (x.f) s += `<circle cx="${cx(i)}" cy="${mid - 3 - fr(x.f) * (sobe - 8)}" r="${1.8 + fr(x.f) * 3.4}" class="ga-f${x.agora ? ' agora' : ''}">${dica(x)}</circle>`;
        else s += `<circle cx="${cx(i)}" cy="${mid}" r="1" class="ga-q0">${dica(x)}</circle>`;
        if (x.p) s += `<circle cx="${cx(i)}" cy="${mid + 3 + fr(x.p) * (desce - 6)}" r="${1.6 + fr(x.p) * 2.6}" class="ga-p">${dica(x)}</circle>`;
      });
    } else {                              // barras
      serie.forEach((x, i) => {
        const hf = x.f ? Math.max(1.2, fr(x.f) * sobe) : 0, hp = x.p ? Math.max(1.2, fr(x.p) * desce) : 0;
        s += `<rect x="${bx(i)}" y="${mid - hf}" width="${bw}" height="${hf}" rx="1.5" class="ga-f${x.agora ? ' agora' : ''}">${dica(x)}</rect>`;
        if (hp) s += `<rect x="${bx(i)}" y="${mid}" width="${bw}" height="${hp}" rx="1.5" class="ga-p">${dica(x)}</rect>`;
        if (!x.f && !x.p) s += `<rect x="${i * cw}" y="0" width="${cw}" height="${H - 12}" class="ga-alvo">${dica(x)}</rect>`;
      });
    }
    serie.forEach((x, i) => { if (i % cada === 0 || x.agora || i === n - 1) s += `<text x="${cx(i)}" y="${H - 1}" class="ga-rot${x.agora ? ' agora' : ''}">${esc(x.rot)}</text>`; });
    return `<svg class="ga-svg ga-${modo}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${s}</svg>`;
  };

  function numeros(serie, o) {
    const f = serie.reduce((a, x) => a + (x.f || 0), 0), p = serie.reduce((a, x) => a + (x.p || 0), 0);
    const r = f + p > 0 ? Math.round((f / (f + p)) * 100) : null;
    const melhor = serie.reduce((m, x) => ((x.f || 0) > (m ? m.f || 0 : 0) ? x : m), null);
    const pior = serie.reduce((m, x) => ((x.p || 0) > (m ? m.p || 0 : 0) ? x : m), null);
    const com = serie.filter((x) => (x.f || 0) > 0).length;
    const agora = serie.find((x) => x.agora) || serie[serie.length - 1];
    const un = { min: 'minutos', hora: 'horas', dia: 'dias' }[o.unidade] || 'colunas';
    const c = (rot, val, cls = '') => `<div class="${cls}"><small>${rot}</small><b>${esc(val)}</b></div>`;
    return `<div class="ga-num">${c('RENDIMENTO', r == null ? '—' : `${r}%`, `grande ${r == null ? '' : r >= 80 ? 'bom' : r < 60 ? 'ruim' : 'meh'}`)}
      ${c('FOCO', dur(f))}${c('PERDIDO', dur(p), p ? 'ruim' : '')}
      ${c(`MELHOR (${o.unidade || 'coluna'})`, melhor ? `${melhor.rot} · ${dur(melhor.f)}` : '—')}
      ${c(`${un.toUpperCase()} COM FOCO`, `${com} de ${serie.length}`)}
      ${c('ONDE MAIS VACILOU', pior ? `${pior.rot} · ${dur(pior.p)}` : 'nada 👊', pior ? 'ruim' : 'bom')}
      ${c('AGORA', agora ? `${agora.rot} · ${dur(agora.f || 0)}` : '—')}</div>`;
  }
})();
