// Gera os dicionarios do app (src/renderer/js/i18n_en.js e i18n_es.js) a partir de scripts/i18n_app.tsv.
'use strict';
const fs = require('fs');
const path = require('path');
const tsv = fs.readFileSync(path.join(__dirname, 'i18n_app.tsv'), 'utf8');
const dic = { en: {}, es: {} };
let n = 0;
for (const linha of tsv.split(/\r?\n/)) {
  if (!linha.trim() || linha.startsWith('# ') && linha.split('\t').length < 3) continue;
  const [pt, en, es] = linha.split('\t');
  if (!pt || en == null || es == null) { console.warn('linha incompleta:', linha); continue; }
  dic.en[pt] = en; dic.es[pt] = es; n++;
}
for (const l of ['en', 'es']) {
  const corpo = JSON.stringify(dic[l], null, 0).replace(/","/g, '",\n"');
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', `i18n_${l}.js`),
    `// gerado por scripts/gerar_i18n.js a partir de scripts/i18n_app.tsv (nao edite aqui)\n(typeof window !== 'undefined' ? window : globalThis).VX_DIC_${l} = ${corpo};\n`);
}
console.log(n, 'textos');
