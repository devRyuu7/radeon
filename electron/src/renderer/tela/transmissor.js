// Janela escondida que transmite: uma captura da janela do Blender, uma RTCPeerConnection por espectador (max. 3).
'use strict';

(() => {
  const L = window.TelaLogica;
  const T = window.radeonTela;
  const peers = new Map();          // sessao -> {pc, sender, qualidade, de, ice: [], timer}
  let info = null, stream = null, track = null, capturando = null, capAtual = null;

  async function garantirCaptura() {
    if (track && track.readyState === 'live') return track;
    if (capturando) return capturando;
    capturando = (async () => {
      // captura sempre no teto de quem transmite: trocar a qualidade de um espectador so mexe no envio dele
      // (setParameters), sem reabrir a captura -- reabrir derruba os FPS por um instante
      capAtual = L.qualidadeCaptura(info.teto);
      stream = await navigator.mediaDevices.getUserMedia(L.restricoesCaptura(info.sourceId, capAtual));
      track = stream.getVideoTracks()[0];
      track.contentHint = 'motion';                      // prioriza FPS (cai a nitidez antes de cair o FPS)
      track.addEventListener('ended', () => T.evento('capturaAcabou'));
      return track;
    })();
    try { return await capturando; } finally { capturando = null; }
  }

  /** Teto mudou nos ajustes de quem transmite: reajusta a captura (applyConstraints) e o envio de todos. */
  async function reajustar() {
    if (!track || track.readyState !== 'live') return;
    const nova = L.qualidadeCaptura(info.teto);
    if (!capAtual || nova.largura !== capAtual.largura || nova.altura !== capAtual.altura || nova.fps !== capAtual.fps) {
      capAtual = nova;
      try { await track.applyConstraints(L.restricoesAplicar(nova)); } catch (e) { console.warn('applyConstraints', e); }
    }
    for (const p of peers.values()) await aplicarEnvio(p);
  }

  async function aplicarEnvio(p) {
    if (!p.sender || !track) return;
    const s = track.getSettings();
    const env = L.parametrosEnvio(info.teto, p.qualidade, { largura: s.width || 0, altura: s.height || 0 });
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

  function fecharPeer(sessao, avisar) {
    const p = peers.get(sessao);
    if (!p) return;
    peers.delete(sessao);
    clearTimeout(p.timer);
    try { p.pc.close(); } catch (_) { /* ok */ }
    if (avisar) T.evento('peerFechou', { sessao });
  }

  async function aoPedido(sessao, de, dados) {
    if (peers.has(sessao)) fecharPeer(sessao, false);
    const p = { pc: null, sender: null, qualidade: L.nomeQualidade(dados && dados.qualidade), de, ice: [], timer: null };
    peers.set(sessao, p);
    try {
      await garantirCaptura();
    } catch (e) {
      peers.delete(sessao);
      T.enviar(sessao, 'recusa', { motivo: 'erro' });
      T.evento('erroCaptura', { msg: `${e.name}: ${e.message}` });
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: info.iceServers || [], bundlePolicy: 'max-bundle' });
    p.pc = pc;
    const tr = pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
    p.sender = tr.sender;
    try {
      const caps = RTCRtpSender.getCapabilities('video');
      if (caps && tr.setCodecPreferences) tr.setCodecPreferences(L.ordenarCodecs(caps.codecs));
    } catch (e) { console.warn('setCodecPreferences', e); }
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
    T.enviar(sessao, 'oferta', { type: 'offer', sdp: pc.localDescription.sdp, teto: info.teto });
  }

  async function aoSinal(m) {
    const { sessao, tipo, dados } = m;
    if (tipo === 'pedido') return aoPedido(sessao, m.de, dados);
    const p = peers.get(sessao);
    if (!p) return;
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
      const c = track ? track.getSettings() : {};
      T.evento('stats', { ...r, captura: { largura: c.width || 0, altura: c.height || 0, fps: c.frameRate || 0 },
        envio: p.sender.getParameters().encodings });
    } catch (_) { /* ok */ }
  }, 2000);

  (async () => {
    info = await T.info();
    T.onSinal((m) => { aoSinal(m).catch((e) => console.warn('sinal', m.tipo, e)); });
    T.onTeto((teto) => { info.teto = L.nomeQualidade(teto); reajustar(); });
    T.evento('pronto');
  })();
})();
