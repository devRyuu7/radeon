// Conta, ranking e amigos no processo principal: login, envio das estatisticas, presenca e acoes da interface.
'use strict';

const core = require('./core');
const { Api, Conta, descreverAtividade } = require('./conta');

/** Abre a pagina /humano do servidor (Cloudflare Turnstile) e devolve o token quando a pessoa passa. */
// foto/capa vindas da tela: so bytes de imagem e ate o tamanho que o servidor aceita (nada de buffer gigante na memoria)
function imagemOk(dados, tipo, mb) {
  if (!(dados instanceof Uint8Array || Array.isArray(dados))) throw new Error('Imagem inválida.');
  if (dados.length > mb * 1024 * 1024) throw new Error(`Imagem grande demais (máximo ${mb} MB).`);
  if (!/^image\/(png|gif|jpeg|webp)$/.test(String(tipo || ''))) throw new Error('Imagem inválida.');
  return Buffer.from(dados);
}

function provarQueEGente(servidor) {
  const { BrowserWindow } = require('electron');
  return new Promise((ok, falhou) => {
    const w = new BrowserWindow({ width: 420, height: 320, resizable: false, minimizable: false, autoHideMenuBar: true,
      title: 'Vertex', backgroundColor: '#0b0b0d', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    let feito = false;
    const ver = (url) => {
      const m = /\/humano\/ok#(.+)$/.exec(String(url || ''));
      if (!m || feito) return;
      feito = true; ok(decodeURIComponent(m[1])); w.close();
    };
    w.webContents.on('did-navigate', (_e, url) => ver(url));
    w.webContents.on('did-navigate-in-page', (_e, url) => ver(url));
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // fica no servidor: nada de ser levada pra outro site (ou file://) por redirecionamento
    const origem = new URL(String(servidor)).origin;
    w.webContents.on('will-navigate', (e, u) => { try { if (new URL(u).origin !== origem) e.preventDefault(); } catch (_) { e.preventDefault(); } });
    w.webContents.on('will-redirect', (e, u) => { try { if (new URL(u).origin !== origem) e.preventDefault(); } catch (_) { e.preventDefault(); } });
    w.on('closed', () => { if (!feito) falhou(new Error('Verificação cancelada. Tente criar a conta de novo.')); });
    w.loadURL(`${String(servidor).replace(/\/+$/, '')}/humano`);
  });
}
const ADMIN_USUARIO = (process.env.RADEON_ADMIN_USUARIO || 'yRyuu3D').trim().toLowerCase();

const STATS_MS = 5 * 60 * 1000;
const PRESENCA_MS = 30 * 1000;     // presenca + lista de amigos (economiza trafego do servidor; era 10 s)
const ENTRADA_MS = 20 * 1000;
const AUSENTE_APOS = 5 * 60;

function criarSocial({ motor, pasta, enviar, notificar, ocio, janelaEmFoco, abrirLink, popup, ao = {} }) {
  const conta = new Conta(pasta);
  const st = { enviando: false, erroEnvio: '', amigos: null, avisadosOnline: new Set(), pedidosVistos: null, perfil: null,
    verificar: null };      // {convite} enquanto a conta precisa da verificacao do Discord
  Api.aoVerificar = (j) => { if (!st.verificar) { st.verificar = { convite: String(j.convite || '') }; mudou(); } };
  motor.pausado = !conta.logado;
  motor.usuario = conta.usuario;

  const api = () => conta.api();
  const info = () => ({ logado: conta.logado, usuario: conta.usuario, servidor: conta.servidor,
    ultimoEnvio: conta.ultimoEnvio, posicoes: conta.posicoes, erroEnvio: st.erroEnvio, enviando: st.enviando,
    admin: conta.logado && String(conta.usuario || '').trim().toLowerCase() === ADMIN_USUARIO,
    verificarDiscord: conta.logado ? st.verificar : null });
  const mudou = () => enviar('conta', info());

  function sessaoExpirou() {
    conta.saiu();
    motor.pausado = true;
    mudou();
    enviar('login', { erro: 'Sua sessão expirou. Entre de novo.' });
  }

  async function guard(p) {
    try { return await p; } catch (e) {
      if (e.status === 401 && conta.logado) sessaoExpirou();
      throw e;
    }
  }

  // ---------------- estatisticas -> ranking
  async function enviarStats() {
    if (!conta.logado || st.enviando) return null;
    st.enviando = true; mudou();
    try {
      const a = api();
      const cp = require('./competitivo').calcular(motor.store);
      const res = await a.enviarStats(core.statsMensais(motor.store), core.statsDiarios(motor.store),
        { rr: cp.rr, partidas: cp.total_partidas });
      try {
        const taxas = await a.moedas();
        if (taxas && JSON.stringify(taxas) !== JSON.stringify(motor.cfg.taxas_brl)) {
          motor.cfg.taxas_brl = Object.fromEntries(Object.entries(taxas).filter(([k]) => core.MOEDAS.includes(k)).map(([k, v]) => [k, Number(v)]));
          motor.salvarCfg();
        }
      } catch (_) { /* taxas sao opcionais */ }
      conta.ultimoEnvio = core.nowIso();
      conta.posicoes = res.posicoes || {};
      conta.salvar();
      st.erroEnvio = '';
      const subiu = res.subiu || {};
      const nomes = { foco: 'foco', entregas: 'entregas', faturamento: 'faturamento' };
      const partes = Object.entries(subiu).filter(([k]) => k in nomes).map(([k, v]) => `#${v.agora} em ${nomes[k]}`);
      if (partes.length) {
        enviar('festa', { tipo: 'rank', titulo: 'SUBIU NO RANKING', texto: partes.join(' · ') });
        enviar('som', 'meta');
        notificar('🏆 Você subiu no ranking!', partes.join(', '));
        if (ao.subiu) ao.subiu(subiu);
        motor.n8n('subiu_ranking', { periodo: conta.posicoes.periodo, subiu, posicoes: conta.posicoes });
      }
      return res;
    } catch (e) {
      st.erroEnvio = e.message;
      if (e.status === 401) sessaoExpirou();
      return null;
    } finally {
      st.enviando = false; mudou();
    }
  }

  // ---------------- presenca (amigos veem o que voce esta fazendo)
  function statusAtual() {
    const modo = motor.cfg.presenca_modo || 'auto';
    if (modo !== 'auto') return modo;
    return ocio() >= AUSENTE_APOS ? 'ausente' : 'online';
  }
  // ---------------- tela ao vivo (WebRTC dentro do app, ver tela.js): com "Transmitir minha tela" ligado (logado e nao
  // invisivel) avisa os amigos que da pra assistir a tela inteira. Nada e capturado ate alguem pedir.
  const blenderNaFrente = () => motor.tracker.classe && motor.tracker.classe.tipo === 'trabalho' && motor.tracker.estado !== 'fora'
    && motor.tracker.appNome === 'Blender';
  // sem botao de transmitir: online (e nao invisivel) os amigos podem pedir; quem decide e Ajustes > tela_pedidos
  const podeTransmitir = () => !!(conta.logado && motor.cfg.tela_pedidos !== 'negar' && statusAtual() !== 'invisivel');
  const compartilhando = () => podeTransmitir();

  function atividade() {
    const a = compartilhando() ? { tela: true, tela_v: 2 } : { tela: false };
    if (!motor.cfg.mostrar_atividade) return a;
    const t = motor.tracker;
    if (motor.vigia.distraido) a.estado = 'distraido';
    else if (t.classe.tipo === 'trabalho') Object.assign(a, { estado: 'trabalhando', app: t.appNome, verbo: t.verbo, fase: t.fase });
    else a.estado = 'parado';
    a.foco_hoje_seg = Math.floor(motor.store.dia().total + t.pendingTotal());
    return a;
  }
  async function presenca() {
    if (!conta.logado) return;
    try {
      const s = statusAtual();
      if (s === 'invisivel') await api().ficarOffline(); else await api().presenca(s, atividade());
      await carregarAmigos(true);
    } catch (e) { if (e.status === 401) sessaoExpirou(); }
  }
  async function carregarAmigos(avisar = false) {
    const d = await guard(api().amigos());
    for (const x of d.amigos || []) x.atividade_txt = descreverAtividade(x.atividade, x.status);
    // avisos: pedido novo / amigo ficou online (nao na primeira carga)
    const pedidos = new Set((d.recebidos || []).map((x) => x.usuario));
    if (avisar && st.pedidosVistos) {
      for (const u of pedidos) if (!st.pedidosVistos.has(u)) {
        notificar('Pedido de amizade', `@${u} quer ser seu amigo no Vertex.`);
        enviar('aviso', `@${u} te mandou pedido de amizade.`);
      }
      if (motor.cfg.avisar_amigo_online) {
        for (const x of d.amigos || []) {
          const on = x.status !== 'offline';
          const antes = st.amigos && (st.amigos.amigos || []).find((y) => y.usuario === x.usuario);
          if (on && antes && antes.status === 'offline') {
            notificar(`${x.nome} ficou online`, x.atividade_txt || '');
            enviar('aviso', `${x.nome} ficou online.`);
          }
        }
      }
    }
    st.pedidosVistos = pedidos;
    st.amigos = d;
    enviar('amigos', d);
    return d;
  }

  // ---------------- comissoes que chegaram pelo n8n
  async function entrada() {
    if (!conta.logado) return;
    let itens;
    try { itens = await api().entrada(); } catch (_) { return; }
    if (!itens || !itens.length) return;
    const vistos = motor.store.data.entrada_ids = motor.store.data.entrada_ids || [];
    const novos = [];
    for (const it of itens) {
      const chave = `${conta.servidor}#${it.id}`;
      if (vistos.includes(chave)) continue;
      vistos.push(chave);
      try {
        const campos = comissaoDeEntrada(it.dados || {});
        novos.push(motor.store.add({ fonte: 'n8n', ...campos }));
      } catch (e) { motor.log(`n8n mandou uma comissão que não entendi (${e.message}).`); }
    }
    vistos.splice(0, Math.max(0, vistos.length - 300));
    motor.store.dirty = true;
    motor.store.save();
    api().confirmarEntrada(itens.map((x) => x.id).filter(Number.isInteger)).catch(() => {});
    if (!novos.length) return;
    for (const c of novos) motor.log(`Nova comissão via n8n: ${core.labelOf(c)}`);
    enviar('som', 'adicionar');
    notificar(novos.length === 1 ? `Nova comissão: ${core.labelOf(novos[0])}` : `${novos.length} comissões novas na fila`, 'chegou pelo n8n');
    motor.recalcular();
  }

  function comissaoDeEntrada(d) {
    let out = String(d.texto || '').trim() ? core.parseQuick(String(d.texto).slice(0, 200)) : {};
    for (const k of ['cliente', 'descricao', 'apelido']) if (String(d[k] || '').trim()) out[k] = String(d[k]).trim().slice(0, k === 'descricao' ? 120 : 60);
    if (d.valor !== undefined && d.valor !== '') out.valor = Math.max(0, typeof d.valor === 'number' ? d.valor : core.parseMoney(String(d.valor)));
    if (String(d.moeda || '').trim() && core.MOEDAS.includes(String(d.moeda).toUpperCase())) out.moeda = String(d.moeda).toUpperCase();
    if (String(d.prazo || '').trim()) out.prazo = core.parseDate(String(d.prazo).slice(0, 10));
    const h = d.horas ?? d.horas_est;
    if (h !== undefined && h !== '') out.horas_est = Math.max(0, typeof h === 'number' ? h : core.parseHours(String(h)));
    if (!(out.cliente || out.descricao)) throw new Error('Mande pelo menos cliente ou descricao (ou texto).');
    out = { cliente: '', descricao: '', ...out };
    if (!out.apelido && out.descricao) out.apelido = core.norm(out.descricao.split(/\s+/)[0]).replace(/[^a-z0-9]/g, '');
    return out;
  }

  // ---------------- loops
  const loops = [];
  // Comunidade: a cada 30 s ve se alguem te marcou (@voce) e avisa no Windows; o app pinta o "?" de nao lida
  let mencaoVista = 0;
  async function avisosComunidade() {
    if (!conta.logado) return;
    try {
      const d = await api().req('GET', `/api/v1/comunidade/avisos?depois=${mencaoVista}`);
      const novas = (d.mencoes || []).filter((m) => m.em > mencaoVista);
      if (mencaoVista && novas.length) {
        const m = novas[0];
        notificar(novas.length > 1 ? `${novas.length} menções na Comunidade` : `@${m.de} marcou você em ${m.sala_nome}`,
          String(m.texto || '').slice(0, 120));
      }
      for (const m of d.mencoes || []) mencaoVista = Math.max(mencaoVista, m.em);
      if (!mencaoVista) mencaoVista = Date.now() / 1000;       // primeira vez: nao notifica o que ja tinha
      enviar('comAvisos', d);
    } catch (_) { /* sem internet: tenta de novo depois */ }
  }

  // a conta ja esta verificada no Discord? (o servidor decide; o dono nunca precisa)
  async function conferirVerificacao() {
    if (!conta.logado) return;
    try {
      const eu = await api().eu();
      const d = eu.discord || {};
      const novo = d.precisa ? { convite: String(d.convite || '') } : null;
      if (JSON.stringify(novo) !== JSON.stringify(st.verificar)) { st.verificar = novo; mudou(); }
    } catch (_) { /* sem internet: confere depois */ }
  }
  // Discord aberto no PC: manda o nome pro perfil (automatico; so quando muda)
  let discordInformado = '';
  async function informarDiscord(d) {
    if (!conta.logado || !d || !/^\d{5,25}$/.test(String(d.id || '')) || !d.nome) return;
    const k = `${conta.usuario}|${d.id}|${d.nome}`;
    if (k === discordInformado) return;
    try { await api().informarDiscord(String(d.id), String(d.nome).slice(0, 40)); discordInformado = k; } catch (_) { /* depois */ }
  }

  function iniciar() {
    loops.push(setTimeout(conferirVerificacao, 2500));
    loops.push(setInterval(conferirVerificacao, 5 * 60000));
    loops.push(setTimeout(avisosComunidade, 6000));
    loops.push(setInterval(avisosComunidade, 60000));
    loops.push(setTimeout(() => { enviarStats(); presenca(); }, 1500));
    loops.push(setInterval(enviarStats, STATS_MS));
    loops.push(setInterval(presenca, PRESENCA_MS));
    loops.push(setInterval(entrada, ENTRADA_MS));
    motor.on('entregue', () => setTimeout(enviarStats, 1500));
    motor.on('mudou', () => { /* nada: o envio e periodico */ });
  }
  async function parar() {
    loops.forEach((l) => { clearInterval(l); clearTimeout(l); });
    if (conta.logado) await api().ficarOffline().catch(() => {});
  }

  // ---------------- login
  async function depoisDeEntrar(usuario, res) {
    conta.entrou(res.perfil ? res.perfil.usuario : usuario, res.token);
    motor.pausado = false;
    motor.usuario = conta.usuario;
    st.perfil = res.perfil || null;
    motor.log(`Entrou como @${conta.usuario}.`);
    mudou();
    if (ao.entrou) ao.entrou(res.perfil || { usuario: conta.usuario });
    setTimeout(() => { enviarStats(); presenca(); }, 500);
    discordInformado = '';
    conferirVerificacao();
    return { entrou: true, perfil: res.perfil };
  }

  // ---------------- acoes da interface
  // Comunidade: o app so repassa pro servidor (o servidor confere quem pode ver/postar/apagar)
  const SALA_OK = /^(geral|anuncios|s\d{1,9})$/;
  const salaOk = (s) => { if (!SALA_OK.test(String(s || ''))) throw new Error('Sala inválida.'); return s; };
  const acoesComunidade = {
    comunidade: () => guard(api().req('GET', '/api/v1/comunidade')),
    comMsgs: (sala, depois) => guard(api().req('GET', `/api/v1/comunidade/${salaOk(sala)}/msgs?depois=${Math.max(0, Number(depois) || 0)}`)),
    comEnviar: (sala, texto, gif, extra) => {
      const x = extra && typeof extra === 'object' ? extra : {};
      const figurinha = /^([a-z0-9_-]{1,30}|u:[0-9a-f]{24})$/.test(String(x.figurinha || '')) ? String(x.figurinha) : undefined;
      const imagem = typeof x.imagem === 'string' && x.imagem.length < 1300000 ? x.imagem : undefined;
      return guard(api().req('POST', `/api/v1/comunidade/${salaOk(sala)}/msgs`,
        { body: { texto: String(texto || '').slice(0, 500), gif: gif ? String(gif) : undefined, figurinha, imagem } }));
    },
    comFigs: () => guard(api().req('GET', '/api/v1/comunidade/figurinhas')),
    comFigCriar: (nome, imagem) => guard(api().req('POST', '/api/v1/comunidade/figurinhas',
      { body: { nome: String(nome || '').slice(0, 30), imagem: typeof imagem === 'string' && imagem.length < 440000 ? imagem : '' } })),
    comFigApagar: (id) => guard(api().req('DELETE', `/api/v1/comunidade/figurinhas/${/^u:[0-9a-f]{24}$/.test(String(id)) ? id : 'u:0'}`)),
    comApagarMsg: (id) => guard(api().req('DELETE', `/api/v1/comunidade/msgs/${Math.trunc(Number(id)) || 0}`)),
    comCriarSala: (cfg) => guard(api().req('POST', '/api/v1/comunidade/salas', { body: cfg || {} })),
    comMudarSala: (sala, cfg) => guard(api().req('PATCH', `/api/v1/comunidade/salas/${salaOk(sala)}`, { body: cfg || {} })),
    comApagarSala: (sala) => guard(api().req('DELETE', `/api/v1/comunidade/salas/${salaOk(sala)}`)),
    comAvisos: () => guard(api().req('GET', '/api/v1/comunidade/avisos')),
    comGifs: (q) => guard(api().req('GET', `/api/v1/comunidade/gifs?q=${encodeURIComponent(String(q || '').slice(0, 50))}`)),
  };

  const acoes = {
    ...acoesComunidade,
    conta: () => info(),
    entrar: async (usuario, senha) => {
      const a = new Api(conta.servidor);
      const res = await a.entrar(usuario, senha);
      if (res.dois_fatores) return { dois_fatores: true, desafio: res.desafio, email: res.email };
      return depoisDeEntrar(usuario, res);
    },
    entrarCodigo: async (desafio, codigo) => depoisDeEntrar('', await new Api(conta.servidor).entrarCodigo(desafio, codigo)),
    registrar: async (usuario, senha, nome, email) => {
      const a = new Api(conta.servidor);
      // anti-robo do Cloudflare: so quando o servidor estiver com ele ligado
      const st = await a.status().catch(() => ({}));
      const token = st.turnstile ? await provarQueEGente(conta.servidor) : '';
      const res = await a.registrar(usuario, senha, nome, email, token);
      const r = await depoisDeEntrar(usuario, res);
      return { ...r, verificar_email: !!res.verificar_email, aviso: res.aviso || '', email: (res.perfil || {}).email || email };
    },
    esqueciSenha: (login) => new Api(conta.servidor).esqueciSenha(login),
    redefinirSenha: async (login, codigo, nova) => depoisDeEntrar(login, await new Api(conta.servidor).redefinirSenha(login, codigo, nova)),
    sairConta: async () => {
      await api().ficarOffline().catch(() => {});
      await api().sair().catch(() => {});
      conta.saiu();
      motor.pausado = true;
      st.amigos = null; st.pedidosVistos = null;
      mudou();
      return true;
    },
    trocarServidor: (url) => {
      url = String(url || '').trim().replace(/\/+$/, '') || require('./conta').SERVIDOR_PADRAO;
      new URL(url);
      // senha e login nunca em texto puro: so https (ou o servidor rodando no proprio PC, pra testes)
      if (!/^https:\/\//i.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(url)) throw new Error('Use um endereço https://');
      // outro servidor: a sessao do antigo nao vai junto (o token nao vaza pra um servidor que alguem colou)
      if (url !== conta.servidor && conta.token) conta.saiu();
      conta.servidor = url; conta.servidorEscolhido = true; conta.salvar(); mudou();
      return conta.servidor;
    },
    eu: async () => {
      const [eu, pub] = await Promise.all([guard(api().eu()), api().perfil(conta.usuario).catch(() => ({}))]);
      return { ...eu, mes: pub.mes || {}, total: pub.total || {}, dias: pub.dias || {}, posicoes: pub.posicoes || eu.posicoes };
    },
    perfil: (u, per) => guard(api().perfil(u, per)),
    ranking: (per, por, moeda) => guard(api().ranking(per, por, moeda)),
    enviarAgora: () => enviarStats(),
    forcarReinicioTodos: () => guard(api().req('POST', '/api/v1/admin/reiniciar')),
    trocarSenhaAdmin: (usuario, senha) => guard(api().req('POST', '/api/v1/admin/trocar_senha', { body: { usuario, senha } })),
    adminBanir: (usuario, horas, motivo) => guard(api().req('POST', '/api/v1/admin/banir', { body: { usuario, horas: Number(horas) || 0, motivo: String(motivo || '') } })),
    adminDesbanir: (usuario) => guard(api().req('POST', '/api/v1/admin/desbanir', { body: { usuario } })),
    adminRenomear: (usuario, novo) => guard(api().req('POST', '/api/v1/admin/renomear', { body: { usuario, novo } })),
    adminOcio: (usuario, segundos) => guard(api().req('POST', '/api/v1/admin/ocio', { body: { usuario, segundos: segundos === 'sem' ? 'sem' : segundos ? Number(segundos) : null } })),
    adminComunidade: (fechar, motivo, horas) => guard(api().req('POST', '/api/v1/admin/comunidade', { body: { fechar: !!fechar, motivo: String(motivo || ''), horas: Number(horas) || 0 } })),
    amigos: () => carregarAmigos(false),
    adicionarAmigo: async (u) => { const r = await guard(api().adicionarAmigo(String(u).replace(/^@/, '').trim())); await carregarAmigos(); return r; },
    aceitarAmigo: async (u) => { const r = await guard(api().aceitarAmigo(u)); await carregarAmigos(); return r; },
    removerAmigo: async (u) => { const r = await guard(api().removerAmigo(u)); await carregarAmigos(); return r; },
    setPresenca: async (modo) => { motor.setCfg('presenca_modo', modo); presenca().catch(() => {}); return modo; },   // avisa o servidor sem travar o clique
    setSocialCfg: async (k, v) => {
      if (!['mostrar_atividade', 'compartilhar_tela', 'avisar_amigo_online', 'tela_som'].includes(k)) throw new Error('ajuste desconhecido');
      motor.setCfg(k, !!v);
      presenca();
      return motor.cfg;
    },
    atualizarPerfil: (campos) => guard(api().atualizar(campos)),
    enviarFoto: (dados, tipo) => guard(api().enviarFoto(imagemOk(dados, tipo, 1), tipo)),
    removerFoto: () => guard(api().removerFoto()),
    enviarCapa: (dados, tipo) => guard(api().enviarCapa(imagemOk(dados, tipo, 2), tipo)),
    removerCapa: () => guard(api().removerCapa()),
    definirEmail: (email, senha) => guard(api().definirEmail(String(email || ''), String(senha || ''))),
    reenviarEmail: () => guard(api().reenviarEmail()),
    verificarEmail: (codigo) => guard(api().verificarEmail(codigo)),
    seguranca: (on, senha) => guard(api().seguranca(on, senha)),
    trocarSenha: (atual, nova) => guard(api().trocarSenha(atual, nova)),
    excluirConta: async (senha) => {
      await guard(api().excluirConta(senha));
      conta.saiu(); motor.pausado = true; mudou();
      return true;
    },
  };

  /** Amigos aceitos (para a tela ao vivo conferir quem pode pedir/assistir). Carrega se ainda nao tem. */
  async function listaAmigos() {
    if (!st.amigos && conta.logado) await carregarAmigos(false);
    return (st.amigos && st.amigos.amigos) || [];
  }

  acoes.verificarDiscord = async (codigo) => {
    const r = await guard(api().verificarDiscord(String(codigo || '').slice(0, 40)));
    st.verificar = null; mudou();
    setTimeout(() => { enviarStats(); presenca(); }, 300);
    return r;
  };
  acoes.adminVerificacao = (o) => guard(api().req('POST', '/api/v1/admin/verificacao', { body: {
    ...(o && o.canal !== undefined ? { canal: String(o.canal || '') } : {}),
    ...(o && o.convite !== undefined ? { convite: String(o.convite || '') } : {}),
    ...(o && o.exigir !== undefined ? { exigir: !!o.exigir } : {}) } }));
  acoes.adminQuem = (usuario) => guard(api().req('POST', '/api/v1/admin/quem', { body: { usuario: String(usuario || '') } }));
  acoes.adminDesvincular = (usuario) => guard(api().req('POST', '/api/v1/admin/desvincular', { body: { usuario: String(usuario || '') } }));
  acoes.adminBanidos = () => guard(api().req('GET', '/api/v1/admin/banidos'));
  acoes.adminAcessos = (usuario, ip) => {
    const q = new URLSearchParams({ limite: '150' });
    if (usuario) q.set('usuario', String(usuario).replace(/^@/, '').slice(0, 40));
    else if (ip) q.set('ip', String(ip).slice(0, 64));
    return guard(api().req('GET', `/api/v1/admin/acessos?${q}`));
  };
  acoes.adminAlertas = (o) => guard(api().req('POST', '/api/v1/admin/alertas', { body: {
    ...(o && o.discord_id !== undefined ? { discord_id: String(o.discord_id || '') } : {}),
    ...(o && o.canal !== undefined ? { canal: String(o.canal || '') } : {}),
    ...(o && o.ligado !== undefined ? { ligado: !!o.ligado } : {}),
    ...(o && o.todos !== undefined ? { todos: !!o.todos } : {}),
    ...(o && o.teste ? { teste: true } : {}) } }));
  return { conta, acoes, iniciar, parar, info, enviarStats, compartilhando, podeTransmitir, blenderNaFrente, informarDiscord,
    listaAmigos, statusAtual };
}

module.exports = { criarSocial };
