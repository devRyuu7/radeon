// Janela escondida que transmite: captura a tela inteira (todos os monitores) e manda para cada espectador
// (uma RTCPeerConnection por espectador, max. 3). Varios monitores viram UM quadro (lado a lado) e uma trilha so,
// para ter um encoder so (CPU). Com 1 monitor a trilha da captura vai direto, igual era com a janela do Blender.
'use strict';

(() => {
  const L = window.TelaLogica;
  const T = window.radeonTela;
  const peers = new Map();          // sessao -> {pc, sender, qualidade, de, ice: [], timer}
  let info = null, cap = null, capturando = null;
  // cap = {lay, tracks (uma por monitor), out (trilha enviada), stream, composto, parar()}

  const pararTudo = (tracks) => tracks.forEach((t) => { try { t.stop(); } catch (_) { /* ok */ } });

  /**
   * Junta as trilhas dos monitores num canvas, lado a lado, e devolve {track, parar}.
   * Le os quadros com MediaStreamTrackProcessor e escreve no MediaStreamTrackGenerator (nao depende de a janela estar
   * visivel nem de requestAnimationFrame). Cada quadro que chega e desenhado no seu lugar e fechado NA HORA (segurar
   * VideoFrame trava o capturador, que tem poucos buffers). O quadro composto sai quando algo mudou, no maximo `fps`
   * vezes por segundo (relogio com correcao de atraso) e no minimo 1x por segundo (tela parada nao "congela" a conexao).
   */
  function compor(tracks, lay) {
    const canvas = document.createElement('canvas');
    canvas.width = lay.largura; canvas.height = lay.altura;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, lay.largura, lay.altura);
    let sujo = true, vivo = true, ultimaSaida = 0, timer = null;
    const intervalo = 1000 / Math.max(1, lay.fps || 60);
    const desenhar = (i, img) => {
      const r = lay.monitores[i];
      try { ctx.drawImage(img, r.x, r.y, r.largura, r.altura); } catch (_) { /* quadro invalido */ }
    };

    const temGerador = typeof MediaStreamTrackProcessor === 'function' && typeof MediaStreamTrackGenerator === 'function';
    let out, emitir, leitores = [], videos = [];
    if (temGerador) {
      const gerador = new MediaStreamTrackGenerator({ kind: 'video' });
      const writer = gerador.writable.getWriter();
      let escrevendo = false;
      leitores = tracks.map((t, i) => {
        const rd = new MediaStreamTrackProcessor({ track: t, maxBufferSize: 2 }).readable.getReader();
        (async () => {
          while (vivo) {
            let r;
            try { r = await rd.read(); } catch (_) { break; }
            if (r.done) break;
            if (vivo) { desenhar(i, r.value); sujo = true; }
            r.value.close();
          }
        })();
        return rd;
      });
      emitir = () => {
        if (escrevendo) return;                        // o encoder ainda nao pegou o anterior: pula (nao acumula atraso)
        const vf = new VideoFrame(canvas, { timestamp: Math.round(performance.now() * 1000) });
        escrevendo = true;
        writer.write(vf).catch(() => { try { vf.close(); } catch (_) { /* ok */ } }).finally(() => { escrevendo = false; });
      };
      out = gerador;
    } else {
      // Chromium sem insertable streams: <video> por monitor + canvas.captureStream
      videos = tracks.map((t) => {
        const v = document.createElement('video');
        v.muted = true; v.playsInline = true; v.srcObject = new MediaStream([t]);
        v.play().catch(() => {});
        return v;
      });
      const cs = canvas.captureStream(0);
      out = cs.getVideoTracks()[0];
      emitir = () => { videos.forEach((v, i) => desenhar(i, v)); if (out.requestFrame) out.requestFrame(); };
      sujo = true;
    }

    let proximo = performance.now();
    const passo = () => {
      if (!vivo) return;
      const agora = performance.now();
      if (sujo || !temGerador || agora - ultimaSaida >= 1000) { sujo = false; ultimaSaida = agora; emitir(); }
      proximo += intervalo;
      if (proximo < agora) proximo = agora + intervalo;    // atrasou muito (PC ocupado): nao tenta compensar de uma vez
      timer = setTimeout(passo, Math.max(0, proximo - performance.now()));
    };
    passo();

    return {
      track: out,
      parar: () => {
        vivo = false;
        clearTimeout(timer);
        leitores.forEach((rd) => rd.cancel().catch(() => {}));
        videos.forEach((v) => { v.srcObject = null; });
        try { out.stop(); } catch (_) { /* ok */ }
      },
    };
  }

  /** Abre a captura de todos os monitores no teto de quem transmite. */
  async function abrirCaptura() {
    const lay = L.layoutComposto(info.monitores || [], L.qualidadeCaptura(info.teto));
    if (!lay) throw new Error('nenhum monitor para capturar');
    const tracks = [];
    try {
      for (const r of lay.monitores) {
        // pede cada monitor ja no tamanho que ele ocupa no quadro (quem reduz e o capturador, nao o canvas)
        const s = await navigator.mediaDevices.getUserMedia(L.restricoesCaptura(r.id, { largura: r.largura, altura: r.altura, fps: lay.fps }));
        tracks.push(s.getVideoTracks()[0]);
      }
    } catch (e) { pararTudo(tracks); throw e; }
    const composto = tracks.length > 1 || !!info.compor;
    let out, pararOut;
    if (composto) ({ track: out, parar: pararOut } = compor(tracks, lay));
    else { out = tracks[0]; pararOut = () => {}; }
    const c = { lay, tracks, out, stream: new MediaStream([out]), composto, parar: () => { pararOut(); pararTudo(tracks); } };
    for (const t of [...tracks, out]) {
      t.contentHint = 'motion';                          // prioriza FPS (cai a nitidez antes de cair o FPS)
      t.addEventListener('ended', () => { if (cap === c) T.evento('capturaAcabou'); });
    }
    return c;
  }

  async function garantirCaptura() {
    if (cap && cap.out.readyState === 'live') return cap;
    if (capturando) return capturando;
    capturando = abrirCaptura().then((c) => { cap = c; return c; });
    try { return await capturando; } finally { capturando = null; }
  }

  const real = () => {
    if (!cap) return null;
    if (!cap.composto) { const s = cap.out.getSettings(); if (s.width) return { largura: s.width, altura: s.height }; }
    return { largura: cap.lay.largura, altura: cap.lay.altura };
  };

  async function aplicarEnvio(p) {
    if (!p.sender || !cap) return;
    const env = L.parametrosEnvio(info.teto, p.qualidade, real(), { porPixels: cap.lay.monitores.length > 1 });
    const params = p.sender.getParameters();
    try {
      await p.sender.setParameters(L.aplicarParametros(params, env));
    } catch (e) {
      // Chromium antigo nao aceita degradationPreference aqui: manda sem (o contentHint 'motion' ja segura o FPS)
      const sem = L.aplicarParametros(p.sender.getParameters(), env);
      delete sem.degradationPreference;
      try { await p.sender.setParameters(sem); } catch (e2) { console.warn('setParameters', e2); }
    }
  }

  /**
   * Teto mudou nos ajustes, ou monitor entrou/saiu: remonta a captura. 1 monitor e so o teto mudou: applyConstraints
   * (sem reabrir, igual antes). Mesmo layout: troca a trilha em cada conexao (replaceTrack, sem renegociar).
   * Layout mudou (outro numero de monitores): manda oferta nova para cada espectador (ele precisa dos retangulos novos).
   */
  async function remontar({ monitoresMudaram = false } = {}) {
    if (!cap || cap.out.readyState !== 'live') return;
    const nova = L.layoutComposto(info.monitores || [], L.qualidadeCaptura(info.teto));
    if (!nova) { T.evento('erroCaptura', { msg: 'nenhum monitor' }); return; }
    if (!monitoresMudaram && !cap.composto && nova.monitores.length === 1) {
      if (nova.largura !== cap.lay.largura || nova.altura !== cap.lay.altura || nova.fps !== cap.lay.fps) {
        cap.lay = nova;
        try { await cap.out.applyConstraints(L.restricoesAplicar(nova)); } catch (e) { console.warn('applyConstraints', e); }
      }
      for (const p of peers.values()) await aplicarEnvio(p);
      return;
    }
    const velho = cap;
    let novo;
    try { novo = await abrirCaptura(); } catch (e) {
      T.evento('erroCaptura', { msg: `${e.name}: ${e.message}` });
      return;
    }
    cap = novo;
    const mesmoLayout = JSON.stringify(L.fracoesLayout(novo.lay)) === JSON.stringify(L.fracoesLayout(velho.lay));
    if (mesmoLayout) {
      for (const p of peers.values()) {
        if (p.sender) await p.sender.replaceTrack(novo.out).catch((e) => console.warn('replaceTrack', e));
        await aplicarEnvio(p);
      }
    } else {
      for (const [sessao, p] of [...peers]) aoPedido(sessao, p.de, { qualidade: p.qualidade }).catch((e) => console.warn('renegociar', e));
    }
    velho.parar();
  }

  function fecharPeer(sessao, avisar) {
    const p = peers.get(sessao);
    if (!p) return;
    peers.delete(sessao);
    clearTimeout(p.timer);
    try { p.pc.close(); } catch (_) { /* ok */ }
    if (avisar) T.evento('peerFechou', { sessao });
  }

  // ---------------- chat: quem transmite e o centro (repassa para todo mundo que assiste e para a janela de chat dele)
  const chatHist = [];
  function chatParaTodos(msg) {
    const m = { ...msg, em: Date.now() };
    chatHist.push(m);
    if (chatHist.length > L.CHAT_HIST) chatHist.shift();
    const txt = JSON.stringify({ t: 'msg', ...m });
    for (const x of peers.values()) {
      if (x.dc && x.dc.readyState === 'open') { try { x.dc.send(txt); } catch (_) { /* ok */ } }
    }
    T.evento('chat', m);
  }
  T.onChat((m) => {
    if (!m || m.acao !== 'enviar') return;
    const texto = L.limparChat(m.texto);
    if (texto) chatParaTodos({ de: '', dono: true, texto });
  });

  async function aoPedido(sessao, de, dados) {
    if (peers.has(sessao)) fecharPeer(sessao, false);
    const p = { pc: null, sender: null, qualidade: L.nomeQualidade(dados && dados.qualidade), de, ice: [], timer: null };
    peers.set(sessao, p);
    let c;
    try {
      c = await garantirCaptura();
    } catch (e) {
      peers.delete(sessao);
      T.enviar(sessao, 'recusa', { motivo: 'erro' });
      T.evento('erroCaptura', { msg: `${e.name}: ${e.message}` });
      return;
    }
    if (peers.get(sessao) !== p) return;                 // fechou enquanto a captura abria
    const pc = new RTCPeerConnection({ iceServers: info.iceServers || [], bundlePolicy: 'max-bundle' });
    p.pc = pc;
    const tr = pc.addTransceiver(c.out, { direction: 'sendonly', streams: [c.stream] });
    p.sender = tr.sender;
    try {
      const caps = RTCRtpSender.getCapabilities('video');
      if (caps && tr.setCodecPreferences) tr.setCodecPreferences(L.ordenarCodecs(caps.codecs));
    } catch (e) { console.warn('setCodecPreferences', e); }
    // chat: canal de dados na mesma conexao (direto entre os PCs, nao passa pelo servidor)
    const dc = pc.createDataChannel('chat', { ordered: true });
    p.dc = dc; p.chatT = [];
    dc.onopen = () => { try { dc.send(JSON.stringify({ t: 'hist', msgs: chatHist })); } catch (_) { /* ok */ } };
    dc.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(String(ev.data).slice(0, 4000)); } catch (_) { return; }
      if (!m || m.t !== 'msg') return;
      const texto = L.limparChat(m.texto);
      const pode = texto && L.chatPode(p.chatT, Date.now());
      if (!pode) return;
      p.chatT = pode;
      chatParaTodos({ de: p.de, dono: false, texto });
    };
    pc.onicecandidate = (ev) => { if (ev.candidate) T.enviar(sessao, 'ice', { candidate: ev.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') { clearTimeout(p.timer); aplicarEnvio(p); }
      if (st === 'failed') fecharPeer(sessao, true);
    };
    p.timer = setTimeout(() => { if (pc.connectionState !== 'connected') fecharPeer(sessao, true); }, 30000);
    const oferta = await pc.createOffer();
    await pc.setLocalDescription(oferta);
    await aplicarEnvio(p);
    // layout = retangulos de cada monitor no quadro (fracoes), para quem assiste poder dar zoom num monitor
    T.enviar(sessao, 'oferta', { type: 'offer', sdp: pc.localDescription.sdp, teto: info.teto, layout: L.fracoesLayout(c.lay) });
  }

  async function aoSinal(m) {
    const { sessao, tipo, dados } = m;
    if (tipo === 'pedido') return aoPedido(sessao, m.de, dados);
    const p = peers.get(sessao);
    if (!p || !p.pc) return;
    if (tipo === 'resposta' && dados && dados.sdp) {
      const inicio = Math.round(L.qualidade(p.qualidade).kbps * 0.6);      // comeca perto da taxa boa, nao em 300 kbps
      await p.pc.setRemoteDescription({ type: 'answer', sdp: L.sdpTaxaInicial(String(dados.sdp), inicio) });
      for (const c of p.ice.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
    } else if (tipo === 'ice' && dados && dados.candidate) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(dados.candidate).catch(() => {});
      else p.ice.push(dados.candidate);
    } else if (tipo === 'qualidade' && dados) {
      p.qualidade = L.nomeQualidade(dados.qualidade);
      await aplicarEnvio(p);
    } else if (tipo === 'fim') fecharPeer(sessao, false);
  }

  // estatisticas do envio (encoder de placa ou nao), para o log/teste
  let ant = null;
  setInterval(async () => {
    const p = [...peers.values()].find((x) => x.pc && x.pc.connectionState === 'connected');
    if (!p) return;
    try {
      const r = L.resumirStats(await p.sender.getStats(), ant);
      ant = r;
      const rr = real() || {};
      const c = cap && !cap.composto ? cap.out.getSettings() : {};
      T.evento('stats', { ...r, captura: { largura: rr.largura || 0, altura: rr.altura || 0, fps: c.frameRate || (cap ? cap.lay.fps : 0),
        monitores: cap ? cap.lay.monitores.length : 0, composto: !!(cap && cap.composto) }, envio: p.sender.getParameters().encodings });
    } catch (_) { /* ok */ }
  }, 2000);

  (async () => {
    info = await T.info();
    T.onSinal((m) => { aoSinal(m).catch((e) => console.warn('sinal', m.tipo, e)); });
    T.onTeto((teto) => { info.teto = L.nomeQualidade(teto); remontar().catch((e) => console.warn('teto', e)); });
    T.onMonitores((ms) => { info.monitores = Array.isArray(ms) ? ms : []; remontar({ monitoresMudaram: true }).catch((e) => console.warn('monitores', e)); });
    T.evento('pronto');
  })();
})();
