'use strict';

const path = require('path');

const { loadJson, atomicWriteJson } = require('./armazenamento');

/** Chave do projeto pessoal: caminho do .blend (minusculo) ou o nome. "" = arquivo nao salvo. */
function chaveProjeto(st) {
  if (!st) return '';
  if (st.arquivo) return path.win32.resolve(st.arquivo).toLowerCase();
  return String(st.projeto || '').trim().toLowerCase();
}

/** projetos.json: segundos de foco por projeto pessoal (fora das comissoes). */
class Projetos {
  constructor(p) {
    this.path = p;
    this.seg = {};
    try {
      const d = loadJson(p, {});
      if (d && d.segundos && typeof d.segundos === 'object') {
        for (const [k, v] of Object.entries(d.segundos)) if (typeof v === 'number') this.seg[k] = v;
      }
    } catch (_) { /* arquivo estragado: comeca do zero */ }
    this.dirty = false;
    this.salvo = Date.now();
  }
  get(chave) { return chave ? Math.floor(this.seg[chave] || 0) : 0; }
  add(chave, sec) { if (chave && sec > 0) { this.seg[chave] = (this.seg[chave] || 0) + sec; this.dirty = true; } }
  save(forcar = true) {
    if (!this.dirty || (!forcar && Date.now() - this.salvo < 60000)) return false;
    try { atomicWriteJson(this.path, { versao: 1, segundos: this.seg }); this.dirty = false; } catch (_) { /* ok */ }
    this.salvo = Date.now();
    return true;
  }
}

module.exports = { chaveProjeto, Projetos };
