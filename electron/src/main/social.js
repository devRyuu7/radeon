// Conta, ranking e amigos no processo principal: login, envio das estatisticas, presenca e acoes da interface.
'use strict';

const core = require('./core');
const { Api, Conta, descreverAtividade } = require('./conta');
const ADMIN_USUARIO = (process.env.RADEON_ADMIN_USUARIO || 'yRyuu3D').trim().toLowerCase();

const STATS_MS = 5 * 60 * 1000;
const PRESENCA_MS = 30 * 1000;
const ENTRADA_MS = 20 * 1000;
const AUSENTE_APOS = 5 * 60;

function criarSocial({ motor, pasta, enviar, notificar, ocio, janelaEmFoco, abrirLink, popup, ao = {} }) {
  const conta = new Conta(pasta);
  const st = { enviando: false, erroEnvio: '', amigos: null, avisadosOnline: new Set(), pedidosVistos: null, perfil: null };
  motor.pausado = !conta.logado;
  motor.usuario = conta.usuario;

  const api = () => conta.api();
  const info = () => ({ logado: conta.logado, usuario: conta.usuario, servidor: conta.servidor,
    ultimoEnvio: conta.ultimoEnvio, posicoes: conta.posicoes, erroEnvio: st.erroEnvio, enviando: st.enviando,
    admin: conta.logado && String(conta.usuario || '').trim().toLowerCase() === ADMIN_USUARIO });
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
  // ---------------- tela ao vivo (Crystal): sala privada so dos amigos; abre sozinha quando o Blender vem pra frente
  const blenderNaFrente = () => motor.tracker.classe && motor.tracker.classe.tipo === 'trabalho' && motor.tracker.estado !== 'fora'
    && motor.tracker.appNome === 'Blender';
  const compartilhando = () => !!(motor.cfg.compartilhar_tela && statusAtual() !== 'invisivel' && blenderNaFrente());
  let pidBlender = null, minhaSala = '';
  async function abrirMinhaSala(aviso = false) {
    if (!minhaSala) { try { minhaSala = (await api().eu()).sala || ''; } catch (_) { return false; } }
    if (!minhaSala) return false;
    abrirLink(minhaSala);
    if (aviso && popup) {
      popup('Transmissão aberta no navegador', 'Clique em compartilhar tela e escolha a janela do Blender. Só ela aparece para os amigos; fechou o Blender, a transmissão acaba.',
        'info', { seg: 12, tag: 'tela' });
    }
    return true;
  }
  function conferirTela() {
    try {
      if (conta.logado && compartilhando()) {
        const { pid } = janelaEmFoco();
        if (pid && pid !== pidBlender) { pidBlender = pid; abrirMinhaSala(true); }
      }
    } catch (_) { /* ok */ }
  }

  function atividade() {
    const a = { tela: compartilhando() };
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
        notificar('Pedido de amizade', `@${u} quer ser seu amigo no RADEON.`);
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
  function iniciar() {
    loops.push(setTimeout(() => { enviarStats(); presenca(); }, 6000));
    loops.push(setInterval(enviarStats, STATS_MS));
    loops.push(setInterval(presenca, PRESENCA_MS));
    loops.push(setInterval(entrada, ENTRADA_MS));
    loops.push(setInterval(conferirTela, 1000));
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
    return { entrou: true, perfil: res.perfil };
  }

  // ---------------- acoes da interface
  const acoes = {
    conta: () => info(),
    entrar: async (usuario, senha) => {
      const a = new Api(conta.servidor);
      const res = await a.entrar(usuario, senha);
      if (res.dois_fatores) return { dois_fatores: true, desafio: res.desafio, email: res.email };
      return depoisDeEntrar(usuario, res);
    },
    entrarCodigo: async (desafio, codigo) => depoisDeEntrar('', await new Api(conta.servidor).entrarCodigo(desafio, codigo)),
    registrar: async (usuario, senha, nome, email) => {
      const res = await new Api(conta.servidor).registrar(usuario, senha, nome, email);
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
    amigos: () => carregarAmigos(false),
    adicionarAmigo: async (u) => { const r = await guard(api().adicionarAmigo(String(u).replace(/^@/, '').trim())); await carregarAmigos(); return r; },
    aceitarAmigo: async (u) => { const r = await guard(api().aceitarAmigo(u)); await carregarAmigos(); return r; },
    removerAmigo: async (u) => { const r = await guard(api().removerAmigo(u)); await carregarAmigos(); return r; },
    setPresenca: async (modo) => { motor.setCfg('presenca_modo', modo); await presenca(); return modo; },
    setSocialCfg: async (k, v) => {
      if (!['mostrar_atividade', 'compartilhar_tela', 'avisar_amigo_online'].includes(k)) throw new Error('ajuste desconhecido');
      motor.setCfg(k, !!v);
      if (k === 'compartilhar_tela' && v) pidBlender = null;      // abre a sala da proxima vez que o Blender vier pra frente
      presenca();
      return motor.cfg;
    },
    atualizarPerfil: (campos) => guard(api().atualizar(campos)),
    enviarFoto: (dados, tipo) => guard(api().enviarFoto(Buffer.from(dados), tipo)),
    removerFoto: () => guard(api().removerFoto()),
    enviarCapa: (dados, tipo) => guard(api().enviarCapa(Buffer.from(dados), tipo)),
    removerCapa: () => guard(api().removerCapa()),
    definirEmail: (email) => guard(api().definirEmail(email)),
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

  return { conta, acoes, iniciar, parar, info, enviarStats, abrirMinhaSala };
}

module.exports = { criarSocial };
