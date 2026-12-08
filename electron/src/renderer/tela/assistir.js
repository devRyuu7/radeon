// Janela de assistir: pede a tela, responde a oferta (WebRTC), mostra o video e um HUD (ping, FPS, resolucao...).
'use strict';

(() => {
  const L = window.TelaLogica;
  const T = window.radeonTela;
  const $ = (s) => document.querySelector(s);
  const ROTULO = { '720p60': '720p60', '1080p60': '1080p60', '1080p30': '1080p30' };
  let info = null, pc = null, iceFila = [], qualidade = '720p60', timerResp = null, ant = null, acabou = false, teto = '';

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
    if (pc) { try { pc.close(); } catch (_) { /* ok */ } }
    pc = null; iceFila = []; ant = null;
    $('#video').srcObject = null;
  }

  function pedir() {
    fecharPc();
    acabou = false;
    estado('Conectando…', `Pedindo a tela de ${info.nome}.`, { giro: true });
    T.enviar('pedido', { qualidade, v: 2 });
    clearTimeout(timerResp);
    timerResp = setTimeout(() => {
      if (!pc) estado('Sem resposta', `${info.nome} não respondeu em 15 s. O RADEON dele pode estar fechado ou sem internet.`, { botao: true });
    }, 15000);
  }

  async function aoOferta(dados) {
    clearTimeout(timerResp);
    fecharPc();
    if (dados.teto && L.QUALIDADES[dados.teto] && dados.teto !== teto) { teto = dados.teto; pintarQualidades(); }
    estado('Conectando…', 'Abrindo a conexão direta.', { giro: true });
    pc = new RTCPeerConnection({ iceServers: info.iceServers || [], bundlePolicy: 'max-bundle' });
    const este = pc;
    pc.ontrack = (ev) => {
      try { ev.receiver.jitterBufferTarget = 0; } catch (_) { /* nem todo Chromium tem */ }
      $('#video').srcObject = ev.streams && ev.streams[0] ? ev.streams[0] : new MediaStream([ev.track]);
    };
    pc.onicecandidate = (ev) => { if (ev.candidate) T.enviar('ice', { candidate: ev.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc !== este) return;
      const st = pc.connectionState;
      if (st === 'connected') estado(null);
      else if (st === 'failed') estado('A conexão caiu', 'Não deu pra ligar os dois PCs (rede bloqueando). Tente de novo.', { botao: true });
      else if (st === 'disconnected') estado('Reconectando…', 'A internet oscilou.', { giro: true });
    };
    await pc.setRemoteDescription({ type: 'offer', sdp: String(dados.sdp || '') });
    const resp = await pc.createAnswer();
    await pc.setLocalDescription(resp);
    T.enviar('resposta', { type: 'answer', sdp: pc.localDescription.sdp });
    for (const c of iceFila.splice(0)) await pc.addIceCandidate(c).catch(() => {});
  }

  async function aoSinal(m) {
    const { tipo, dados } = m;
    if (acabou && tipo !== 'oferta') return;
    if (tipo === 'oferta' && dados) await aoOferta(dados);
    else if (tipo === 'ice' && dados && dados.candidate) {
      if (pc && pc.remoteDescription) await pc.addIceCandidate(dados.candidate).catch(() => {});
      else iceFila.push(dados.candidate);
    } else if (tipo === 'recusa') {
      clearTimeout(timerResp); fecharPc(); acabou = true;
      estado('Não deu pra assistir', L.MOTIVOS[(dados && dados.motivo) || ''] || 'A transmissão foi recusada.', { botao: true });
    } else if (tipo === 'fim') {
      clearTimeout(timerResp); fecharPc(); acabou = true;
      const m2 = dados && dados.motivo === 'blender_fechou' ? `${info.nome} fechou o Blender.` : `${info.nome} parou de transmitir.`;
      estado('A transmissão acabou', m2, { botao: true });
    }
  }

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
  $('#cheia').onclick = () => T.evento('telaCheia');
  $('#palco').addEventListener('dblclick', () => T.evento('telaCheia'));
  $('#est-bt').onclick = () => pedir();
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') T.evento('sairTelaCheia');
    if (e.key === 'F11') { e.preventDefault(); T.evento('telaCheia'); }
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
    $('#quem').textContent = `Tela de ${info.nome}`;
    document.title = `Tela de ${info.nome} — RADEON`;
    pintarQualidades();
    T.onSinal((m) => { aoSinal(m).catch((e) => { console.warn('sinal', e); estado('Deu erro', String(e.message || e), { botao: true }); }); });
    pedir();
  })();
})();
