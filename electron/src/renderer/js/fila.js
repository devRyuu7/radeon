// Aba FILA: arrastar pra reordenar, trabalhar, editar, entregar, remover; formulario de comissao.
'use strict';

(() => {
  const pg = R.$('#pg-fila');
  const TIPOS = ['modelo', 'rig', 'textura', 'render', 'animação', 'cenário', 'personagem', 'outro'];
  pg.innerHTML = `
    <div class="cab entra"><h1><small>01 · Trabalho</small>Fila</h1>
      <div class="dir"><input type="text" class="busca" id="fl-busca" placeholder="buscar…" spellcheck="false">
      <button class="btn primario" id="fl-nova">+ Nova comissão</button></div></div>
    <div class="fila-lista entra" id="fl-lista"></div>`;

  R.$('#fl-nova').onclick = () => R.editarComissao(null);
  R.$('#fl-busca').addEventListener('input', () => R.dados && pintar(R.dados));

  let arrastando = null;

  function pintar(d) {
    const q = R.$('#fl-busca').value.trim().toLowerCase();
    const fila = d.fila.filter((c) => !q || `${c.cliente} ${c.descricao} ${c.apelido}`.toLowerCase().includes(q));
    R.$('#n-fila').textContent = d.fila.length || '';
    const lista = R.$('#fl-lista');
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
        <div class="nome"><b>${R.esc(c.cliente || '(sem cliente)')}${c.atual ? ' <span class="chip acc">agora</span>' : ''}</b>
          <small>${R.esc([c.descricao, c.tipo].filter(Boolean).join(' · '))}${c.apelido ? ` · #${R.esc(c.apelido)}` : ''}</small></div>
        <div class="col"><small>TEMPO</small><span>${R.fmtHm(c.segundos)}${est ? ` / ${R.fmtHm(est)}` : ''}</span>
          <div class="mini"><i style="width:${pct}%"></i></div></div>
        <div class="col"><small>VALOR</small><span>${c.valor ? R.fmtValor(c.valor, c.moeda) : '—'}</span></div>
        <div class="col"><small>PRAZO</small>${R.prazoChip(c)}</div>
        <div class="bts">
          ${c.atual ? '' : `<button class="btn peq" data-a="trabalhar" title="trabalhar nesta agora">▶</button>`}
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
