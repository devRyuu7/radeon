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
 * `porPixels` (varios monitores lado a lado): a qualidade vale como orcamento de pixels (largura x altura), nao como caixa.
 */
function parametrosEnvio(teto, pedido, real = null, { porPixels = false } = {}) {
  const t = qualidade(teto), p = qualidade(pedido);
  const alvoL = Math.min(t.largura, p.largura), alvoA = Math.min(t.altura, p.altura);
  let escala = 1;
  if (real && real.largura > 0 && real.altura > 0) {
    escala = porPixels ? Math.max(1, Math.sqrt((real.largura * real.altura) / (alvoL * alvoA)))
      : Math.max(1, real.largura / alvoL, real.altura / alvoA);
  }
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
  if (!temFonte) return { ok: false, motivo: 'sem_tela' };
  return { ok: true };
}

const MOTIVOS = {
  nao_amigo: 'Vocês não são amigos no RADEON.',
  desligado: 'Essa pessoa não está aceitando pedidos para ver a tela.',
  negou: 'A pessoa recusou o pedido para ver a tela.',
  sem_resposta: 'A pessoa não respondeu ao pedido (30 s).',
  cheio: 'Já tem 3 pessoas assistindo essa tela.',
  sem_tela: 'Não deu pra capturar a tela dessa pessoa.',
  sem_blender: 'O Blender dessa pessoa não está aberto.',          // app antigo (transmitia so a janela do Blender)
  erro: 'A transmissão deu erro do outro lado.',
};

// ---------------------------------------------------------------- monitores (tela inteira, todos lado a lado)
/**
 * Junta as fontes 'screen' do desktopCapturer com os monitores do Electron (screen.getAllDisplays(), casando
 * source.display_id com display.id) e ordena da esquerda para a direita (depois de cima para baixo).
 * Devolve [{id, nome, displayId, x, y, largura, altura}] com largura/altura em pixels reais (bounds x scaleFactor).
 */
function ordenarMonitores(fontes = [], displays = []) {
  const fs = (Array.isArray(fontes) ? fontes : []).filter((f) => f && f.id);
  const ds = Array.isArray(displays) ? displays : [];
  const usados = new Set();
  const lista = fs.map((f, i) => {
    let d = ds.find((x) => f.display_id !== undefined && f.display_id !== '' && String(x.id) === String(f.display_id));
    if (!d && ds.length === fs.length && !usados.has(ds[i])) d = ds[i];              // sem display_id: mesma ordem
    if (d) usados.add(d);
    const b = (d && d.bounds) || { x: i * 100000, y: 0, width: 1920, height: 1080 };
    const k = (d && Number(d.scaleFactor) > 0 && Number(d.scaleFactor)) || 1;
    return { id: String(f.id), nome: String(f.name || `Tela ${i + 1}`), displayId: d ? String(d.id) : String(f.display_id || ''),
      x: Number(b.x) || 0, y: Number(b.y) || 0,
      largura: Math.max(2, Math.round(b.width * k)), altura: Math.max(2, Math.round(b.height * k)), i };
  });
  lista.sort((a, b) => a.x - b.x || a.y - b.y || a.i - b.i);
  return lista.map(({ i, ...m }) => m);
}

const par = (n) => Math.max(2, Math.floor(n / 2) * 2);

/**
 * Monta o quadro composto: os monitores lado a lado (esquerda -> direita, centralizados na vertical), reduzido por
 * igual para caber na qualidade. 1 monitor: cabe na caixa largura x altura da qualidade (igual a captura de janela);
 * 2+ monitores: a qualidade vale como orcamento de pixels (720p = 1280*720 px no total). Nunca aumenta; lados pares.
 * Devolve {largura, altura, escala, fps, kbps, monitores: [{id, nome, x, y, largura, altura}]} (pixels do quadro) ou null.
 */
function layoutComposto(monitores = [], q) {
  const p = preset(q);
  const ms = (Array.isArray(monitores) ? monitores : []).filter((m) => m && m.largura > 0 && m.altura > 0);
  if (!ms.length) return null;
  const W = ms.reduce((s, m) => s + m.largura, 0), H = Math.max(...ms.map((m) => m.altura));
  const k = ms.length === 1 ? Math.min(1, p.largura / W, p.altura / H) : Math.min(1, Math.sqrt((p.largura * p.altura) / (W * H)));
  const largura = par(W * k), altura = par(H * k);
  let ac = 0;
  const rects = ms.map((m) => {
    const x = Math.min(largura, Math.round(ac * k));
    ac += m.largura;
    const x2 = Math.min(largura, Math.round(ac * k));
    const a = m.altura === H ? altura : Math.min(altura, Math.max(2, Math.round(m.altura * k)));     // o mais alto ocupa tudo
    return { id: m.id, nome: m.nome || '', x, y: Math.floor((altura - a) / 2), largura: Math.max(2, x2 - x), altura: a };
  });
  return { largura, altura, escala: Math.round(k * 10000) / 10000, fps: p.fps, kbps: p.kbps, monitores: rects };
}

