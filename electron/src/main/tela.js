// Tela ao vivo do RADEON (WebRTC, sem Crystal) no processo principal: bomba de sinais (long-poll no servidor),
// janela escondida que transmite a tela inteira (todos os monitores lado a lado; uma conexao por espectador, max. 3)
// e janelas de assistir.
// O video vai direto de PC para PC; o servidor so troca oferta/resposta/candidatos entre amigos. Ver docs/TELA.md.
'use strict';

const { BrowserWindow, ipcMain, desktopCapturer, session, screen } = require('electron');
const path = require('path');
const crypto = require('crypto');
const L = require('./tela_logica');
const somSem = require('./som_sem');

const RAIZ = path.join(__dirname, '..', '..');
const PASTA_TELA = path.join(RAIZ, 'src', 'renderer', 'tela');
const PRELOAD = path.join(__dirname, 'preload_tela.js');
const PARTICAO = 'radeon-tela';
const ESPERA_S = 25;              // long-poll (o maximo que o servidor segura: menos pedidos)
const ICE_CACHE_MS = 5 * 60 * 1000;
const MAX_DADOS = 60 * 1024;
const ESCOLHA_SEG = 30;          // painel "qual tela mostrar?": some sozinho (= sem resposta)
const CAPTURA = ['display-capture', 'media'];      // o Electron pede captura de tela como 'display-capture'

const novaSessao = () => crypto.randomBytes(12).toString('base64url');
const vivo = (w) => w && !w.isDestroyed();
const urlDaPagina = (arq) => require('url').pathToFileURL(path.join(PASTA_TELA, arq)).href;

/** Ping HTTP ate uma URL: 3 amostras, mediana (ms) ou null. */
async function medirPing(url, amostras = 3, timeoutMs = 2500) {
  if (!/^https?:\/\//i.test(String(url || ''))) return null;
  const ts = [];
  for (let i = 0; i < amostras; i++) {
    const t0 = performance.now();
    try {
      const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'RADEON-App/2.0' } });
      await r.arrayBuffer();
      ts.push(performance.now() - t0);
    } catch (_) { /* nao respondeu */ }
  }
  const m = L.mediana(ts);
  return m === null ? null : Math.round(m);
}

// ---------------------------------------------------------------- uma vez por processo: permissoes e IPC
// (cada instancia de criarTela se registra aqui; o teste com servidor usa duas, uma por conta)
const instancias = new Set();
let registrado = false;
function registrar() {
  if (registrado) return;
  registrado = true;
  const ses = session.fromPartition(PARTICAO);
  const algumTx = (wc) => [...instancias].some((i) => i.ehTx(wc));
  ses.setPermissionRequestHandler((wc, perm, cb, det) => {
    // so a janela que transmite captura: tela e o SOM DO PC (loopback 'desktop'). Microfone/camera nunca sao pedidos
    // por ela (transmissor.js so usa chromeMediaSource 'desktop').
    cb(CAPTURA.includes(perm) && algumTx(wc));
  });
  ses.setPermissionCheckHandler((wc, perm) => CAPTURA.includes(perm) && algumTx(wc));
  const dono = (ev) => {
    for (const i of instancias) { const q = i.quem(ev); if (q) return { i, q }; }
    throw new Error('janela desconhecida');
  };
  ipcMain.handle('tela:info', (ev) => { const { i, q } = dono(ev); return i.ipcInfo(q); });
  ipcMain.handle('tela:enviar', (ev, a, b, c) => { const { i, q } = dono(ev); return i.ipcEnviar(q, a, b, c); });
  ipcMain.handle('tela:evento', (ev, nome, dados) => { const { i, q } = dono(ev); return i.ipcEvento(q, nome, dados); });
}

/**
 * @param {object} d dependencias
 *  api() -> Api da sessao | logado() | podeTransmitir() | amigos() -> Promise<[{usuario,nome,tela,tela_v}]>
 *  cfg() -> cfg do motor | setCfg(k, v) | servidor() -> url base | log(...)
 *  avisar(titulo, texto) (pop-up quando alguem comeca a assistir) | icone | loopback (teste: sinais ficam no proprio processo)
 *  monitores (teste: async () => [{id, nome, largura, altura, x, y}] no lugar dos monitores de verdade) | compor (teste: compoe mesmo com 1 monitor)
 */
