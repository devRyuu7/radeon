// Tela ao vivo: regras puras (sem Electron), usadas no processo principal, nas paginas da tela e nos testes.
// Qualidades, escolha de rota pelo ping, ordem dos codecs, validacao/roteamento dos sinais e resumo do getStats.
// Funciona como modulo do Node (require) e como <script> nas paginas da tela (vira window.TelaLogica).
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else raiz.TelaLogica = fabrica();
}(typeof self !== 'undefined' ? self : this, () => {
'use strict';

const QUALIDADES = {
  '720p60': { nome: '720p60', largura: 1280, altura: 720, fps: 60, kbps: 4000 },
  '1080p60': { nome: '1080p60', largura: 1920, altura: 1080, fps: 60, kbps: 8000 },
  '1080p30': { nome: '1080p30', largura: 1920, altura: 1080, fps: 30, kbps: 5000 },
};
const QUALIDADE_PADRAO = '720p60';
const MAX_ESPECTADORES = 3;
const TIPOS = ['pedido', 'oferta', 'resposta', 'ice', 'qualidade', 'recusa', 'fim'];
const SESSAO_RE = /^[A-Za-z0-9_-]{1,64}$/;
const USUARIO_RE = /^[A-Za-z0-9_.-]{1,40}$/;
// quem manda cada tipo: o espectador pede/responde, o transmissor oferece/recusa; ice e fim vao dos dois lados
const DE_ESPECTADOR = ['pedido', 'resposta', 'ice', 'qualidade', 'fim'];
const DE_TRANSMISSOR = ['oferta', 'ice', 'recusa', 'fim'];

const qualidade = (nome) => QUALIDADES[nome] || QUALIDADES[QUALIDADE_PADRAO];
const nomeQualidade = (nome) => (QUALIDADES[nome] ? nome : QUALIDADE_PADRAO);

/** Restricoes do getUserMedia (captura de janela do Electron) para uma qualidade. */
const preset = (q) => (q && typeof q === 'object' ? q : qualidade(q));      // nome ('720p60') ou {largura, altura, fps}

function restricoesCaptura(sourceId, nome) {
  const q = preset(nome);
  return {
    audio: false,
    video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: String(sourceId),
      maxWidth: q.largura, maxHeight: q.altura, maxFrameRate: q.fps, minFrameRate: Math.min(30, q.fps) } },
  };
}
/** Restricoes para applyConstraints na trilha que ja esta capturando (troca de qualidade sem reabrir). */
function restricoesAplicar(nome) {
  const q = preset(nome);
  return { width: { max: q.largura }, height: { max: q.altura }, frameRate: { max: q.fps } };
}

/**
 * Qualidade da captura: o maior que algum espectador pediu, sem passar do teto de quem transmite.
 * Devolve {largura, altura, fps, kbps} (pode misturar: 1080 de um e 60 fps de outro, dentro do teto).
 */
function qualidadeCaptura(teto, pedidos = []) {
  const t = qualidade(teto);
  const ps = (pedidos.length ? pedidos : [teto]).map(qualidade);
  return {
    largura: Math.min(t.largura, Math.max(...ps.map((p) => p.largura))),
    altura: Math.min(t.altura, Math.max(...ps.map((p) => p.altura))),
    fps: Math.min(t.fps, Math.max(...ps.map((p) => p.fps))),
    kbps: Math.min(t.kbps, Math.max(...ps.map((p) => p.kbps))),
  };
}

/**
 * Parametros de envio (RTCRtpSender.setParameters) para um espectador.
 * `real` = tamanho que a captura esta entregando de fato ({largura, altura}); a escala reduz para o que ele pediu.
 */
