// Painel escondido de DMs do Discord: enquanto voce trabalha (timer contando), mostra um cartaozinho no lado da
// tela oposto ao overlay quando alguem te manda DM. So leitura (quem mandou + previa), sem responder.
// A fonte sao os toasts que o proprio Discord manda pro Windows (ver dms_logica.js): sem token, sem login.
'use strict';

const { screen } = require('electron');
const L = require('./dms_logica');

const LARG = 352;                 // cartao 324 + margem da sombra
const LER_A_CADA_MS = 2000;
const RECENTE_MS = 60000;         // ao entrar em foco: so as DMs do ultimo minuto (nada de fila velha)
const MAX_AO_ENTRAR = 3;
const MAX_POR_VEZ = 4;

/**
 * @param {{motor, janelinha: Function, mudarBounds: Function, overlay: () => any, log: (m) => void}} ctx
 */
function criarDms(ctx) {
  const { motor } = ctx;
  const teste = !!process.env.RADEON_DM_FOCO;      // teste: finge que esta em foco
  const leitor = L.criarLeitor({ log: ctx.log });
  let w = null, alt = 0;
  let ligado = false, emFoco = false, ultimo = null, proxLeitura = 0, falhas = 0;

  // ---------------- janela (so e criada quando precisa: com o ajuste desligado nao existe)
  function janela() {
    if (w && !w.isDestroyed()) return w;
    w = ctx.janelinha('dms.html', { width: LARG, height: 10, x: 0, y: 0, title: 'Vertex - DMs' });
    w.setIgnoreMouseEvents(true, { forward: true });   // o clique passa direto pro Blender (so o cartao do Vertex recebe)
    w.on('closed', () => { w = null; alt = 0; });
    return w;
  }
  function enviar(canal, dados) {
    const j = janela();
    if (j.webContents.isLoading()) j.webContents.once('did-finish-load', () => { if (!j.isDestroyed()) j.webContents.send(canal, dados); });
    else j.webContents.send(canal, dados);
  }
  /** Monitor do overlay (ou o principal) e onde o overlay esta. */
  function tela() {
    const ov = ctx.overlay();
    const temOv = ov && !ov.isDestroyed();
    const d = temOv ? screen.getDisplayMatching(ov.getBounds()) : screen.getPrimaryDisplay();
    return { area: d.workArea, ov: temOv ? ov.getBounds() : null };
  }
  function lugar(h) {
    const { area, ov } = tela();
    return L.posicaoCartoes(L.ajustesDm(motor.cfg).posicao, area, ov, LARG, h);
  }
  function tamanho(h) {
    h = Math.ceil(Number(h) || 0);
    if (!w || w.isDestroyed()) return;
    if (h <= 0) { alt = 0; w.hide(); return; }
    alt = h;
    const p = lugar(h);
    const { area } = tela();
    ctx.mudarBounds(w, { x: p.x, y: p.y, width: LARG, height: Math.min(h, area.height - 16) });
    if (!w.isVisible()) { w.showInactive(); w.setAlwaysOnTop(true); }
  }

  function mostrar(dms, ehTeste = false) {
    const a = L.ajustesDm(motor.cfg);
    const p = lugar(alt || 96);
    if (teste) console.log('[dms] mostrou:', dms.map((d) => d.nome).join(' | '));
    enviar('dm', { itens: dms.map((d) => ({ id: d.id, nome: d.nome, texto: d.texto, origem: d.origem || 'discord', rotulo: d.rotulo || '',
      foto: d.foto || '', usuario: d.usuario || '' })), lado: p.lado, vert: p.vert,
      anim: a.animacao, seg: a.duracao, teste: ehTeste });
  }
  const limpar = () => { if (w && !w.isDestroyed()) w.webContents.send('dmLimpar', null); };

  function erro(e) {
    falhas++;
    if (falhas === 1 || falhas % 300 === 0) ctx.log(`DMs do Discord: ${e.message}`);
  }
  function marcarInicio() {
    try { ultimo = leitor.ultimoId(); falhas = 0; } catch (e) { ultimo = null; erro(e); }
  }
  function ler(comecou) {
    if (ultimo == null) { marcarInicio(); return; }
    try {
      const r = leitor.novas(ultimo);
      ultimo = r.maxId;
      falhas = 0;
      let dms = r.dms;
      if (comecou) { const desde = Date.now() - RECENTE_MS; dms = dms.filter((d) => d.chegada >= desde).slice(-MAX_AO_ENTRAR); }
      else dms = dms.slice(-MAX_POR_VEZ);
      if (dms.length) mostrar(dms);
    } catch (e) { erro(e); }
  }

  /** Chamado a cada 1 s pelo loop do main.js com o estado do motor. */
  function tick(st) {
    const a = L.ajustesDm(motor.cfg);
    if (!a.ativo) {
      if (ligado) { ligado = false; emFoco = false; ultimo = null; limpar(); }
      return;
    }
    if (!ligado) { ligado = true; marcarInicio(); }        // ligou agora: comeca do mais novo (sem historico)
    const foco = teste || (!!st && st.estado === 'ativo');
    if (!foco) {
      if (emFoco) { emFoco = false; limpar(); }             // saiu do foco: some tudo e para de ler
      return;
    }
    const comecou = !emFoco;
    emFoco = true;
    if (!comecou && Date.now() < proxLeitura) return;
    proxLeitura = Date.now() + LER_A_CADA_MS;
    ler(comecou);
  }

  function testar() {
    mostrar([{ id: 0, nome: 'Mika', texto: 'ei, consegue me mandar o preview do dragão hoje? 🐉 o cliente perguntou de novo' }], true);
    return true;
  }

  function info() {
    const a = L.ajustesDm(motor.cfg);
    if (!a.ativo) return { txt: 'desligado · nada é lido enquanto estiver desligado', cor: '' };
    const s = leitor.status();
    if (s.estado === 'ok') {
      return { txt: `Discord encontrado nas notificações do Windows · ${emFoco ? 'em foco: DMs aparecem agora' : 'as DMs só aparecem enquanto o timer conta'}${leitor.modoCopia ? ' · lendo por cópia' : ''}`, cor: 'verde' };
    }
    if (s.estado === 'sem_discord') {
      return { txt: 'Não achei o Discord nas notificações: ative as notificações do Discord no Windows (Configurações › Sistema › Notificações) e no Discord (Notificações › Ativar notificações na área de trabalho).', cor: 'laranja' };
    }
    if (s.estado === 'sem_db') return { txt: 'Não achei o banco de notificações do Windows: ative as notificações do Discord no Windows.', cor: 'laranja' };
    return { txt: `Não consegui ler as notificações do Windows: ${s.erro}`, cor: 'acc' };
  }

  /** Mensagem do RADEON (chat da tela ao vivo) no mesmo cartao das DMs, com a etiqueta RADEON. Vale mesmo com as DMs desligadas. */
  let idRadeon = 0;
  const cliqueRadeon = new Map();          // id do cartao -> usuario (clique abre o perfil)
  function avisarRadeon(nome, texto, rotulo = 'CHAT AO VIVO', { usuario = '', foto = '' } = {}) {
    janela();
    const id = `rd${++idRadeon}`;
    if (usuario) {
      cliqueRadeon.set(id, String(usuario));
      if (cliqueRadeon.size > 30) cliqueRadeon.delete(cliqueRadeon.keys().next().value);
    }
    mostrar([{ id, nome: String(nome || '?').slice(0, 40), texto: String(texto || '').slice(0, 300), origem: 'radeon', rotulo,
      usuario: String(usuario || '').slice(0, 40), foto: String(foto || '') }]);
    return true;
  }
  /** Mouse em cima de um cartao do RADEON: a janela passa a receber o clique (fora dele, o clique atravessa). */
  function mouse(dentro) {
    if (w && !w.isDestroyed()) w.setIgnoreMouseEvents(!dentro, { forward: true });
    return true;
  }
  function abrir(id) {
    const u = cliqueRadeon.get(String(id));
    if (u && ctx.abrirPerfil) ctx.abrirPerfil(u);
    return true;
  }

  function fechar() { if (w && !w.isDestroyed()) w.destroy(); }

  return {
    tick, testar, info, fechar, avisarRadeon,
    acoes: { dmTamanho: tamanho, dmTestar: testar, dmInfo: info,
      dmTestarRadeon: (u, foto) => avisarRadeon(u ? `@${u}` : '@ryu', 'que modelo é esse? ficou muito bom o quimono 🔥', 'CHAT AO VIVO',
        { usuario: u || '', foto: foto || '' }), dmMouse: mouse, dmAbrir: abrir },
    get janela() { return w; },
  };
}

module.exports = { criarDms };
