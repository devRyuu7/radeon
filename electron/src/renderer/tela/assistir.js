// Janela de assistir: pede a tela, responde a oferta (WebRTC), mostra o video e um HUD (ping, FPS, resolucao...).
'use strict';

(() => {
  const L = window.TelaLogica;
  const T = window.radeonTela;
  const $ = (s) => document.querySelector(s);
  const ROTULO = { '720p60': '720p60', '1080p60': '1080p60', '1080p30': '1080p30' };
  let info = null, pc = null, iceFila = [], qualidade = '720p60', timerResp = null, ant = null, acabou = false, teto = '';
  let monitores = [], monitorVer = -1;        // (antigo recorte no video: nao usa mais, a tela vem inteira de la)
  let telas = [], telaAtual = 'todas', telaLivre = false, jaEscolheu = false;   // telas de quem transmite; quem assiste escolhe
  let preencher = true;                        // Preencher (cover: sem borda, corta as pontas) x Ajustar (contain)
  let dc = null, chatAberto = true, eu = '';   // chat (canal de dados que quem transmite abre na conexao)

  function estado(tit, txt = '', { giro = false, botao = false } = {}) {
    const el = $('#estado');
    if (!tit) { el.hidden = true; document.body.classList.add('vivo'); return; }
    document.body.classList.remove('vivo');
    el.hidden = false;
    $('#est-tit').textContent = tit;
    $('#est-txt').textContent = txt;
    $('#giro').hidden = !giro;
    $('#est-bt').hidden = !botao;
  }

  function fecharPc() {
    chatPronto(false);
    dc = null;
    if (pc) { try { pc.close(); } catch (_) { /* ok */ } }
    pc = null; iceFila = []; ant = null;
    $('#video').srcObject = null;
    $('#som').hidden = true;
  }

  // ---------------- som do PC de quem transmite (so o que toca no PC dele; microfone nao vem). Lembra a escolha.
  let somOn = localStorage.getItem('tela-som') !== '0';
  let somVol = Math.min(100, Math.max(0, Number(localStorage.getItem('tela-som-vol') || 80)));
  function pintarSom() {
    const v = $('#video');
    v.muted = !somOn; v.volume = somVol / 100;
    $('#bt-som').textContent = !somOn || somVol === 0 ? '🔇' : somVol < 40 ? '🔉' : '🔊';
    $('#bt-som').classList.toggle('on', somOn);
    $('#som-vol').value = String(somVol);
    $('#som').classList.toggle('mudo', !somOn);
  }
  function trocarSom() { somOn = !somOn; localStorage.setItem('tela-som', somOn ? '1' : '0'); pintarSom(); }
  $('#bt-som').onclick = trocarSom;
  $('#som-vol').oninput = (e) => {
    somVol = Number(e.target.value) || 0; localStorage.setItem('tela-som-vol', String(somVol));
    if (somVol > 0 && !somOn) { somOn = true; localStorage.setItem('tela-som', '1'); }
    pintarSom();
  };
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'm' || e.key === 'M') && !/^(INPUT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName) && !$('#som').hidden) trocarSom();
  });

  function pedir() {
    fecharPc();
    acabou = false;
    estado('Esperando aceitar…', `Pedimos para ver a tela de ${info.nome}. Assim que aceitar, a tela aparece.`, { giro: true });
    T.enviar('pedido', { qualidade, v: 3, monitor: telaAtual === 'todas' ? null : telaAtual });
    clearTimeout(timerResp);
    timerResp = setTimeout(() => {
      if (!pc) estado('Sem resposta', `${info.nome} não respondeu ao pedido. O Vertex dele pode estar fechado ou sem internet.`, { botao: true });
    }, 40000);
  }

  async function aoOferta(dados) {
    clearTimeout(timerResp);
    fecharPc();
    if (dados.teto && L.QUALIDADES[dados.teto] && dados.teto !== teto) { teto = dados.teto; pintarQualidades(); }
    lerTelas(dados);
    estado('Conectando…', 'Abrindo a conexão direta.', { giro: true });
    pc = new RTCPeerConnection({ iceServers: info.iceServers || [], bundlePolicy: 'max-bundle' });
    const este = pc;
    pc.ontrack = (ev) => {
      try { ev.receiver.jitterBufferTarget = 0; } catch (_) { /* nem todo Chromium tem */ }
      try { ev.receiver.playoutDelayHint = 0; } catch (_) { /* idem: mostra o quadro assim que chega */ }
      const v = $('#video');
      const st = ev.streams && ev.streams[0] ? ev.streams[0] : null;
      if (st) { if (v.srcObject !== st) v.srcObject = st; }
      else if (v.srcObject instanceof MediaStream) v.srcObject.addTrack(ev.track);
      else v.srcObject = new MediaStream([ev.track]);
      if (ev.track.kind === 'audio') { $('#som').hidden = false; pintarSom(); }
    };
    // candidatos depois da resposta: juntos a cada 80 ms (quem transmite v3 entende a lista); antes: vao dentro da resposta
    const v3 = Number(dados.v) >= 3;
    let respondeu = false, saindo = [], flush = null;
    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !respondeu || pc !== este) return;
      if (!v3) { T.enviar('ice', { candidate: ev.candidate.toJSON() }); return; }
      saindo.push(ev.candidate.toJSON());
      if (!flush) flush = setTimeout(() => { flush = null; T.enviar('ice', { candidates: saindo.splice(0) }); }, 80);
    };
    pc.ondatachannel = (ev) => { if (pc === este && ev.channel.label === 'chat') ligarChat(ev.channel); };
    pc.onconnectionstatechange = () => {
      if (pc !== este) return;
      const st = pc.connectionState;
      if (st === 'connected') estado(null);
      else if (st === 'failed') estado('A conexão caiu', 'Não deu pra ligar os dois PCs (rede bloqueando). Tente de novo.', { botao: true });
      else if (st === 'disconnected') estado('Reconectando…', 'A internet oscilou.', { giro: true });
    };
    await pc.setRemoteDescription({ type: 'offer', sdp: String(dados.sdp || '') });
    for (const c of iceFila.splice(0)) await pc.addIceCandidate(c).catch(() => {});      // ja testa as rotas enquanto responde
    const resp = await pc.createAnswer();
    await pc.setLocalDescription(resp);
    await new Promise((ok) => {            // junta os candidatos (ate 300 ms) dentro da resposta: menos idas e voltas
      if (pc.iceGatheringState === 'complete') { ok(); return; }
      const t = setTimeout(ok, 300);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
    });
    if (pc !== este) return;
    respondeu = true;
    T.enviar('resposta', { type: 'answer', sdp: pc.localDescription.sdp });
  }

  async function aoSinal(m) {
    const { tipo, dados } = m;
    if (acabou && tipo !== 'oferta') return;
    if (tipo === 'oferta' && dados) await aoOferta(dados);
    else if (tipo === 'ice' && dados) {
      const lista = Array.isArray(dados.candidates) ? dados.candidates.slice(0, 40) : dados.candidate ? [dados.candidate] : [];
      for (const c of lista) {
        if (pc && pc.remoteDescription) await pc.addIceCandidate(c).catch(() => {});
        else iceFila.push(c);
      }
    } else if (tipo === 'recusa') {
      clearTimeout(timerResp); fecharPc(); acabou = true;
      estado('Não deu pra assistir', L.MOTIVOS[(dados && dados.motivo) || ''] || 'A transmissão foi recusada.', { botao: true });
    } else if (tipo === 'fim') {
      clearTimeout(timerResp); fecharPc(); acabou = true;
      const m2 = dados && dados.motivo === 'blender_fechou' ? `${info.nome} fechou o Blender.`
        : dados && dados.motivo === 'erro' ? `A captura da tela de ${info.nome} deu erro.` : `${info.nome} parou de transmitir.`;
      estado('A transmissão acabou', m2, { botao: true });
    }
  }

  // ---------------- chat na lateral
  const hora = (ms) => new Date(ms || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function chatPronto(on) {
    $('#chat-txt').disabled = !on; $('#chat-env').disabled = !on;
    $('#chat-txt').placeholder = on ? `Mensagem para ${info ? info.nome : 'a live'}…` : 'Conectando o chat…';
  }
  function chatMostrar(m) {
    const lista = $('#chat-lista');
    $('#chat-vazio').hidden = true;
    const perto = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 60;
    const el = document.createElement('div');
    const meu = !m.dono && eu && m.de === eu;
    el.className = `chat-msg${m.dono ? ' dono' : ''}${meu ? ' eu' : ''}`;
    const q = document.createElement('div'); q.className = 'q';
    q.textContent = m.dono ? `${info.nome} · AO VIVO` : meu ? 'Você' : `@${String(m.de || '?').slice(0, 30)}`;
    const h = document.createElement('i'); h.textContent = hora(m.em); q.appendChild(h);
    const t = document.createElement('div'); t.className = 't'; t.textContent = L.limparChat(m.texto);  // textContent: nada de HTML
    el.append(q, t);
    lista.appendChild(el);
    while (lista.children.length > 201) lista.children[1].remove();
    if (perto || meu) lista.scrollTop = lista.scrollHeight;
  }
  function ligarChat(canal) {
    dc = canal;
    canal.onopen = () => chatPronto(true);
    canal.onclose = () => { if (dc === canal) chatPronto(false); };
    canal.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(String(ev.data).slice(0, 64000)); } catch (_) { return; }
      if (m && m.t === 'hist' && Array.isArray(m.msgs)) {
        $('#chat-lista').querySelectorAll('.chat-msg').forEach((x) => x.remove());
        $('#chat-vazio').hidden = m.msgs.length > 0;
        m.msgs.slice(-50).forEach(chatMostrar);
      } else if (m && m.t === 'msg') {
        chatMostrar(m);
        // mensagem de quem transmite com a janela sem foco (ou o chat fechado): vira notificacao
        if (m.dono && (!document.hasFocus() || !chatAberto)) T.evento('chatAviso', { texto: L.limparChat(m.texto).slice(0, 200) });
      }
    };
    if (canal.readyState === 'open') chatPronto(true);
  }
  function enviarChat() {
    const el = $('#chat-txt');
    const texto = L.limparChat(el.value);
    if (!texto || !dc || dc.readyState !== 'open') return;
    try { dc.send(JSON.stringify({ t: 'msg', texto })); el.value = ''; el.style.height = ''; } catch (_) { /* ok */ }
  }
  $('#chat-form').addEventListener('submit', (e) => { e.preventDefault(); enviarChat(); });
  $('#chat-txt').addEventListener('keydown', (e) => {
    e.stopPropagation();                                           // F, C, 0-9 aqui sao texto, nao atalho
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviarChat(); }
  });
  $('#chat-txt').addEventListener('input', (e) => { const el = e.target; el.style.height = ''; el.style.height = `${Math.min(96, el.scrollHeight)}px`; });
  function pintarChat() {
    document.body.classList.toggle('chat-aberto', chatAberto);
    $('#bt-chat').classList.toggle('on', chatAberto);
    avisarProporcao();
  }
  $('#bt-chat').onclick = () => { chatAberto = !chatAberto; pintarChat(); T.evento('chatAberto', { on: chatAberto }); };

  // ---------------- HUD (1x por segundo)
  const cls = (el, v, bom, medio) => { el.className = v == null ? '' : v <= bom ? 'bom' : v <= medio ? 'medio' : 'ruim'; };
  setInterval(async () => {
    if (!pc || pc.connectionState !== 'connected') return;
    let r;
    try { r = L.resumirStats(await pc.getStats(), ant); } catch (_) { return; }
    ant = r;
    const ping = $('#h-ping'), fps = $('#h-fps');
    ping.textContent = r.pingMs == null ? '—' : `${r.pingMs} ms`; cls(ping, r.pingMs, 60, 140);
    fps.textContent = r.fps ? String(r.fps) : '—'; fps.className = !r.fps ? '' : r.fps >= 50 ? 'bom' : r.fps >= 25 ? 'medio' : 'ruim';
    $('#h-res').textContent = r.largura ? `${r.largura}×${r.altura}` : '—';
    $('#h-codec').textContent = r.codec || '—';
    $('#h-kbps').textContent = r.kbps ? (r.kbps >= 1000 ? `${(r.kbps / 1000).toFixed(1)} Mbps` : `${r.kbps} kbps`) : '—';
    $('#h-rota').textContent = r.rota === 'retransmissao' ? `retransmissão${info.rotaNome ? ` · ${info.rotaNome}` : ''}` : r.rota === 'direta' ? 'direta' : '—';
    T.evento('stats', r);
  }, 1000);

  // ---------------- controles
  function pintarQualidades() {
    $('#qual').innerHTML = '';
    for (const q of info.qualidades) {
      const b = document.createElement('button');
      b.textContent = ROTULO[q] || q;
      b.dataset.v = q;
      b.classList.toggle('on', q === qualidade);
      // acima do que quem transmite liberou: ainda da pra escolher, mas vem limitado (ex.: 1080p30 vira 720p30)
      const t = teto && L.qualidade(teto), x = L.qualidade(q);
      const lim = t && (x.altura > t.altura || x.fps > t.fps);
      b.classList.toggle('limitado', !!lim);
      b.title = lim ? `${info.nome} transmite no máximo em ${teto}` : '';
      b.onclick = () => {
        if (q === qualidade) return;
        qualidade = q;
        pintarQualidades();
        if (pc && pc.connectionState === 'connected') T.enviar('qualidade', { qualidade });
      };
      $('#qual').appendChild(b);
    }
  }
  // varios monitores: quem assiste escolhe qual tela ver. A troca pede de novo pra quem transmite, que manda SO
  // aquela tela na resolucao cheia (melhor que recortar o quadro com todas juntas, que ficava pequeno e torto).
  const idOk = (x) => typeof x === 'string' && x.length <= 200 && /^[\w:.-]+$/.test(x);
  function lerTelas(dados) {
    const mapa = L.validarLayout(Array.isArray(dados.telas) ? dados.telas : []);
    const ids = Array.isArray(dados.telas) ? dados.telas.map((t) => t && t.id) : [];
    telas = mapa.length === ids.length && ids.every(idOk) ? mapa.map((m, i) => ({ ...m, id: ids[i] })) : [];
    telaAtual = idOk(dados.atual) && (dados.atual === 'todas' || telas.some((t) => t.id === dados.atual)) ? dados.atual : 'todas';
    telaLivre = dados.livre !== false && telas.length > 1;
    pintarMonitores();
    if (telaLivre && !jaEscolheu) abrirEscolha();
  }
  function pintarMonitores() {
    const el = $('#mons');
    el.innerHTML = '';
    el.hidden = !telaLivre;
    if (telaLivre) {
      [{ id: 'todas' }, ...telas].forEach((t, i) => {
        const b = document.createElement('button');
        b.textContent = i ? `Tela ${i}` : 'Todas';
        b.title = i ? `Ver só a tela ${i} (tecla ${i})` : 'Todas as telas lado a lado (tecla 0)';
        b.classList.toggle('on', t.id === telaAtual);
        b.onclick = () => verMonitor(t.id);
        el.appendChild(b);
      });
    }
    $('#video').style.objectViewBox = 'none';
    avisarProporcao();
  }
  // painel "qual tela voce quer ver?" na primeira vez: mapinho com os monitores na posicao real
  function abrirEscolha() {
    const cx = $('#escolha');
    const mapa = $('#esc-mapa');
    mapa.innerHTML = '';
    telas.forEach((t, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'esc-mon';
      b.style.cssText = `left:${t.x * 100}%;top:${t.y * 100}%;width:${t.l * 100}%;height:${t.a * 100}%`;
      b.innerHTML = `<b>${i + 1}</b><small>Tela ${i + 1}</small>`;
      b.onclick = () => { fecharEscolha(); verMonitor(t.id); };
      mapa.appendChild(b);
    });
    const v = $('#video');
    mapa.style.aspectRatio = v.videoWidth && v.videoHeight ? `${v.videoWidth} / ${v.videoHeight}` : '32 / 10';
    cx.hidden = false;
  }
  function fecharEscolha() { jaEscolheu = true; $('#escolha').hidden = true; }
  $('#esc-todas').onclick = () => { fecharEscolha(); verMonitor('todas'); };
  // a janela acompanha a proporcao do video (ou do monitor do zoom): sem faixa preta sobrando
  function avisarProporcao() {
    const v = $('#video');
    if (!v.videoWidth || !v.videoHeight) return;
    T.evento('proporcao', { largura: v.videoWidth, altura: v.videoHeight, monitor: monitorVer >= 0 ? monitores[monitorVer] : null,
      extra: chatAberto ? chatLargura() : 0 });          // a lateral do chat fica fora da proporcao do video
  }
  // largura do chat: a mesma regra do CSS (janela estreita = chat mais fino)
  const chatLargura = () => (window.innerWidth < 900 ? 240 : 300);
  $('#video').addEventListener('loadedmetadata', avisarProporcao);
  $('#video').addEventListener('resize', avisarProporcao);
  let rsz = null;
  window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(avisarProporcao, 150); });   // cruzou 900 px: chat muda de largura         // a resolucao mudou (internet apertou, outro layout)
  function pintarPreencher() {
    $('#video').style.objectFit = preencher ? 'cover' : 'contain';
    const b = $('#preencher');
    b.textContent = preencher ? 'Preencher' : 'Ajustar';
    b.classList.toggle('on', preencher);
    b.title = preencher ? 'Preencher: sem bordas pretas (corta as pontas se a janela tiver outra proporção). Clique para Ajustar (tecla F)'
      : 'Ajustar: mostra a imagem inteira (pode sobrar borda preta). Clique para Preencher (tecla F)';
  }
  function trocarPreencher() { preencher = !preencher; pintarPreencher(); T.evento('preencher', { on: preencher }); }
  $('#preencher').onclick = trocarPreencher;
  function verMonitor(id) {
    if (!$('#escolha').hidden && id) fecharEscolha();
    if (!telaLivre || id === telaAtual || (id !== 'todas' && !telas.some((t) => t.id === id))) return;
    telaAtual = id;
    pintarMonitores();
    estado('Trocando de tela…', id === 'todas' ? 'Pedindo todas as telas.' : `Pedindo a tela ${telas.findIndex((t) => t.id === id) + 1}.`, { giro: true });
    T.enviar('pedido', { qualidade, v: 3, monitor: id === 'todas' ? null : id });
  }
  $('#cheia').onclick = () => T.evento('telaCheia');
  $('#palco').addEventListener('dblclick', () => T.evento('telaCheia'));
  $('#est-bt').onclick = () => pedir();
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') T.evento('sairTelaCheia');
    if (e.key === 'F11') { e.preventDefault(); T.evento('telaCheia'); }
    if (/^[0-9]$/.test(e.key) && telaLivre) { const n = Number(e.key); verMonitor(n === 0 ? 'todas' : (telas[n - 1] || {}).id); }
    if (e.key === 'Escape' && !$('#escolha').hidden) fecharEscolha();
    if (e.key === 'f' || e.key === 'F') trocarPreencher();
    if (e.key === 'c' || e.key === 'C') $('#bt-chat').click();
  });
  let ocioso = null;
  document.addEventListener('mousemove', () => {
    document.body.classList.remove('ocioso');
    clearTimeout(ocioso);
    ocioso = setTimeout(() => { if (pc && pc.connectionState === 'connected') document.body.classList.add('ocioso'); }, 2500);
  });

  (async () => {
    info = await T.info();
    qualidade = L.nomeQualidade(info.qualidade);
    preencher = info.preencher !== false;
    eu = String(info.eu || '');
    chatAberto = info.chatAberto !== false;
    pintarChat();
    pintarPreencher();
    $('#quem').textContent = `Tela de ${info.nome}`;
    document.title = `Tela de ${info.nome} — Vertex`;
    pintarQualidades();
    T.onSinal((m) => { aoSinal(m).catch((e) => { console.warn('sinal', e); estado('Deu erro', String(e.message || e), { botao: true }); }); });
    pedir();
  })();
})();
