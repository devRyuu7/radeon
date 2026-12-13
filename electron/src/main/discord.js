// Discord Rich Presence ("Jogando RADEON · Modelando dragao_v3"): fala com o Discord aberto pelo pipe local
// \\?\pipe\discord-ipc-N, sem biblioteca, sem token. Mesmo protocolo e mesmos textos do app antigo (discord_rpc.py).
'use strict';

const net = require('net');
const crypto = require('crypto');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const MIN_INTERVALO = 15000;      // o Discord aceita ~5 atualizacoes a cada 20 s

function empacotar(op, dados) {
  const corpo = Buffer.from(JSON.stringify(dados), 'utf-8');
  const cab = Buffer.alloc(8);
  cab.writeUInt32LE(op, 0); cab.writeUInt32LE(corpo.length, 4);
  return Buffer.concat([cab, corpo]);
}

/** Triangulos curtos: 950 tris, 12,3k tris, 845k tris, 1,2M tris. "" se nao houver. */
function fmtTris(n) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return '';
  const curto = (v) => { let t = v < 100 ? v.toFixed(1) : v.toFixed(0); if (t.endsWith('.0')) t = t.slice(0, -2); return t.replace('.', ','); };
  if (n >= 999500) { const v = n / 1e6; return `${v < 10 ? curto(v) : v.toFixed(0)}M tris`; }
  if (n >= 1000) return `${curto(n / 1000)}k tris`;
  return `${n} tris`;
}
function fmtHoras(seg) {
  seg = Math.floor(Number(seg) || 0);
  if (seg < 60) return '';
  const h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60);
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
}
const campo = (t) => { t = String(t || '').trim().slice(0, 128); return t.length >= 2 ? t : null; };

/** info: {estado, app, verbo, foco_hoje_seg, inicio, fila, projeto, tris, projeto_seg, comissao}. null = limpar. */
function montarAtividade(info, botaoUrl = '') {
  if (!info) return null;
  const est = info.estado;
  const app = info.app || 'Blender';
  const projeto = est === 'trabalhando' ? String(info.projeto || '').trim() : '';
  let details;
  if (est === 'trabalhando') {
    let v = String(info.verbo || 'trabalhando').trim();
    v = v.slice(0, 1).toUpperCase() + v.slice(1);
    details = projeto ? `${v} ${projeto}` : `${v} no ${app}`;
  } else if (est === 'distraido') details = 'Procrastinando 👀 (volta pro trabalho!)';
  else if (est === 'parado') details = 'Planejando as comissões';
  else return null;
  const partes = [];
  if (est === 'trabalhando') {
    if (info.comissao !== undefined && info.comissao !== null) partes.push(info.comissao ? '💼 Comissão' : '🎨 Projeto pessoal');
    if (fmtTris(info.tris)) partes.push(fmtTris(info.tris));
    if (fmtHoras(info.projeto_seg)) partes.push(`${fmtHoras(info.projeto_seg)} no projeto`);
  }
  if (!partes.length) {
    const foco = fmtHoras(info.foco_hoje_seg);
    if (foco) partes.push(`${foco} de foco hoje`);
    if (info.fila) partes.push(`${info.fila} na fila`);
  }
  const act = { details: campo(details) || 'Vertex',
    assets: { large_image: 'radeon', large_text: projeto ? `${app} · Vertex` : 'Vertex · foco no 3D' } };
  const state = campo(partes.join(' · '));
  if (state) act.state = state;
  if (est === 'trabalhando' && info.inicio) act.timestamps = { start: Math.floor(info.inicio) };
  if (botaoUrl.startsWith('https://')) act.buttons = [{ label: 'Ranking do Vertex', url: botaoUrl }];
  return act;
}

/** Uma conexao com o pipe do Discord. */
class Conexao {
  constructor(clientId) { this.clientId = String(clientId); this.sock = null; this.buf = Buffer.alloc(0); this.esperando = []; this.usuario = null; }

  static abrir(i) {
    return new Promise((ok, falha) => {
      const s = net.connect(`\\\\?\\pipe\\discord-ipc-${i}`);
      s.once('connect', () => ok(s));
      s.once('error', falha);
    });
  }

  async conectar() {
    let sock = null;
    for (let i = 0; i < 10 && !sock; i++) { try { sock = await Conexao.abrir(i); } catch (_) { /* proximo */ } }
    if (!sock) throw new Error('Discord fechado');
    this.sock = sock;
    sock.on('data', (d) => this.chegou(d));
    sock.on('close', () => this.caiu('o Discord fechou a conexão'));
    sock.on('error', () => this.caiu('conexão caiu'));
    sock.write(empacotar(OP.HANDSHAKE, { v: 1, client_id: this.clientId }));
    const [op, d] = await this.proximo();
    if (op === OP.CLOSE || d.evt === 'ERROR') {
      this.fechar();
      throw new Error(`o Discord recusou o Application ID (${d.message || (d.data || {}).message || 'recusou'})`);
    }
    const u = (d.data || {}).user || {};
    this.usuario = u.username || null;
    // quem esta logado no Discord deste PC (vai pro perfil do Vertex pra saber quem e quem)
    this.conta = /^\d{5,25}$/.test(String(u.id || '')) ? { id: String(u.id),
      nome: u.global_name && u.global_name !== u.username ? `${u.global_name} (@${u.username})` : String(u.username || '') } : null;
    return this.usuario;
  }

