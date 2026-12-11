// Personalidade do RADEON: tela de escolha na primeira vez (fundo fosco, 3 botoes) e o seletor dos Ajustes.
// Escolheu uma vez, nao aparece mais; trocar depois so em Ajustes > Voz do RADEON.
'use strict';

(() => {
  let aberta = false;

  /** Mostra a escolha se a pessoa ainda nao escolheu nenhuma personalidade. */
  R.escolherPersonalidade = async (forcar = false) => {
    if (aberta) return;
    let info;
    try { info = await R.acao('personalidades'); } catch (_) { return; }
    if (!forcar && info.escolhida) { if (R.escolherNomeIa) R.escolherNomeIa(); return; }
    aberta = true;
    const fundo = document.createElement('div');
    fundo.className = 'pers-fundo';
    fundo.innerHTML = `<div class="pers-caixa cartao" role="dialog" aria-modal="true" aria-labelledby="pers-tit">
        <h3 id="pers-tit">Escolha o modo de personalidade</h3>
        <p class="mudo">É assim que o Vertex vai falar com você. Dá pra trocar depois em Ajustes.</p>
        <div class="pers-ops">${info.lista.map((p) => `
          <button class="pers-op" data-id="${R.esc(p.id)}">
            <span class="pers-ic" aria-hidden="true">${R.esc(p.icone || '')}</span>
            <b>${R.esc(p.nome)}</b>
            <span class="pers-desc">${R.esc(p.desc)}</span>
            <span class="pers-ex">“${R.esc(p.exemplo || '')}”</span>
          </button>`).join('')}
        </div>
      </div>`;
    document.body.appendChild(fundo);
    const bts = [...fundo.querySelectorAll('.pers-op')];
    setTimeout(() => bts[0] && bts[0].focus(), 50);
    fundo.addEventListener('keydown', (e) => {                 // setas trocam o foco entre os 3 (sem Esc: precisa escolher)
      const i = bts.indexOf(document.activeElement);
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); bts[(i + 1) % bts.length].focus(); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); bts[(i - 1 + bts.length) % bts.length].focus(); }
    });
    bts.forEach((b) => {
      b.onclick = async () => {
        bts.forEach((x) => { x.disabled = true; });
        b.classList.add('on');
        try {
          await R.acao('setVoz', 'personalidade', b.dataset.id);
          R.acao('testarVoz').catch(() => {});                // fala uma frase ja no jeito escolhido
          if (R.pintarPersonalidade) R.pintarPersonalidade();
        } catch (e) { bts.forEach((x) => { x.disabled = false; }); R.erro(e); return; }
        fundo.classList.add('saindo');
        setTimeout(() => { fundo.remove(); aberta = false; if (R.escolherNomeIa) R.escolherNomeIa(); }, 220);
      };
    });
  };
})();
