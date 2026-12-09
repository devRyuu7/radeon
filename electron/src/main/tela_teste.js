// Teste da tela ao vivo (RADEON_TELA_TESTE=1): transmissor e espectador no mesmo processo, sinais trocados aqui
// dentro (sem servidor, sem login). Captura a TELA INTEIRA (todos os monitores, como no app), com uma janela animada
// a 60 fps aberta por cima para ter movimento; assiste por ~10 s, grava tela_teste.json + tela_teste.png e fecha.
//   RADEON_TELA_MONITORES=N  finge N monitores repetindo os de verdade (testa o quadro composto num PC com 1 monitor)
//   RADEON_TELA_FONTE=janela captura so a janela animada (como era antes) | RADEON_TELA_ANIMADA=0 sem a janela animada
//   RADEON_TELA_QUALIDADE=720p60|1080p60|1080p30
'use strict';

const { app, BrowserWindow, desktopCapturer, screen } = require('electron');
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
    const soJanela = process.env.RADEON_TELA_FONTE === 'janela';
    if (soJanela || process.env.RADEON_TELA_ANIMADA !== '0') {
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
      if (fonte) await espera(800);
    }
    let monitores;
    if (soJanela) {
      if (!fonte) throw new Error('nenhuma janela para capturar');
      monitores = [{ id: fonte.id, nome: fonte.name, largura: 1280, altura: 720, x: 0, y: 0 }];
    } else {
      // igual ao app: fontes 'screen' casadas com os displays e ordenadas da esquerda para a direita
      const telas = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const reais = L.ordenarMonitores(telas, screen.getAllDisplays());
      resultado.monitoresReais = reais;
      const n = Math.max(1, Math.min(6, Number(process.env.RADEON_TELA_MONITORES) || reais.length));
      monitores = Array.from({ length: n }, (_, i) => ({ ...reais[i % reais.length], x: i }));     // repetidos = monitores fingidos
    }
    if (!monitores.length) throw new Error('nenhum monitor para capturar');
    resultado.monitores = monitores;
    resultado.layout = L.layoutComposto(monitores, process.env.RADEON_TELA_QUALIDADE || '720p60');
    log(`capturando ${monitores.length} fonte(s): ${monitores.map((m) => `${m.id} ${m.largura}x${m.altura}`).join(', ')}`
      + ` -> quadro ${resultado.layout.largura}x${resultado.layout.altura}`);

    const cfg = { tela_qualidade: process.env.RADEON_TELA_QUALIDADE || '720p60', tela_rota: 'auto' };
    const avisosChat = [];
    const base = { monitores: async () => monitores, logado: () => true, cfg: () => cfg, setCfg: (k, v) => { cfg[k] = v; }, icone,
      eu: () => 'quem_assiste', avisarChat: (titulo, texto) => avisosChat.push({ titulo, texto }),
      compor: process.env.RADEON_TELA_COMPOR === '1' };
    // RADEON_TELA_ESCOLHA=N: pergunta no Aceitar e escolhe no painel a tela N (0 = todas); so com 2+ monitores
    const escolha = process.env.RADEON_TELA_ESCOLHA;
    if (escolha !== undefined) {
      Object.assign(base, { modoPedidos: () => 'perguntar', perguntar: async () => true });
      const vigia = setInterval(async () => {
        const w = BrowserWindow.getAllWindows().find((x) => /quer ver sua tela/.test(x.getTitle()) && x.isVisible());
        if (!w || vigia.feito) return;
        vigia.feito = true;
        clearInterval(vigia);
        await espera(700);                                   // miniaturas carregando
        try {
          resultado.painelEscolha = await w.webContents.executeJavaScript("[...document.querySelectorAll('.esc-op b')].map((b) => b.textContent)");
          fs.writeFileSync(path.join(saida, 'tela_escolher.png'), (await w.webContents.capturePage()).toPNG());
          resultado.escolhaEm = Date.now();
          await w.webContents.executeJavaScript(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '${Number(escolha) || 0}' }))`);
        } catch (e) { resultado.erroEscolha = e.message; }
      }, 100);
    }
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
      tela = criarTela({ ...base, api: () => apiA, servidor: () => servidor, podeTransmitir: () => true,
        amigos: amigosDe(apiA), log: (...m) => log('[tx]', ...m) });
      telaVer = criarTela({ ...base, api: () => apiB, servidor: () => servidor, podeTransmitir: () => false,
        amigos: amigosDe(apiB), log: (...m) => log('[ver]', ...m) });
      quemVer = `tx_${suf}`;
      resultado.modo = `servidor ${servidor}`;
      await espera(1500);                                  // a bomba de quem transmite ja esta ouvindo
    } else {
      tela = telaVer = criarTela({ ...base, loopback: true, api: () => null, servidor: () => '', podeTransmitir: () => true,
        amigos: async () => [{ usuario: 'teste', nome: 'Teste', tela: true, tela_v: 2 }], log });
      quemVer = 'teste';
      resultado.modo = 'loopback (sinais dentro do processo)';
    }
    const t0 = Date.now();
    await telaVer.assistir(quemVer, { focar: false });          // nao rouba o foco de quem esta digitando no PC
    const esp = [...telaVer.espectadores.values()][0];
    // espera conectar (ate 15 s) e mede por 10 s
    while (Date.now() - t0 < 15000 && !(esp.stats && esp.stats.fps)) await espera(250);
    resultado.conectouEmMs = esp.stats && esp.stats.fps ? Date.now() - t0 : null;
    if (resultado.escolhaEm) resultado.depoisDeEscolherMs = esp.stats && esp.stats.fps ? Date.now() - resultado.escolhaEm : null;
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
    // RADEON_TELA_REINICIO=1: forca um reinicio de ICE e confere que o video continua (mesma conexao, sem tela preta)
    if (process.env.RADEON_TELA_REINICIO === '1') {
      const wv = esp.janela;
      const quadros = () => wv.webContents.executeJavaScript("(document.getElementById('video').getVideoPlaybackQuality() || {}).totalVideoFrames || 0");
      const antes = await quadros();
      const ufragAntes = await tela.transmissor.janela.webContents.executeJavaScript('window.__testeUfrag()');
      resultado.reinicioPeers = await tela.transmissor.janela.webContents.executeJavaScript('window.__testeReiniciarIce()');
      const fpsDurante = [];
      for (let i = 0; i < 24; i++) { await espera(500); fpsDurante.push(esp.stats ? esp.stats.fps : null); }
      const depois = await quadros();
      const st = tela.transmissor.stats || {};
      const ufragDepois = await tela.transmissor.janela.webContents.executeJavaScript('window.__testeUfrag()');
      resultado.reinicio = { ufragAntes, ufragDepois, trocouCredencial: String(ufragAntes) !== String(ufragDepois), quadrosAntes: antes, quadrosDepois: depois, continuou: depois > antes, fpsDurante,
        reinicios: st.reinicios, estado: await wv.webContents.executeJavaScript("document.getElementById('estado').hidden") };
    }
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
      resultado.janelaAssistir = esp.janela.getContentBounds();     // deve estar na proporcao do video (sem preto sobrando)
      resultado.botoesMonitoresVisiveis = await esp.janela.webContents.executeJavaScript("!document.getElementById('mons').hidden");
      resultado.videoFit = await esp.janela.webContents.executeJavaScript("getComputedStyle(document.getElementById('video')).objectFit");
      const img = await esp.janela.webContents.capturePage();
      fs.writeFileSync(path.join(saida, 'tela_teste.png'), img.toPNG());
      if (process.env.RADEON_TELA_PEQUENA) {           // janela encolhida (responsivo)
        const b = esp.janela.getContentBounds();
        esp.janela.setContentBounds({ ...b, width: 600, height: 150 });
        await espera(600);
        resultado.janelaPequena = esp.janela.getContentBounds();
        esp.janela.webContents.sendInputEvent({ type: 'mouseMove', x: 100, y: 60 });
        await espera(300);
        fs.writeFileSync(path.join(saida, 'tela_pequena.png'), (await esp.janela.webContents.capturePage()).toPNG());
      }
      if (monitores.length > 1) {                       // zoom no monitor 2 (tecla "2") e print de novo
        resultado.botoesMonitores = await esp.janela.webContents.executeJavaScript(
          "[...document.querySelectorAll('#mons button')].map((b) => b.textContent)");
        esp.janela.webContents.sendInputEvent({ type: 'keyDown', keyCode: '2' });
        esp.janela.webContents.sendInputEvent({ type: 'char', keyCode: '2' });
        esp.janela.webContents.sendInputEvent({ type: 'keyUp', keyCode: '2' });
        await espera(400);
        await espera(300);
        resultado.janelaMonitor2 = esp.janela.getContentBounds();
        resultado.viewBoxMonitor2 = await esp.janela.webContents.executeJavaScript("document.getElementById('video').style.objectViewBox");
        fs.writeFileSync(path.join(saida, 'tela_teste_monitor2.png'), (await esp.janela.webContents.capturePage()).toPNG());
      }
    }
    // chat: quem assiste escreve -> notificacao para quem transmite -> ele responde pela janelinha -> aparece na lateral
    if (process.env.RADEON_TELA_CHAT !== '0' && esp.janela && !esp.janela.isDestroyed()) {
      const wv = esp.janela.webContents;
      for (let i = 0; i < 20 && !(await wv.executeJavaScript("!document.getElementById('chat-txt').disabled")); i++) await espera(250);
      resultado.chatPronto = await wv.executeJavaScript("!document.getElementById('chat-txt').disabled");
      await wv.executeJavaScript(`(() => { const t = document.getElementById('chat-txt'); t.value = 'oi! que modelo é esse? <b>negrito?</b>';
        document.getElementById('chat-form').requestSubmit(); })()`);
      await espera(1000);
      resultado.chatAvisos = avisosChat.slice();
      tela.abrirChat();
      let wc = null;
      for (let i = 0; i < 20 && !wc; i++) { await espera(250); wc = BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith('Chat ao vivo')); }
      if (wc) {
        await espera(1200);
        resultado.chatDonoViu = await wc.webContents.executeJavaScript("[...document.querySelectorAll('.chat-msg .t')].map((x) => x.textContent)");
        resultado.chatDonoQuem = await wc.webContents.executeJavaScript("document.getElementById('chat-quem').textContent");
        await wc.webContents.executeJavaScript(`(() => { const t = document.getElementById('chat-txt'); t.value = 'é um quimono pro cliente 😄';
          document.getElementById('chat-form').requestSubmit(); })()`);
        await espera(1000);
        fs.writeFileSync(path.join(saida, 'tela_chat_dono.png'), (await wc.webContents.capturePage()).toPNG());
      }
      resultado.chatAssistirViu = await wv.executeJavaScript(
        "[...document.querySelectorAll('.chat-msg')].map((x) => x.querySelector('.q').firstChild.textContent + ': ' + x.querySelector('.t').textContent)");
      resultado.janelaComChat = esp.janela.getContentBounds();
      fs.writeFileSync(path.join(saida, 'tela_chat_assistir.png'), (await wv.capturePage()).toPNG());
      resultado.chatOk = !!(resultado.chatPronto && resultado.chatAvisos.length && (resultado.chatAssistirViu || []).length === 2);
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
