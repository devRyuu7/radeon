'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { IDIOMAS, IDIOMAS_AUTO } = require('../src/main/idiomas');
const P = require('../src/main/personalidades');

const JS = path.join(__dirname, '..', 'src', 'renderer', 'js');

test('a lista do seletor (i18n.js) e a do processo principal batem', () => {
  const src = fs.readFileSync(path.join(JS, 'i18n.js'), 'utf8');
  const bloco = src.slice(src.indexOf('const LISTA = {'), src.indexOf('};', src.indexOf('const LISTA = {')));
  for (const [l, i] of Object.entries(IDIOMAS)) {
    const chave = /^[a-z]+$/.test(l) ? `${l}: ['` : `'${l}': ['`;
    assert.ok(bloco.includes(`${chave}${i.nome}', '${i.sigla}']`), `${l} diferente no i18n.js`);
  }
  assert.strictEqual((bloco.match(/\['/g) || []).length, Object.keys(IDIOMAS).length);
});

test('todo idioma tem dicionario do app e falas traduzidas', () => {
  for (const l of Object.keys(IDIOMAS_AUTO)) {
    const g = {};
    new Function('globalThis', 'window', fs.readFileSync(path.join(JS, `i18n_${l}.js`), 'utf8'))(g, undefined);
    const d = g['VX_DIC_' + l];
    assert.ok(d && Object.keys(d).length > 900, `${l}: dicionario do app incompleto`);
    for (const [pt, tr] of Object.entries(d)) {
      assert.strictEqual((tr.match(/#/g) || []).length, (pt.match(/#/g) || []).length, `${l}: # perdido em "${pt}"`);
    }
    const falas = require(`../src/main/falas_i18n/${l}.json`);
    const nf = Object.keys(falas).length;      // 0 = ainda na fila do tradutor (o Vertex fala em portugues)
    assert.ok(nf === 0 || nf > 500, `${l}: falas incompletas`);
  }
});

test('falas traduzidas mantem as variaveis e seguem o genero', () => {
  for (const l of Object.keys(IDIOMAS_AUTO)) {
    const falas = require(`../src/main/falas_i18n/${l}.json`);
    for (const [pt, tr] of Object.entries(falas)) {
      const vars = (pt.match(/\{(?!voc\}|mano\}|bem\}|orgulho\})\w+\}/g) || []).sort().join();
      for (const t of [].concat(tr)) assert.strictEqual((t.match(/\{\w+\}/g) || []).sort().join(), vars, `${l}: "${pt}" -> "${t}"`);
    }
  }
  const fr = P.fala(P.AUTO, 'ola', { eu: 'Vex', virg: '', idioma: 'fr' }, () => 0);
  const pt = P.fala(P.AUTO, 'ola', { eu: 'Vex', virg: '' }, () => 0);
  assert.notStrictEqual(fr, pt);
  assert.ok(!/\{\w+\}/.test(fr));
});

test('idioma que nao existe cai no portugues sem quebrar', () => {
  const a = P.fala(P.AUTO, 'ola', { eu: 'Vex', virg: '', idioma: 'xx' }, () => 0);
  const b = P.fala(P.AUTO, 'ola', { eu: 'Vex', virg: '' }, () => 0);
  assert.strictEqual(a, b);
  assert.strictEqual(P.fala(P.AUTO, 'ola', { eu: 'Vex', virg: '', idioma: '../../x' }, () => 0), b);
});