/**
 * Proporcao (largura/altura) do que quem assiste esta vendo: o quadro todo, ou so o monitor do zoom (fracoes).
 * Usado para ajustar a janela de assistir ao video (sem sobrar preto). null se o tamanho nao for valido.
 */
function proporcaoVisivel(largura, altura, m = null) {
  const L = Number(largura), A = Number(altura);
  if (!(L > 0 && A > 0 && L <= 16384 && A <= 16384)) return null;
  const r = m ? (m.l * L) / (m.a * A) : L / A;
  return Number.isFinite(r) && r > 0.1 && r < 20 ? Math.round(r * 10000) / 10000 : null;
}

/**
 * Tamanho da janela de assistir para a proporcao `r`, dentro da area util do monitor dela (`area` = {x,y,width,height}).
 * Usa a largura atual (no minimo 960, no maximo 92% da area); se ficar alta demais, limita pela altura (90%).
 */
function tamanhoJanela(r, atual, area) {
  const maxL = Math.floor(area.width * 0.92), maxA = Math.floor(area.height * 0.9);
  let l = Math.min(maxL, Math.max(960, atual.width || 0));
  let a = Math.round(l / r);
  if (a > maxA) { a = maxA; l = Math.round(a * r); }
  if (a < 160) { a = 160; l = Math.min(maxL, Math.round(a * r)); }
  const x = Math.min(Math.max(area.x, atual.x), area.x + area.width - l);
  const y = Math.min(Math.max(area.y, atual.y), area.y + area.height - a);
  return { x, y, width: l, height: a };
}

/** Retangulos dos monitores em fracao do quadro (0..1), para quem assiste poder dar zoom num monitor. */
function fracoesLayout(lay) {
  if (!lay || !lay.largura || !lay.altura || !Array.isArray(lay.monitores)) return [];
  const r = (v) => Math.round(v * 10000) / 10000;
  return lay.monitores.map((m) => ({ x: r(m.x / lay.largura), y: r(m.y / lay.altura), l: r(m.largura / lay.largura), a: r(m.altura / lay.altura) }));
}

/** Confere o layout que chegou do outro PC (dado nao confiavel): ate 16 retangulos dentro de 0..1, senao []. */
function validarLayout(x) {
  if (!Array.isArray(x) || x.length > 16) return [];
  const ok = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  const out = [];
  for (const m of x) {
    if (!m || !ok(m.x) || !ok(m.y) || !ok(m.l) || !ok(m.a) || m.l <= 0 || m.a <= 0 || m.x + m.l > 1.001 || m.y + m.a > 1.001) return [];
    out.push({ x: m.x, y: m.y, l: m.l, a: m.a });
  }
  return out;
}

/** CSS object-view-box para mostrar so um monitor do quadro (fracoes de validarLayout); null = o quadro todo. */
function viewBoxMonitor(m) {
  if (!m) return 'none';
  const pc = (v) => `${Math.max(0, Math.round(v * 100000) / 1000)}%`;
  return `inset(${pc(m.y)} ${pc(1 - m.x - m.l)} ${pc(1 - m.y - m.a)} ${pc(m.x)})`;
}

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

// ---------------------------------------------------------------- qualidade da rede (quem assiste) e adaptacao (quem envia)
/**
 * Metricas de qualidade do video recebido (inbound-rtp de video), com deltas desde `anterior` (o retorno anterior).
 * Devolve {jitterMs, perdaPct, congelamentos, congeladoMs, quadrosPerdidos, brutos: {...contadores, ts}}.
 * perdaPct = pacotes perdidos no intervalo / (recebidos + perdidos no intervalo). Contador que voltou (conexao nova): delta 0.
 */
