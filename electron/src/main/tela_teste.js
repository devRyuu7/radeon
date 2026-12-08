// Teste da tela ao vivo (RADEON_TELA_TESTE=1): transmissor e espectador no mesmo processo, sinais trocados aqui
// dentro (sem servidor, sem login). Captura uma janela animada a 60 fps (ou o Blender com RADEON_TELA_FONTE=blender),
// assiste por ~10 s em 720p60, grava tela_teste.json + tela_teste.png e fecha.
'use strict';

const { app, desktopCapturer } = require('electron');
const fs = require('fs');
const path = require('path');
const L = require('./tela_logica');
const { criarTela } = require('./tela');

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function rodar(pasta, icone) {
  const saida = path.join(pasta, 'tela_teste');
  fs.mkdirSync(saida, { recursive: true });
  const logs = [];
  const log = (...m) => { const t = m.join(' '); logs.push(t); console.log('[tela-teste]', t); };
  const resultado = { ok: false, inicio: new Date().toISOString(), electron: process.versions.electron, chrome: process.versions.chrome,
    gpu: app.getGPUFeatureStatus() };
  try {
    let fonte = null, animada = null;
    const fontes = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
    resultado.janelasVisiveis = fontes.map((f) => f.name).slice(0, 30);
    const pedida = process.env.RADEON_TELA_FONTE;
    if (pedida) fonte = fontes.find((f) => f.name.toLowerCase().includes(pedida.toLowerCase())) || null;
    if (!fonte) {
      // janela animada num processo separado (igual ao Blender: outro programa); o Chromium captura janela do
      // proprio processo por outro caminho, que nao serve para medir
      const script = path.join(__dirname, '..', '..', 'test', 'tela_janela_animada.js');
      animada = require('child_process').spawn(process.execPath, [script], { stdio: 'ignore', env: { ...process.env, RADEON_TELA_TESTE: '' } });
      let todas = [];
      for (let i = 0; i < 40 && !fonte; i++) {
        await espera(250);
        todas = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
        fonte = todas.find((f) => f.name === 'RADEON teste animado') || null;
      }
      if (fonte) {
        await espera(800);
        // confere o mesmo caminho do Blender: achar a fonte pelo HWND
        resultado.hwnd = L.hwndDaFonte(fonte.id);
        resultado.achouPeloHwnd = L.acharFonte(todas, resultado.hwnd, /^$a/) === fonte;
      }
    }
    if (!fonte) throw new Error('nenhuma janela para capturar');
    resultado.fonte = { id: fonte.id, nome: fonte.name };
    log(`capturando "${fonte.name}" (${fonte.id})`);

    const cfg = { tela_qualidade: process.env.RADEON_TELA_QUALIDADE || '720p60', tela_rota: 'auto' };
    const base = { fonte: async () => fonte, logado: () => true, cfg: () => cfg, setCfg: (k, v) => { cfg[k] = v; }, hwndEmFoco: () => '', icone };
    let tela, telaVer, quemVer;
    const servidor = process.env.RADEON_TELA_SERVIDOR;
    if (servidor) {
      // de verdade pelo servidor (local, de teste): duas contas novas e amigas, uma transmite e a outra assiste
      const { Api } = require('./conta');
      const suf = Date.now().toString(36).slice(-5);
      const [ra, rb] = [await new Api(servidor).registrar(`tx_${suf}`, 'senha-teste-123', 'Transmite'),
        await new Api(servidor).registrar(`ver_${suf}`, 'senha-teste-123', 'Assiste')];
      const apiA = new Api(servidor, ra.token), apiB = new Api(servidor, rb.token);
      await apiA.adicionarAmigo(`ver_${suf}`); await apiB.aceitarAmigo(`tx_${suf}`);
      await apiA.presenca('online', { tela: true, tela_v: 2 });
      const amigosDe = (a) => async () => (await a.amigos()).amigos || [];
      tela = criarTela({ ...base, api: () => apiA, servidor: () => servidor, podeTransmitir: () => true, blenderNaFrente: () => true,
        amigos: amigosDe(apiA), log: (...m) => log('[tx]', ...m) });
      telaVer = criarTela({ ...base, api: () => apiB, servidor: () => servidor, podeTransmitir: () => false, blenderNaFrente: () => false,
        amigos: amigosDe(apiB), log: (...m) => log('[ver]', ...m) });
      quemVer = `tx_${suf}`;
      resultado.modo = `servidor ${servidor}`;
      await espera(1500);                                  // a bomba de quem transmite ja esta ouvindo
    } else {
      tela = telaVer = criarTela({ ...base, loopback: true, api: () => null, servidor: () => '', podeTransmitir: () => true,
        blenderNaFrente: () => false, amigos: async () => [{ usuario: 'teste', nome: 'Teste', tela: true, tela_v: 2 }], log });
      quemVer = 'teste';
      resultado.modo = 'loopback (sinais dentro do processo)';
    }
    const t0 = Date.now();
    await telaVer.assistir(quemVer, { focar: false });          // nao rouba o foco de quem esta digitando no PC
    const esp = [...telaVer.espectadores.values()][0];
    // espera conectar (ate 15 s) e mede por 10 s
    while (Date.now() - t0 < 15000 && !(esp.stats && esp.stats.fps)) await espera(250);
    resultado.conectouEmMs = esp.stats && esp.stats.fps ? Date.now() - t0 : null;
    const amostras = [];
    await espera(2000);                                  // aquecimento (o encoder sobe a taxa)
    const envios = [];
    for (let i = 0; i < 10; i++) {
      await espera(1000);
      if (esp.stats) amostras.push({ ...esp.stats });
      if (tela.transmissor.stats) envios.push({ ...tela.transmissor.stats.captura, limite: tela.transmissor.stats.limite, enc: tela.transmissor.stats.envio });
    }
    resultado.capturaAoLongo = envios;
    resultado.trocasDeQualidadeNoMeio = esp.trocas;   // deve ser 0 (se nao, algo clicou na janela durante o teste)
    const fpsLista = amostras.map((a) => a.fps).filter((x) => x > 0);
    const ult = amostras[amostras.length - 1] || {};
    Object.assign(resultado, {
      ok: fpsLista.length > 0,
      fpsMedio: fpsLista.length ? Math.round((fpsLista.reduce((a, b) => a + b, 0) / fpsLista.length) * 10) / 10 : 0,
      fpsMin: fpsLista.length ? Math.min(...fpsLista) : 0,
      fpsMax: fpsLista.length ? Math.max(...fpsLista) : 0,
      pingMs: ult.pingMs, resolucao: ult.largura ? `${ult.largura}x${ult.altura}` : '', codec: ult.codec, kbpsMedio:
        amostras.length ? Math.round(amostras.reduce((a, b) => a + (b.kbps || 0), 0) / amostras.length) : 0,
      rota: ult.rota, decoder: ult.encoder, decoderPlaca: ult.hw,
      encoder: tela.transmissor.stats ? tela.transmissor.stats.encoder : '', encoderPlaca: tela.transmissor.stats ? tela.transmissor.stats.hw : null,
      envio: tela.transmissor.stats, amostras,
    });
    if (esp.janela && !esp.janela.isDestroyed()) {
      esp.janela.webContents.sendInputEvent({ type: 'mouseMove', x: 300, y: 300 });     // mostra a barra com o HUD
      await espera(400);
      const img = await esp.janela.webContents.capturePage();
      fs.writeFileSync(path.join(saida, 'tela_teste.png'), img.toPNG());
    }
    await tela.parar();
    if (telaVer !== tela) await telaVer.parar();
    if (animada) animada.kill();
  } catch (e) {
    resultado.erro = e.stack || e.message;
    log('ERRO', e.message);
  }
  resultado.logs = logs;
  fs.writeFileSync(path.join(saida, 'tela_teste.json'), JSON.stringify(resultado, null, 2));
  console.log('[tela-teste] resultado em', saida, JSON.stringify({ fps: resultado.fpsMedio, codec: resultado.codec, res: resultado.resolucao, enc: resultado.encoder }));
  app.exit(0);
}

module.exports = { rodar };