function parametrosEnvio(teto, pedido, real = null) {
  const t = qualidade(teto), p = qualidade(pedido);
  const alvoL = Math.min(t.largura, p.largura), alvoA = Math.min(t.altura, p.altura);
  let escala = 1;
  if (real && real.largura > 0 && real.altura > 0) escala = Math.max(1, real.largura / alvoL, real.altura / alvoA);
  return {
    maxFramerate: Math.min(t.fps, p.fps),
    maxBitrate: Math.min(t.kbps, p.kbps) * 1000,
    scaleResolutionDownBy: Math.round(escala * 100) / 100,
    degradationPreference: 'maintain-framerate',
  };
}

/** Aplica os parametros num objeto vindo de sender.getParameters() (sem perder os campos que o Chromium exige). */
function aplicarParametros(params, env) {
  const p = { ...params, degradationPreference: env.degradationPreference };
  const encs = params.encodings && params.encodings.length ? params.encodings : [{}];
  p.encodings = encs.map((e) => ({ ...e, active: true, maxFramerate: env.maxFramerate, maxBitrate: env.maxBitrate,
    scaleResolutionDownBy: env.scaleResolutionDownBy, priority: 'high', networkPriority: 'high' }));
  return p;
}

/**
 * Ordem dos codecs para setCodecPreferences: H.264 (placa de video) > VP9 > VP8 > resto (rtx/red/ulpfec ficam).
 * Dentro do H.264: packetization-mode=1 antes, e perfil baseline restrito (42e0) antes (o que mais tem encoder de placa).
 */
function ordenarCodecs(codecs = []) {
  const tipo = (c) => String(c.mimeType || '').toLowerCase();
  const peso = (c) => {
    const m = tipo(c), f = String(c.sdpFmtpLine || '');
    if (m === 'video/h264') return 0 + (/packetization-mode=1/.test(f) ? 0 : 0.5) + (/profile-level-id=42e0/i.test(f) ? 0 : 0.2);
    if (m === 'video/vp9') return 1 + (/profile-id=0/.test(f) || !/profile-id/.test(f) ? 0 : 0.5);
    if (m === 'video/vp8') return 2;
    if (m === 'video/av1') return 3;
    return 4;                                                        // rtx, red, ulpfec, flexfec...
  };
  return codecs.map((c, i) => ({ c, i, p: peso(c) })).sort((a, b) => a.p - b.p || a.i - b.i).map((x) => x.c);
}

/**
 * Taxa inicial do estimador de banda do Chromium (x-google-start-bitrate) nas linhas fmtp dos codecs de video:
 * sem isso a transmissao comeca em ~300 kbps e leva varios segundos borrada ate subir. Aplicar na resposta (lado que envia).
 */
function sdpTaxaInicial(sdp, kbps) {
  kbps = Math.max(300, Math.round(Number(kbps) || 0));
  const linhas = String(sdp || '').split('\r\n');
  const pts = new Set();
  let video = false;
  for (const l of linhas) {
    if (l.startsWith('m=')) video = l.startsWith('m=video');
    const m = video && /^a=rtpmap:(\d+) (H264|VP8|VP9|AV1)\//i.exec(l);
    if (m) pts.add(m[1]);
  }
  return linhas.map((l) => {
    const m = /^a=fmtp:(\d+) (.*)$/.exec(l);
    if (!m || !pts.has(m[1]) || /x-google-start-bitrate/.test(l)) return l;
    return `${l};x-google-start-bitrate=${kbps}`;
  }).join('\r\n');
}

