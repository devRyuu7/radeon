// Janela de assistir: pede a tela, responde a oferta (WebRTC), mostra o video e um HUD (ping, FPS, resolucao...).
'use strict';

(() => {
  const L = window.TelaLogica;
  const T = window.radeonTela;
  const $ = (s) => document.querySelector(s);
  const ROTULO = { '720p60': '720p60', '1080p60': '1080p60', '1080p30': '1080p30' };
  let info = null, pc = null, iceFila = [], qualidade = '720p60', timerResp = null, ant = null, acabou = false, teto = '';
  let monitores = [], monitorVer = -1;        // retangulos de cada monitor no quadro (fracoes); -1 = todos
  let preencher = true;                        // Preencher (cover: sem borda, corta as pontas) x Ajustar (contain)
  let dc = null, chatAberto = true, eu = '';   // chat (canal de dados que quem transmite abre na conexao)
  let neg = null;                              // negociacao da conexao atual: {respondeu, v, n} (oferta nova na mesma conexao)
  let quedas = 0, timerQueda = null, timerDesiste = null;   // reinicio de ICE pedido por aqui (a rede oscilou)
  let antQ = null, antRel = null, tique = 0, ultimaTrava = 0, travas = 0;   // metricas de qualidade (HUD e relatorio)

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
    pc = null; iceFila = []; ant = null; neg = null; antQ = null; antRel = null;
    quedas = 0; travas = 0; ultimaTrava = 0; clearTimeout(timerQueda); clearTimeout(timerDesiste); timerQueda = null; timerDesiste = null;
    $('#video').srcObject = null;
  }

  function pedir() {
    fecharPc();
    acabou = false;
    estado('Esperando aceitar…', `Pedimos para ver a tela de ${info.nome}. Assim que aceitar, a tela aparece.`, { giro: true });
    T.enviar('pedido', { qualidade, v: 4 });            // v 4: sabe receber oferta de reinicio de ICE na mesma conexao
    clearTimeout(timerResp);
    timerResp = setTimeout(() => {
      if (!pc) estado('Sem resposta', `${info.nome} não respondeu ao pedido. O RADEON dele pode estar fechado ou sem internet.`, { botao: true });
    }, 40000);
  }

  /** Quem transmite pediu para reiniciar o ICE: responde na MESMA conexao (o video continua no lugar). */
  async function aoReoferta(dados) {
    const este = pc, meu = neg;
    try {
      if (este.signalingState !== 'stable') await este.setLocalDescription({ type: 'rollback' }).catch(() => {});
      meu.respondeu = false;                     // candidatos novos vao dentro da resposta
      meu.n = dados.n;
      await este.setRemoteDescription({ type: 'offer', sdp: String(dados.sdp || '') });
      if (pc !== este) return;
      await este.setLocalDescription(await este.createAnswer());
      if (pc !== este) return;
      await new Promise((ok) => {
        if (este.iceGatheringState === 'complete') { ok(); return; }
        const fim = () => { clearTimeout(t); este.removeEventListener('icegatheringstatechange', ver); ok(); };
        const ver = () => { if (este.iceGatheringState === 'complete') fim(); };
        const t = setTimeout(fim, 300);
        este.addEventListener('icegatheringstatechange', ver);
      });
      if (pc !== este || meu.n !== dados.n) return;     // fechou ou chegou outra oferta de reinicio no meio
      meu.respondeu = true;
      T.enviar('resposta', { type: 'answer', sdp: este.localDescription.sdp, n: dados.n });
    } catch (e) {
      // conexao fechou no meio ou ofertas se cruzaram: quem transmite tenta de novo sozinho (sem tela de erro por cima do video)
      console.warn('reinicio de ICE', e);
    }
  }

  /** A conexao caiu depois de ter ligado: pede a quem transmite um reinicio de ICE (ate 3 vezes, com espera crescente). */
  function pedirReinicio() {
    clearTimeout(timerQueda); timerQueda = null;
    if (!pc || !neg || neg.v < 4 || pc.connectionState === 'connected') return;
    const espera = L.esperaReinicioIce(quedas);
    if (espera === null) return;                 // acabaram: quem transmite desiste e manda 'fim' (ou o prazo abaixo mostra o botao)
    quedas += 1;
    // pelo sinal do servidor (o canal de dados nao passa com a conexao caida); a qualidade vai junto (app antigo so reaplica)
    timerQueda = setTimeout(() => {
      if (!pc || pc.connectionState === 'connected') return;
      T.enviar('qualidade', { qualidade, reiniciarIce: true });
      timerQueda = setTimeout(pedirReinicio, L.REINICIO_ICE.prazo);
    }, L.REINICIO_ICE.queda + espera);           // um pouco depois de quem transmite (normalmente ele reinicia antes)
  }

  async function aoOferta(dados) {
    clearTimeout(timerResp);
    if (dados.reinicio && pc && neg && pc.remoteDescription && pc.connectionState !== 'closed') { await aoReoferta(dados); return; }
    fecharPc();
    if (dados.teto && L.QUALIDADES[dados.teto] && dados.teto !== teto) { teto = dados.teto; pintarQualidades(); }
    const novos = L.validarLayout(dados.layout);
    if (JSON.stringify(novos) !== JSON.stringify(monitores)) { monitores = novos; if (monitorVer >= monitores.length) monitorVer = -1; pintarMonitores(); }
    estado('Conectando…', 'Abrindo a conexão direta.', { giro: true });
    pc = new RTCPeerConnection({ iceServers: info.iceServers || [], bundlePolicy: 'max-bundle' });
    const este = pc;
    pc.ontrack = (ev) => {
      try { ev.receiver.jitterBufferTarget = 0; } catch (_) { /* nem todo Chromium tem */ }
      try { ev.receiver.playoutDelayHint = 0; } catch (_) { /* idem: mostra o quadro assim que chega */ }
      $('#video').srcObject = ev.streams && ev.streams[0] ? ev.streams[0] : new MediaStream([ev.track]);
    };
    // candidatos depois da resposta: juntos a cada 80 ms (quem transmite v3 entende a lista); antes: vao dentro da resposta
    const v3 = Number(dados.v) >= 3;
    const meu = { respondeu: false, v: Number(dados.v) || 0, n: dados.n };
    neg = meu;
    let saindo = [], flush = null;
    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !meu.respondeu || pc !== este) return;
      if (!v3) { T.enviar('ice', { candidate: ev.candidate.toJSON() }); return; }
      saindo.push(ev.candidate.toJSON());
      if (!flush) flush = setTimeout(() => { flush = null; T.enviar('ice', { candidates: saindo.splice(0) }); }, 80);
    };
    pc.ondatachannel = (ev) => { if (pc === este && ev.channel.label === 'chat') ligarChat(ev.channel); };
    pc.onconnectionstatechange = () => {
      if (pc !== este) return;
      const st = pc.connectionState;
      if (st === 'connected') {
        estado(null); meu.ligou = true; quedas = 0;
        clearTimeout(timerQueda); clearTimeout(timerDesiste); timerQueda = null; timerDesiste = null;
        return;
      }
      const reinicia = meu.ligou && meu.v >= 4;     // ja tinha ligado e quem transmite sabe reiniciar o ICE
      if (st === 'failed' && !reinicia) {
        estado('A conexão caiu', 'Não deu pra ligar os dois PCs (rede bloqueando). Tente de novo.', { botao: true });
      } else if (st === 'disconnected' || st === 'failed') {
        estado('Reconectando…', 'A internet oscilou.', { giro: true });
        if (reinicia) {
          if (!timerQueda) pedirReinicio();
          // prazo total das tentativas: nao voltou -> o botao de tentar de novo (como antes)
          if (!timerDesiste) {
            timerDesiste = setTimeout(() => {
              if (pc === este && pc.connectionState !== 'connected') {
                estado('A conexão caiu', 'Não deu pra ligar os dois PCs (rede bloqueando). Tente de novo.', { botao: true });
              }
            }, 45000);
          }
        }
      }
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
    meu.respondeu = true;
    T.enviar('resposta', { type: 'answer', sdp: pc.localDescription.sdp, n: dados.n });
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
        : dados && dados.motivo === 'erro' ? `A captura da tela de ${info.nome} deu erro.`
          : dados && dados.motivo === 'conexao' ? `A conexão com ${info.nome} caiu e não voltou.` : `${info.nome} parou de transmitir.`;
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
  setInterval(async () => {
    if (!pc || pc.connectionState !== 'connected') return;
    let r, rel;
    try { rel = await pc.getStats(); r = L.resumirStats(rel, ant); } catch (_) { return; }
    ant = r;
    const tinhaAnt = !!antQ;
    const q = L.metricasRecepcao(rel, antQ);
    antQ = q;
    const ping = $('#h-ping'), fps = $('#h-fps');
    ping.textContent = r.pingMs == null ? '—' : `${r.pingMs} ms`; ping.className = L.corMetrica('ping', r.pingMs);
    const jit = $('#h-jitter'), perda = $('#h-perda'), trava = $('#h-trava');
    jit.textContent = q.jitterMs == null ? '—' : `${q.jitterMs} ms`; jit.className = L.corMetrica('jitter', q.jitterMs);
    const temPerda = !!(q.brutos && tinhaAnt);
    perda.textContent = temPerda ? `${q.perdaPct.toFixed(1).replace('.', ',')}%` : '—';
    perda.className = temPerda ? L.corMetrica('perda', q.perdaPct) : '';
    // tela parada tambem conta "freeze" no Chromium: so avisa quando veio junto com perda/jitter (rede de verdade)
    if (L.travouPelaRede({ cong: q.congelamentos, perda: q.perdaPct, jitter: q.jitterMs })) { ultimaTrava = Date.now(); travas += q.congelamentos; }
    const travou = Date.now() - ultimaTrava < 5000;          // travou nos ultimos 5 s: aviso vermelho
    trava.parentElement.hidden = !travou;
    trava.textContent = travou ? `travou${travas > 1 ? ` (${travas}×)` : ''}` : '';
    trava.className = 'ruim';
    // a cada 2 s: relatorio para quem transmite pelo canal de dados (ele adapta o envio so para mim); sem canal: nao manda
    if (++tique % 2 === 0 && dc && dc.readyState === 'open') {
      const q2 = L.metricasRecepcao(rel, antRel);
      if (antRel) {
        try { dc.send(JSON.stringify({ t: 'q', rtt: r.pingMs, jitter: q2.jitterMs, perda: q2.perdaPct, cong: q2.congelamentos, fps: r.fps })); } catch (_) { /* ok */ }
      }
      antRel = q2;
    }
    fps.textContent = r.fps ? String(r.fps) : '—'; fps.className = !r.fps ? '' : r.fps >= 50 ? 'bom' : r.fps >= 25 ? 'medio' : 'ruim';
    $('#h-res').textContent = r.largura ? `${r.largura}×${r.altura}` : '—';
    $('#h-codec').textContent = r.codec || '—';
    $('#h-kbps').textContent = r.kbps ? (r.kbps >= 1000 ? `${(r.kbps / 1000).toFixed(1)} Mbps` : `${r.kbps} kbps`) : '—';
    $('#h-rota').textContent = r.rota === 'retransmissao' ? `retransmissão${info.rotaNome ? ` · ${info.rotaNome}` : ''}` : r.rota === 'direta' ? 'direta' : '—';
    T.evento('stats', { ...r, jitterMs: q.jitterMs, perdaPct: q.perdaPct, travas, quadrosPerdidos: q.quadrosPerdidos });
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
  // varios monitores: "Todos | 1 | 2 | 3" recorta o video num monitor (object-view-box, sem canvas)
  function pintarMonitores() {
    const el = $('#mons');
    el.innerHTML = '';
    el.hidden = monitores.length < 2;
    if (el.hidden) { monitorVer = -1; }
    else {
      [-1, ...monitores.map((_, i) => i)].forEach((i) => {
        const b = document.createElement('button');
        b.textContent = i < 0 ? 'Todos' : String(i + 1);
        b.title = i < 0 ? 'Todos os monitores lado a lado (tecla 0)' : `Só o monitor ${i + 1} (tecla ${i + 1})`;
        b.classList.toggle('on', i === monitorVer);
        b.onclick = () => verMonitor(i);
        el.appendChild(b);
      });
    }
    $('#video').style.objectViewBox = L.viewBoxMonitor(monitorVer >= 0 ? monitores[monitorVer] : null);
    avisarProporcao();
  }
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
  function verMonitor(i) {
    if (i >= monitores.length || i === monitorVer) return;
    monitorVer = i;
    pintarMonitores();
  }
  $('#cheia').onclick = () => T.evento('telaCheia');
  $('#palco').addEventListener('dblclick', () => T.evento('telaCheia'));
  $('#est-bt').onclick = () => pedir();
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') T.evento('sairTelaCheia');
    if (e.key === 'F11') { e.preventDefault(); T.evento('telaCheia'); }
    if (/^[0-9]$/.test(e.key) && monitores.length > 1) verMonitor(Number(e.key) - 1);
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
    document.title = `Tela de ${info.nome} — RADEON`;
    pintarQualidades();
    T.onSinal((m) => { aoSinal(m).catch((e) => { console.warn('sinal', e); estado('Deu erro', String(e.message || e), { botao: true }); }); });
    pedir();
  })();
})();
