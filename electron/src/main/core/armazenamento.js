'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { DEFAULT_CFG, CFG_FIXA } = require('./constantes');
const { dayKey, nowIso } = require('./analisadores');

function defaultEventsDir() {
  const base = process.env.APPDATA || require('os').homedir();
  return path.join(base, 'Comissoes3D', 'eventos');
}

function atomicWriteJson(p, data) {
  const tmp = `${p}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, p);
}

function loadJson(p, def) {
  if (!fs.existsSync(p)) return def;
  return JSON.parse(fs.readFileSync(p, 'utf-8').replace(/^﻿/, ''));
}

function loadCfg(p) {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CFG));
  try {
    const d = loadJson(p, {});
    for (const k of Object.keys(DEFAULT_CFG)) if (k in d) cfg[k] = d[k];
    for (const k of Object.keys(d)) if (!(k in cfg)) cfg[k] = d[k];     // chaves extras (do app antigo) ficam
  } catch (_) { /* config quebrada: padrao */ }
  return Object.assign(cfg, CFG_FIXA);
}

const eventsDir = (cfg) => cfg.pasta_eventos || defaultEventsDir();

class Store {
  constructor(p) {
    this.path = p;
    this.data = { versao: 1, comissoes: [], atual_id: null, dias: {} };
    if (fs.existsSync(p)) Object.assign(this.data, loadJson(p, {}));
    this.dirty = false;
  }
  save() { atomicWriteJson(this.path, this.data); this.dirty = false; }
  get comissoes() { return this.data.comissoes; }
  get(cid) { return this.comissoes.find((c) => c.id === cid) || null; }
  fila() { return this.comissoes.filter((c) => c.status === 'fila'); }
  feitas() {
    return this.comissoes.filter((c) => c.status === 'feito')
      .sort((a, b) => String(b.concluido || '').localeCompare(String(a.concluido || '')));
  }
  atual() {
    const c = this.get(this.data.atual_id);
    if (c && c.status === 'fila') return c;
    const f = this.fila();
    this.data.atual_id = f.length ? f[0].id : null;
    return f[0] || null;
  }
  proximo(depoisDe) {
    const a = depoisDe || this.atual();
    return this.fila().find((c) => !a || c.id !== a.id) || null;
  }
  dia(d, create = false) {
    const k = typeof d === 'string' ? d : dayKey(d);
    const dias = this.data.dias;
    if (!(k in dias)) {
      if (!create) return { total: 0, por: {}, meta: 0 };
      dias[k] = { total: 0, por: {}, meta: 0 };
    }
    return dias[k];
  }
  add(fields) {
    const c = { id: crypto.randomBytes(5).toString('hex'), cliente: '', descricao: '', tipo: 'modelo', valor: 0.0,
      moeda: 'BRL', prazo: '', horas_est: 0.0, apelido: '', status: 'fila', segundos: 0.0, criado: nowIso(),
      concluido: null, origem: null, ...fields };
    this.comissoes.push(c);
    if (!this.data.atual_id) this.data.atual_id = c.id;
    this.dirty = true;
    return c;
  }
  update(cid, fields) {
    const c = this.get(cid);
    if (c) { Object.assign(c, fields); this.dirty = true; }
    return c;
  }
  remove(cid) {
    this.data.comissoes = this.comissoes.filter((c) => c.id !== cid);
    if (this.data.atual_id === cid) { this.data.atual_id = null; this.atual(); }
    this.dirty = true;
  }
  move(cid, delta) {
    const f = this.fila();
    const i = f.findIndex((c) => c.id === cid);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= f.length) return false;
    const lst = this.comissoes;
    const a = lst.indexOf(f[i]), b = lst.indexOf(f[j]);
    [lst[a], lst[b]] = [lst[b], lst[a]];
    this.dirty = true;
    return true;
  }
  /** Coloca cid na posicao `pos` da fila (arrastar e soltar). */
  reordenar(ids) {
    const fila = this.fila();
    const porId = new Map(fila.map((c) => [c.id, c]));
    const nova = ids.map((id) => porId.get(id)).filter(Boolean);
    for (const c of fila) if (!nova.includes(c)) nova.push(c);
    let k = 0;
    this.data.comissoes = this.comissoes.map((c) => (c.status === 'fila' ? nova[k++] : c));
    this.dirty = true;
  }
  setAtual(cid) {
    const c = this.get(cid);
    if (c && c.status === 'fila') { this.data.atual_id = cid; this.dirty = true; }
  }
  addTime(cid, sec, d, fase = '') {
    if (sec <= 0) return;
    const c = this.get(cid);
    if (!c) return;
    c.segundos = (c.segundos || 0) + sec;
    const rec = this.dia(d, true);
    rec.total += sec;
    rec.por[cid] = (rec.por[cid] || 0) + sec;
    if (fase) { rec.fases = rec.fases || {}; rec.fases[fase] = (rec.fases[fase] || 0) + sec; }
    this.dirty = true;
  }
  concluir(cid, origem = 'manual') {
    const c = this.get(cid);
    if (!c || c.status !== 'fila') return null;
    const snap = { cid, atual_id: this.data.atual_id, pos: this.comissoes.indexOf(c) };
    c.status = 'feito'; c.concluido = nowIso(); c.origem = origem;
    if (this.data.atual_id === cid) this.data.atual_id = null;
    this.atual();
    this.dirty = true;
    return snap;
  }
  desfazer(snap) {
    const c = this.get(snap.cid);
    if (!c) return false;
    c.status = 'fila'; c.concluido = null; c.origem = null;
    this.data.atual_id = snap.atual_id;
    this.dirty = true;
    return true;
  }
  reabrir(cid) {
    const c = this.get(cid);
    if (c) { c.status = 'fila'; c.concluido = null; c.origem = null; this.dirty = true; }
  }
}

module.exports = { defaultEventsDir, atomicWriteJson, loadJson, loadCfg, eventsDir, Store };