// ---------------------------------------------------------------- rotas e ping
function mediana(xs) {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * Escolhe a rota de retransmissao: a que a pessoa escolheu (se existir) ou a de menor ping medido.
 * `rotas` = [{id, ping}] (ping null = nao respondeu). Devolve a rota ou null.
 */
function escolherRota(rotas = [], preferida = 'auto') {
  if (!rotas.length) return null;
  if (preferida && preferida !== 'auto') {
    const r = rotas.find((x) => x.id === preferida);
    if (r) return r;
  }
  const com = rotas.filter((x) => Number.isFinite(x.ping));
  if (!com.length) return rotas[0];
  return com.reduce((a, b) => (b.ping < a.ping ? b : a));
}

/** iceServers do RTCPeerConnection: STUN publicos + os TURN da rota escolhida. */
function montarIce(ice = {}, rota = null) {
  const ok = (s) => s && (typeof s.urls === 'string' || (Array.isArray(s.urls) && s.urls.length));
  const limpa = (s) => {
    const o = { urls: s.urls };
    if (s.username) o.username = String(s.username);
    if (s.credential) o.credential = String(s.credential);
    return o;
  };
  const base = (Array.isArray(ice.ice_servers) ? ice.ice_servers : []).filter(ok).map(limpa);
  const turn = rota && Array.isArray(rota.ice_servers) ? rota.ice_servers.filter(ok).map(limpa) : [];
  return [...base, ...turn];
}

// ---------------------------------------------------------------- sinais
/** Confere um sinal que chegou do servidor. Devolve o sinal limpo ou null. */
function validarSinal(s) {
  if (!s || typeof s !== 'object') return null;
  if (!SESSAO_RE.test(String(s.sessao || ''))) return null;
  if (!TIPOS.includes(s.tipo)) return null;
  if (!USUARIO_RE.test(String(s.de || ''))) return null;
  const dados = s.dados && typeof s.dados === 'object' && !Array.isArray(s.dados) ? s.dados : null;
  return { id: Number(s.id) || 0, de: String(s.de), sessao: String(s.sessao), tipo: s.tipo, dados };
}

/**
 * Para quem vai um sinal recebido: {alvo: 'espectador'|'transmissor', ...} ou null (ignora).
 * `assistindo`: Map sessao -> usuario que eu estou assistindo; `transmitindo`: Map sessao -> usuario que me assiste.
 * `pedido` de sessao nova vai pro transmissor (ele decide se aceita).
 */
function rotearSinal(s, assistindo, transmitindo) {
  const ver = assistindo.get(s.sessao), tx = transmitindo.get(s.sessao);
  if (ver && ver === s.de && DE_TRANSMISSOR.includes(s.tipo)) return { alvo: 'espectador' };
  if (tx && tx === s.de && DE_ESPECTADOR.includes(s.tipo)) return { alvo: 'transmissor' };
  if (s.tipo === 'pedido' && !tx) return { alvo: 'transmissor', novo: true };
  return null;
}

/** Decide o que fazer com um pedido novo. Devolve {ok:true} ou {ok:false, motivo}. */
function decidirPedido({ amigo, podeTransmitir, temFonte, espectadores }) {
  if (!amigo) return { ok: false, motivo: 'nao_amigo' };
  if (!podeTransmitir) return { ok: false, motivo: 'desligado' };
  if (espectadores >= MAX_ESPECTADORES) return { ok: false, motivo: 'cheio' };
  if (!temFonte) return { ok: false, motivo: 'sem_blender' };
  return { ok: true };
}

const MOTIVOS = {
  nao_amigo: 'Vocês não são amigos no RADEON.',
  desligado: 'Essa pessoa não está transmitindo agora.',
  cheio: 'Já tem 3 pessoas assistindo essa tela.',
  sem_blender: 'O Blender dessa pessoa não está aberto.',
  erro: 'A transmissão deu erro do outro lado.',
};

/** Id de fonte do desktopCapturer ("window:HWND:0") -> HWND (string decimal) ou ''. */
function hwndDaFonte(id) {
  const m = /^window:(\d+):\d+$/.exec(String(id || ''));
  return m ? m[1] : '';
}
/** Acha a fonte da janela do Blender: pelo HWND conhecido; senao pelo titulo com "Blender". */
function acharFonte(fontes = [], hwnd = '', tituloRe = /blender/i) {
  if (hwnd) {
    const f = fontes.find((x) => hwndDaFonte(x.id) === String(hwnd));
    if (f) return f;
  }
  return fontes.find((x) => tituloRe.test(String(x.name || ''))) || null;
}

// ---------------------------------------------------------------- estatisticas
function listaStats(report) {
  if (!report) return [];
  if (Array.isArray(report)) return report;
  if (typeof report.values === 'function') return [...report.values()];
  return Object.values(report);
}

/**
 * Resume um relatorio do getStats (do lado de quem assiste: inbound-rtp; de quem envia: outbound-rtp).
 * `anterior` = o resumo anterior (para kbps). Devolve
 * {fps, pingMs, largura, altura, codec, kbps, rota: 'direta'|'retransmissao'|'', hw, encoder, bytes, ts}.
 */
function resumirStats(report, anterior = null) {
  const lista = listaStats(report);
  const porId = new Map(lista.map((s) => [s.id, s]));
  const rtp = lista.find((s) => s.type === 'inbound-rtp' && (s.kind || s.mediaType) === 'video')
    || lista.find((s) => s.type === 'outbound-rtp' && (s.kind || s.mediaType) === 'video');
  const out = { fps: 0, pingMs: null, largura: 0, altura: 0, codec: '', kbps: 0, rota: '', hw: null, encoder: '', limite: '', bytes: 0, ts: 0 };
  if (rtp) {
    const entrada = rtp.type === 'inbound-rtp';
    out.fps = Math.round(Number(rtp.framesPerSecond) || 0);
    out.largura = Number(rtp.frameWidth) || 0;
    out.altura = Number(rtp.frameHeight) || 0;
    out.bytes = Number(entrada ? rtp.bytesReceived : rtp.bytesSent) || 0;
    out.ts = Number(rtp.timestamp) || 0;
    const cod = rtp.codecId && porId.get(rtp.codecId);
    if (cod && cod.mimeType) out.codec = String(cod.mimeType).replace(/^video\//i, '').toUpperCase();
    out.limite = String(rtp.qualityLimitationReason || '');            // cpu / bandwidth / none (so de quem envia)
    out.encoder = String((entrada ? rtp.decoderImplementation : rtp.encoderImplementation) || '');
    const pe = entrada ? rtp.powerEfficientDecoder : rtp.powerEfficientEncoder;
    if (typeof pe === 'boolean') out.hw = pe;
    if (anterior && anterior.ts && out.ts > anterior.ts && out.bytes >= anterior.bytes) {
      out.kbps = Math.round(((out.bytes - anterior.bytes) * 8) / (out.ts - anterior.ts));      // bytes por ms * 8 = kbit/s
    }
  }
  // par de candidatos em uso: pelo transporte; senao o nomeado que deu certo
  const transp = lista.find((s) => s.type === 'transport' && s.selectedCandidatePairId);
  let par = transp && porId.get(transp.selectedCandidatePairId);
  if (!par) par = lista.find((s) => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded')
    || lista.find((s) => s.type === 'candidate-pair' && s.selected);
  if (par) {
    if (Number.isFinite(par.currentRoundTripTime)) out.pingMs = Math.round(par.currentRoundTripTime * 1000);
    const loc = porId.get(par.localCandidateId), rem = porId.get(par.remoteCandidateId);
    const relay = [loc, rem].some((c) => c && c.candidateType === 'relay');
    out.rota = relay ? 'retransmissao' : 'direta';
  }
  return out;
}

return {
  QUALIDADES, QUALIDADE_PADRAO, MAX_ESPECTADORES, TIPOS, SESSAO_RE, MOTIVOS, DE_ESPECTADOR, DE_TRANSMISSOR,
  qualidade, nomeQualidade, restricoesCaptura, restricoesAplicar, qualidadeCaptura, parametrosEnvio, aplicarParametros,
  ordenarCodecs, sdpTaxaInicial, mediana, escolherRota, montarIce, validarSinal, rotearSinal, decidirPedido, hwndDaFonte, acharFonte,
  listaStats, resumirStats,
};
}));
