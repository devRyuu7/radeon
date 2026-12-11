// Gera os dicionarios do app (src/renderer/js/i18n_<idioma>.js) e as falas traduzidas do Vertex
// (src/main/falas_i18n/<idioma>.json):
//   en/es  -> scripts/i18n_app.tsv (traducao feita a mao)
//   outros -> scripts/i18n_auto/<idioma>.json (Google Tradutor, gerado pelo scripts/traduzir_auto.js)
'use strict';
const fs = require('fs');
const path = require('path');
const { IDIOMAS_AUTO } = require('../src/main/idiomas');

const JS = path.join(__dirname, '..', 'src', 'renderer', 'js');
const FALAS = path.join(__dirname, '..', 'src', 'main', 'falas_i18n');
const AUTO = path.join(__dirname, 'i18n_auto');

const tsv = fs.readFileSync(path.join(__dirname, 'i18n_app.tsv'), 'utf8');
const dic = { en: {}, es: {} };
let n = 0;
for (const linha of tsv.split(/\r?\n/)) {
  if (!linha.trim() || linha.startsWith('# ') && linha.split('\t').length < 3) continue;
  const [pt, en, es] = linha.split('\t');
  if (!pt || en == null || es == null) { console.warn('linha incompleta:', linha); continue; }
  dic.en[pt] = en; dic.es[pt] = es; n++;
}
const auto = (l) => {
  const arq = path.join(AUTO, `${l}.json`);
  return fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8')) : { app: {}, falas: {} };
};
const corpo = (o) => JSON.stringify(o, null, 0).replace(/","/g, '",\n"').replace(/\],"/g, '],\n"');

fs.mkdirSync(FALAS, { recursive: true });
const resumo = [];
for (const [l, info] of Object.entries(IDIOMAS_AUTO)) {
  const a = auto(l);
  const d = info.manual ? dic[l] : (a.app || {});
  fs.writeFileSync(path.join(JS, `i18n_${l}.js`),
    `// gerado por scripts/gerar_i18n.js (nao edite aqui)\n(typeof window !== 'undefined' ? window : globalThis)[${JSON.stringify('VX_DIC_' + l)}] = ${corpo(d)};\n`);
  fs.writeFileSync(path.join(FALAS, `${l}.json`), corpo(a.falas || {}) + '\n');
  resumo.push(`${l} ${Object.keys(d).length}/${Object.keys(a.falas || {}).length}`);
}
console.log(n, 'textos ·', resumo.join(' · '));
