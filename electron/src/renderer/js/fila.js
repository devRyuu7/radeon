// Aba FILA: arrastar pra reordenar, trabalhar, editar, entregar, remover; formulario de comissao.
'use strict';

(() => {
  const pg = R.$('#pg-fila');
  const TIPOS = ['modelo', 'rig', 'textura', 'render', 'animação', 'cenário', 'personagem', 'outro'];
  const DICA_IA = 'Dica: você pode pedir para uma IA (ChatGPT, Claude…) montar essa planilha pra você: cole suas conversas com clientes ou suas anotações e peça para ela preencher nas colunas da planilha base. Depois é só importar.';
  pg.innerHTML = `
    <div class="cab entra"><h1><small>01 · Trabalho</small>Comissões</h1>
      <div class="dir"><input type="text" class="busca" id="fl-busca" placeholder="buscar…" spellcheck="false">
      <button class="btn primario" id="fl-nova">+ Nova comissão</button></div></div>
    <div class="cartao fl-rapido entra">
      <div class="kick">Adicionar rápido <span class="dir">Ctrl+N</span></div>
      <div class="rapido">
        <input type="text" id="f-rapido" placeholder="Ana dragão 850 sexta 12h" spellcheck="false">
        <button class="btn primario" id="f-add">+</button>
      </div>
      <div class="previa-rapida" id="f-previa"></div>
      <div class="exemplos">cliente · o que é · valor · prazo · horas — e Enter<br>
        <code>Bruno rig robô 400 +2 5h</code> · <code>Carla render garrafa 1.200,00 15/12 4h</code></div>
    </div>
    <div class="fl-importar entra" id="fl-importar">
      <div class="fl-imp-txt"><b>Muitas comissões de uma vez?</b>
        <small>Baixe a planilha base, preencha no Excel (uma linha por serviço) e importe aqui.</small></div>
      <div class="fl-imp-bts">
        <button class="btn peq" id="fl-base" title="salva Vertex-servicos.csv com as colunas e exemplos">Baixar planilha base</button>
        <button class="btn peq" id="fl-colar" title="colar o CSV que uma IA montou">Colar CSV</button>
        <button class="btn peq primario" id="fl-importar-bt">Importar planilha</button></div>
      <p class="fl-imp-dica">${DICA_IA} <a href="#" id="fl-prompt">Copiar prompt para IA</a></p>
    </div>
    <div class="fl-total entra" id="fl-total" hidden></div>
    <div class="fila-lista entra" id="fl-lista"></div>`;

  R.$('#fl-nova').onclick = () => R.editarComissao(null);

  // ---- adicionar rapido (veio do Foco): uma linha vira comissao na fila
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
  async function adicionarRapido() {
    const t = inp.value.trim();
    if (!t) return;
    try {
      const c = await R.acao('adicionarRapido', t);
      inp.value = ''; previa.innerHTML = '';
      R.som('adicionar');
      R.aviso('Na fila', R.label(c), 'ok', [], 3);
    } catch (e) { R.som('erro'); R.erro(e); }
  }
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') adicionarRapido(); });
  R.$('#f-add').onclick = adicionarRapido;
  R.$$('.exemplos code', pg).forEach((c) => { c.onclick = () => { inp.value = c.textContent; inp.dispatchEvent(new Event('input')); inp.focus(); }; });
  R.focarRapido = () => { inp.focus(); inp.select(); };
  R.$('#fl-base').onclick = async () => {
    try {
      const p = await R.acao('planilhaBase');
      if (p) R.aviso('Planilha base salva', `${p} — apague as linhas de EXEMPLO, preencha e depois clique em Importar planilha.`, 'ok', [], 9);
    } catch (e) { R.erro(e); }
  };
  R.$('#fl-importar-bt').onclick = async () => {
    try {
      const r = await R.acao('planilhaAbrir');
      if (r) previaImportacao(r);
    } catch (e) { R.aviso('Não deu para importar', e.message, 'mau', [], 12); }
  };
  R.$('#fl-colar').onclick = () => colarCsv();
  R.$('#fl-prompt').onclick = (e) => { e.preventDefault(); copiarPrompt(); };
  R.$('#fl-busca').addEventListener('input', () => R.dados && pintar(R.dados));

  let arrastando = null;

  // ---- valor total das comissoes na fila (por moeda; com dolar ao vivo, tudo somado em reais)
  let cot = null, pedindoCot = false;
  function pedirCotacao() {
    if (cot || pedindoCot) return;
    pedindoCot = true;
    R.acao('cotacoes').then((c) => { if (c && !c.falhou) { cot = c; if (R.dados) pintarTotal(R.dados.fila, false); } })
      .catch(() => {}).finally(() => { pedindoCot = false; });
  }
  function pintarTotal(fila, filtrada) {
    const el = R.$('#fl-total');
    const soma = { BRL: 0, USD: 0, ROBUX: 0 };
    let comValor = 0;
    for (const c of fila) {
      const v = Number(String(c.valor || 0).replace(',', '.')) || 0;
      if (v <= 0) continue;
      const m = soma[c.moeda] !== undefined ? c.moeda : 'BRL';
      soma[m] += v; comValor++;
    }
    if (!fila.length) { el.hidden = true; return; }
    el.hidden = false;
    const moedas = Object.keys(soma).filter((m) => soma[m] > 0);
    if (moedas.some((m) => m !== 'BRL')) pedirCotacao();
    const dolar = cot && (cot.global || cot.wise);
    let emReais = null;
    if (moedas.length > 1 && dolar) emReais = soma.BRL + soma.USD * dolar + soma.ROBUX * (cot.devex || 0) * dolar;
    const principal = moedas.length === 1 ? R.fmtValor(soma[moedas[0]], moedas[0])
      : emReais != null ? R.fmtValor(emReais, 'BRL') : moedas.length ? R.fmtValor(soma[moedas[0]], moedas[0]) : R.fmtValor(0, 'BRL');
    const partes = moedas.length > 1 ? moedas.map((m) => `<span class="chip">${R.esc(R.fmtValor(soma[m], m))}</span>`).join('') : '';
    const n = fila.length;
    el.innerHTML = `<div class="flt-txt"><small>${filtrada ? 'TOTAL DA BUSCA' : 'VALOR TOTAL DAS COMISSÕES'}</small>
        <b>${moedas.length > 1 && emReais != null ? '≈ ' : ''}${R.esc(principal)}</b></div>
      <div class="flt-dir">${partes}
        <span class="flt-n">${n} ${n === 1 ? 'comissão' : 'comissões'}${comValor < n ? ` · ${n - comValor} sem valor` : ''}</span>
        ${moedas.length > 1 && emReais != null ? `<span class="flt-nota" title="dólar ao vivo${soma.ROBUX ? ' e Robux pelo DevEx' : ''}">somado em reais pela cotação de hoje</span>` : ''}</div>`;
  }

  function pintar(d) {
    const q = R.$('#fl-busca').value.trim().toLowerCase();
    const fila = d.fila.filter((c) => !q || `${c.cliente} ${c.descricao} ${c.apelido}`.toLowerCase().includes(q));
    R.$('#n-fila').textContent = d.fila.length || '';
    const lista = R.$('#fl-lista');
    pintarTotal(fila, !!q);
    if (!fila.length) {
      lista.innerHTML = `<div class="vazio"><b>${q ? 'NADA ENCONTRADO' : 'FILA VAZIA'}</b>${q ? '' : 'Adicione uma comissão no Foco (Ctrl+N) ou no botão aqui em cima.'}</div>`;
      return;
    }
    lista.innerHTML = fila.map((c, i) => {
      const est = Number(c.horas_est || 0) * 3600;
      const pct = est ? Math.min(100, (c.segundos / est) * 100) : 0;
      return `<div class="item${c.atual ? ' atual' : ''}" draggable="true" data-id="${c.id}">
        <div class="alca" title="arraste para reordenar">⋮⋮</div>
        ${R.avatar(c.cliente || c.descricao)}
        <div class="nome"${c.obs ? ` title="${R.esc(c.obs)}"` : ''}><b>${R.esc(c.cliente || '(sem cliente)')}${c.atual ? ' <span class="chip acc">agora</span>' : ''}</b>
          <small>${R.esc([c.descricao, c.tipo].filter(Boolean).join(' · '))}${c.apelido ? ` · #${R.esc(c.apelido)}` : ''}</small></div>
        <div class="col"><small>TEMPO</small><span>${R.fmtHm(c.segundos)}${est ? ` / ${R.fmtHm(est)}` : ''}</span>
          <div class="mini"><i style="width:${pct}%"></i></div></div>
        <div class="col"><small>VALOR</small><span>${c.valor ? R.fmtValor(c.valor, c.moeda) : '—'}</span></div>
        <div class="col col-prazo"><small>PRAZO</small>${R.prazoChip(c)}</div>
        <div class="bts">
          ${c.atual ? '<button class="btn peq bt-vaga" tabindex="-1" aria-hidden="true">▶</button>' : `<button class="btn peq" data-a="trabalhar" title="trabalhar nesta agora">▶</button>`}
          <button class="btn peq" data-a="editar">Editar</button>
          <button class="btn peq primario" data-a="entregar">✔</button>
          <button class="btn peq perigo" data-a="remover" title="remover">✕</button>
        </div></div>`;
    }).join('');
    R.$$('.item', lista).forEach((el) => {
      const id = el.dataset.id;
      const c = d.fila.find((x) => x.id === id);
      el.querySelector('[data-a=editar]').onclick = () => R.editarComissao(c);
      const tr = el.querySelector('[data-a=trabalhar]');
      if (tr) tr.onclick = () => { R.som('clique'); R.acao('trabalharEm', id).catch(R.erro); };
      el.querySelector('[data-a=entregar]').onclick = () => R.entregar(id);
      el.querySelector('[data-a=remover]').onclick = async () => {
        if (!(await R.confirmar('Remover comissão', `Remover “${R.label(c)}” da fila? O tempo dela some do histórico.`, 'Remover'))) return;
        el.classList.add('lista-sai');
        setTimeout(() => R.acao('remover', id).catch(R.erro), 300);
      };
      el.addEventListener('dragstart', (e) => { arrastando = el; el.classList.add('arrastando'); e.dataTransfer.effectAllowed = 'move'; });
      el.addEventListener('dragend', () => { el.classList.remove('arrastando'); R.$$('.alvo', lista).forEach((x) => x.classList.remove('alvo')); arrastando = null; });
      el.addEventListener('dragover', (e) => {
        if (!arrastando || arrastando === el) return;
        e.preventDefault();
        const meio = el.getBoundingClientRect().top + el.offsetHeight / 2;
        lista.insertBefore(arrastando, e.clientY < meio ? el : el.nextSibling);
      });
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        const ids = R.$$('.item', lista).map((x) => x.dataset.id);
        R.som('clique');
        R.acao('reordenar', ids).catch(R.erro);
      });
    });
  }

  R.paginas.fila = { dados: pintar };

  // ---------------- importar planilha (CSV): previa com o status de cada linha antes de importar
  async function copiarPrompt() {
    try { await R.acao('planilhaPrompt'); R.aviso('Prompt copiado', 'Cole numa IA junto com suas conversas/anotações. Salve a resposta como .csv (ou use Colar CSV) e importe.', 'ok', [], 8); }
    catch (e) { R.erro(e); }
  }

  function colarCsv() {
    R.modal(`<h3>Colar CSV</h3>
      <p class="mudo">Cole aqui a planilha em texto (por exemplo, o CSV que uma IA montou). A primeira linha tem que ser o cabeçalho.</p>
      <textarea class="fl-colar" rows="10" spellcheck="false" placeholder="Cliente;Serviço;Tipo;Valor;Moeda;Horas estimadas;Prazo (dd/mm/aaaa);Observações"></textarea>
      <div class="erro"></div>
      <div class="bts"><button class="btn" data-n>Cancelar</button><button class="btn primario" data-s>Ver prévia</button></div>`,
    (cx, fechar) => {
      const ta = cx.querySelector('textarea');
      ta.focus();
      cx.querySelector('[data-n]').onclick = fechar;
      cx.querySelector('[data-s]').onclick = async () => {
        const t = ta.value.replace(/^\s*```[a-z]*\s*\n?|\n?```\s*$/gi, '');      // tira o bloco de codigo da IA
        if (!t.trim()) { cx.querySelector('.erro').textContent = 'Cole o CSV primeiro.'; return; }
        try { const r = await R.acao('planilhaTexto', t); fechar(); previaImportacao(r); }
        catch (e) { cx.querySelector('.erro').textContent = e.message; }
      };
    });
  }

  function previaImportacao(r) {
    const ok = r.linhas.filter((l) => !l.erro);
    const ruins = r.linhas.length - ok.length;
    const fmtPrazo = (p) => (p ? R.fmtData(p) : '—');
    const linhaHtml = (l) => {
      const c = l.campos;
      const status = l.erro ? `<span class="chip acc" title="${R.esc(l.erro)}">erro</span><small class="fl-imp-motivo">${R.esc(l.erro)}</small>`
        : `<span class="chip ${l.avisos.length ? 'laranja' : 'verde'}">${l.duplicada ? 'repetida?' : 'ok'}</span>${l.avisos.length ? `<small class="fl-imp-motivo">${R.esc(l.avisos.join('; '))}</small>` : ''}`;
      return `<tr class="${l.erro ? 'ruim' : ''}">
        <td><input type="checkbox" data-n="${l.n}"${l.erro ? ' disabled' : l.duplicada ? '' : ' checked'}></td>
        <td class="num">${l.n}</td>
        <td><b>${R.esc(c.cliente || '—')}</b><small>${R.esc(c.descricao || '')}${c.obs ? ` · ${R.esc(c.obs)}` : ''}</small></td>
        <td>${R.esc(c.tipo)}</td>
        <td class="num">${l.erro && !c.valor ? '—' : c.valor ? R.fmtValor(c.valor, c.moeda) : '—'}</td>
        <td class="num">${c.horas_est ? R.fmtHm(c.horas_est * 3600) : '—'}</td>
        <td>${fmtPrazo(c.prazo)}</td>
        <td>${status}</td></tr>`;
    };
    const extra = [r.ignoradas ? `${r.ignoradas} linha${r.ignoradas > 1 ? 's' : ''} de EXEMPLO ignorada${r.ignoradas > 1 ? 's' : ''}` : '',
      r.desconhecidas.length ? `colunas ignoradas: ${r.desconhecidas.join(', ')}` : ''].filter(Boolean).join(' · ');
    R.modal(`<h3>Importar planilha</h3>
      <p class="mudo fl-imp-resumo"><b class="${ok.length ? 'verde' : ''}">${ok.length} serviço${ok.length === 1 ? '' : 's'} pronto${ok.length === 1 ? '' : 's'}</b>,
        <b class="${ruins ? 'acc' : ''}">${ruins} com erro</b> <span>· ${R.esc(r.arquivo || '')}${extra ? ` · ${R.esc(extra)}` : ''}</span></p>
      ${r.linhas.length ? `<div class="fl-imp-tabela"><table class="tabela">
        <thead><tr><th><input type="checkbox" id="fl-imp-todas" title="marcar todas"></th><th>Linha</th><th>Cliente / serviço</th><th>Tipo</th><th>Valor</th><th>Horas</th><th>Prazo</th><th>Status</th></tr></thead>
        <tbody>${r.linhas.map(linhaHtml).join('')}</tbody></table></div>`
        : '<div class="vazio"><b>NENHUMA LINHA</b>A planilha só tem o cabeçalho (ou só linhas de EXEMPLO).</div>'}
      ${ruins ? '<p class="mudo fl-imp-nota">Linhas com erro não entram. Corrija na planilha e importe de novo (as que já entraram aparecem como “repetida?”).</p>' : ''}
      <p class="fl-imp-dica">${R.esc(DICA_IA)}</p>
      <div class="erro"></div>
      <div class="bts"><button class="btn" data-n>Cancelar</button><button class="btn primario" data-s>Importar</button></div>`,
    (cx, fechar) => {
      cx.classList.add('larga', 'fl-imp-caixa');
      const caixas = () => R.$$('tbody input[type=checkbox]:not(:disabled)', cx);
      const bt = cx.querySelector('[data-s]');
      const todas = cx.querySelector('#fl-imp-todas');
      const contar = () => {
        const n = caixas().filter((x) => x.checked).length;
        bt.textContent = `Importar ${n}`;
        bt.disabled = !n;
        if (todas) { todas.checked = n && n === caixas().length; todas.indeterminate = n > 0 && n < caixas().length; }
        return n;
      };
      if (todas) todas.onchange = () => { caixas().forEach((x) => { x.checked = todas.checked; }); contar(); };
      caixas().forEach((x) => { x.onchange = contar; });
      contar();
      cx.querySelector('[data-n]').onclick = fechar;
      const importar = async () => {
        const ns = caixas().filter((x) => x.checked).map((x) => Number(x.dataset.n));
        if (!ns.length) return;
        bt.disabled = true;
        try {
          const res = await R.acao('planilhaImportar', r.token, ns);
          R.som('adicionar');
          fechar();
          R.aviso('Planilha importada', `${res.importadas} serviço${res.importadas === 1 ? '' : 's'} adicionado${res.importadas === 1 ? '' : 's'} à fila.`, 'ok');
          if (R.aba !== 'fila' && R.irPara) R.irPara('fila');
        } catch (e) { cx.querySelector('.erro').textContent = e.message; bt.disabled = false; }
      };
      bt.onclick = importar;
      if (r.auto) setTimeout(importar, 600);
    });
  }

  // teste: RADEON_IMPORTAR_TESTE=arquivo.csv abre a previa sozinho (sem dialogo)
  R.acao('planilhaTeste').then((r) => { if (r) previaImportacao(r); }).catch((e) => console.log('[importar teste]', e.message));

  // ---------------- formulario (nova / editar)
  R.editarComissao = (c) => {
    const novo = !c;
    c = c || { cliente: '', descricao: '', tipo: 'modelo', valor: '', moeda: 'BRL', prazo: '', horas_est: '', apelido: '' };
    const hm = (s) => `${Math.floor((s || 0) / 3600)}:${String(Math.floor(((s || 0) % 3600) / 60)).padStart(2, '0')}`;
    R.modal(`<h3>${novo ? 'Nova comissão' : 'Editar comissão'}</h3>
      <div class="grade g2">
        <div class="campo"><label>Cliente</label><input type="text" name="cliente" value="${R.esc(c.cliente)}"></div>
        <div class="campo"><label>O que é</label><input type="text" name="descricao" value="${R.esc(c.descricao)}"></div>
        <div class="campo"><label>Tipo</label><select name="tipo">${TIPOS.map((t) => `<option${t === c.tipo ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="campo"><label>Apelido (nome no arquivo .blend)</label><input type="text" name="apelido" value="${R.esc(c.apelido)}"></div>
        <div class="campo"><label>Valor</label><input type="text" name="valor" value="${c.valor || ''}" placeholder="850"></div>
        <div class="campo"><label>Moeda</label><select name="moeda">${['BRL', 'USD', 'ROBUX'].map((m) => `<option value="${m}"${m === (c.moeda || 'BRL') ? ' selected' : ''}>${{ BRL: 'R$', USD: 'US$', ROBUX: 'Robux' }[m]}</option>`).join('')}</select></div>
        <div class="campo prazo-campo"><label>Prazo</label>
          <div class="prazo-linha"><input type="date" name="prazo" value="${R.esc(c.prazo || '')}">
            <div class="prazo-rap">${[['hoje', 'Hoje'], ['1', 'Amanhã'], ['3', '+3 dias'], ['7', '+1 semana'], ['sex', 'Sexta'], ['', 'Sem prazo']]
              .map(([v, t]) => `<button type="button" class="chip-bt" data-prazo="${v}">${t}</button>`).join('')}</div></div></div>
        <div class="campo"><label>Horas estimadas</label><input type="text" name="horas_est" value="${c.horas_est || ''}" placeholder="12 ou 3h30"></div>
        ${novo ? '' : `<div class="campo"><label>Tempo já trabalhado (h:mm)</label><input type="text" name="tempo" value="${hm(c.segundos)}"></div>`}
      </div>
      <div class="erro"></div>
      <div class="bts"><button class="btn" data-n>Cancelar</button><button class="btn primario" data-s>${novo ? 'Adicionar' : 'Salvar'}</button></div>`,
    (cx, fechar) => {
      const val = (n) => cx.querySelector(`[name=${n}]`)?.value.trim() ?? '';
      cx.querySelector('[name=cliente]').focus();
      cx.querySelector('[data-n]').onclick = fechar;
      // prazo: calendario ou um clique nos atalhos
      const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const campoPrazo = cx.querySelector('[name=prazo]');
      const marcarPrazo = () => cx.querySelectorAll('[data-prazo]').forEach((b) => b.classList.toggle('on', b.dataset.alvo === campoPrazo.value));
      cx.querySelectorAll('[data-prazo]').forEach((b) => {
        const v = b.dataset.prazo, d = new Date();
        if (v === 'sex') d.setDate(d.getDate() + (((5 - d.getDay()) + 7) % 7 || 7));
        else if (v && v !== 'hoje') d.setDate(d.getDate() + Number(v));
        b.dataset.alvo = v === '' ? '' : iso(d);
        b.onclick = () => { campoPrazo.value = b.dataset.alvo; marcarPrazo(); };
      });
      campoPrazo.addEventListener('input', marcarPrazo);
      marcarPrazo();
      const salvar = async () => {
        const campos = { cliente: val('cliente'), descricao: val('descricao'), tipo: val('tipo'), apelido: val('apelido'),
          valor: val('valor') || '0', moeda: val('moeda'), prazo: val('prazo'), horas_est: val('horas_est') || '0' };
        if (!novo) {
          const m = /^(\d+)(?::(\d{1,2}))?$/.exec(val('tempo'));
          if (!m) { cx.querySelector('.erro').textContent = 'Tempo no formato h:mm (ex.: 3:30).'; return; }
          campos.segundos = Number(m[1]) * 3600 + Number(m[2] || 0) * 60;
        }
        if (!campos.cliente && !campos.descricao) { cx.querySelector('.erro').textContent = 'Preencha pelo menos o cliente ou o que é.'; return; }
        try {
          await R.acao(novo ? 'adicionar' : 'editar', ...(novo ? [campos] : [c.id, campos]));
          R.som('adicionar');
          fechar();
        } catch (e) { cx.querySelector('.erro').textContent = e.message; }
      };
      cx.querySelector('[data-s]').onclick = salvar;
      cx.addEventListener('keydown', (e) => { if (e.key === 'Enter') salvar(); });
    });
  };
})();