function metricasRecepcao(report, anterior = null) {
  const rtp = listaStats(report).find((s) => s.type === 'inbound-rtp' && (s.kind || s.mediaType) === 'video');
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const brutos = rtp ? { perdidos: n(rtp.packetsLost), recebidos: n(rtp.packetsReceived), congelamentos: n(rtp.freezeCount),
    congeladoS: n(rtp.totalFreezesDuration), descartados: n(rtp.framesDropped), ts: n(rtp.timestamp) } : null;
  const out = { jitterMs: rtp && Number.isFinite(Number(rtp.jitter)) ? Math.round(Number(rtp.jitter) * 1000) : null,
    perdaPct: 0, congelamentos: 0, congeladoMs: 0, quadrosPerdidos: 0, brutos };
  const a = anterior && anterior.brutos;
  if (!brutos || !a) return out;
  const d = (k) => Math.max(0, brutos[k] - a[k]);
  const perdidos = d('perdidos'), recebidos = d('recebidos');
  out.perdaPct = perdidos + recebidos > 0 ? Math.round((perdidos / (perdidos + recebidos)) * 1000) / 10 : 0;
  out.congelamentos = d('congelamentos');
  out.congeladoMs = Math.round(d('congeladoS') * 1000);
  out.quadrosPerdidos = d('descartados');
  return out;
}

// limites do HUD (cor): ate o 1o = bom (verde), ate o 2o = medio (amarelo), acima = ruim (vermelho)
const LIMITES_HUD = { ping: [60, 140], jitter: [30, 80], perda: [1, 5] };
/** Cor de uma metrica do HUD: 'bom' | 'medio' | 'ruim' | '' (sem valor). */
function corMetrica(tipo, v) {
  const lim = LIMITES_HUD[tipo];
  if (!lim || v == null || !Number.isFinite(Number(v))) return '';
  return v <= lim[0] ? 'bom' : v <= lim[1] ? 'medio' : 'ruim';
}

/**
 * Relatorio de qualidade que quem assiste manda pelo canal de dados (dado nao confiavel): numeros limitados ou null.
 * Formato no canal: {t: 'q', rtt, jitter, perda, cong, fps}.
 */
function validarRelatorio(m) {
  if (!m || typeof m !== 'object' || m.t !== 'q') return null;
  const num = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(max, v) : null);
  const perda = num(m.perda, 100), cong = num(m.cong, 1000);
  if (perda === null || cong === null) return null;
  return { rtt: num(m.rtt, 60000), jitter: num(m.jitter, 60000), perda, cong: Math.round(cong), fps: num(m.fps, 1000) };
}

/**
 * Travou por causa da rede? A captura de tela so manda quadro quando algo muda (parado = 1 quadro/s), e o Chromium
 * conta isso como "freeze". Entao travamento sozinho nao e rede ruim: so conta junto com perda (>= 1%) ou jitter alto.
 */
function travouPelaRede({ cong = 0, perda = 0, jitter = null } = {}) {
  return cong > 0 && (perda >= 1 || (jitter != null && jitter > LIMITES_HUD.jitter[1]));
}

const ADAPTA = {
  pisoKbps: 800,          // nunca desce a taxa abaixo disso (se o preset ja for menor, fica no preset)
  descer: 0.7,            // passo para baixo da taxa (x0.7)
  subir: 1.2,             // passo para cima da taxa (x1.2, ate voltar ao preset)
  escalaPasso: 1.5,       // depois de chegar no piso: reduz a resolucao (scaleResolutionDownBy x1.5)
  escalaMax: 4,
  ruinsSeguidos: 2,       // 2 relatorios ruins seguidos para descer (1 amostra ruim nao muda nada)
  bomMs: 10000,           // 10 s bons para subir um passo
  perdaRuim: 5, perdaBoa: 1,
};
/** Estado inicial da adaptacao de um espectador (fator <= 1 na taxa, escala >= 1 na resolucao). */
const adaptacaoInicial = () => ({ fator: 1, escala: 1, ruins: 0, bomDesde: null });

/**
 * Decide a adaptacao do envio para UM espectador a partir de um relatorio dele (de validarRelatorio), com histerese.
 * Ruim = perda > 5% ou travou pela rede (travouPelaRede) no intervalo; 2 ruins seguidos: desce a taxa (x0.7, ate o piso), no piso aumenta a escala.
 * Bom = perda < 1% e sem travar; 10 s bons seguidos: sobe um passo (primeiro a resolucao, depois a taxa), ate o preset.
 * `baseKbps` = a taxa do preset/escolha da pessoa. Devolve {estado, mudou}.
 */
