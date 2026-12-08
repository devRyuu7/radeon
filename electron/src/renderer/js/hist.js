// Aba HISTORICO: totais e comissoes entregues.
'use strict';

(() => {
  const pg = R.$('#pg-hist');
  pg.innerHTML = `
    <div class="cab entra"><h1><small>01 · Trabalho</small>Histórico</h1>
      <div class="dir"><input type="text" class="busca" id="hs-busca" placeholder="buscar…" spellcheck="false"><button class="btn peq primario" id="hs-passada">+ Comissão que já fiz</button><button class="btn peq" id="hs-resumo">Enviar resumo ao Discord</button></div></div>
    <div class="grade g5 entra">
      <div class="cartao hud tile"><small>Entregues</small><b id="hs-qtd">0</b><span>comissões</span></div>
      <div class="cartao hud tile"><small>Horas</small><b id="hs-horas">0h</b><span>trabalhadas nelas</span></div>
      <div class="cartao hud tile"><small>Faturado</small><b id="hs-valor">R$ 0</b><span>US$ e Robux em reais</span></div>
      <div class="cartao hud tile"><small>R$ por hora</small><b id="hs-rph">—</b><span>média</span></div>
      <div class="cartao hud tile"><small>Dentro da estimativa</small><b id="hs-est">—</b><span>das que tinham horas</span></div>
    </div>
    <div class="cartao mt entra"><table class="tabela">
      <thead><tr><th>Entregue</th><th>Cliente / serviço</th><th>Horas</th><th>Valor</th><th>R$/h</th><th>Como</th><th></th></tr></thead>
      <tbody id="hs-linhas"></tbody></table></div>`;
  R.$('#hs-busca').addEventListener('input', () => R.dados && pintar(R.dados));

  function pintar(d) {
    const h = d.historico;
    R.contar(R.$('#hs-qtd'), h.qtd);
    R.contar(R.$('#hs-horas'), h.horas, (v) => `${v.toFixed(1)}h`);
    R.contar(R.$('#hs-valor'), h.valor, (v) => R.fmtMoney(v).replace(/,\d\d$/, ''));
    R.$('#hs-rph').textContent = h.rph ? R.fmtMoney(h.rph) : '—';
    R.$('#hs-est').textContent = h.dentro_est == null ? '—' : `${Math.round(h.dentro_est * 100)}%`;
    const q = R.$('#hs-busca').value.trim().toLowerCase();
    const fs = d.feitas.filter((c) => !q || `${c.cliente} ${c.descricao}`.toLowerCase().includes(q));
    const tb = R.$('#hs-linhas');
    tb.innerHTML = fs.length ? fs.map((c) => {
      const hrs = (c.segundos || 0) / 3600;
      const rph = hrs > 0.01 && (c.moeda || 'BRL') === 'BRL' && c.valor ? R.fmtMoney(c.valor / hrs) : '—';
      return `<tr data-id="${c.id}"><td class="num">${R.fmtData((c.concluido || '').slice(0, 10))}</td>
        <td><b>${R.esc(c.cliente || '—')}</b> <span class="mudo">${R.esc(c.descricao || '')}</span></td>
        <td class="num">${R.fmtHm(c.segundos)}${c.horas_est ? ` <span class="apagado">/ ${c.horas_est}h</span>` : ''}</td>
        <td class="num">${c.valor ? R.fmtValor(c.valor, c.moeda) : '—'}</td><td class="num">${rph}</td>
        <td><span class="chip${c.origem === 'anterior' ? ' acc' : ''}">${R.esc(c.origem === 'anterior' ? 'já feita' : (c.origem || 'manual'))}</span></td>
        <td class="bts">${c.origem === 'anterior' ? '' : '<button class="btn peq" data-a="reabrir">Voltar pra fila</button>'}
          <button class="btn peq perigo" data-a="remover">✕</button></td></tr>`;
    }).join('') : `<tr><td colspan="7" class="apagado" style="text-align:center;padding:40px">${q ? 'Nada encontrado.' : 'Nenhuma comissão entregue ainda.'}</td></tr>`;
    R.$$('tr[data-id]', tb).forEach((tr) => {
      const c = d.feitas.find((x) => x.id === tr.dataset.id);
      const rb = tr.querySelector('[data-a=reabrir]');
      if (rb) rb.onclick = () => R.acao('reabrir', c.id).then(() => R.aviso('Voltou pra fila', R.label(c), 'ok', [], 3)).catch(R.erro);
      tr.querySelector('[data-a=remover]').onclick = async () => {
        if (await R.confirmar('Apagar do histórico', `Apagar “${R.label(c)}”? Some do histórico e do ranking.`, 'Apagar')) R.acao('remover', c.id).catch(R.erro);
      };
    });
  }
  // ---------------- comissoes que ja foram feitas antes do RADEON (nome, data e quanto recebeu)
  const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function novaPassada(ultimaData = '', ultimaMoeda = 'BRL', feitas = 0) {
    R.modal(`<h3>Comissão que já fiz</h3>
      <p class="mudo">Entra direto no histórico e conta no ranking do mês em que foi entregue.${feitas ? ` <b>${feitas} adicionada${feitas > 1 ? 's' : ''} agora.</b>` : ''}</p>
      <div class="grade g2">
        <div class="campo"><label>Cliente</label><input type="text" name="cliente" placeholder="ex.: Lucas"></div>
        <div class="campo"><label>O que foi feito</label><input type="text" name="descricao" placeholder="ex.: modelo de espada"></div>
        <div class="campo"><label>Data que entregou</label><input type="date" name="concluido" max="${hojeIso()}" value="${ultimaData || hojeIso()}"></div>
        <div class="campo"><label>Quanto recebeu</label><div class="rapido"><input type="text" name="valor" placeholder="850">
          <select name="moeda">${['BRL', 'USD', 'ROBUX'].map((m) => `<option value="${m}"${m === ultimaMoeda ? ' selected' : ''}>${{ BRL: 'R$', USD: 'US$', ROBUX: 'Robux' }[m]}</option>`).join('')}</select></div></div>
        <div class="campo"><label>Horas que levou (opcional)</label><input type="text" name="horas" placeholder="ex.: 6 ou 3h30"></div>
      </div>
      <div class="erro"></div>
      <div class="bts"><button class="btn" data-n>Fechar</button><button class="btn" data-m>Salvar e adicionar outra</button><button class="btn primario" data-s>Salvar</button></div>`,
    (cx, fechar) => {
      const val = (n) => cx.querySelector(`[name=${n}]`).value.trim();
      cx.querySelector('[name=cliente]').focus();
      cx.querySelector('[data-n]').onclick = fechar;
      const salvar = async (mais) => {
        const h = val('horas').toLowerCase().replace(',', '.');
        const mh = /^(\d+(?:\.\d+)?)\s*h?\s*(?:(\d{1,2})\s*(?:m|min)?)?$/.exec(h);
        if (h && !mh) { cx.querySelector('.erro').textContent = 'Horas: use 6, 2.5 ou 3h30.'; return; }
        const horas = mh ? Number(mh[1]) + Number(mh[2] || 0) / 60 : 0;
        try {
          await R.acao('adicionarPassada', { cliente: val('cliente'), descricao: val('descricao'), concluido: val('concluido'),
            valor: val('valor') || '0', moeda: val('moeda'), horas });
          R.som('adicionar');
          fechar();
          if (mais) novaPassada(val('concluido'), val('moeda'), feitas + 1);
          else R.aviso('No histórico', 'Comissão adicionada.', 'ok', [], 3);
        } catch (e) { cx.querySelector('.erro').textContent = e.message; }
      };
      cx.querySelector('[data-s]').onclick = () => salvar(false);
      cx.querySelector('[data-m]').onclick = () => salvar(true);
    });
  }
  R.$('#hs-passada').onclick = () => novaPassada();

  R.paginas.hist = { dados: pintar };
  R.$('#hs-resumo').onclick = () => R.acao('resumoDiscord').then((m) => R.aviso('Discord', m || 'Resumo enviado.', 'ok')).catch(R.erro);
})();