function criarTela(d) {
  const log = (...m) => { try { d.log(...m); } catch (_) { /* ok */ } };
  const espectadores = new Map();   // webContents.id -> {janela, sessao, para, nome, qualidade, stats}
  const assistindo = new Map();     // sessao -> usuario que eu assisto
  const transmitindo = new Map();   // sessao -> usuario que me assiste
  const tx = { janela: null, pronto: false, fila: [], monitores: null, stats: null, fechar: null, reenum: null };
  const chat = { janela: null, hist: [] };   // chat da live: a janelinha de quem transmite + as ultimas mensagens
  const bomba = { rodando: false, desde: 0, vistos: new Set(), ordem: [], abort: null, erros: 0 };
  let iceCache = null, iceProm = null, parado = false;
  // som do PC sem a voz da call: o Windows captura tudo MENOS o Discord (ou, sem Discord aberto, menos o proprio Vertex,
  // que tem a voz da IA). Sai em PCM pra janela que transmite, que transforma em faixa de audio.
  const somNativo = { cap: null, prom: null };
  const CALLS = ['Discord.exe', 'DiscordCanary.exe', 'DiscordPTB.exe'];
  async function somNativoIniciar() {
    if (somNativo.cap) return { ok: true, sem: somNativo.sem };
    if (somNativo.prom) return somNativo.prom;
    somNativo.prom = (async () => {
      const raiz = somSem.raizDe(CALLS);
      const alvo = raiz ? raiz.pid : process.pid;
      const sem = raiz ? raiz.exe : 'Vertex';
      const cap = await somSem.capturar({
        excluirPid: alvo,
        aoPcm: (b) => { if (vivo(tx.janela) && tx.pronto) tx.janela.webContents.send('tela:pcm', b); },
        aoErro: (e) => { log('tela: som do PC caiu:', e.message); somNativoParar(); },
      });
      somNativo.cap = cap; somNativo.sem = sem;
      log(`tela: som do PC sem ${sem}`);
      return { ok: true, sem };
    })().catch((e) => { log('tela: som do PC sem a call não deu, vai o som inteiro:', e.message); return { ok: false }; })
      .finally(() => { somNativo.prom = null; });
    return somNativo.prom;
  }
  function somNativoParar() { const c = somNativo.cap; somNativo.cap = null; if (c) { try { c.parar(); } catch (_) { /* */ } } }

  const ehTx = (wc) => !!(wc && vivo(tx.janela) && wc.id === tx.janela.webContents.id);
  const ehChat = (wc) => !!(wc && vivo(chat.janela) && wc.id === chat.janela.webContents.id);
  const escolhas = new Map();       // webContents.id -> {janela, de, monitores, fim(v)}  (painel "qual tela mostrar?")
  const telaDe = new Map();         // sessao -> 'todas' | id do monitor que essa pessoa pode ver

  function janelaTela(arq, opts) {
    const w = new BrowserWindow({
      backgroundColor: '#0c0c0e', icon: d.icone, autoHideMenuBar: true, ...opts,
      webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true,
        backgroundThrottling: false, partition: PARTICAO, spellcheck: false },
    });
    w.removeMenu();
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.loadFile(path.join(PASTA_TELA, arq));
    return w;
  }

  // ---------------------------------------------------------------- envio de sinais
  async function enviarSinal(papel, para, sessao, tipo, dados = null) {
    if (d.loopback) {        // teste: entrega direto do outro lado, como se tivesse vindo do servidor
      setImmediate(() => entregar({ id: 0, de: para, sessao, tipo, dados }, papel === 'transmissor' ? 'espectador' : 'transmissor'));
      return true;
    }
    try { await d.api().telaSinal(para, sessao, tipo, dados); return true; } catch (e) {
      log(`tela: sinal ${tipo} para @${para} não foi (${e.message})`);
      return false;
    }
  }

  // ---------------------------------------------------------------- bomba (long-poll)
  const precisaBomba = () => !parado && !d.loopback && d.logado()
    && (espectadores.size > 0 || transmitindo.size > 0 || d.podeTransmitir());
  async function rodarBomba() {
    if (bomba.rodando) return;
    bomba.rodando = true;
    try {
      while (precisaBomba()) {
        bomba.abort = new AbortController();
        let r;
        try {
          r = await d.api().telaSinais(bomba.desde, ESPERA_S, bomba.abort.signal);
          bomba.erros = 0;
        } catch (e) {
          if (parado) break;
          if (e.status === 401 || e.status === 403) { log(`tela: servidor recusou os sinais (${e.status}).`); break; }
          bomba.erros++;
          await new Promise((ok) => setTimeout(ok, Math.min(30000, 1000 * 2 ** Math.min(5, bomba.erros - 1))));
          continue;
        }
        const sinais = Array.isArray(r.sinais) ? r.sinais : [];
        if (Number.isFinite(Number(r.ultimo))) bomba.desde = Number(r.ultimo);
        else if (sinais.length) bomba.desde = Math.max(bomba.desde, ...sinais.map((s) => Number(s.id) || 0));
        for (const bruto of sinais) {
          const s = L.validarSinal(bruto);
          if (!s || bomba.vistos.has(s.id)) continue;            // o servidor nao apaga o que ja foi lido
          bomba.vistos.add(s.id); bomba.ordem.push(s.id);
          if (bomba.ordem.length > 1000) bomba.vistos.delete(bomba.ordem.shift());
          try { entregar(s); } catch (e) { log('tela: erro tratando sinal:', e.message); }
        }
      }
    } finally { bomba.rodando = false; bomba.abort = null; }
  }

  // ---------------------------------------------------------------- roteamento
  function entregar(s, alvoForcado = null) {
    if (process.env.RADEON_TELA_DEBUG) log(`tela: sinal ${s.tipo} ${s.sessao} -> ${alvoForcado || '?'}`);
    const rota = alvoForcado ? { alvo: alvoForcado, novo: s.tipo === 'pedido' && !transmitindo.has(s.sessao) } : L.rotearSinal(s, assistindo, transmitindo);
    if (!rota) return;
    if (rota.alvo === 'espectador') {
      const e = [...espectadores.values()].find((x) => x.sessao === s.sessao);
      if (e && vivo(e.janela)) e.janela.webContents.send('tela:sinal', { sessao: s.sessao, de: s.de, tipo: s.tipo, dados: s.dados });
      return;
    }
    if (s.tipo === 'pedido') { aoPedido(s, rota.novo).catch((e) => log('tela: pedido falhou:', e.message)); return; }
    if (s.tipo === 'fim') transmitindo.delete(s.sessao);
    paraTx({ sessao: s.sessao, de: s.de, tipo: s.tipo, dados: s.dados });
    if (s.tipo === 'fim') talvezFecharTx();
  }

  function paraTx(msg) {
    if (!vivo(tx.janela)) return;
    if (!tx.pronto) { tx.fila.push(msg); return; }
    tx.janela.webContents.send('tela:sinal', msg);
  }

  // ---------------------------------------------------------------- transmitir (tela inteira: todos os monitores)
  /** Monitores para capturar, da esquerda para a direita: [{id ('screen:...'), nome, largura, altura (pixels reais), x, y}]. */
  async function monitoresTela() {
    if (d.monitores) return d.monitores();
    const fontes = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
    return L.ordenarMonitores(fontes, screen.getAllDisplays());
  }
  const assinatura = (ms) => JSON.stringify((ms || []).map((m) => [m.id, m.largura, m.altura, m.x, m.y]));

  /** Monitor entrou/saiu/mudou de tamanho com gente assistindo: a janela que transmite remonta o quadro. */
  async function reenumerar(motivo) {
    tx.reenum = null;
    if (!vivo(tx.janela) || !transmitindo.size) return;
    let novos = [];
    try { novos = await monitoresTela(); } catch (e) { log('tela: não consegui listar os monitores:', e.message); }
    if (!novos.length) { log('tela: nenhum monitor para capturar.'); pararTransmissao('erro'); return; }
    if (assinatura(novos) === assinatura(tx.monitores)) {
      if (motivo === 'captura') { log('tela: a captura da tela acabou.'); pararTransmissao('parou'); }   // acabou sem monitor mudar
      return;
    }
    log(`tela: monitores mudaram (${novos.length}): remontando a transmissão.`);
    tx.monitores = novos;
    if (tx.pronto) tx.janela.webContents.send('tela:monitores', novos);
  }
  const aoMudarMonitores = () => { if (tx.reenum) clearTimeout(tx.reenum); tx.reenum = setTimeout(() => reenumerar('monitores'), 800); };
  const EVENTOS_TELA = ['display-added', 'display-removed', 'display-metrics-changed'];
  try { for (const ev of EVENTOS_TELA) screen.on(ev, aoMudarMonitores); } catch (_) { /* sem screen (teste) */ }

  /**
   * Painel "qual tela mostrar?" (2+ monitores): miniatura de cada monitor + "Todas" + Recusar.
   * Resolve com 'todas' | id do monitor | false (recusou/fechou) | null (sem resposta em ESCOLHA_SEG).
   */
  function escolherTela(de, monitores) {
    return new Promise((ok) => {
      const area = screen.getPrimaryDisplay().workArea;
      const larg = Math.min(area.width - 40, 120 + 236 * (monitores.length + 1));
      const w = janelaTela('escolher.html', { width: larg, height: 330, x: area.x + area.width - larg - 20, y: area.y + area.height - 350,
        resizable: false, minimizable: false, maximizable: false, alwaysOnTop: true, show: false, skipTaskbar: false,
        title: `@${de} quer ver sua tela — Vertex` });
      const id = w.webContents.id;
      let feito = false;
      const fim = (v) => {
        if (feito) return;
        feito = true;
        clearTimeout(t);
        escolhas.delete(id);
        if (vivo(w)) w.destroy();
        ok(v);
      };
      const t = setTimeout(() => fim(null), ESCOLHA_SEG * 1000);
      escolhas.set(id, { janela: w, de, monitores, fim });
      w.once('ready-to-show', () => { if (vivo(w)) { w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); } });
      w.on('closed', () => fim(false));
    });
  }

  const pendentes = new Set();          // sessoes esperando a pessoa aceitar/recusar
  const pendentesDe = new Set();        // quem tem pedido esperando resposta (um por pessoa: nada de enxurrada de pop-ups)
  const recusadoEm = new Map();         // quem foi recusado -> quando (60 s sem poder pedir de novo)
  function cortar(sessao, motivo) {     // tira uma pessoa so (as outras continuam vendo)
    const u = transmitindo.get(sessao);
    if (!u) return;
    transmitindo.delete(sessao);
    paraTx({ sessao, de: u, tipo: 'fim', dados: { motivo } });
    enviarSinal('transmissor', u, sessao, 'fim', { motivo }).catch(() => {});
    talvezFecharTx();
  }
  async function aoPedido(s, novo) {
    let amigo = false;
    try { amigo = (await d.amigos()).some((x) => x.usuario === s.de); } catch (_) { amigo = false; }
    const qualidade = L.nomeQualidade(s.dados && s.dados.qualidade);
    const v = Number(s.dados && s.dados.v) || 0;
    // quem transmite liberou "todas": quem assiste escolhe qual tela ver (pedido.monitor); senao fica a que foi liberada
    const pediu = s.dados && typeof s.dados.monitor === 'string' && s.dados.monitor.length <= 200 ? s.dados.monitor : '';
    const dadosTx = (sessao) => {
      const k = telaDe.get(sessao) || 'todas';
      const ms = tx.monitores || [];
      const escolha = k === 'todas' && pediu && ms.some((m) => m.id === pediu) ? pediu : null;
      return { qualidade, v, monitor: k === 'todas' ? escolha : k, livre: k === 'todas' };
    };
    if (!novo && transmitindo.get(s.sessao) === s.de) {      // pediu de novo (reconectar): reinicia so essa conexao (mesma tela)
      paraTx({ sessao: s.sessao, de: s.de, tipo: 'pedido', dados: dadosTx(s.sessao) });
      return;
    }
    let monitores = null;
    const pode = d.podeTransmitir();
    if (amigo && pode && transmitindo.size < L.MAX_ESPECTADORES) {
      try { monitores = tx.monitores && vivo(tx.janela) ? tx.monitores : await monitoresTela(); } catch (_) { monitores = null; }
    }
    const dec = L.decidirPedido({ amigo, podeTransmitir: pode, temFonte: !!(monitores && monitores.length), espectadores: transmitindo.size });
    if (!dec.ok) {
      log(`tela: pedido de @${s.de} recusado (${dec.motivo}).`);
      if (amigo || d.loopback) enviarSinal('transmissor', s.de, s.sessao, 'recusa', { motivo: dec.motivo });
      return;
    }
    // pedido velho (a pessoa estava offline quando foi mandado): ignora
    if (s.em && Date.now() / 1000 - Number(s.em) > 20) { log(`tela: pedido antigo de @${s.de} ignorado.`); return; }
    // perguntar (padrao): pop-up Aceitar/Recusar; aprovar: entra direto
    if ((d.modoPedidos ? d.modoPedidos() : 'aprovar') !== 'aprovar' && d.perguntar) {
      if (pendentes.has(s.sessao) || pendentesDe.has(s.de)) return;      // o mesmo pedido (ou outro da mesma pessoa) esperando
      if (Date.now() - (recusadoEm.get(s.de) || 0) < 60000) {
        enviarSinal('transmissor', s.de, s.sessao, 'recusa', { motivo: 'negou' });
        return;
      }
      pendentes.add(s.sessao); pendentesDe.add(s.de);
      // enquanto a pessoa decide, ja prepara a janela que transmite e as rotas: aceitou, a tela aparece logo
      // (nada sai do PC antes do Aceitar: a imagem so e enviada quando o pedido chega na janela)
      iceInfo().catch(() => {});
      garantirTx(monitores);
      paraTx({ sessao: '', de: '', tipo: 'preaquecer', dados: null });     // captura aberta (local) enquanto decide
      let sim = false;
      try {
        if (monitores.length > 1) {          // 2+ monitores: painel com a miniatura de cada um (so a escolhida aparece)
          const r = await escolherTela(s.de, monitores);
          sim = r === null ? null : r !== false;
          if (sim) telaDe.set(s.sessao, r);
        } else sim = await d.perguntar(s.de);
      } catch (_) { sim = false; } finally { pendentes.delete(s.sessao); pendentesDe.delete(s.de); }
      if (sim !== true) {
        recusadoEm.set(s.de, Date.now());
        if (recusadoEm.size > 200) recusadoEm.clear();
        log(`tela: pedido de @${s.de} ${sim === null ? 'sem resposta' : 'recusado por você'}.`);
        enviarSinal('transmissor', s.de, s.sessao, 'recusa', { motivo: sim === null ? 'sem_resposta' : 'negou' });
        talvezFecharTx();
        return;
      }
      if (transmitindo.size >= L.MAX_ESPECTADORES) { enviarSinal('transmissor', s.de, s.sessao, 'recusa', { motivo: 'cheio' }); talvezFecharTx(); return; }
    }
    for (const [sessao, u] of [...transmitindo]) if (u === s.de && sessao !== s.sessao) cortar(sessao, 'outra_sessao');   // uma por pessoa
    transmitindo.set(s.sessao, s.de);
    garantirTx(monitores);
    const k = telaDe.get(s.sessao) || 'todas';
    const iTela = monitores.findIndex((m) => m.id === k);
    const oque = k !== 'todas' && iTela >= 0 ? `só a tela ${iTela + 1}` : monitores.length > 1 ? `os ${monitores.length} monitores` : 'a tela inteira';
    log(`tela: @${s.de} começou a assistir (${qualidade}, ${oque}).`);
    if (d.avisar) d.avisar(`@${s.de} está vendo sua tela`, `Aparece ${oque}. Clique em ● AO VIVO no topo do Vertex para abrir o chat ou parar.`);
    paraTx({ sessao: s.sessao, de: s.de, tipo: 'pedido', dados: dadosTx(s.sessao) });
  }

  function garantirTx(monitores) {
    if (tx.fechar) { clearTimeout(tx.fechar); tx.fechar = null; }
    if (vivo(tx.janela)) return;
    tx.monitores = monitores; tx.pronto = false; tx.fila = []; tx.stats = null;
    tx.janela = janelaTela('transmissor.html', { show: false, width: 360, height: 220, title: 'Vertex - transmissão', skipTaskbar: true });
    tx.janela.on('closed', () => {
      somNativoParar();
      tx.janela = null; tx.pronto = false; tx.fila = [];
      chat.hist = [];
      if (vivo(chat.janela)) chat.janela.webContents.send('tela:chat', { acao: 'fim' });
      // a janela morreu com gente assistindo: avisa todo mundo
      for (const [sessao, u] of [...transmitindo]) { transmitindo.delete(sessao); enviarSinal('transmissor', u, sessao, 'fim', { motivo: 'parou' }); }
    });
  }

  function talvezFecharTx() {
    if (transmitindo.size || !vivo(tx.janela) || tx.fechar) return;
    tx.fechar = setTimeout(() => { tx.fechar = null; if (!transmitindo.size && vivo(tx.janela)) tx.janela.destroy(); }, 3000);
  }

  /** Para de transmitir para todos (desligou, captura acabou, saiu da conta, fechou o app). */
  async function pararTransmissao(motivo = 'parou') {
    const lista = [...transmitindo];
    transmitindo.clear();
    if (lista.length) log(`tela: transmissão encerrada (${motivo}).`);
    const envios = lista.map(([sessao, u]) => enviarSinal('transmissor', u, sessao, 'fim', { motivo }));
    if (vivo(tx.janela)) tx.janela.destroy();
    await Promise.all(envios);
  }

  // ---------------------------------------------------------------- assistir
  async function iceInfo(forcar = false) {
    if (d.loopback) return { iceServers: [], rotas: [], servidorPing: null, escolhida: null };
    if (!forcar && iceCache && Date.now() - iceCache.em < ICE_CACHE_MS) return iceCache;
    if (iceProm) return iceProm;
    iceProm = (async () => {
      const ice = await d.api().telaIce();
      const rotasSrv = Array.isArray(ice.rotas) ? ice.rotas.filter((r) => r && r.id) : [];
      const [servidorPing, ...pings] = await Promise.all([medirPing(`${d.servidor()}/api/v1/tela/ping`),
        ...rotasSrv.map((r) => medirPing(r.ping_url))]);
      const rotas = rotasSrv.map((r, i) => ({ ...r, ping: pings[i] }));
      const escolhida = L.escolherRota(rotas, d.cfg().tela_rota || 'auto');
      iceCache = { em: Date.now(), ice, rotas, servidorPing, escolhida, iceServers: L.montarIce(ice, escolhida) };
      return iceCache;
    })().finally(() => { iceProm = null; });
    return iceProm;
  }

  async function assistir(usuario, { focar = true } = {}) {
    usuario = String(usuario || '').replace(/^@/, '').trim();
    if (!d.logado() && !d.loopback) throw new Error('Entre na conta para assistir.');
    const amigo = (await d.amigos()).find((x) => x.usuario === usuario);
    if (!amigo) throw new Error('Só dá pra assistir amigos.');
    if (!d.loopback && !(amigo.tela && Number(amigo.tela_v) >= 2)) throw new Error('Esse amigo não está transmitindo pelo Vertex agora.');
    const ja = [...espectadores.values()].find((x) => x.para === usuario);
    if (ja && vivo(ja.janela)) { ja.janela.show(); ja.janela.focus(); return true; }
    const sessao = novaSessao();
    const nome = amigo.nome || usuario;
    // sem a barra preta do Windows: minimizar/maximizar/fechar ficam dentro da barra da propria tela (uma barra so)
    const w = janelaTela('assistir.html', { width: 1280, height: 780, minWidth: 480, minHeight: 160, show: false, focusable: focar,
      title: `Tela de ${nome} — Vertex`, titleBarStyle: 'hidden', backgroundColor: '#000000',
      titleBarOverlay: { color: '#00000000', symbolColor: '#dcdcdc', height: 40 } });
    const e = { janela: w, sessao, para: usuario, nome, qualidade: L.nomeQualidade(d.cfg().tela_qualidade), stats: null, fim: false, trocas: 0 };
    const id = w.webContents.id;
    espectadores.set(id, e);
    assistindo.set(sessao, usuario);
    w.once('ready-to-show', () => (focar ? w.show() : w.showInactive()));
    w.on('closed', () => {
      espectadores.delete(id);
      assistindo.delete(sessao);
      if (!e.fim && !parado) enviarSinal('espectador', usuario, sessao, 'fim', { motivo: 'fechou' });
    });
    iceInfo().catch(() => {});              // ja comeca a medir o ping enquanto a janela abre
    rodarBomba();
    return true;
  }

  // ---------------------------------------------------------------- IPC das paginas da tela
  function quem(ev) {
    const wc = ev.sender;
    const url = ev.senderFrame ? ev.senderFrame.url : '';
    if (ehTx(wc) && url === urlDaPagina('transmissor.html')) return { papel: 'transmissor' };
    if (ehChat(wc) && url === urlDaPagina('chat.html')) return { papel: 'chat' };
    const esc = escolhas.get(wc.id);
    if (esc && url === urlDaPagina('escolher.html')) return { papel: 'escolha', esc };
    const e = espectadores.get(wc.id);
    if (e && url === urlDaPagina('assistir.html')) return { papel: 'espectador', e };
    return null;
  }
  const dadosOk = (x) => x === null || x === undefined || (typeof x === 'object' && !Array.isArray(x) && JSON.stringify(x).length <= MAX_DADOS);

  async function ipcInfo(q) {
    if (q.papel === 'escolha') {
      // miniaturas de cada monitor (so aparecem aqui, no PC de quem transmite)
      let fotos = new Map();
      try {
        const fs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 384, height: 216 }, fetchWindowIcons: false });
        fotos = new Map(fs.map((f) => [f.id, f.thumbnail && !f.thumbnail.isEmpty() ? f.thumbnail.toDataURL() : '']));
      } catch (_) { /* sem miniatura */ }
      return { papel: 'escolha', de: q.esc.de, seg: ESCOLHA_SEG, monitores: q.esc.monitores.map((m, i) => ({ id: m.id, nome: m.nome || `Tela ${i + 1}`,
        largura: m.largura, altura: m.altura, foto: fotos.get(m.id) || '' })) };
    }
    let ice = { iceServers: [] };
    try { ice = await iceInfo(); } catch (err) { log('tela: sem lista de servidores ICE:', err.message); ice = { iceServers: L.montarIce({ ice_servers: [{ urls: ['stun:stun.l.google.com:19302'] }] }) }; }
    if (q.papel === 'chat') return { papel: 'chat', hist: chat.hist, espectadores: [...new Set(transmitindo.values())], aoVivo: vivo(tx.janela) };
    if (q.papel === 'transmissor') {
      return { papel: 'transmissor', iceServers: ice.iceServers, monitores: tx.monitores || [], compor: !!d.compor,
        teto: L.nomeQualidade(d.cfg().tela_qualidade), som: d.cfg().tela_som !== false };
    }
    const r = ice.escolhida;
    return { papel: 'espectador', para: q.e.para, nome: q.e.nome, qualidade: q.e.qualidade, iceServers: ice.iceServers,
      eu: d.eu ? String(d.eu() || '') : '', chatAberto: d.cfg().tela_chat !== false,
      preencher: d.cfg().tela_preencher !== false,
      qualidades: Object.keys(L.QUALIDADES), rotaNome: r ? (r.nome || r.id) : '' };
  }

  async function ipcEnviar(q, a, b, c) {
    if (q.papel === 'chat') {                     // a janelinha de chat de quem transmite manda a mensagem para a live
      const texto = L.limparChat(a);
      if (!texto || !vivo(tx.janela) || !tx.pronto) return false;
      tx.janela.webContents.send('tela:chat', { acao: 'enviar', texto });
      return true;
    }
    if (q.papel === 'transmissor') {
      const [sessao, tipo, dados] = [String(a || ''), b, c];
      const u = transmitindo.get(sessao);
      if (!u || !L.DE_TRANSMISSOR.includes(tipo) || !dadosOk(dados)) throw new Error('sinal inválido');
      if (tipo === 'fim' || tipo === 'recusa') { transmitindo.delete(sessao); talvezFecharTx(); }
      return enviarSinal('transmissor', u, sessao, tipo, dados || null);
    }
    const [tipo, dados] = [a, b];
    if (process.env.RADEON_TELA_DEBUG) log(`tela: espectador enviou ${tipo} ${JSON.stringify(dados).slice(0, 80)}`);
    if (![...L.DE_ESPECTADOR].includes(tipo) || !dadosOk(dados)) throw new Error('sinal inválido');
    if (tipo === 'pedido') { q.e.fim = false; rodarBomba(); }
    if (tipo === 'fim') q.e.fim = true;
    if ((tipo === 'pedido' || tipo === 'qualidade') && dados) q.e.qualidade = L.nomeQualidade(dados.qualidade);
    if (tipo === 'qualidade') q.e.trocas++;
    return enviarSinal('espectador', q.e.para, q.e.sessao, tipo, dados || null);
  }

  async function ipcEvento(q, nome, dados) {
    if (q.papel === 'escolha') {
      const m = dados && dados.monitor;
      if (nome === 'escolha' && (m === 'todas' || q.esc.monitores.some((x) => x.id === m))) q.esc.fim(m);
      else if (nome === 'recusar') q.esc.fim(false);
      return true;
    }
    if (q.papel === 'chat') {
      if (nome === 'parar') pararTransmissao('parou');
      return true;
    }
    if (q.papel === 'transmissor') {
      if (nome === 'pronto') {
        tx.pronto = true;
        for (const m of tx.fila.splice(0)) tx.janela.webContents.send('tela:sinal', m);
      } else if (nome === 'capturaAcabou') {
        // um monitor saiu (ou o Windows cortou a captura): confere a lista; mudou -> remonta, senao para
        if (tx.reenum) clearTimeout(tx.reenum);
        tx.reenum = setTimeout(() => reenumerar('captura'), 300);
      } else if (nome === 'erroCaptura') {
        log('tela: não consegui capturar a tela:', String((dados && dados.msg) || '').slice(0, 300));
        pararTransmissao('erro');
      } else if (nome === 'peerFechou' && dados && transmitindo.has(String(dados.sessao))) {
        const sessao = String(dados.sessao), u = transmitindo.get(sessao);
        transmitindo.delete(sessao);
        enviarSinal('transmissor', u, sessao, 'fim', { motivo: 'conexao' });
        talvezFecharTx();
      } else if (nome === 'stats') tx.stats = dados;
      else if (nome === 'chat' && dados) aoChat(dados);
      else if (nome === 'somIniciar') return somNativoIniciar();
      else if (nome === 'somParar') somNativoParar();
      return true;
    }
    const w = q.e.janela;
    if (nome === 'telaCheia') w.setFullScreen(!w.isFullScreen());
    else if (nome === 'sairTelaCheia') w.setFullScreen(false);
    else if (nome === 'stats') q.e.stats = dados;
    else if (nome === 'preencher') d.setCfg('tela_preencher', !!(dados && dados.on));
    else if (nome === 'chatAberto') d.setCfg('tela_chat', !!(dados && dados.on));
    else if (nome === 'chatAviso' && dados && d.avisarChat) {
      // quem transmite falou no chat e a janela de assistir esta sem foco: notificacao (clique traz a janela)
      const texto = L.limparChat(dados.texto).slice(0, 200);
      if (texto && !w.isFocused()) d.avisarChat(`💬 ${q.e.nome} (ao vivo)`, texto, () => { if (vivo(w)) { w.show(); w.focus(); } }, q.e.nome, q.e.para);
    }          // Preencher (sem borda) x Ajustar
    else if (nome === 'proporcao' && dados) {
      // chegou o video (ou trocou o zoom/monitores): a janela fica na proporcao dele, sem sobrar preto
      const r = L.proporcaoVisivel(dados.largura, dados.altura, dados.monitor && L.validarLayout([dados.monitor])[0]);
      const extra = Math.max(0, Math.min(600, Math.round(Number(dados.extra) || 0)));   // lateral do chat (fora do video)
      if (!r || (r === q.e.proporcao && extra === q.e.extra)) return true;
      const mudouVideo = r !== q.e.proporcao;
      q.e.proporcao = r; q.e.extra = extra;
      const atual = w.getContentBounds();                           // antes do setAspectRatio (ele ja mexe no tamanho)
      w.setAspectRatio(r, { width: extra, height: 0 });               // redimensionar na mao continua na proporcao
      // minimo: o video nunca fica menor que 420 px de largura nem 150 de altura (duas telas = bem largo e baixo)
      const minV = Math.max(360, Math.round(150 * r));
      w.setMinimumSize(minV + extra, Math.min(400, Math.max(150, Math.round(minV / r))));
      if (!w.isFullScreen() && !w.isMaximized() && !mudouVideo) {
        // so a lateral do chat mudou de largura (janela estreita): o video fica do mesmo tamanho, nada de pular
        const videoW = Math.max(1, atual.width - (q.e.extraAntes || 0));
        w.setContentBounds({ ...atual, width: videoW + extra, height: Math.round(videoW / r) });
      } else if (!w.isFullScreen() && !w.isMaximized()) {
        // a proporcao vale para a area do video (sem a barra do Windows e sem a lateral do chat)
        const area = screen.getDisplayMatching(w.getBounds()).workArea;
        const b = L.tamanhoJanela(r, { ...atual, width: atual.width - (q.e.extraAntes || 0) },
          { ...area, width: area.width - extra });
        w.setContentBounds({ ...b, width: b.width + extra });
      }
      q.e.extraAntes = extra;
    }
    return true;
  }
  // ---------------------------------------------------------------- chat da live (lado de quem transmite)
  function aoChat(m) {
    const msg = { de: String(m.de || '').slice(0, 40), dono: !!m.dono, texto: L.limparChat(m.texto), em: Number(m.em) || Date.now() };
    if (!msg.texto) return;
    chat.hist.push(msg);
    if (chat.hist.length > L.CHAT_HIST) chat.hist.shift();
    if (vivo(chat.janela)) chat.janela.webContents.send('tela:chat', { acao: 'msg', msg });
    // mensagem de quem esta vendo: notificacao (clique abre o chat para responder)
    if (!msg.dono && d.avisarChat && !(vivo(chat.janela) && chat.janela.isFocused())) {
      d.avisarChat(`💬 @${msg.de} na sua tela ao vivo`, msg.texto.slice(0, 200), () => abrirChat(), `@${msg.de}`, msg.de);
    }
  }
  /** Botao "Chat": abre se esta fechado/minimizado; minimiza se ja esta aberto na tela. */
  function alternarChat() {
    if (vivo(chat.janela) && chat.janela.isVisible() && !chat.janela.isMinimized()) { chat.janela.minimize(); return false; }
    if (vivo(chat.janela) && chat.janela.isMinimized()) chat.janela.restore();
    return abrirChat();
  }
  const chatAberto = () => !!(vivo(chat.janela) && chat.janela.isVisible() && !chat.janela.isMinimized());
  /** Janelinha de chat de quem transmite (responder quem esta vendo). */
  function abrirChat() {
    if (vivo(chat.janela)) { chat.janela.show(); chat.janela.focus(); return true; }
    const area = screen.getPrimaryDisplay().workArea;
    chat.janela = janelaTela('chat.html', { width: 340, height: 520, minWidth: 280, minHeight: 320, show: false,
      x: area.x + area.width - 360, y: area.y + area.height - 540, alwaysOnTop: true, title: 'Chat ao vivo — Vertex' });
    chat.janela.once('ready-to-show', () => { if (vivo(chat.janela)) chat.janela.show(); });
    chat.janela.on('closed', () => { chat.janela = null; });
    return true;
  }

  const inst = { ehTx, quem, ipcInfo, ipcEnviar, ipcEvento };
  instancias.add(inst);
  registrar();

  // ---------------------------------------------------------------- loop (1 s)
  let infoTeto = null;
  let infoSom;
  let conferidoAmigos = 0;
  function tick() {
    if (parado) return;
    if (d.loopback) return;
    if (!d.logado()) {
      if (transmitindo.size || vivo(tx.janela)) pararTransmissao('saiu');
      for (const e of [...espectadores.values()]) if (vivo(e.janela)) { e.fim = true; e.janela.destroy(); }
      return;
    }
    if ((transmitindo.size || vivo(tx.janela)) && !d.podeTransmitir()) pararTransmissao('desligou');
    // mudou a qualidade nos ajustes com gente assistindo: a janela que transmite reajusta
    const teto = L.nomeQualidade(d.cfg().tela_qualidade);
    if (teto !== infoTeto) { infoTeto = teto; if (vivo(tx.janela) && tx.pronto) tx.janela.webContents.send('tela:teto', teto); }
    const som = d.cfg().tela_som !== false;
    if (som !== infoSom) { const antes = infoSom; infoSom = som; if (antes !== undefined && vivo(tx.janela) && tx.pronto) tx.janela.webContents.send('tela:som', som); }
    for (const k of [...telaDe.keys()]) if (!transmitindo.has(k) && !pendentes.has(k)) telaDe.delete(k);
    // desfez a amizade (ou bloqueou) no meio da transmissao: a pessoa para de ver (confere a cada 20 s)
    if (transmitindo.size && Date.now() - conferidoAmigos > 20000) {
      conferidoAmigos = Date.now();
      d.amigos().then((lista) => {
        const ok = new Set((lista || []).map((x) => x.usuario));
        for (const [sessao, u] of [...transmitindo]) if (!ok.has(u)) { log(`tela: @${u} não é mais amigo; parou de ver.`); cortar(sessao, 'nao_amigo'); }
      }).catch(() => {});
    }
    if (precisaBomba() && !bomba.rodando) rodarBomba();
    // rotas/ICE sempre quentes: assistir ou aceitar nao espera medir ping (3 amostras por rota)
    if (!iceProm && (!iceCache || Date.now() - iceCache.em > ICE_CACHE_MS - 30000)) iceInfo(true).catch(() => {});
  }
  const loop = setInterval(tick, 1000);

  async function parar() {
    if (parado) return;
    const fins = [...espectadores.values()].filter((e) => !e.fim).map((e) => { e.fim = true; return enviarSinal('espectador', e.para, e.sessao, 'fim', { motivo: 'fechou' }); });
    await Promise.all([pararTransmissao('fechou'), ...fins]);
    parado = true;
    somNativoParar();
    clearInterval(loop);
    if (tx.reenum) clearTimeout(tx.reenum);
    try { for (const ev of EVENTOS_TELA) screen.removeListener(ev, aoMudarMonitores); } catch (_) { /* ok */ }
    if (bomba.abort) bomba.abort.abort();
    for (const e of [...espectadores.values()]) if (vivo(e.janela)) e.janela.destroy();
    instancias.delete(inst);
  }

  // ---------------------------------------------------------------- acoes da interface
  const acoes = {
    assistirTela: (u) => assistir(u),
    telaRotas: async (forcar) => {
      const i = await iceInfo(!!forcar);
      return { rotas: i.rotas.map((r) => ({ id: r.id, nome: r.nome || r.id, ping: r.ping })), servidorPing: i.servidorPing,
        escolhida: i.escolhida ? i.escolhida.id : '', preferida: d.cfg().tela_rota || 'auto' };
    },
    telaCfg: (k, v) => {
      if (k === 'tela_qualidade') { if (!L.QUALIDADES[v]) throw new Error('qualidade desconhecida'); }
      else if (k === 'tela_rota') { v = String(v || 'auto'); if (v !== 'auto' && !/^[A-Za-z0-9_-]{1,40}$/.test(v)) throw new Error('rota inválida'); }
      else throw new Error('ajuste desconhecido');
      d.setCfg(k, v);
      if (k === 'tela_rota' && iceCache) iceCache = { ...iceCache, escolhida: L.escolherRota(iceCache.rotas, v), iceServers: L.montarIce(iceCache.ice, L.escolherRota(iceCache.rotas, v)) };
      return d.cfg();
    },
    telaEstado: () => ({ espectadores: [...transmitindo.values()], assistindo: [...assistindo.values()] }),
  };

  return {
    acoes, assistir, parar, pararTransmissao, tick, iceInfo, abrirChat, alternarChat, chatAberto,
    /** Quem esta me assistindo agora (para o botao do topo e a bandeja). */
    espectadoresAgora: () => [...transmitindo.values()],
    /** Telas que estao saindo agora (as escolhidas por quem assiste; "todas" = todos os monitores), para a previa. */
    telasSaindo: () => {
      const ms = tx.monitores || [];
      if (!transmitindo.size || !ms.length) return [];
      const ks = new Set([...transmitindo.keys()].map((s) => telaDe.get(s) || 'todas'));
      return ms.map((m, i) => ({ id: m.id, nome: m.nome || `Tela ${i + 1}` })).filter((m) => ks.has('todas') || ks.has(m.id));
    },
    get espectadores() { return espectadores; },
    get transmissor() { return tx; },
    get transmitindo() { return transmitindo; },
  };
}

module.exports = { criarTela, medirPing };
