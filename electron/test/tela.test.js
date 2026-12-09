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

test('decisao do pedido: amigo, ligado, limite de 3, tela capturavel', () => {
  const base = { amigo: true, podeTransmitir: true, temFonte: true, espectadores: 0 };
  assert.deepStrictEqual(L.decidirPedido(base), { ok: true });
  assert.strictEqual(L.decidirPedido({ ...base, amigo: false }).motivo, 'nao_amigo');
  assert.strictEqual(L.decidirPedido({ ...base, podeTransmitir: false }).motivo, 'desligado');
  assert.strictEqual(L.decidirPedido({ ...base, espectadores: 3 }).motivo, 'cheio');
  assert.deepStrictEqual(L.decidirPedido({ ...base, espectadores: 2 }), { ok: true });
  assert.strictEqual(L.decidirPedido({ ...base, temFonte: false }).motivo, 'sem_tela');
  for (const m of ['nao_amigo', 'desligado', 'cheio', 'sem_tela', 'sem_blender']) assert.ok(L.MOTIVOS[m]);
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

test('parametros de envio por orcamento de pixels (varios monitores)', () => {
  // 2 monitores 1080p no teto 720p60: o quadro ja cabe em 1280*720 px -> nao reduz de novo
  const lay = L.layoutComposto([{ id: 'a', largura: 1920, altura: 1080 }, { id: 'b', largura: 1920, altura: 1080 }], '720p60');
  const p = L.parametrosEnvio('720p60', '720p60', { largura: lay.largura, altura: lay.altura }, { porPixels: true });
  assert.strictEqual(p.scaleResolutionDownBy, 1);
  // teto 1080p60, espectador pediu 720p60: reduz pela raiz da razao de pixels (1.5)
  const lay2 = L.layoutComposto([{ id: 'a', largura: 1920, altura: 1080 }, { id: 'b', largura: 1920, altura: 1080 }], '1080p60');
  assert.strictEqual(L.parametrosEnvio('1080p60', '720p60', { largura: lay2.largura, altura: lay2.altura }, { porPixels: true }).scaleResolutionDownBy, 1.5);
});

test('monitores: casa display_id com o display e ordena da esquerda para a direita', () => {
  const fontes = [{ id: 'screen:1:0', name: 'Tela 1', display_id: '11' }, { id: 'screen:2:0', name: 'Tela 2', display_id: '22' },
    { id: 'screen:3:0', name: 'Tela 3', display_id: '33' }];
  const displays = [
    { id: 11, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },            // principal
    { id: 22, bounds: { x: -1280, y: 200, width: 1280, height: 1024 }, scaleFactor: 1 },      // a esquerda, mais baixo
    { id: 33, bounds: { x: 1920, y: -300, width: 1920, height: 1080 }, scaleFactor: 1.5 },    // a direita, 4K escalado em 150%... (2880x1620)
  ];
  const m = L.ordenarMonitores(fontes, displays);
  assert.deepStrictEqual(m.map((x) => x.id), ['screen:2:0', 'screen:1:0', 'screen:3:0']);
  assert.deepStrictEqual(m.map((x) => [x.largura, x.altura]), [[1280, 1024], [1920, 1080], [2880, 1620]]);
  assert.strictEqual(m[0].displayId, '22');
  // sem display_id (Linux antigo): usa a mesma ordem da lista de displays
  const sem = L.ordenarMonitores([{ id: 's:a', name: 'A' }, { id: 's:b', name: 'B' }],
    [{ id: 1, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } }, { id: 2, bounds: { x: 0, y: 0, width: 1366, height: 768 } }]);
  assert.deepStrictEqual(sem.map((x) => x.id), ['s:b', 's:a']);
  assert.deepStrictEqual(L.ordenarMonitores([], displays), []);
  assert.deepStrictEqual(L.ordenarMonitores(null, null), []);
});

test('layout: 1 monitor igual a captura de antes (cabe na caixa da qualidade)', () => {
  assert.deepStrictEqual(L.layoutComposto([{ id: 'a', largura: 1920, altura: 1080 }], '720p60'),
    { largura: 1280, altura: 720, escala: 0.6667, fps: 60, kbps: 4000, monitores: [{ id: 'a', nome: '', x: 0, y: 0, largura: 1280, altura: 720 }] });
  const ul = L.layoutComposto([{ id: 'u', largura: 2560, altura: 1080 }], '720p60');           // ultrawide: limitado pela largura
  assert.deepStrictEqual([ul.largura, ul.altura], [1280, 540]);
  const peq = L.layoutComposto([{ id: 'p', largura: 1366, altura: 768 }], '1080p60');          // menor que a qualidade: nao aumenta
  assert.deepStrictEqual([peq.largura, peq.altura, peq.escala], [1366, 768, 1]);
  assert.strictEqual(L.layoutComposto([], '720p60'), null);
});

test('layout: 2 monitores de tamanhos diferentes no orcamento de pixels', () => {
  const ms = L.ordenarMonitores([{ id: 'screen:1:0', display_id: '1' }, { id: 'screen:2:0', display_id: '2' }], [
    { id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1 },
    { id: 2, bounds: { x: 2560, y: 300, width: 1920, height: 1080 }, scaleFactor: 1 }]);
  for (const q of ['720p60', '1080p60', '1080p30']) {
    const lay = L.layoutComposto(ms, q), p = L.qualidade(q);
    assert.ok(lay.largura * lay.altura <= p.largura * p.altura, `${q} dentro do orcamento`);
    assert.ok(lay.largura * lay.altura > p.largura * p.altura * 0.97, `${q} usa quase todo o orcamento`);
    assert.strictEqual(lay.largura % 2, 0); assert.strictEqual(lay.altura % 2, 0);
    assert.strictEqual(lay.fps, p.fps);
    const [a, b] = lay.monitores;
    assert.strictEqual(a.x, 0);
    assert.strictEqual(b.x, a.largura);                                 // colados, sem buraco nem sobreposicao
    assert.ok(b.x + b.largura <= lay.largura);
    assert.strictEqual(a.altura, lay.altura);                           // o mais alto ocupa a altura toda
    assert.ok(b.y > 0 && b.y + b.altura <= lay.altura);                 // o mais baixo fica centralizado
    assert.ok(Math.abs(a.largura / a.altura - 2560 / 1440) < 0.02);     // proporcao mantida
    assert.ok(Math.abs(b.largura / b.altura - 1920 / 1080) < 0.02);
  }
  const lay = L.layoutComposto(ms, '720p60');
  assert.deepStrictEqual([lay.largura, lay.altura], [1692, 544]);          // 4480x1440 * 0.378
});

test('layout: 3 monitores (um em pe, escala 150%) e fracoes para o zoom', () => {
  const ms = L.ordenarMonitores([{ id: 'screen:c:0', display_id: 'c' }, { id: 'screen:a:0', display_id: 'a' }, { id: 'screen:b:0', display_id: 'b' }], [
    { id: 'a', bounds: { x: -1080, y: -400, width: 1080, height: 1920 }, scaleFactor: 1 },     // vertical, a esquerda
    { id: 'b', bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1.5 },          // 3840x2160
    { id: 'c', bounds: { x: 2560, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }]);
  assert.deepStrictEqual(ms.map((m) => m.id), ['screen:a:0', 'screen:b:0', 'screen:c:0']);
  const lay = L.layoutComposto(ms, '1080p60');
  assert.ok(lay.largura * lay.altura <= 1920 * 1080);
  assert.strictEqual(lay.monitores.length, 3);
  assert.strictEqual(lay.monitores[1].altura, lay.altura);           // o 4K em 150% (3840x2160) e o mais alto
  assert.ok(lay.monitores[0].altura > lay.monitores[0].largura);      // o vertical continua em pe
  assert.strictEqual(lay.monitores[1].x, lay.monitores[0].largura);
  assert.strictEqual(lay.monitores[2].x, lay.monitores[1].x + lay.monitores[1].largura);
  assert.ok(lay.monitores[2].x + lay.monitores[2].largura <= lay.largura);
  const fr = L.fracoesLayout(lay);
  assert.strictEqual(fr.length, 3);
  assert.deepStrictEqual(L.validarLayout(fr), fr);
  for (const f of fr) assert.ok(f.x >= 0 && f.l > 0 && f.x + f.l <= 1.001 && f.y + f.a <= 1.001);
  assert.ok(Math.abs(fr.reduce((s, f) => s + f.l, 0) - 1) < 0.01);  // cobrem a largura toda
});

test('zoom num monitor: object-view-box e validacao do que veio do outro PC', () => {
  assert.strictEqual(L.viewBoxMonitor(null), 'none');
  assert.strictEqual(L.viewBoxMonitor({ x: 0, y: 0, l: 0.5, a: 1 }), 'inset(0% 50% 0% 0%)');
  assert.strictEqual(L.viewBoxMonitor({ x: 0.5, y: 0.1, l: 0.5, a: 0.8 }), 'inset(10% 0% 10% 50%)');
  assert.deepStrictEqual(L.validarLayout('x'), []);
  assert.deepStrictEqual(L.validarLayout([{ x: 0, y: 0, l: 2, a: 1 }]), []);
  assert.deepStrictEqual(L.validarLayout([{ x: 0, y: 0, l: '1', a: 1 }]), []);
  assert.deepStrictEqual(L.validarLayout([{ x: 0.6, y: 0, l: 0.6, a: 1 }]), []);
  assert.deepStrictEqual(L.validarLayout(new Array(17).fill({ x: 0, y: 0, l: 0.05, a: 1 })), []);
  assert.deepStrictEqual(L.validarLayout([{ x: 0, y: 0, l: 1, a: 1, extra: 'oi' }]), [{ x: 0, y: 0, l: 1, a: 1 }]);
  assert.deepStrictEqual(L.fracoesLayout(null), []);
});

test('quadro composto sem borda: largura = soma dos monitores, sem margem', () => {
  for (const [n, q] of [[2, '720p60'], [3, '1080p60'], [2, '1080p30'], [4, '720p60']]) {
    const lay = L.layoutComposto(Array.from({ length: n }, (_, i) => ({ id: `s${i}`, largura: 1920, altura: 1080 })), q);
    const ms = lay.monitores;
    assert.strictEqual(ms[0].x, 0);
    for (let i = 1; i < n; i++) assert.strictEqual(ms[i].x, ms[i - 1].x + ms[i - 1].largura);
    assert.strictEqual(ms[n - 1].x + ms[n - 1].largura, lay.largura, `${n}x ${q}: termina na borda`);
    for (const m of ms) { assert.strictEqual(m.y, 0); assert.strictEqual(m.altura, lay.altura); }   // sem faixa em cima/embaixo
  }
  // alturas diferentes: o mais alto ocupa a altura toda (so o mais baixo tem faixa, inevitavel sem distorcer)
  const lay = L.layoutComposto([{ id: 'a', largura: 2560, altura: 1440 }, { id: 'b', largura: 1920, altura: 1080 }], '720p60');
  assert.strictEqual(lay.monitores[0].altura, lay.altura);
  assert.strictEqual(lay.monitores[1].x + lay.monitores[1].largura, lay.largura);
});

test('janela de assistir na proporcao do video, dentro da area util', () => {
  assert.strictEqual(L.proporcaoVisivel(1810, 508), 3.563);
  assert.strictEqual(L.proporcaoVisivel(1810, 508, { x: 0.5, y: 0, l: 0.5, a: 1 }), 1.7815);       // zoom num monitor
  assert.strictEqual(L.proporcaoVisivel(0, 508), null);
  assert.strictEqual(L.proporcaoVisivel('x', 1), null);
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const w = L.tamanhoJanela(3.563, { x: 100, y: 100, width: 1280, height: 780 }, area);
  assert.deepStrictEqual(w, { x: 100, y: 100, width: 1280, height: 359 });
  const alto = L.tamanhoJanela(16 / 9, { x: 0, y: 0, width: 1900, height: 780 }, area);                // limitado pela altura
  assert.ok(alto.height <= 936 && Math.abs(alto.width / alto.height - 16 / 9) < 0.01);
  const fora = L.tamanhoJanela(5.34, { x: 1500, y: 900, width: 1280, height: 780 }, area);             // volta para dentro
  assert.ok(fora.x + fora.width <= 1920 && fora.y + fora.height <= 1040);
});

test('chat da live: texto limpo e limite de rajada', () => {
  assert.strictEqual(L.limparChat('  oi\u0000 tudo‮ bem?\n\n\n\nok  '), 'oi tudo bem?\n\nok');
  assert.strictEqual(L.limparChat(123), '');
  assert.strictEqual(L.limparChat('   '), '');
  assert.strictEqual(L.limparChat('x'.repeat(900)).length, L.CHAT_MAX);
  let h = [];
  for (let i = 0; i < 5; i++) { h = L.chatPode(h, 1000 + i); assert.ok(h); }
  assert.strictEqual(L.chatPode(h, 1010), null);                 // 6a em 5 s: bloqueia
  assert.ok(L.chatPode(h, 7000));                                 // passou a janela: libera
});
