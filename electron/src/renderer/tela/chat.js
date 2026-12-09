// Chat de quem transmite: le as mensagens de quem esta vendo (chegam pelo processo principal) e responde.
'use strict';

(() => {
  const L = window.TelaLogica;
  const T = window.radeonTela;
  const $ = (s) => document.querySelector(s);
  const hora = (ms) => new Date(ms || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  function mostrar(m) {
    const lista = $('#chat-lista');
    $('#chat-vazio').hidden = true;
    const perto = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 60;
    const el = document.createElement('div');
    el.className = `chat-msg${m.dono ? ' eu' : ''}`;
    const q = document.createElement('div'); q.className = 'q';
    q.textContent = m.dono ? 'Você' : `@${String(m.de || '?').slice(0, 30)}`;
    const h = document.createElement('i'); h.textContent = hora(m.em); q.appendChild(h);
    const t = document.createElement('div'); t.className = 't'; t.textContent = L.limparChat(m.texto);
    el.append(q, t);
    lista.appendChild(el);
    while (lista.children.length > 201) lista.children[1].remove();
    if (perto || m.dono) lista.scrollTop = lista.scrollHeight;
  }
  function limpar(txt) {
    $('#chat-lista').querySelectorAll('.chat-msg').forEach((x) => x.remove());
    $('#chat-vazio').hidden = false;
    if (txt) $('#chat-vazio').textContent = txt;
  }

  let aoVivo = false;
  async function atualizar() {
    let i;
    try { i = await T.info(); } catch (_) { return; }
    aoVivo = !!i.aoVivo;
    const n = (i.espectadores || []).length;
    const el = $('#chat-quem');
    el.textContent = n ? `● ao vivo · ${i.espectadores.map((u) => '@' + u).join(', ')} ${n > 1 ? 'estão' : 'está'} vendo` : 'ninguém vendo sua tela agora';
    el.classList.toggle('vivo', n > 0);
    $('#parar').hidden = !aoVivo;
    $('#chat-txt').disabled = !n; $('#chat-env').disabled = !n;
    return i;
  }

  async function enviar() {
    const el = $('#chat-txt');
    const texto = L.limparChat(el.value);
    if (!texto) return;
    if (await T.enviar(texto)) { el.value = ''; el.style.height = ''; }
  }
  $('#chat-form').addEventListener('submit', (e) => { e.preventDefault(); enviar(); });
  $('#chat-txt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); } });
  $('#chat-txt').addEventListener('input', (e) => { const el = e.target; el.style.height = ''; el.style.height = `${Math.min(96, el.scrollHeight)}px`; });
  $('#parar').onclick = () => T.evento('parar');

  T.onChat((m) => {
    if (!m) return;
    if (m.acao === 'msg' && m.msg) mostrar(m.msg);
    else if (m.acao === 'fim') { limpar('A transmissão acabou. Quando alguém voltar a ver sua tela, o chat aparece aqui.'); atualizar(); }
  });

  (async () => {
    const i = await atualizar();
    (i && i.hist || []).forEach(mostrar);
    setInterval(atualizar, 2000);
    $('#chat-txt').focus();
  })();
})();