function adaptarEnvio(estado, rel, { agora = 0, baseKbps = 4000 } = {}) {
  const e = { ...adaptacaoInicial(), ...(estado || {}) };
  if (!rel) return { estado: e, mudou: false };
  const fatorMin = Math.min(1, ADAPTA.pisoKbps / Math.max(1, baseKbps));
  const trava = travouPelaRede(rel);
  const ruim = rel.perda > ADAPTA.perdaRuim || trava;
  const bom = rel.perda < ADAPTA.perdaBoa && !trava;
  let mudou = false;
  if (ruim) {
    e.bomDesde = null;
    e.ruins += 1;
    if (e.ruins >= ADAPTA.ruinsSeguidos) {
      e.ruins = 0;
      if (e.fator > fatorMin + 1e-9) { e.fator = Math.max(fatorMin, e.fator * ADAPTA.descer); mudou = true; }
      else if (e.escala < ADAPTA.escalaMax) { e.escala = Math.min(ADAPTA.escalaMax, e.escala * ADAPTA.escalaPasso); mudou = true; }
    }
  } else if (bom) {
    e.ruins = 0;
    if (e.bomDesde == null) e.bomDesde = agora;
    else if (agora - e.bomDesde >= ADAPTA.bomMs) {
      e.bomDesde = agora;                                          // mais 10 s bons para o proximo passo
      if (e.escala > 1) { e.escala = Math.max(1, e.escala / ADAPTA.escalaPasso); mudou = true; }
      else if (e.fator < 1) { e.fator = Math.min(1, e.fator * ADAPTA.subir); mudou = true; }
    }
  } else { e.ruins = 0; e.bomDesde = null; }                     // meio-termo: nao mexe e zera as sequencias
  e.fator = Math.round(e.fator * 10000) / 10000;
  e.escala = Math.round(e.escala * 10000) / 10000;
  return { estado: e, mudou };
}

/** Aplica a adaptacao nos parametros de parametrosEnvio: nunca acima do preset/escolha (fator <= 1, escala >= 1). */
function parametrosAdaptados(env, estado) {
  if (!estado) return env;
  const fator = Math.min(1, Math.max(0, Number(estado.fator) || 1));
  const escala = Math.max(1, Number(estado.escala) || 1);
  const piso = Math.min(env.maxBitrate, ADAPTA.pisoKbps * 1000);
  return { ...env, maxBitrate: Math.max(piso, Math.round(env.maxBitrate * fator)),
    scaleResolutionDownBy: Math.round(env.scaleResolutionDownBy * escala * 100) / 100 };
}

// reinicio de ICE (a rede oscilou depois de ja ter conectado): ate 3 tentativas, com espera crescente entre elas
const REINICIO_ICE = { esperas: [0, 2000, 5000], queda: 2500, prazo: 8000 };
/** Espera (ms) antes da tentativa `n` (0, 1, 2...) de reiniciar o ICE, ou null = acabaram as tentativas. */
function esperaReinicioIce(n) {
  const i = Math.floor(Number(n));
  return i >= 0 && i < REINICIO_ICE.esperas.length ? REINICIO_ICE.esperas[i] : null;
}

// ---------------------------------------------------------------- chat da tela ao vivo
const CHAT_MAX = 500;            // caracteres por mensagem
const CHAT_HIST = 50;            // quem entra depois ve as ultimas 50
const CHAT_RAJADA = 5;           // no maximo 5 mensagens a cada 5 s por pessoa
/** Texto de chat limpo (sem controles, sem espacos sobrando, ate 500 caracteres) ou '' se nao servir. */
function limparChat(t) {
  if (typeof t !== 'string') return '';
  return t.replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, CHAT_MAX);
}
/** Deixa passar a mensagem? (rajada: lista dos horarios das ultimas, em ms; devolve a lista nova ou null = bloqueia) */
function chatPode(horarios, agora, max = CHAT_RAJADA, janelaMs = 5000) {
  const v = (horarios || []).filter((t) => agora - t < janelaMs);
  if (v.length >= max) return null;
  v.push(agora);
  return v;
}

return { travouPelaRede,
  CHAT_MAX, CHAT_HIST, limparChat, chatPode,
  QUALIDADES, QUALIDADE_PADRAO, MAX_ESPECTADORES, TIPOS, SESSAO_RE, MOTIVOS, DE_ESPECTADOR, DE_TRANSMISSOR,
  qualidade, nomeQualidade, restricoesCaptura, restricoesAplicar, qualidadeCaptura, parametrosEnvio, aplicarParametros,
  ordenarCodecs, sdpTaxaInicial, mediana, escolherRota, montarIce, validarSinal, rotearSinal, decidirPedido, hwndDaFonte, acharFonte,
  listaStats, resumirStats, metricasRecepcao, LIMITES_HUD, corMetrica, validarRelatorio, ADAPTA, adaptacaoInicial, adaptarEnvio,
  parametrosAdaptados, REINICIO_ICE, esperaReinicioIce, ordenarMonitores, layoutComposto, fracoesLayout, validarLayout, viewBoxMonitor, proporcaoVisivel, tamanhoJanela,
};
}));
