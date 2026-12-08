// Testes da logica da tela ao vivo (sem Electron): node --test test/
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/main/tela_logica');

test('qualidades da tabela do docs/TELA.md', () => {
  assert.deepStrictEqual(L.qualidade('720p60'), { nome: '720p60', largura: 1280, altura: 720, fps: 60, kbps: 4000 });
  assert.strictEqual(L.qualidade('1080p60').kbps, 8000);
  assert.strictEqual(L.qualidade('1080p30').fps, 30);
  assert.strictEqual(L.qualidade('4k').nome, '720p60');            // desconhecida -> padrao
  assert.strictEqual(L.nomeQualidade('lixo'), '720p60');
});

test('restricoes do getUserMedia (captura da janela)', () => {
  const r = L.restricoesCaptura('window:123:0', '1080p30');
  assert.strictEqual(r.audio, false);
  assert.deepStrictEqual(r.video.mandatory, { chromeMediaSource: 'desktop', chromeMediaSourceId: 'window:123:0',
    maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30, minFrameRate: 30 });
  assert.strictEqual(L.restricoesCaptura('x', { largura: 800, altura: 600, fps: 60 }).video.mandatory.maxWidth, 800);
  assert.deepStrictEqual(L.restricoesAplicar('720p60'), { width: { max: 1280 }, height: { max: 720 }, frameRate: { max: 60 } });
});

test('captura: o maior pedido, dentro do teto', () => {
  assert.deepStrictEqual(L.qualidadeCaptura('720p60'), { largura: 1280, altura: 720, fps: 60, kbps: 4000 });
  assert.deepStrictEqual(L.qualidadeCaptura('1080p60', ['720p60', '1080p30']), { largura: 1920, altura: 1080, fps: 60, kbps: 5000 });
  assert.deepStrictEqual(L.qualidadeCaptura('720p60', ['1080p60']), { largura: 1280, altura: 720, fps: 60, kbps: 4000 });
});

test('parametros de envio: maintain-framerate, teto e escala', () => {
  const p = L.parametrosEnvio('1080p60', '720p60', { largura: 1920, altura: 1080 });
  assert.deepStrictEqual(p, { maxFramerate: 60, maxBitrate: 4000000, scaleResolutionDownBy: 1.5, degradationPreference: 'maintain-framerate' });
  const q = L.parametrosEnvio('720p60', '1080p30', { largura: 1280, altura: 720 });
  assert.strictEqual(q.maxFramerate, 30);
  assert.strictEqual(q.maxBitrate, 4000000);
  assert.strictEqual(q.scaleResolutionDownBy, 1);
  assert.strictEqual(L.parametrosEnvio('720p60', '720p60', { largura: 400, altura: 300 }).scaleResolutionDownBy, 1);   // nunca aumenta
  const ap = L.aplicarParametros({ transactionId: 't', encodings: [{ rid: 'a' }] }, p);
  assert.strictEqual(ap.transactionId, 't');
  assert.strictEqual(ap.degradationPreference, 'maintain-framerate');
  assert.deepStrictEqual(ap.encodings[0], { rid: 'a', active: true, maxFramerate: 60, maxBitrate: 4000000, scaleResolutionDownBy: 1.5,
    priority: 'high', networkPriority: 'high' });
});

