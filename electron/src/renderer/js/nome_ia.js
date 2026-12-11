// Nome do assistente que fala: na primeira vez (e logo depois da atualizacao que trouxe isso) abre um painel
// com o fundo fosco pra pessoa escolher. Depois o nome aparece na conversa e e assim que ele se apresenta.
// Trocar depois: Ajustes > Voz.
'use strict';

(() => {
  const SUGESTOES = ['Vertex', 'Vex', 'Nova', 'Luna', 'Kai', 'Zion', 'Maya', 'Bento'];
  let aberta = false;
  R.nomeIa = 'Vertex';

  /** atualiza o nome em todo lugar que mostra */
  R.pintarNomeIa = (nome) => {
    R.nomeIa = String(nome || '').trim() || 'Vertex';
    document.querySelectorAll('[data-nome-ia]').forEach((el) => { el.textContent = R.nomeIa; });
    const txt = document.getElementById('cv-txt');
    if (txt) txt.placeholder = `Fala com ${R.nomeIa}…`;
  };

  R.escolherNomeIa = async (forcar = false) => {
    if (aberta) return;
    if (document.querySelector('.pers-fundo:not(.nm-fundo)')) { setTimeout(() => R.escolherNomeIa(forcar), 800); return; }   // espera a escolha do jeito
    let info;
    try { info = await R.acao('vozInfo'); } catch (_) { return; }
    const atual = (info.cfg && info.cfg.nome_ia) || '';
    R.pintarNomeIa(atual);
    if (!forcar && atual) return;
    aberta = true;
    const fundo = document.createElement('div');
    fundo.className = 'pers-fundo nm-fundo';
    fundo.innerHTML = `<div class="pers-caixa cartao nm-caixa" role="dialog" aria-modal="true" aria-labelledby="nm-tit">
        <div class="nm-onda" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
        <h3 id="nm-tit">Escolha o nome do seu assistente</h3>
        <p class="mudo">É ele que fala com você, avisa dos prazos e te puxa de volta pro foco. Dá pra trocar depois em Ajustes.</p>
        <input type="text" class="nm-campo" id="nm-campo" maxlength="16" spellcheck="false" autocomplete="off" placeholder="Vertex" value="${R.esc(atual)}">
        <div class="nm-sug">${SUGESTOES.map((s) => `<button type="button" class="chip-bt" data-n="${R.esc(s)}">${R.esc(s)}</button>`).join('')}</div>
        <div class="nm-erro" id="nm-erro"></div>
        <button class="btn primario nm-ok" id="nm-ok">Pronto, esse é o nome</button>
      </div>`;
    document.body.appendChild(fundo);
    const campo = fundo.querySelector('#nm-campo'), ok = fundo.querySelector('#nm-ok'), erro = fundo.querySelector('#nm-erro');
    setTimeout(() => campo.focus(), 60);
    fundo.querySelectorAll('.nm-sug button').forEach((b) => {
      b.onclick = () => { campo.value = b.dataset.n; campo.focus(); R.som && R.som('clique'); pintarSug(); };
    });
    const pintarSug = () => fundo.querySelectorAll('.nm-sug button').forEach((b) => b.classList.toggle('on', b.dataset.n.toLowerCase() === campo.value.trim().toLowerCase()));
    campo.addEventListener('input', () => { erro.textContent = ''; pintarSug(); });
    campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
    pintarSug();
    ok.onclick = async () => {
      const nome = campo.value.trim() || 'Vertex';
      ok.disabled = true;
      try {
        await R.acao('setVoz', 'nome_ia', nome);
      } catch (e) { erro.textContent = e.message; ok.disabled = false; return; }
      R.pintarNomeIa(nome);
      R.acao('apresentarNome').catch(() => {});      // ja fala o nome novo
      fundo.classList.add('saindo');
      setTimeout(() => { fundo.remove(); aberta = false; }, 220);
    };
  };
})();
