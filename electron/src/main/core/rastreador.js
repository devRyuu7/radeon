'use strict';

const fs = require('fs');

const { classificar } = require('./vigia');
const { matchCommission } = require('./analisadores');

// ------------------------------------------------------------------ timer automatico
class Tracker {
  constructor(store, cfg) {
    this.store = store; this.cfg = cfg;
    this.pending = new Map();     // `${cid}|${fase}` -> segundos
    this.last = null; this.estado = 'fora'; this.cid = null; this.peloArquivo = false; this.titulo = '';
    this.classe = { tipo: 'nada', nome: '', fase: '', verbo: '' };
    this.appNome = 'Blender'; this.fase = 'modelagem'; this.verbo = 'modelando';
  }
  pendingFor(cid) {
    let s = 0;
    for (const [k, v] of this.pending) if (k.split('|')[0] === cid) s += v;
    return s;
  }
  pendingTotal() { let s = 0; for (const v of this.pending.values()) s += v; return s; }
  commit(d) {
    for (const [k, sec] of this.pending) {
      const [cid, fase] = k.split('|');
      this.store.addTime(cid, sec, d, fase);
    }
    this.pending.clear();
  }
  tick(now, titulo, exe, idle, d) {
    const dt = this.last === null ? 0 : Math.max(0, Math.min(now - this.last, Tracker.MAX_DT));
    this.last = now;
    this.titulo = titulo;
    const limite = Number(this.cfg.ocio_seg ?? 120);
    if (idle < Tracker.COMMIT_IDLE) this.commit(d);
    this.classe = classificar(titulo, exe, this.cfg);
    if (this.classe.tipo !== 'trabalho') { this.estado = 'fora'; return this.estado; }
    ({ nome: this.appNome, fase: this.fase, verbo: this.verbo } = this.classe);
    if (idle >= limite) { this.pending.clear(); this.estado = 'ocioso'; return this.estado; }
    let c = matchCommission(titulo, this.store.fila());
    this.peloArquivo = c !== null;
    c = c || this.store.atual();
    if (!c) { this.estado = 'sem_comissao'; this.cid = null; return this.estado; }
    this.estado = 'ativo'; this.cid = c.id;
    if (idle < Tracker.COMMIT_IDLE) this.store.addTime(c.id, dt, d, this.fase);
    else {
      const k = `${c.id}|${this.fase}`;
      this.pending.set(k, (this.pending.get(k) || 0) + dt);
    }
    return this.estado;
  }
}
Tracker.COMMIT_IDLE = 5.0;
Tracker.MAX_DT = 5.0;

// ------------------------------------------------------------------ projeto aberto no Blender
function lerBlenderStatus(p, agora, maxIdade = 60) {
  try {
    const st = JSON.parse(fs.readFileSync(p, 'utf-8'));
    if (!st || typeof st !== 'object') return null;
    agora = agora ?? Date.now() / 1000;
    if (agora - Number(st.quando || 0) > maxIdade) return null;
    const tris = typeof st.tris === 'number' ? Math.floor(st.tris) : null;
    return { arquivo: String(st.arquivo || ''), projeto: String(st.projeto || ''), tris,
      objetos: Math.floor(Number(st.objetos) || 0), modo: String(st.modo || ''), blender: String(st.blender || '') };
  } catch (_) {
    return null;
  }
}

module.exports = { Tracker, lerBlenderStatus };
