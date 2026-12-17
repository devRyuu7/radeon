// Conta no servidor do RADEON (ranking, amigos, perfil): cliente da API + conta.json + envio das estatisticas.
// Mesmo servidor e mesmo conta.json do app antigo (Python).
'use strict';

const fs = require('fs');
const path = require('path');
const core = require('./core');

// servidores oficiais, na ordem de preferencia: se um cair (fora do ar, suspenso), o app passa pro proximo sozinho.
// Todos usam o mesmo banco, entao conta, token e ranking sao os mesmos em qualquer um.
const OFICIAIS = ['https://vertexinc.fly.dev', 'https://radeon-ranking.onrender.com'];
const SERVIDOR_PADRAO = OFICIAIS[0];
let preferido = 0;                     // indice do oficial que respondeu por ultimo
const oficial = (url) => OFICIAIS.includes(String(url || '').replace(/\/+$/, ''));
/** Endereco a usar agora: pra um oficial, o oficial que esta vivo; um servidor proprio fica como esta. */
function servidorAtual(url = SERVIDOR_PADRAO) {
  return oficial(url) ? OFICIAIS[preferido] : String(url).replace(/\/+$/, '');
}
/** Pergunta a cada oficial (na ordem) se esta de pe e fica com o primeiro que responder. */
async function escolherOficial() {
  for (let i = 0; i < OFICIAIS.length; i++) {
    try {
      const r = await fetch(`${OFICIAIS[i]}/api/v1/status`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (r.ok && /json/.test(r.headers.get('content-type') || '')) { preferido = i; return OFICIAIS[i]; }
    } catch (_) { /* proximo */ }
  }
  return OFICIAIS[preferido];
}

class ErroApi extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

const local = (url) => {
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch (_) { return false; }
};

class Api {
  constructor(base, token = '') {
    this.base = String(base || SERVIDOR_PADRAO).trim().replace(/\/+$/, '');
    this.token = token || '';
  }

  async req(metodo, caminho, { body, raw, tipo = 'application/json', timeout = 12, binario = false, signal = null } = {}) {
    const h = { Accept: 'application/json', 'User-Agent': 'RADEON-App/2.0' };
    if (Api.dispositivo) h['X-Vertex-Dispositivo'] = Api.dispositivo;       // id do PC (ban pra sempre vale pro PC)
    let data;
    if (raw !== undefined) { data = raw; h['Content-Type'] = tipo; }
    else if (body !== undefined) { data = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    if (!local(this.base)) timeout = Math.max(timeout, 40);       // servidor gratis pode estar "acordando"
    let r;
    const limite = AbortSignal.timeout(timeout * 1000);
    const sinal = signal ? AbortSignal.any([limite, signal]) : limite;
    // servidor oficial: tenta o que esta vivo e, se ele estiver fora do ar, os outros (mesmo banco)
    const bases = oficial(this.base) ? [...OFICIAIS.slice(preferido), ...OFICIAIS.slice(0, preferido)] : [this.base];
    for (let i = 0; i < bases.length; i++) {
      const ultimo = i === bases.length - 1;
      try {
        r = await fetch(bases[i] + caminho, { method: metodo, headers: h, body: data, signal: sinal });
      } catch (_) {
        if (sinal.aborted || ultimo) throw new ErroApi(0, `Não consegui falar com o servidor do Vertex (${bases[i]}). Confira a internet.`);
        continue;
      }
      // fora do ar / suspenso (a hospedagem responde uma pagina, nao o JSON do Vertex): tenta o proximo
      const foraDoAr = [502, 503, 504].includes(r.status) && !/json/.test(r.headers.get('content-type') || '');
      if (foraDoAr && !ultimo) continue;
      if (oficial(bases[i])) preferido = OFICIAIS.indexOf(bases[i]);
      break;
    }
    if (r.status >= 400) {
      let msg = `O servidor respondeu erro ${r.status}.`;
      let j = {};
      try { j = await r.json(); msg = j.erro || msg; } catch (_) { /* sem json */ }
      // conta sem a verificacao do Discord: avisa a tela (abre o passo a passo) em qualquer pedido que der isso
      if (r.status === 403 && j && j.verificar_discord && Api.aoVerificar) { try { Api.aoVerificar(j); } catch (_) { /* ok */ } }
      throw new ErroApi(r.status, msg);
    }
    if (r.status === 204) return binario ? Buffer.alloc(0) : {};
    if (binario) return Buffer.from(await r.arrayBuffer());
    const txt = await r.text();
    try { return txt ? JSON.parse(txt) : {}; } catch (_) { throw new ErroApi(0, 'O servidor mandou uma resposta estranha.'); }
  }

  // conta
  status() { return this.req('GET', '/api/v1/status', { timeout: 20 }); }
  registrar(usuario, senha, nome = '', email = '', turnstile = '') {
    const body = { usuario, senha, nome: nome || usuario };
    if (email) body.email = email;
    if (turnstile) body.turnstile = turnstile;
    return this.req('POST', '/api/v1/contas', { body });
  }
  entrar(usuario, senha) { return this.req('POST', '/api/v1/sessoes', { body: { usuario, senha, dispositivo: 'app' } }); }
  entrarCodigo(desafio, codigo) { return this.req('POST', '/api/v1/sessoes/codigo', { body: { desafio, codigo } }); }
  esqueciSenha(login) { return this.req('POST', '/api/v1/senha/esqueci', { body: { login } }); }
  redefinirSenha(login, codigo, nova) { return this.req('POST', '/api/v1/senha/redefinir', { body: { login, codigo, nova } }); }
  definirEmail(email, senha) { return this.req('PUT', '/api/v1/eu/email', { body: { email, senha: senha || '' }, timeout: 30 }); }
  reenviarEmail() { return this.req('POST', '/api/v1/eu/email/reenviar', { timeout: 30 }); }
  verificarEmail(codigo) { return this.req('POST', '/api/v1/eu/email/verificar', { body: { codigo } }); }
  seguranca(dois_fatores, senha = '') { return this.req('PATCH', '/api/v1/eu/seguranca', { body: { dois_fatores: !!dois_fatores, senha } }); }
  sair() { return this.req('DELETE', '/api/v1/sessoes'); }
  eu() { return this.req('GET', '/api/v1/eu'); }
  verificarDiscord(codigo) { return this.req('POST', '/api/v1/eu/discord/verificar', { body: { codigo } }); }
  informarDiscord(id, nome) { return this.req('PUT', '/api/v1/eu/discord', { body: { id, nome } }); }
  atualizar(campos) { return this.req('PATCH', '/api/v1/eu', { body: campos, timeout: 25 }); }
  enviarFoto(dados, tipo) { return this.req('PUT', '/api/v1/eu/foto', { raw: dados, tipo, timeout: 30 }); }
  removerFoto() { return this.req('DELETE', '/api/v1/eu/foto'); }
  enviarCapa(dados, tipo) { return this.req('PUT', '/api/v1/eu/capa', { raw: dados, tipo, timeout: 45 }); }
  removerCapa() { return this.req('DELETE', '/api/v1/eu/capa'); }
  trocarSenha(atual, nova) { return this.req('POST', '/api/v1/eu/senha', { body: { atual, nova } }); }
  excluirConta(senha) { return this.req('DELETE', '/api/v1/eu', { body: { senha } }); }
  // ranking
  enviarStats(meses, dias, competitivo) { return this.req('PUT', '/api/v1/eu/stats', { body: { meses, substituir: true, dias, competitivo } }); }
  ranking(periodo, por = 'foco', moeda = 'BRL', limite = 100) {
    const q = new URLSearchParams(Object.entries({ periodo, por, moeda, limite }).filter(([, v]) => v));
    return this.req('GET', `/api/v1/ranking?${q}`);
  }
  perfil(usuario, periodo) {
    return this.req('GET', `/api/v1/usuarios/${encodeURIComponent(usuario)}${periodo ? `?periodo=${periodo}` : ''}`);
  }
  async moedas() { return (await this.req('GET', '/api/v1/moedas')).taxas_brl; }
  // comissoes que chegaram pelo n8n
  async entrada() { return (await this.req('GET', '/api/v1/eu/comissoes/entrada', { timeout: 8 })).itens; }
  confirmarEntrada(ids) { return this.req('POST', '/api/v1/eu/comissoes/entrada/confirmar', { body: { ids }, timeout: 8 }); }
  // voz do RADEON (Fish Audio pela chave do servidor) -> WAV
  voz(texto, vozId) { return this.req('POST', '/api/v1/eu/voz', { body: { texto, voz: vozId }, timeout: 45, binario: true }); }
  // amigos
  presenca(status = 'online', atividade = {}) { return this.req('PUT', '/api/v1/eu/presenca', { body: { status, atividade } }); }
  ficarOffline() { return this.req('DELETE', '/api/v1/eu/presenca', { timeout: 3 }); }
  amigos() { return this.req('GET', '/api/v1/eu/amigos'); }
  adicionarAmigo(usuario) { return this.req('POST', '/api/v1/eu/amigos', { body: { usuario } }); }
  aceitarAmigo(usuario) { return this.req('POST', `/api/v1/eu/amigos/${encodeURIComponent(usuario)}/aceitar`); }
  removerAmigo(usuario) { return this.req('DELETE', `/api/v1/eu/amigos/${encodeURIComponent(usuario)}`); }
  // tela ao vivo (WebRTC): o servidor so troca os sinais entre amigos e entrega os servidores STUN/TURN
  telaSinal(para, sessao, tipo, dados = null) {
    return this.req('POST', '/api/v1/tela/sinal', { body: { para, sessao, tipo, dados }, timeout: 15 });
  }
  /** Long-poll: segura ate `espera` s (0..25). O timeout do HTTP fica acima da espera para nao cortar a resposta. */
  telaSinais(desde = 0, espera = 0, signal = null) {
    espera = Math.max(0, Math.min(25, Math.floor(Number(espera) || 0)));
    const q = new URLSearchParams({ desde: String(Math.max(0, Math.floor(Number(desde) || 0))), espera: String(espera) });
    return this.req('GET', `/api/v1/tela/sinais?${q}`, { timeout: espera + 15, signal });
  }
  telaIce() { return this.req('GET', '/api/v1/tela/ice', { timeout: 15 }); }
}

class Conta {
  constructor(pasta) {
    this.path = path.join(pasta, 'conta.json');
    let d = {};
    try { d = core.loadJson(this.path, {}); } catch (_) { d = {}; }
    this.servidor = d.servidor || SERVIDOR_PADRAO;
    this.servidorEscolhido = !!d.servidor_escolhido;
    if (!this.servidorEscolhido && local(this.servidor)) this.servidor = SERVIDOR_PADRAO;
    if (oficial(this.servidor)) this.servidor = SERVIDOR_PADRAO;      // quem estava no Render passa pro servidor novo
    this.usuario = d.usuario || '';
    this.token = d.token || '';
    this.ultimoEnvio = d.ultimo_envio || '';
    this.posicoes = d.posicoes || {};
  }
  get logado() { return !!(this.token && this.usuario); }
  api() { return new Api(this.servidor, this.token); }
  salvar() {
    core.atomicWriteJson(this.path, { servidor: this.servidor, servidor_escolhido: this.servidorEscolhido,
      usuario: this.usuario, token: this.token, ultimo_envio: this.ultimoEnvio, posicoes: this.posicoes });
  }
  entrou(usuario, token) { this.usuario = usuario; this.token = token; this.salvar(); }
  saiu() { this.usuario = ''; this.token = ''; this.posicoes = {}; this.salvar(); }
}

/** Descricao da atividade para os amigos (igual ao app antigo). */
function descreverAtividade(a, status) {
  if (status === 'offline') return '';
  a = a || {};
  let txt = '';
  if (a.estado === 'distraido') txt = 'Procrastinando';
  else if (a.estado === 'trabalhando' && a.app) {
    const v = String(a.verbo || 'trabalhando').trim();
    txt = `${v[0].toUpperCase()}${v.slice(1)} no ${a.app}`;
  } else if (a.estado === 'parado') txt = 'Com o Vertex aberto';
  if (a.foco_hoje_seg) txt += `${txt ? '  ·  ' : ''}${core.fmtHm(a.foco_hoje_seg)} de foco hoje`;
  return txt;
}

module.exports = { Api, Conta, ErroApi, SERVIDOR_PADRAO, OFICIAIS, servidorAtual, escolherOficial, descreverAtividade };
