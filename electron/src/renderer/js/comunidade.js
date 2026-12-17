// Aba COMUNIDADE: chat geral de 3D, Anuncios (o bot posta as novidades do Blender/Roblox) e salas que a galera cria.
// Quem cria a sala manda nela: escolhe quem ve (todos, amigos, convidados), oculta e apaga. Sem envio de arquivo.
'use strict';

(() => {
  const pg = R.$('#pg-comunidade');
  const EMOJIS = ('😀 😂 🤣 😅 😊 😍 😎 🤩 🥳 😴 🤔 🙄 😬 😭 😡 🤯 🥶 🫡 👀 👍 👎 👏 🙌 🙏 💪 🤝 ✌️ 👌 🔥 ✨ 💯 ❤️ 💀 ☠️ 🎉 🚀 ⭐ '
    + '🎨 🖌️ 🧊 🧱 🗿 🛠️ ⚙️ 💻 🖥️ 🎮 🕹️ 💸 💰 ⏰ ☕ 🍕 ✅ ❌ ⚠️ 📦 🧠 🫠').split(' ');
  const st = { salas: [], sala: 'geral', msgs: [], ult: 0, admin: false, gifs: false, carregando: false, noticias: [], timer: null };

  pg.innerHTML = `
    <div class="cab entra"><h1><small>02 · Social</small>Comunidade</h1>
      <div class="dir"><button class="btn primario" id="cm-nova">+ Criar sala</button></div></div>
    <div class="cm-corpo entra${localStorage.getItem('cm-recolhida') === '1' ? ' recolhida' : ''}" id="cm-corpo">
      <aside class="cartao cm-lado"><button class="cm-seta" id="cm-seta" title="Recolher as salas"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <div class="cm-salas" id="cm-salas"></div></aside>
      <section class="cartao cm-chat">
        <header class="cm-topo"><div><b id="cm-nome">—</b><small id="cm-desc"></small></div>
          <button class="btn peq" id="cm-cfg" style="display:none">Configurar sala</button></header>
        <div class="cm-msgs" id="cm-msgs"></div>
        <div class="cm-fechada escondido" id="cm-fechada"></div>
        <form class="cm-escrever" id="cm-form" autocomplete="off">
          <div class="cm-barra">
            <button type="button" class="cm-ic" id="cm-emoji" title="Emoji">😊</button>
            <button type="button" class="cm-ic cm-gif-bt" id="cm-gif" title="GIF">GIF</button>
            <button type="button" class="cm-ic cm-fig-bt" id="cm-fig" title="Figurinhas"><svg viewBox="0 0 24 24"><path d="M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v9l-6 6H5a1 1 0 0 1-1-1z"/><path d="M14 20v-5a1 1 0 0 1 1-1h5"/><path d="M9 10h.01M15 10h.01M9 14c1.5 1.2 3.5 1.2 5 0"/></svg></button>
            <input type="text" id="cm-txt" maxlength="500" placeholder="Mensagem… use @ para marcar alguém">
            <span class="cm-conta" id="cm-conta"></span>
            <button class="cm-env" id="cm-env" title="Enviar (Enter)"><svg viewBox="0 0 24 24"><path d="M4 12l16-8-6 16-2.5-6.5z"/><path d="M11.5 13.5L20 4"/></svg></button>
          </div>
          <div class="cm-pop" id="cm-pop" hidden></div>
        </form>
      </section>
    </div>`;

  const quemTxt = { todos: 'todo mundo', amigos: 'só amigos do dono', convidados: 'só convidados' };
  const horaDe = (t) => { const d = new Date(t * 1000); const hoje = new Date().toDateString() === d.toDateString();
    return (hoje ? '' : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} `) + d.toTimeString().slice(0, 5); };

  // ---------------------------------------------------------------- lista de salas
  function pintarSalas() {
    const fixas = st.salas.filter((s) => s.fixa), galera = st.salas.filter((s) => !s.fixa);
    const item = (s) => `<button class="cm-sala${s.id === st.sala ? ' on' : ''}" data-s="${R.esc(s.id)}" title="${R.esc(s.nome)}">
        <i class="cm-ic-sala">${s.id === 'geral' ? '#' : s.id === 'anuncios' ? '📣' : s.oculta ? '🙈' : s.quem === 'todos' ? '#' : '🔒'}</i>
        ${s.id !== st.sala && s.mencoes ? `<em class="cm-ping" title="${s.mencoes} ${s.mencoes > 1 ? 'mensagens marcando' : 'mensagem marcando'} você">?</em>` : s.id !== st.sala && s.nao_lida ? '<em class="cm-ponto" title="Mensagem nova"></em>' : ''}
        <span><b>${R.esc(s.nome)}</b><small>${s.fixa ? R.esc(s.descricao) : `de @${R.esc(s.dono)} · ${s.oculta ? 'oculta' : quemTxt[s.quem]}`}</small></span></button>`;
    R.$('#cm-salas').innerHTML = `<div class="kick">Do Vertex</div>${fixas.map(item).join('')}
      <div class="kick mt">Salas da galera</div>${galera.map(item).join('') || '<p class="mudo peq-txt">Ninguém criou sala ainda. Crie a primeira!</p>'}`;
  }
  // setinha: recolhe as salas numa faixa so com os icones (o chat ganha espaco); lembra a escolha
  function pintarSeta() {
    const rec = R.$('#cm-corpo').classList.contains('recolhida');
    R.$('#cm-seta').title = rec ? 'Mostrar as salas' : 'Recolher as salas (mais espaço pro chat)';
  }
  R.$('#cm-seta').addEventListener('click', () => {
    const rec = R.$('#cm-corpo').classList.toggle('recolhida');
    localStorage.setItem('cm-recolhida', rec ? '1' : '0');
    pintarSeta();
  });
  pintarSeta();
  R.$('#cm-salas').addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (b) abrirSala(b.dataset.s); });

  // admin fechou a Comunidade: aviso estilo fita de interdicao com o motivo e quando volta
  function pintarFechada(f) {
    const box = R.$('#cm-fechada');
    box.classList.toggle('escondido', !f);
    R.$('#cm-corpo').classList.toggle('fechada', !!f && !st.admin);
    if (!f) return;
    const volta = f.ate ? `volta ${new Date(f.ate * 1000).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : 'volta quando o admin reabrir';
    box.classList.toggle('admin', st.admin);
    box.innerHTML = `<i class="cm-fita a">FECHADO · FECHADO · FECHADO · FECHADO · FECHADO · FECHADO · FECHADO · FECHADO ·</i>
      <i class="cm-fita b">VOLTA LOGO · VOLTA LOGO · VOLTA LOGO · VOLTA LOGO · VOLTA LOGO · VOLTA LOGO ·</i>
      <div class="cm-fechada-meio"><small>COMUNIDADE</small><b>FECHADA</b>
        <p>${R.esc(f.motivo || 'O admin fechou por um tempo.')}</p><em>${R.esc(volta)}</em>
        ${st.admin ? '<span class="cm-fechada-adm">você é o admin: dá pra mandar mesmo assim</span>' : ''}</div>`;
  }

  async function carregarSalas() {
    try {
      const d = await R.acao('comunidade');
      st.salas = d.salas || []; st.admin = !!d.admin; st.gifs = !!d.gifs;
      pintarFechada(d.fechada);
      if (!st.salas.some((s) => s.id === st.sala)) st.sala = 'geral';
      pintarSalas(); pintarTopo(); pintarPing();
    } catch (e) { R.$('#cm-salas').innerHTML = `<p class="mudo peq-txt">${R.esc(e.message)}</p>`; }
  }

  // ---------------------------------------------------------------- mensagens
  function pintarTopo() {
    const s = st.salas.find((x) => x.id === st.sala) || {};
    R.$('#cm-nome').textContent = s.nome || '—';
    R.$('#cm-desc').textContent = s.descricao || (s.dono ? `sala de @${s.dono}` : '');
    R.$('#cm-cfg').style.display = (s.minha || (st.admin && !s.fixa)) ? '' : 'none';
    const leitura = st.sala === 'anuncios';           // ninguem escreve nos anuncios, nem o admin
    R.$('#cm-form').classList.toggle('so-leitura', leitura);
    R.$('#cm-form').style.display = leitura ? 'none' : '';   // anuncios: sem caixa de escrever, so recebe
    R.$('#cm-txt').disabled = leitura;
    R.$('#cm-txt').placeholder = leitura ? 'Só pra ler: os anúncios chegam sozinhos. Comente no Geral 3D!' : `Mensagem em ${s.nome || 'sala'}… (@ marca alguém)`;
  }
  const FIGS = ["gg", "bora", "entreguei", "prazo", "kkkk", "fogo", "rei", "cafe", "crash", "render", "top", "vx"];   // renderer/figurinhas/<nome>.svg
  const eu = () => String((R.conta && R.conta.usuario) || '').toLowerCase();
  const RE_AT = /(^|[^\w@])@([A-Za-z0-9_.]{3,20})/g;
  const meMarca = (t) => { const e = eu(); if (!e || !t) return false; for (const x of t.matchAll(RE_AT)) if (x[2].toLowerCase() === e) return true; return false; };
  const textoHtml = (t) => R.esc(t).replace(/(^|[^\w@])@([A-Za-z0-9_.]{3,20})/g,
    (_, a, u) => `${a}<span class="cm-at${u.toLowerCase() === eu() ? ' eu' : ''}">@${u}</span>`)
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"']{2,300}/gi, (u) => {
      const limpo = u.replace(/[.,;:!?)\]}]+$/, '');
      return `<a class="cm-link" data-link-msg="${limpo}">${limpo}</a>${u.slice(limpo.length)}`;
    });
  const msgHtml = (m, ant) => {
    const junto = ant && ant.usuario === m.usuario && m.em - ant.em < 300;
    return `<div class="cm-msg${junto ? ' junto' : ''}${meMarca(m.texto) ? ' me-marca' : ''}" data-id="${m.id}" data-u="${R.esc(m.usuario)}">
      ${junto ? '<span class="cm-av-vazio"></span>' : R.avatarDe(m, 'mini')}
      <div class="cm-bolha">${junto ? '' : `<div class="cm-quem"><b style="color:${R.esc(R.corOk(m.cor))}">${R.esc(m.nome)}</b>${R.selo(m)}${m.dono ? ' <span class="tag-dono so-ic">👑</span>' : ''}<small>@${R.esc(m.usuario)} · ${horaDe(m.em)}</small></div>`}
        ${m.texto ? `<p>${textoHtml(m.texto)}</p>` : ''}${m.gif ? `<img class="cm-gifimg" src="${R.esc(m.gif)}" alt="GIF" loading="lazy">` : ''}${
  m.figurinha && FIGS.includes(m.figurinha) ? `<img class="cm-figimg" src="figurinhas/${m.figurinha}.svg" alt="figurinha" draggable="false">` : ''}${
  m.figurinha_url ? `<img class="cm-figimg" src="${R.esc(R.url(m.figurinha_url))}" alt="figurinha" draggable="false" onerror="this.remove()">` : ''}${
  m.imagem ? `<img class="cm-imgmsg" src="${R.esc(R.url(m.imagem))}" alt="imagem" loading="lazy" data-zoom>` : ''}
      </div>${m.pode_apagar ? '<button class="cm-apagar" title="Apagar mensagem">🗑</button>' : ''}</div>`;
  };
  const noticiaHtml = (n) => `<div class="cm-noticia"><span class="cm-fonte f-${R.esc(n.fonte.toLowerCase().replace(/\W+/g, ''))}">${R.esc(n.fonte)}</span>
      <div><b>${R.esc(n.titulo)}</b>${n.resumo ? `<p>${R.esc(n.resumo)}</p>` : ''}<small>${n.ts ? new Date(n.ts * 1000).toLocaleDateString('pt-BR') : ''} · <a data-link="${R.esc(n.link)}">abrir ↗</a></small></div></div>`;

  function pintarMsgs(rolar) {
    const box = R.$('#cm-msgs');
    const noFim = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    let html = '';
    if (st.sala === 'anuncios') {
      html += `<div class="cm-bot"><span>🤖</span><div><b>Bot de anúncios</b><small>repassa o que sai no blog do Blender, no blog dos devs do Blender e nos anúncios do Roblox</small></div></div>`;
      html += st.noticias.length ? st.noticias.map(noticiaHtml).join('') : '<p class="mudo peq-txt cm-vazio">buscando as novidades…</p>';
    }
    html += st.msgs.map((m, i) => msgHtml(m, st.msgs[i - 1])).join('');
    if (!html) html = '<p class="mudo cm-vazio">Ninguém falou nada ainda. Manda a primeira! 👋</p>';
    box.innerHTML = html;
    if (rolar || noFim) box.scrollTop = box.scrollHeight;
  }
  R.$('#cm-msgs').addEventListener('click', async (e) => {
    const lk = e.target.closest('[data-link-msg]');
    if (lk) {
      let url = lk.dataset.linkMsg;
      if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
      let host = url;
      try { host = new URL(url).hostname; } catch { /* fica o texto */ }
      R.confirmar('Abrir link externo?', `Vai abrir ${host} no navegador. O Vertex barra os links perigosos que conhece, mas só abra se confiar em quem mandou.`, 'Abrir')
        .then((ok) => { if (ok) R.acao('abrirLink', url); });
      return;
    }
    const a = e.target.closest('[data-link]');
    if (a) { R.acao('abrirLink', a.dataset.link); return; }
    const zoom = e.target.closest('[data-zoom]');
    if (zoom) { R.modal(`<img class="cm-zoom" src="${R.esc(zoom.src)}" alt="">`, (cx) => cx.classList.add('larga')); return; }
    // nome ou foto: abre o mini perfil (o mesmo do Ranking)
    const quem = e.target.closest('.cm-msg > .avatar, .cm-quem b, .cm-quem small');
    if (quem) { const u = quem.closest('[data-u]').dataset.u; if (u) { R.som('clique'); R.abrirPerfil(u); } return; }
    const b = e.target.closest('.cm-apagar');
    if (!b) return;
    const id = Number(b.closest('[data-id]').dataset.id);
    try { await R.acao('comApagarMsg', id); st.msgs = st.msgs.filter((m) => m.id !== id); pintarMsgs(); } catch (er) { R.erro(er); }
  });

  async function buscar(rolar = false) {
    if (st.carregando) return;
    st.carregando = true;
    const sala = st.sala;
    try {
      const d = await R.acao('comMsgs', sala, st.ult);
      if (sala !== st.sala) return;
      if (d.noticias) st.noticias = d.noticias;
      const novas = (d.msgs || []).filter((m) => m.id > st.ult);
      // mensagem nova de outra pessoa (nao na primeira carga da sala): plim
      if (!rolar && st.ult && novas.some((m) => String(m.usuario).toLowerCase() !== eu())) R.somChat();
      if (novas.length || rolar || d.noticias) {
        st.msgs = st.msgs.concat(novas).slice(-200);
        st.ult = st.msgs.length ? st.msgs[st.msgs.length - 1].id : st.ult;
        pintarMsgs(rolar);
      }
    } catch (e) {
      if (e.status === 403 || e.status === 404) { R.aviso('Sala', e.message, 'mau'); st.sala = 'geral'; carregarSalas(); }
    } finally { st.carregando = false; }
  }
  function abrirSala(id) {
    st.sala = id; st.msgs = []; st.ult = 0; st.noticias = [];
    const s = st.salas.find((x) => x.id === id);
    if (s) { s.mencoes = 0; s.nao_lida = false; }
    pintarPing();
    pintarSalas(); pintarTopo(); pintarMsgs(true);
    buscar(true);
    R.$('#cm-txt').focus();
  }

  // ---------------------------------------------------------------- enviar (texto, emoji, GIF)
  async function enviar(texto, gif, extra) {
    try {
      await R.acao('comEnviar', st.sala, texto, gif, extra);
      await buscar(true);
    } catch (e) { R.erro(e); }
  }
  R.$('#cm-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = R.$('#cm-txt');
    const t = inp.value.trim();
    if (!t) return;
    inp.value = '';
    R.$('#cm-conta').textContent = '';
    R.$('#cm-form').classList.remove('tem-txt');
    fecharPop();
    enviar(t, null);
  });

  // contador so quando esta chegando no limite
  R.$('#cm-txt').addEventListener('input', (e) => {
    const n = e.target.value.length;
    R.$('#cm-conta').textContent = n > 400 ? `${500 - n}` : '';
    R.$('#cm-form').classList.toggle('tem-txt', n > 0);
  });
  const pop = R.$('#cm-pop');
  const fecharPop = () => { pop.hidden = true; pop.innerHTML = ''; };
  R.$('#cm-emoji').addEventListener('click', () => {
    if (!pop.hidden && pop.dataset.t === 'emoji') return fecharPop();
    pop.dataset.t = 'emoji';
    pop.innerHTML = `<div class="cm-emojis">${EMOJIS.map((x) => `<button type="button" data-e="${x}">${x}</button>`).join('')}</div>`;
    pop.hidden = false;
  });
  R.$('#cm-gif').addEventListener('click', () => {
    if (!pop.hidden && pop.dataset.t === 'gif') return fecharPop();
    pop.dataset.t = 'gif';
    pop.innerHTML = st.gifs
      ? '<input class="cm-gif-q" placeholder="Procurar GIF… (vazio = em alta)"><div class="cm-gifs"><p class="mudo peq-txt">carregando…</p></div><small class="mudo">via GIPHY</small>'
      : '<p class="peq-txt">Cole o link de um GIF do <b>GIPHY</b> ou do <b>Tenor</b> (o link que termina em .gif):</p><input class="cm-gif-link" placeholder="https://media.giphy.com/…/giphy.gif"><button type="button" class="btn peq primario mt" data-gif-link>Mandar GIF</button>';
    pop.hidden = false;
    if (st.gifs) { procurarGifs(''); pop.querySelector('input').focus(); }
  });
  // ---- figurinhas: as do Vertex, as da galera e as minhas (importo uma imagem e ela vira figurinha)
  let abaFig = localStorage.getItem('cm-fig-aba') || 'vertex';
  let figsServ = null;
  const botaoFig = (id, src, nome, apagar) => `<button type="button" data-fig="${R.esc(id)}" title="${R.esc(nome)}"><img src="${R.esc(src)}" alt="" draggable="false" loading="lazy" onerror="this.parentNode.remove()">${
    apagar ? `<i class="cm-fig-x" data-fig-x="${R.esc(id)}" title="Apagar esta figurinha">✕</i>` : ''}</button>`;
  function pintarFigs() {
    if (pop.hidden || pop.dataset.t !== 'fig') return;
    const abas = [['vertex', 'Vertex'], ['comunidade', 'Comunidade'], ['minhas', 'Minhas']];
    let corpo;
    if (abaFig === 'vertex') corpo = FIGS.map((f) => botaoFig(f, `figurinhas/${f}.svg`, f)).join('');
    else if (!figsServ) corpo = '<p class="mudo peq-txt">carregando…</p>';
    else {
      const l = figsServ[abaFig] || [];
      corpo = l.map((f) => botaoFig(f.id, R.url(f.url), `${f.nome} · @${f.dono}`, f.minha)).join('')
        || `<p class="mudo peq-txt">${abaFig === 'minhas' ? 'Você ainda não importou nenhuma. Clique em Importar.' : 'Ninguém importou figurinha ainda.'}</p>`;
    }
    pop.innerHTML = `<div class="cm-fig-abas">${abas.map(([k, t]) => `<button type="button" data-fig-aba="${k}" class="${k === abaFig ? 'on' : ''}">${t}</button>`).join('')}
      <button type="button" class="btn peq" data-fig-importar>+ Importar</button></div><div class="cm-figs">${corpo}</div>`;
  }
  async function carregarFigs() {
    try { figsServ = await R.acao('comFigs'); } catch (e) { figsServ = { minhas: [], comunidade: [] }; R.erro(e); }
    pintarFigs();
  }
  async function importarFig() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/gif,image/webp';
    inp.onchange = async () => {
      const arq = inp.files && inp.files[0];
      if (!arq) return;
      try {
        let blob = arq;
        if (!(arq.type === 'image/gif' && arq.size <= 300 * 1024)) {      // GIF pequeno fica animado; o resto vira 256 px
          const bmp = await createImageBitmap(arq);
          const k = Math.min(1, 256 / Math.max(bmp.width, bmp.height));
          const cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
          cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
          blob = await new Promise((ok) => cv.toBlob(ok, 'image/webp', 0.9));
        }
        if (!blob || blob.size > 320 * 1024) throw new Error('Figurinha grande demais (até 320 KB).');
        const nome = arq.name.replace(/\.[^.]+$/, '').slice(0, 30);
        await R.acao('comFigCriar', nome, await base64(blob));
        R.som('clique'); R.aviso('Figurinha importada. Já dá pra mandar!');
        abaFig = 'minhas'; localStorage.setItem('cm-fig-aba', abaFig);
        await carregarFigs();
      } catch (e) { R.erro(e); }
    };
    inp.click();
  }
  R.$('#cm-fig').addEventListener('click', () => {
    if (!pop.hidden && pop.dataset.t === 'fig') return fecharPop();
    pop.dataset.t = 'fig';
    pop.hidden = false;
    pintarFigs();
    carregarFigs();
  });

  // ---- colar imagem (Ctrl+V com uma imagem copiada): mostra a previa e manda reduzida
  async function reduzir(arq) {
    if (arq.type === 'image/gif' && arq.size <= 880 * 1024) return arq;          // GIF pequeno vai como esta (continua animado)
    const bmp = await createImageBitmap(arq);
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    for (const q of [0.86, 0.75, 0.6, 0.45]) {
      const b = await new Promise((ok) => cv.toBlob(ok, 'image/webp', q));
      if (b && b.size <= 880 * 1024) return b;
    }
    throw new Error('Imagem grande demais mesmo depois de reduzir.');
  }
  const base64 = (blob) => new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => erro(r.error);
    r.readAsDataURL(blob);
  });
  async function prepararImagem(arq) {
    let blob;
    try { blob = await reduzir(arq); } catch (e) { R.erro(e); return; }
    const url = URL.createObjectURL(blob);
    pop.dataset.t = 'img';
    pop.innerHTML = `<div class="cm-colada"><img src="${url}" alt=""><div><b>Mandar esta imagem?</b><small>${Math.round(blob.size / 1024)} KB · o texto da caixa vai junto</small>
      <div class="aj-bts"><button type="button" class="btn peq primario" data-img-ok>Mandar</button><button type="button" class="btn peq" data-img-nao>Cancelar</button></div></div></div>`;
    pop.hidden = false;
    pop.querySelector('[data-img-nao]').onclick = () => { URL.revokeObjectURL(url); fecharPop(); };
    pop.querySelector('[data-img-ok]').onclick = async (ev) => {
      ev.target.disabled = true;
      const inp = R.$('#cm-txt');
      const t = inp.value.trim();
      try {
        const dados = await base64(blob);
        inp.value = ''; R.$('#cm-form').classList.remove('tem-txt');
        URL.revokeObjectURL(url); fecharPop();
        await enviar(t, null, { imagem: dados });
      } catch (e) { ev.target.disabled = false; R.erro(e); }
    };
  }
  R.$('#cm-txt').addEventListener('paste', (e) => {
    const item = [...((e.clipboardData && e.clipboardData.items) || [])].find((x) => x.kind === 'file' && /^image\//.test(x.type));
    if (!item) return;                       // texto normal: cola como sempre
    e.preventDefault();
    const arq = item.getAsFile();
    if (arq) prepararImagem(arq);
  });

  let tGif = null;
  async function procurarGifs(q) {
    try {
      const d = await R.acao('comGifs', q);
      const box = pop.querySelector('.cm-gifs');
      if (box) box.innerHTML = (d.gifs || []).map((g) => `<img src="${R.esc(g.mini)}" data-gif="${R.esc(g.url)}" title="${R.esc(g.titulo)}" loading="lazy">`).join('') || '<p class="mudo peq-txt">nada achado</p>';
    } catch (e) { const box = pop.querySelector('.cm-gifs'); if (box) box.innerHTML = `<p class="mudo peq-txt">${R.esc(e.message)}</p>`; }
  }
  pop.addEventListener('input', (e) => {
    if (e.target.classList.contains('cm-gif-q')) { clearTimeout(tGif); tGif = setTimeout(() => procurarGifs(e.target.value), 400); }
  });
  pop.addEventListener('click', (e) => {
    const em = e.target.closest('[data-e]');
    if (em) { const inp = R.$('#cm-txt'); const p = inp.selectionStart ?? inp.value.length;
      inp.value = inp.value.slice(0, p) + em.dataset.e + inp.value.slice(p); inp.focus(); inp.selectionStart = inp.selectionEnd = p + em.dataset.e.length; return; }
    const g = e.target.closest('[data-gif]');
    if (g) { fecharPop(); enviar('', g.dataset.gif); return; }
    const aba = e.target.closest('[data-fig-aba]');
    if (aba) { abaFig = aba.dataset.figAba; localStorage.setItem('cm-fig-aba', abaFig); pintarFigs(); return; }
    if (e.target.closest('[data-fig-importar]')) { importarFig(); return; }
    const fx = e.target.closest('[data-fig-x]');
    if (fx) {
      e.stopPropagation();
      R.acao('comFigApagar', fx.dataset.figX).then(carregarFigs, R.erro);
      return;
    }
    const f = e.target.closest('[data-fig]');
    if (f) { fecharPop(); R.som('clique'); enviar('', null, { figurinha: f.dataset.fig }); return; }
    if (e.target.closest('[data-gif-link]')) {
      const v = pop.querySelector('.cm-gif-link').value.trim();
      if (v) { fecharPop(); enviar('', v); }
    }
  });
  document.addEventListener('click', (e) => { if (!pop.hidden && e.target.isConnected && !e.target.closest('#cm-form')) fecharPop(); });   // isConnected: clique em aba que acabou de ser redesenhada

  // ---------------------------------------------------------------- criar / configurar sala (so o dono)
  function formSala(s) {
    const novo = !s;
    s = s || { nome: '', descricao: '', quem: 'todos', convidados: [], oculta: false };
    const fechar = R.modal(`
      <h3 class="fs-tit">${novo ? 'Criar sala' : 'Configurar sala'}<small>${novo ? 'seu canto na Comunidade. Você manda nela.' : 'só você (o dono) vê isso'}</small></h3>
      <label class="campo">Nome<input type="text" id="fs-nome" maxlength="40" value="${R.esc(s.nome)}" placeholder="ex.: Blender BR, Render Lab"></label>
      <label class="campo">Descrição<input type="text" id="fs-desc" maxlength="140" value="${R.esc(s.descricao)}" placeholder="do que a sala fala (opcional)"></label>
      <div class="campo">Quem vê a sala<div class="segm" id="fs-quem">${['todos', 'amigos', 'convidados'].map((q) => `<button type="button" data-q="${q}" class="${s.quem === q ? 'on' : ''}">${{ todos: 'Todo mundo', amigos: 'Meus amigos', convidados: 'Só convidados' }[q]}</button>`).join('')}</div></div>
      <label class="campo" id="fs-conv-l" ${s.quem === 'convidados' ? '' : 'hidden'}>Convidados (@ separados por vírgula)<input type="text" id="fs-conv" value="${R.esc((s.convidados || []).join(', '))}" placeholder="@fulano, @ciclano"></label>
      ${novo ? '' : `<label class="aj-tog"><input type="checkbox" id="fs-oculta" ${s.oculta ? 'checked' : ''}> <span>Ocultar a sala (só você vê; dá pra mostrar de novo depois)</span></label>`}
      <div class="botoes mt fs-bts">${novo ? '' : '<button class="btn perigo" id="fs-apagar">Apagar sala</button>'}<span class="dir"></span>
        <button class="btn" id="fs-cancelar">Cancelar</button><button class="btn primario" id="fs-salvar">${novo ? 'Criar' : 'Salvar'}</button></div>`, (cx, f) => {
      let quem = s.quem;
      cx.querySelector('#fs-quem').addEventListener('click', (e) => {
        const b = e.target.closest('[data-q]'); if (!b) return;
        quem = b.dataset.q;
        cx.querySelectorAll('#fs-quem button').forEach((x) => x.classList.toggle('on', x === b));
        cx.querySelector('#fs-conv-l').hidden = quem !== 'convidados';
      });
      cx.querySelector('#fs-cancelar').onclick = f;
      cx.querySelector('#fs-salvar').onclick = async () => {
        const cfg = { nome: cx.querySelector('#fs-nome').value, descricao: cx.querySelector('#fs-desc').value, quem,
          convidados: cx.querySelector('#fs-conv').value.split(/[,\s]+/).map((x) => x.replace(/^@/, '')).filter(Boolean) };
        if (!novo) cfg.oculta = cx.querySelector('#fs-oculta').checked;
        try {
          const r = novo ? await R.acao('comCriarSala', cfg) : await R.acao('comMudarSala', s.id, cfg);
          f(); await carregarSalas(); abrirSala(r.id);
        } catch (e) { R.erro(e); }
      };
      const ap = cx.querySelector('#fs-apagar');
      if (ap) ap.onclick = async () => {
        if (!(await R.confirmar('Apagar sala', `Apagar "${s.nome}" e todas as mensagens dela? Não tem volta.`, 'Apagar'))) return;
        try { await R.acao('comApagarSala', s.id); f(); st.sala = 'geral'; await carregarSalas(); abrirSala('geral'); } catch (e) { R.erro(e); }
      };
      setTimeout(() => cx.querySelector('#fs-nome').focus(), 30);
    });
    return fechar;
  }
  R.$('#cm-nova').addEventListener('click', () => formSala(null));
  R.$('#cm-cfg').addEventListener('click', () => formSala(st.salas.find((x) => x.id === st.sala)));

  // ---------------------------------------------------------------- ao vivo: busca a cada 5 s com a aba aberta e a janela na frente
  let tick = 0;
  setInterval(() => {
    if (R.aba !== 'comunidade' || document.hidden || !document.hasFocus()) return;
    tick += 1;
    buscar(false);
    if (tick % 12 === 0) carregarSalas();
  }, 5000);

  // "?" no menu: alguem te marcou e voce ainda nao viu
  let mencoesFora = 0;
  function pintarPing() {
    const n = st.salas.length ? st.salas.reduce((a, s) => a + (s.mencoes || 0), 0) : mencoesFora;
    const b = R.$('#n-com');
    if (b) { b.textContent = n ? '?' : ''; b.title = n ? `${n} ${n > 1 ? 'mensagens' : 'mensagem'} marcando você que você não viu` : ''; }
  }
  window.radeon.on('comAvisos', (d) => {
    const antes = mencoesFora;
    mencoesFora = (d && d.total) || 0;
    if (mencoesFora > antes && R.aba !== 'comunidade') R.somChat();   // fora da aba: toca quando alguem te marca
    if (R.aba === 'comunidade') { carregarSalas(); return; }
    st.salas = [];               // fora da aba: vale o numero do servidor
    pintarPing();
  });

  // ---------------------------------------------------------------- @ marcar alguem: lista enquanto digita
  const sug = document.createElement('div');
  sug.className = 'cm-sug';
  sug.hidden = true;
  R.$('#cm-form').appendChild(sug);
  let sugIdx = 0, sugLista = [];
  function candidatos(q) {
    const mapa = new Map();
    const por = (x) => { if (x && x.usuario && x.usuario.toLowerCase() !== eu() && !mapa.has(x.usuario)) mapa.set(x.usuario, x); };
    st.msgs.slice().reverse().forEach(por);
    (R.amigosLista ? R.amigosLista() : []).forEach(por);
    q = q.toLowerCase();
    return [...mapa.values()].filter((x) => x.usuario.toLowerCase().includes(q) || String(x.nome || '').toLowerCase().includes(q)).slice(0, 6);
  }
  function atAtual() {
    const inp = R.$('#cm-txt');
    const antes = inp.value.slice(0, inp.selectionStart ?? inp.value.length);
    const m = /(^|\s)@([A-Za-z0-9_.]{0,20})$/.exec(antes);
    return m ? { q: m[2], ini: antes.length - m[2].length - 1 } : null;
  }
  function pintarSug() {
    const a = atAtual();
    sugLista = a ? candidatos(a.q) : [];
    sug.hidden = !sugLista.length;
    if (sugIdx >= sugLista.length) sugIdx = 0;
    sug.innerHTML = `<small>marcar alguém</small>${sugLista.map((x, i) => `<button type="button" class="${i === sugIdx ? 'on' : ''}" data-u="${R.esc(x.usuario)}">${R.avatarDe(x, 'mini')}<b>${R.esc(x.nome || x.usuario)}</b>${R.selo(x)}<span>@${R.esc(x.usuario)}</span></button>`).join('')}`;
  }
  function escolher(u) {
    const a = atAtual(); if (!a) return;
    const inp = R.$('#cm-txt');
    const fim = inp.selectionStart ?? inp.value.length;
    inp.value = inp.value.slice(0, a.ini) + '@' + u + ' ' + inp.value.slice(fim);
    const p = a.ini + u.length + 2;
    inp.focus(); inp.selectionStart = inp.selectionEnd = p;
    sug.hidden = true;
    R.$('#cm-form').classList.add('tem-txt');
  }
  R.$('#cm-txt').addEventListener('input', pintarSug);
  R.$('#cm-txt').addEventListener('keydown', (e) => {
    if (sug.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { sugIdx = (sugIdx + (e.key === 'ArrowDown' ? 1 : sugLista.length - 1)) % sugLista.length; pintarSug(); e.preventDefault(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { escolher(sugLista[sugIdx].usuario); e.preventDefault(); }
    else if (e.key === 'Escape') { sug.hidden = true; e.preventDefault(); }
  });
  sug.addEventListener('mousedown', (e) => { const b = e.target.closest('[data-u]'); if (b) { e.preventDefault(); escolher(b.dataset.u); } });
  R.$('#cm-txt').addEventListener('blur', () => setTimeout(() => { sug.hidden = true; }, 120));

  R.paginas.comunidade = {
    abrir() { carregarSalas().then(() => abrirSala(st.sala)); },
  };
})();
