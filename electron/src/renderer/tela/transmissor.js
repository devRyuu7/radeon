// Janela escondida que transmite: captura a tela inteira (todos os monitores) e manda para cada espectador
// (uma RTCPeerConnection por espectador, max. 3). Varios monitores viram UM quadro (lado a lado) e uma trilha so,
// para ter um encoder so (CPU). Com 1 monitor a trilha da captura vai direto, igual era com a janela do Blender.
'use strict';

(() => {
  const L = window.TelaLogica;
  const T = window.radeonTela;
  const peers = new Map();          // sessao -> {pc, sender, qualidade, de, ice: [], timer}
  let info = null;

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

  // ---------------- capturas
  // fonte = 1 captura por monitor (getUserMedia). corte = o que um espectador ve: 'todas' (lado a lado) ou o id de UM monitor
  // (quem transmite escolhe no Aceitar). Varios espectadores com a mesma escolha dividem o mesmo corte (um encoder so).
  const fontes = new Map();       // id do monitor -> Promise<MediaStreamTrack>
  const cortes = new Map();       // chave -> {p: Promise<cap>, ids: [ids dos monitores]}
  let preaquecidoAte = 0;         // enquanto a pessoa decide (Aceitar), as capturas ficam abertas, prontas (nada e enviado)

  const monitoresDe = (chave) => {
    const ms = info.monitores || [];
    return !chave || chave === 'todas' ? ms : ms.filter((m) => m.id === chave).slice(0, 1);
  };

  function fonte(id) {
    const ja = fontes.get(id);
    if (ja) return ja;
    const m = (info.monitores || []).find((x) => x.id === id);
    const p = (async () => {
      if (!m) throw new Error('monitor não encontrado');
      const lay = L.layoutComposto([m], L.qualidadeCaptura(info.teto));
      const st = await navigator.mediaDevices.getUserMedia(L.restricoesCaptura(m.id, { largura: lay.largura, altura: lay.altura, fps: lay.fps }));
      const t = st.getVideoTracks()[0];
      t.contentHint = 'motion';                          // prioriza FPS (cai a nitidez antes de cair o FPS)
      t.addEventListener('ended', () => { if (fontes.get(id) === p) { fontes.delete(id); T.evento('capturaAcabou'); } });
      return t;
    })();
    fontes.set(id, p);
    p.catch(() => { if (fontes.get(id) === p) fontes.delete(id); });
    return p;
  }

  function corte(chave) {
    const ja = cortes.get(chave);
    if (ja) return ja.p;
    const lay = L.layoutComposto(monitoresDe(chave), L.qualidadeCaptura(info.teto));
    if (!lay) return Promise.reject(new Error('nenhum monitor para capturar'));
    const ids = lay.monitores.map((r) => r.id);
    const p = (async () => {
      const brutas = await Promise.all(ids.map(fonte));
      const tracks = brutas.map((t) => t.clone());
      const composto = tracks.length > 1 || !!info.compor;
      let out = tracks[0], pararOut = () => {};
      if (composto) ({ track: out, parar: pararOut } = compor(tracks, lay));
      out.contentHint = 'motion';
      return { chave, lay, tracks, out, stream: new MediaStream([out]), composto, parar: () => { pararOut(); pararTudo(tracks); } };
    })();
    cortes.set(chave, { p, ids });
    p.catch(() => { const x = cortes.get(chave); if (x && x.p === p) cortes.delete(chave); });
    return p;
  }

  /** Fecha o que ninguem esta usando (corte sem espectador, monitor sem corte). Nao mexe durante o pre-aquecimento. */
  function limpar() {
    if (Date.now() < preaquecidoAte) return;
    const usadas = new Set([...peers.values()].map((p) => p.chave));
    for (const [k, x] of [...cortes]) if (!usadas.has(k)) { cortes.delete(k); x.p.then((c) => c.parar()).catch(() => {}); }
    const ids = new Set([...cortes.values()].flatMap((x) => x.ids));
    for (const [id, p] of [...fontes]) if (!ids.has(id)) { fontes.delete(id); p.then((t) => t.stop()).catch(() => {}); }
  }

  /** Chegou um pedido e a pessoa ainda vai decidir: abre a captura de cada monitor ja (o Aceitar fica instantaneo). */
  function preaquecer() {
    preaquecidoAte = Date.now() + 35000;
    const ms = info.monitores || [];
    for (const m of ms) fonte(m.id).catch(() => {});
    if (ms.length === 1) corte('todas').catch(() => {});
    setTimeout(limpar, 35500);
  }

  function fecharTudo() {
    for (const x of cortes.values()) x.p.then((c) => c.parar()).catch(() => {});
    for (const p of fontes.values()) p.then((t) => t.stop()).catch(() => {});
    cortes.clear(); fontes.clear();
  }

  const real = (c) => {
    if (!c) return null;
    if (!c.composto) { const st = c.out.getSettings(); if (st.width) return { largura: st.width, altura: st.height }; }
    return { largura: c.lay.largura, altura: c.lay.altura };
  };

  const envioBase = (p) => L.parametrosEnvio(info.teto, p.qualidade, real(p.cap), { porPixels: p.cap.lay.monitores.length > 1 });

  /** Parametros do envio deste espectador: preset/escolha dele, reduzidos pela adaptacao a rede dele (nunca acima). */
  function aplicarEnvio(p) {
    // um setParameters por vez (dois ao mesmo tempo: o segundo falha com transacao velha)
    p.envio = (p.envio || Promise.resolve()).catch(() => {}).then(async () => {
      if (!p.sender || !p.cap) return;
      const env = L.parametrosAdaptados(envioBase(p), p.adapta);
      const params = p.sender.getParameters();
      try {
        await p.sender.setParameters(L.aplicarParametros(params, env));
      } catch (e) {
        // Chromium antigo nao aceita degradationPreference aqui: manda sem (o contentHint 'motion' ja segura o FPS)
        try {
          const sem = L.aplicarParametros(p.sender.getParameters(), env);
          delete sem.degradationPreference;
          await p.sender.setParameters(sem);
        } catch (e2) { console.warn('setParameters', e2); }
      }
    }).catch((e) => console.warn('aplicarEnvio', e));      // nunca rejeita (a fila e a 1a oferta seguem)
    return p.envio;
  }

  /** Relatorio de qualidade que quem assiste mandou pelo canal de dados (a cada ~2 s): adapta o envio so dele. */
  function aoRelatorio(p, m) {
    const rel = L.validarRelatorio(m);
    const agora = Date.now();
    if (!rel || !p.sender || !p.cap || agora - (p.relEm || 0) < 1000) return;      // no maximo 1 por segundo
    p.relEm = agora;
    const { estado, mudou } = L.adaptarEnvio(p.adapta, rel, { agora, baseKbps: envioBase(p).maxBitrate / 1000 });
    p.adapta = estado;
    if (mudou) aplicarEnvio(p).catch(() => {});
  }

  /**
   * Reinicio de ICE (a rede oscilou depois de ja ter conectado): oferta nova com iceRestart na MESMA conexao (o video
   * do outro lado nao fecha). Ate 3 tentativas com espera crescente; acabou: fecha como antes (quem assiste ve o botao).
   */
  function reiniciarIce(sessao, p, forcar = false) {
    if (peers.get(sessao) !== p || !p.pc || !p.conectou || p.v < 4 || p.reiniciando) return;
    if ((!forcar && p.pc.connectionState === 'connected') || p.pc.connectionState === 'closed') return;
    const espera = L.esperaReinicioIce(p.reinicios);
    if (espera === null) { fecharPeer(sessao, true); return; }
    p.reinicios += 1;
    p.reiniciando = true;
    clearTimeout(p.timerQueda);
    p.timerQueda = setTimeout(async () => {
      const pc = p.pc;
      try {
        if (peers.get(sessao) !== p || (!forcar && pc.connectionState === 'connected') || pc.connectionState === 'closed') { p.reiniciando = false; return; }
        // renegociacao no meio (oferta anterior sem resposta): desfaz e manda outra
        if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' });
        if (pc.signalingState !== 'stable') { p.reiniciando = false; return; }
        p.ofertou = false;                                   // candidatos novos vao dentro da oferta (credenciais novas)
        const n = ++p.neg;                                   // antes de criar: resposta atrasada da oferta anterior e ignorada
        if (pc.restartIce) pc.restartIce();
        const oferta = await pc.createOffer({ iceRestart: true });
        await pc.setLocalDescription(oferta);
        await esperarIce(pc, 350);
        if (peers.get(sessao) !== p || pc.signalingState !== 'have-local-offer') { p.reiniciando = false; return; }
        p.ofertou = true;
        T.enviar(sessao, 'oferta', { type: 'offer', sdp: pc.localDescription.sdp, teto: info.teto, layout: L.fracoesLayout(p.cap.lay),
          v: 4, n, reinicio: true });
      } catch (e) {
        console.warn('reiniciar ICE', e);
      }
      // prazo: nao voltou a conectar -> proxima tentativa (ou fecha, se acabaram)
      clearTimeout(p.timerQueda);
      p.timerQueda = setTimeout(() => {
        p.reiniciando = false;
        if (peers.get(sessao) === p && pc.connectionState !== 'connected') reiniciarIce(sessao, p);
      }, L.REINICIO_ICE.prazo);
    }, espera);
  }

  /** Teto mudou nos ajustes, ou monitor entrou/saiu: fecha as capturas e reconecta cada espectador (com a escolha dele). */
  async function remontar() {
    fecharTudo();
    for (const [sessao, p] of [...peers]) {
      aoPedido(sessao, p.de, { qualidade: p.qualidade, monitor: p.chave === 'todas' ? null : p.chave, v: p.v })
        .catch((e) => console.warn('renegociar', e));
    }
  }

  function fecharPeer(sessao, avisar) {
    const p = peers.get(sessao);
    if (!p) return;
    peers.delete(sessao);
    clearTimeout(p.timer); clearTimeout(p.timerQueda); clearTimeout(p.timerEstavel);
    try { p.pc.close(); } catch (_) { /* ok */ }
    if (avisar) T.evento('peerFechou', { sessao });
    setTimeout(limpar, 50);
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

  /** Espera juntar os candidatos de rede (ate `ms`): vao dentro da oferta/resposta, sem varias mensagens depois. */
  const esperarIce = (pc, ms) => new Promise((ok) => {
    if (pc.iceGatheringState === 'complete') { ok(); return; }
    const t = setTimeout(ok, ms);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
  });

  async function aoPedido(sessao, de, dados) {
    if (peers.has(sessao)) fecharPeer(sessao, false);
    const chave = dados && typeof dados.monitor === 'string' && dados.monitor ? dados.monitor : 'todas';
    const p = { pc: null, sender: null, cap: null, chave, v: Number(dados && dados.v) || 0,
      qualidade: L.nomeQualidade(dados && dados.qualidade), de, ice: [], timer: null, ofertou: false, saindo: [], flush: null,
      adapta: L.adaptacaoInicial(), conectou: false, reinicios: 0, reiniciando: false, timerQueda: null, timerEstavel: null, neg: 1 };
    peers.set(sessao, p);
    let c;
    try {
      c = await corte(chave);
    } catch (e) {
      peers.delete(sessao);
      T.enviar(sessao, 'recusa', { motivo: 'erro' });
      T.evento('erroCaptura', { msg: `${e.name}: ${e.message}` });
      return;
    }
    if (peers.get(sessao) !== p) return;                 // fechou enquanto a captura abria
    p.cap = c;
    preaquecidoAte = 0;
    setTimeout(limpar, 50);                               // fecha os monitores que essa pessoa nao vai ver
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
      if (m && m.t === 'q') { aoRelatorio(p, m); return; }        // qualidade da rede de quem assiste (a cada ~2 s)
      if (!m || m.t !== 'msg') return;
      const texto = L.limparChat(m.texto);
      const pode = texto && L.chatPode(p.chatT, Date.now());
      if (!pode) return;
      p.chatT = pode;
      chatParaTodos({ de: p.de, dono: false, texto });
    };
    // candidatos que chegam depois da oferta: juntos a cada 80 ms numa mensagem so (quem assiste v3 entende a lista)
    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !p.ofertou) return;               // antes da oferta: ja vao dentro dela
      if (p.v < 3) { T.enviar(sessao, 'ice', { candidate: ev.candidate.toJSON() }); return; }
      p.saindo.push(ev.candidate.toJSON());
      if (!p.flush) p.flush = setTimeout(() => { p.flush = null; T.enviar(sessao, 'ice', { candidates: p.saindo.splice(0) }); }, 80);
    };
    pc.onconnectionstatechange = () => {
      if (peers.get(sessao) !== p) return;
      const st = pc.connectionState;
      if (st === 'connected') {
        clearTimeout(p.timer); clearTimeout(p.timerQueda);
        p.conectou = true; p.reiniciando = false;
        clearTimeout(p.timerEstavel);
        p.timerEstavel = setTimeout(() => { p.reinicios = 0; }, 20000);     // ficou de pe: zera as tentativas
        aplicarEnvio(p);
        return;
      }
      clearTimeout(p.timerEstavel);
      const reinicia = p.conectou && p.v >= 4;                // quem assiste e antigo: nao sabe receber oferta nova na conexao
      if (st === 'disconnected' && reinicia && !p.reiniciando) {
        clearTimeout(p.timerQueda);
        p.timerQueda = setTimeout(() => reiniciarIce(sessao, p), L.REINICIO_ICE.queda);   // pode voltar sozinho em 2-3 s
      } else if (st === 'failed') {
        if (reinicia) { if (!p.reiniciando) reiniciarIce(sessao, p); } else fecharPeer(sessao, true);
      }
    };
    // nunca conectou em 30 s: desiste (depois de conectar, quem cuida das quedas e o reinicio de ICE)
    p.timer = setTimeout(() => { if (!p.conectou && pc.connectionState !== 'connected') fecharPeer(sessao, true); }, 30000);
    const oferta = await pc.createOffer();
    await pc.setLocalDescription(oferta);
    await Promise.all([aplicarEnvio(p), esperarIce(pc, 350)]);
    if (peers.get(sessao) !== p) return;
    p.ofertou = true;
    // layout = retangulos de cada monitor no quadro (fracoes), para quem assiste poder dar zoom num monitor
    // v 4 = sabe reiniciar o ICE na mesma conexao; n = numero da negociacao (a resposta volta com ele)
    T.enviar(sessao, 'oferta', { type: 'offer', sdp: pc.localDescription.sdp, teto: info.teto, layout: L.fracoesLayout(c.lay), v: 4, n: p.neg });
  }

  async function aoSinal(m) {
    const { sessao, tipo, dados } = m;
    if (tipo === 'preaquecer') { preaquecer(); return undefined; }
    if (tipo === 'pedido') return aoPedido(sessao, m.de, dados);
    const p = peers.get(sessao);
    if (!p || !p.pc) return;
    if (tipo === 'resposta' && dados && dados.sdp) {
      if (p.pc.signalingState !== 'have-local-offer') return;                   // resposta atrasada (ja negociou)
      if (dados.n !== undefined && Number(dados.n) !== p.neg) return;            // resposta de uma oferta desfeita
      const inicio = Math.round(L.qualidade(p.qualidade).kbps * 0.6);      // comeca perto da taxa boa, nao em 300 kbps
      await p.pc.setRemoteDescription({ type: 'answer', sdp: L.sdpTaxaInicial(String(dados.sdp), inicio) });
      for (const c of p.ice.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
    } else if (tipo === 'ice' && dados) {
      const lista = Array.isArray(dados.candidates) ? dados.candidates.slice(0, 40) : dados.candidate ? [dados.candidate] : [];
      for (const cand of lista) {
        if (p.pc.remoteDescription) await p.pc.addIceCandidate(cand).catch(() => {});
        else p.ice.push(cand);
      }
    } else if (tipo === 'qualidade' && dados) {
      p.qualidade = L.nomeQualidade(dados.qualidade);
      if (dados.reiniciarIce) { reiniciarIce(sessao, p); return; }   // quem assiste viu a queda primeiro e pediu
      await aplicarEnvio(p);
    } else if (tipo === 'fim') fecharPeer(sessao, false);
  }

  // so para o teste de ponta a ponta (RADEON_TELA_TESTE): forca um reinicio de ICE com a conexao de pe
  window.__testeReiniciarIce = () => { for (const [s, p] of peers) reiniciarIce(s, p, true); return peers.size; };
  window.__testeUfrag = () => [...peers.values()].map((p) => ((p.pc.localDescription || {}).sdp || '').match(/a=ice-ufrag:(\S+)/)?.[1] || '');

  // estatisticas do envio (encoder de placa ou nao), para o log/teste
  let ant = null;
  setInterval(async () => {
    const p = [...peers.values()].find((x) => x.pc && x.pc.connectionState === 'connected');
    if (!p) return;
    try {
      const r = L.resumirStats(await p.sender.getStats(), ant);
      ant = r;
      const cap = p.cap;
      const rr = real(cap) || {};
      const c = cap && !cap.composto ? cap.out.getSettings() : {};
      T.evento('stats', { ...r, captura: { largura: rr.largura || 0, altura: rr.altura || 0, fps: c.frameRate || (cap ? cap.lay.fps : 0),
        monitores: cap ? cap.lay.monitores.length : 0, composto: !!(cap && cap.composto) }, envio: p.sender.getParameters().encodings,
        adapta: p.adapta, reinicios: p.reinicios });
    } catch (_) { /* ok */ }
  }, 2000);

  (async () => {
    info = await T.info();
    T.onSinal((m) => { aoSinal(m).catch((e) => console.warn('sinal', m.tipo, e)); });
    T.onTeto((teto) => { info.teto = L.nomeQualidade(teto); remontar().catch((e) => console.warn('teto', e)); });
    T.onMonitores((ms) => { info.monitores = Array.isArray(ms) ? ms : []; remontar().catch((e) => console.warn('monitores', e)); });
    T.evento('pronto');
  })();
})();