  chegou(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 8) {
      const op = this.buf.readUInt32LE(0), n = this.buf.readUInt32LE(4);
      if (this.buf.length < 8 + n) break;
      let corpo = {};
      try { corpo = n ? JSON.parse(this.buf.subarray(8, 8 + n).toString('utf-8')) : {}; } catch (_) { corpo = {}; }
      this.buf = this.buf.subarray(8 + n);
      if (op === OP.PING) { this.sock.write(empacotar(OP.PONG, corpo)); continue; }
      const w = this.esperando.shift();
      if (w) w.ok([op, corpo]);
    }
  }
  caiu(msg) {
    this.sock = null;
    for (const w of this.esperando.splice(0)) w.falha(new Error(msg));
  }
  proximo(ms = 8000) {
    return new Promise((ok, falha) => {
      const w = { ok: (v) => { clearTimeout(t); ok(v); }, falha: (e) => { clearTimeout(t); falha(e); } };
      const t = setTimeout(() => { this.esperando = this.esperando.filter((x) => x !== w); falha(new Error('o Discord não respondeu')); }, ms);
      this.esperando.push(w);
    });
  }
  async comando(cmd, args) {
    if (!this.sock) throw new Error('sem conexão');
    this.sock.write(empacotar(OP.FRAME, { cmd, args, nonce: crypto.randomBytes(16).toString('hex') }));
    const [op, d] = await this.proximo();
    if (op === OP.CLOSE) { this.fechar(); throw new Error(d.message || 'o Discord fechou a conexão'); }
    if (d.evt === 'ERROR') throw new Error((d.data || {}).message || 'erro do Discord');
    return d;
  }
  atividade(act) { return this.comando('SET_ACTIVITY', { pid: process.pid, activity: act }); }
  fechar() { try { if (this.sock) this.sock.destroy(); } catch (_) { /* ok */ } this.sock = null; }
}

/** Mantem o status no Discord. atualizar(info) pode ser chamado a cada tick: so manda se mudou. */
class Presenca {
  constructor(clientId, { botaoUrl = '', log = () => {} } = {}) {
    this.clientId = String(clientId || '').trim();
    this.botaoUrl = botaoUrl; this.log = log;
    this.con = new Conexao(this.clientId);
    this.estado = 'desligado';      // desligado | conectando | conectado | sem_discord | erro
    this.erro = ''; this.usuario = null;
    this.ultimo = undefined; this.ultimoEnvio = 0; this.pendente = undefined; this.proxima = 0;
    this.timer = null; this.ocupado = false;
  }
  iniciar() {
    if (!/^\d+$/.test(this.clientId) || this.timer) return false;
    this.timer = setInterval(() => this.passo(), 1000);
    return true;
  }
  atualizar(info) { this.pendente = JSON.stringify(montarAtividade(info, this.botaoUrl)); }
  async parar() {
    clearInterval(this.timer); this.timer = null;
    try { if (this.con.sock) await this.con.atividade(null); } catch (_) { /* ok */ }
    this.con.fechar();
    this.estado = 'desligado';
  }
  async passo() {
    if (this.ocupado || this.pendente === undefined) return;
    this.ocupado = true;
    try {
      const agora = Date.now();
      if (!this.con.sock) {
        if (agora < this.proxima) return;
        try {
          this.estado = 'conectando';
          this.usuario = await this.con.conectar();
          this.estado = 'conectado'; this.erro = '';
          this.ultimo = undefined;
          this.log(`Discord conectado (${this.usuario || 'ok'}).`);
        } catch (e) {
          this.estado = /fechado/.test(e.message) ? 'sem_discord' : 'erro';
          this.erro = e.message; this.proxima = agora + 30000;
          return;
        }
      }
      if (this.pendente === this.ultimo) { this.pendente = undefined; return; }
      if (agora - this.ultimoEnvio < MIN_INTERVALO) return;
      const act = this.pendente;
      try {
        await this.con.atividade(JSON.parse(act));
        this.ultimo = act; this.ultimoEnvio = agora;
        if (this.pendente === act) this.pendente = undefined;
      } catch (e) {
        this.estado = 'sem_discord'; this.erro = e.message;
        this.con.fechar(); this.proxima = agora + 30000;
      }
    } finally { this.ocupado = false; }
  }
  info() {
    return { estado: this.estado, erro: this.erro, usuario: this.usuario, conta: this.con.conta || null };
  }
}

module.exports = { Presenca, montarAtividade, fmtTris, fmtHoras, empacotar };