test('ordem dos codecs: H264 > VP9 > VP8 > resto', () => {
  const cs = [
    { mimeType: 'video/VP8' }, { mimeType: 'video/rtx' }, { mimeType: 'video/VP9', sdpFmtpLine: 'profile-id=2' },
    { mimeType: 'video/VP9', sdpFmtpLine: 'profile-id=0' }, { mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=0;profile-level-id=42e01f' },
    { mimeType: 'video/AV1' }, { mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640c1f' },
    { mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f' },
    { mimeType: 'video/red' }, { mimeType: 'video/ulpfec' },
  ];
  const o = L.ordenarCodecs(cs).map((c) => `${c.mimeType.slice(6)}${c.sdpFmtpLine ? ` ${c.sdpFmtpLine.replace(/level-asymmetry-allowed=1;/, '')}` : ''}`);
  assert.deepStrictEqual(o, [
    'H264 packetization-mode=1;profile-level-id=42e01f', 'H264 packetization-mode=1;profile-level-id=640c1f',
    'H264 packetization-mode=0;profile-level-id=42e01f', 'VP9 profile-id=0', 'VP9 profile-id=2', 'VP8', 'AV1', 'rtx', 'red', 'ulpfec',
  ]);
  assert.deepStrictEqual(L.ordenarCodecs(), []);
});

test('taxa inicial no SDP so nos codecs de video', () => {
  const sdp = ['v=0', 'm=audio 9 UDP', 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10', 'm=video 9 UDP',
    'a=rtpmap:96 H264/90000', 'a=fmtp:96 packetization-mode=1', 'a=rtpmap:97 rtx/90000', 'a=fmtp:97 apt=96', ''].join('\r\n');
  const out = L.sdpTaxaInicial(sdp, 2400).split('\r\n');
  assert.ok(out.includes('a=fmtp:96 packetization-mode=1;x-google-start-bitrate=2400'));
  assert.ok(out.includes('a=fmtp:97 apt=96'));
  assert.ok(out.includes('a=fmtp:111 minptime=10'));
  assert.strictEqual(L.sdpTaxaInicial(L.sdpTaxaInicial(sdp, 2400), 2400), L.sdpTaxaInicial(sdp, 2400));   // nao duplica
});

test('rota: escolhida pela pessoa ou a de menor ping', () => {
  const rotas = [{ id: 'gru', ping: 40 }, { id: 'mia', ping: 130 }, { id: 'fra', ping: null }, { id: 'scl', ping: 25 }];
  assert.strictEqual(L.escolherRota(rotas).id, 'scl');
  assert.strictEqual(L.escolherRota(rotas, 'mia').id, 'mia');
  assert.strictEqual(L.escolherRota(rotas, 'sumiu').id, 'scl');          // escolhida nao existe mais -> automatico
  assert.strictEqual(L.escolherRota([{ id: 'a', ping: null }]).id, 'a');
  assert.strictEqual(L.escolherRota([]), null);
  assert.strictEqual(L.mediana([30, 10, 20]), 20);
  assert.strictEqual(L.mediana([10, null, 30]), 20);
  assert.strictEqual(L.mediana([]), null);
});

test('iceServers = STUN + TURN da rota', () => {
  const ice = { ice_servers: [{ urls: ['stun:stun.l.google.com:19302'] }, { nada: 1 }] };
  const rota = { id: 'gru', ice_servers: [{ urls: ['turn:t.example:3478'], username: 'u', credential: 'c', extra: 'x' }] };
  assert.deepStrictEqual(L.montarIce(ice, rota), [{ urls: ['stun:stun.l.google.com:19302'] },
    { urls: ['turn:t.example:3478'], username: 'u', credential: 'c' }]);
  assert.deepStrictEqual(L.montarIce(ice, null), [{ urls: ['stun:stun.l.google.com:19302'] }]);
  assert.deepStrictEqual(L.montarIce(), []);
});

test('validacao dos sinais', () => {
  assert.deepStrictEqual(L.validarSinal({ id: 5, de: 'ana_3d', sessao: 'a1B2-c_', tipo: 'oferta', dados: { sdp: 'x' }, em: 1.5 }),
    { id: 5, de: 'ana_3d', sessao: 'a1B2-c_', tipo: 'oferta', dados: { sdp: 'x' } });
  assert.strictEqual(L.validarSinal({ id: 1, de: 'ana', sessao: 'tem espaco', tipo: 'oferta' }), null);
  assert.strictEqual(L.validarSinal({ id: 1, de: 'ana', sessao: 'x'.repeat(65), tipo: 'oferta' }), null);
  assert.strictEqual(L.validarSinal({ id: 1, de: 'ana', sessao: 'abc', tipo: 'executar' }), null);
  assert.strictEqual(L.validarSinal({ id: 1, de: '', sessao: 'abc', tipo: 'fim' }), null);
  assert.strictEqual(L.validarSinal({ id: 1, de: 'ana', sessao: 'abc', tipo: 'fim', dados: [1, 2] }).dados, null);
  assert.strictEqual(L.validarSinal(null), null);
});

test('roteamento dos sinais por sessao e direcao', () => {
  const ver = new Map([['s1', 'ana']]);       // eu assisto a ana na sessao s1
  const tx = new Map([['s2', 'bia']]);        // a bia me assiste na sessao s2
  const r = (de, sessao, tipo) => L.rotearSinal({ de, sessao, tipo }, ver, tx);
  assert.deepStrictEqual(r('ana', 's1', 'oferta'), { alvo: 'espectador' });
  assert.deepStrictEqual(r('ana', 's1', 'fim'), { alvo: 'espectador' });
  assert.strictEqual(r('ana', 's1', 'resposta'), null);             // transmissor nao manda resposta
  assert.strictEqual(r('zeca', 's1', 'oferta'), null);              // outra pessoa na minha sessao
  assert.deepStrictEqual(r('bia', 's2', 'resposta'), { alvo: 'transmissor' });
  assert.deepStrictEqual(r('bia', 's2', 'qualidade'), { alvo: 'transmissor' });
  assert.strictEqual(r('bia', 's2', 'oferta'), null);
  assert.deepStrictEqual(r('caio', 's9', 'pedido'), { alvo: 'transmissor', novo: true });
  assert.strictEqual(r('caio', 's2', 'pedido'), null);              // sessao de outra pessoa
  assert.strictEqual(r('caio', 's9', 'ice'), null);
});

test('decisao do pedido: amigo, ligado, limite de 3, Blender aberto', () => {
  const base = { amigo: true, podeTransmitir: true, temFonte: true, espectadores: 0 };
  assert.deepStrictEqual(L.decidirPedido(base), { ok: true });
  assert.strictEqual(L.decidirPedido({ ...base, amigo: false }).motivo, 'nao_amigo');
  assert.strictEqual(L.decidirPedido({ ...base, podeTransmitir: false }).motivo, 'desligado');
  assert.strictEqual(L.decidirPedido({ ...base, espectadores: 3 }).motivo, 'cheio');
  assert.deepStrictEqual(L.decidirPedido({ ...base, espectadores: 2 }), { ok: true });
  assert.strictEqual(L.decidirPedido({ ...base, temFonte: false }).motivo, 'sem_blender');
  for (const m of ['nao_amigo', 'desligado', 'cheio', 'sem_blender']) assert.ok(L.MOTIVOS[m]);
});

test('fonte do Blender pelo HWND, senao pelo titulo', () => {
  const fontes = [{ id: 'window:111:0', name: 'Discord' }, { id: 'window:222:0', name: 'Blender 4.2 - cena.blend' },
    { id: 'window:333:0', name: 'cena.blend - Blender' }];
  assert.strictEqual(L.hwndDaFonte('window:333:0'), '333');
  assert.strictEqual(L.hwndDaFonte('screen:0:0'), '');
  assert.strictEqual(L.acharFonte(fontes, '333').id, 'window:333:0');
  assert.strictEqual(L.acharFonte(fontes, '999').id, 'window:222:0');
  assert.strictEqual(L.acharFonte(fontes, '').id, 'window:222:0');
  assert.strictEqual(L.acharFonte([{ id: 'window:1:0', name: 'Chrome' }], ''), null);
});

test('resumo do getStats (quem assiste)', () => {
  const rel = (bytes, ts) => new Map(Object.entries({
    T1: { id: 'T1', type: 'transport', selectedCandidatePairId: 'P1' },
    P1: { id: 'P1', type: 'candidate-pair', localCandidateId: 'C1', remoteCandidateId: 'C2', currentRoundTripTime: 0.0234, nominated: true, state: 'succeeded' },
    C1: { id: 'C1', type: 'local-candidate', candidateType: 'host' },
    C2: { id: 'C2', type: 'remote-candidate', candidateType: 'srflx' },
    K1: { id: 'K1', type: 'codec', mimeType: 'video/H264' },
    I1: { id: 'I1', type: 'inbound-rtp', kind: 'video', framesPerSecond: 59.6, frameWidth: 1280, frameHeight: 720, codecId: 'K1',
      bytesReceived: bytes, timestamp: ts, decoderImplementation: 'D3D11VideoDecoder', powerEfficientDecoder: true },
  }));
  const a = L.resumirStats(rel(1000, 1000));
  assert.deepStrictEqual({ ...a, ts: 0 }, { fps: 60, pingMs: 23, largura: 1280, altura: 720, codec: 'H264', kbps: 0, rota: 'direta',
    hw: true, encoder: 'D3D11VideoDecoder', limite: '', bytes: 1000, ts: 0 });
  const b = L.resumirStats(rel(501000, 2000), a);          // 500 KB em 1 s = 4000 kbps
  assert.strictEqual(b.kbps, 4000);
});

test('resumo do getStats (quem envia, retransmitido) e relatorio vazio', () => {
  const lista = [
    { id: 'P', type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R', nominated: true, state: 'succeeded', currentRoundTripTime: 0.1 },
    { id: 'L', type: 'local-candidate', candidateType: 'relay' }, { id: 'R', type: 'remote-candidate', candidateType: 'host' },
    { id: 'K', type: 'codec', mimeType: 'video/VP9' },
    { id: 'O', type: 'outbound-rtp', kind: 'video', framesPerSecond: 30, frameWidth: 1920, frameHeight: 1080, codecId: 'K', bytesSent: 10,
      timestamp: 1, encoderImplementation: 'libvpx', powerEfficientEncoder: false, qualityLimitationReason: 'cpu' },
  ];
  const r = L.resumirStats(lista);
  assert.strictEqual(r.rota, 'retransmissao');
  assert.strictEqual(r.codec, 'VP9');
  assert.strictEqual(r.pingMs, 100);
  assert.strictEqual(r.hw, false);
  assert.strictEqual(r.limite, 'cpu');
  assert.strictEqual(r.encoder, 'libvpx');
  const v = L.resumirStats(null);
  assert.strictEqual(v.fps, 0);
  assert.strictEqual(v.rota, '');
});
