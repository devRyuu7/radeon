// Voz do RADEON (toca aqui o audio que o processo principal manda) e a conversa com o RADEON (gaveta lateral).
'use strict';

(() => {
  // ---------------- voz
  let audio = null, genAtual = null;
  // volume so da voz (0..1), guardado neste PC; muda na hora, ate no meio de uma fala
  R.aoVolumeVoz = () => { if (audio) audio.volume = R.volumeVoz(); };
  window.radeon.on('falar', ({ gen, wav }) => {
    const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    if (audio) audio.pause();
    audio = new Audio(url);
    audio.volume = R.volumeVoz();
    genAtual = gen;
    const fim = () => { URL.revokeObjectURL(url); if (genAtual === gen) { audio = null; R.acao('vozAcabou', gen); } R.$('#cv-onda').classList.remove('on'); };
    audio.onended = fim; audio.onerror = fim;
    R.$('#cv-onda').classList.add('on');
    audio.play().catch(fim);
  });
  window.radeon.on('calar', () => { if (audio) { audio.pause(); const g = genAtual; audio = null; R.acao('vozAcabou', g); } R.$('#cv-onda').classList.remove('on'); });

  // ---------------- conversa
  const g = document.createElement('aside');
  g.id = 'conversa';
  g.className = 'conversa';
  g.innerHTML = `<div class="cv-topo"><span class="cv-onda" id="cv-onda"><i></i><i></i><i></i><i></i></span>
      <div><span class="kick">Conversar</span><b data-nome-ia>Vertex</b></div>
      <button class="btn peq" id="cv-calar" title="Calar">🔇</button><button class="btn peq" id="cv-fechar" title="Fechar">✕</button></div>
    <div class="cv-msgs" id="cv-msgs"></div>
    <div class="cv-sug" id="cv-sug">${['Como tá meu dia?', 'O que eu faço agora?', 'Algum prazo perto?', 'E o ranking?', 'Me dá uma dica']
      .map((t) => `<button>${t}</button>`).join('')}</div>
    <div class="cv-envio"><input type="text" id="cv-txt" placeholder="Fala com o Vertex…" maxlength="500"><button class="btn primario" id="cv-ok">➤</button></div>`;
  document.body.appendChild(g);
  const msgs = R.$('#cv-msgs');

  function add(quem, texto) {
    if (!texto) return;
    const d = document.createElement('div');
    d.className = `cv-msg ${quem === 'dono' ? 'eu' : 'ele'}`;
    d.textContent = texto;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
  }
  async function abrir() {
    g.classList.add('aberta');
    R.acao('conversaAberta', true);
    msgs.innerHTML = '';
    for (const m of await R.acao('conversaHistorico')) add(m.q, m.t);
    setTimeout(() => R.$('#cv-txt').focus(), 250);
  }
  function fechar() { g.classList.remove('aberta'); R.acao('conversaAberta', false); }
  async function enviar(texto) {
    texto = (texto ?? R.$('#cv-txt').value).trim();
    if (!texto) return;
    R.$('#cv-txt').value = '';
    add('dono', texto);
    const pensando = document.createElement('div');
    pensando.className = 'cv-msg ele pensando';
    pensando.innerHTML = '<i></i><i></i><i></i>';
    msgs.appendChild(pensando); msgs.scrollTop = msgs.scrollHeight;
    try { const r = await R.acao('conversar', texto); pensando.remove(); add('radeon', r); } catch (e) { pensando.remove(); R.erro(e); }
  }
  R.abrirConversa = abrir;
  R.$('#cv-fechar').onclick = fechar;
  R.$('#cv-calar').onclick = () => R.acao('calar');
  R.$('#cv-ok').onclick = () => enviar();
  R.$('#cv-txt').addEventListener('keydown', (e) => { if (e.key === 'Enter') enviar(); if (e.key === 'Escape') fechar(); });
  R.$$('#cv-sug button').forEach((b) => { b.onclick = () => enviar(b.textContent); });
  window.radeon.on('conversa', ({ quem, texto }) => { if (g.classList.contains('aberta')) add(quem, texto); });
  window.radeon.on('abrirConversa', abrir);
})();
