// Traducao automatica (Google Tradutor) dos textos do app e das falas do Vertex pros idiomas que nao tem traducao feita
// a mao (en/es continuam vindo do i18n_app.tsv). Guarda tudo em cache (scripts/i18n_auto/*.json): rodar de novo so
// traduz o que e novo. Depois rode `node scripts/gerar_i18n.js` pra gerar os dicionarios do app.
//   node scripts/traduzir_auto.js            -> traduz o que falta em todos os idiomas
//   node scripts/traduzir_auto.js fr ja      -> so esses
'use strict';
const fs = require('fs');
const path = require('path');
const { IDIOMAS_TRADUZIR: IDIOMAS_AUTO } = require('../src/main/idiomas');

const PASTA = path.join(__dirname, 'i18n_auto');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- protege o que nao pode ser traduzido ({nome}, #, @usuario) trocando por [1], [2]... e devolve depois
// nomes de marca/programa tambem ficam como estao (o tradutor fazia Vertex -> "Sommet", Discord -> "Discorde")
const MARCAS = 'Vertex|Vex|Discord|Blender|Pinterest|Windows|Spotify|YouTube|Twitch|Fish|Giphy|Gmail|Google|Photoshop|ZBrush|Substance';
const PROTEGER = new RegExp(`\\{\\w+\\}|@[\\w.]+|#|\\b(?:${MARCAS})\\b`, 'g');
const TEM_MARCA = new RegExp(`\\b(?:${MARCAS})\\b`);
function proteger(s) {
  const toks = [];
  const t = s.replace(PROTEGER, (m) => { toks.push(m); return `[${toks.length}]`; });
  return { t, toks };
}
function devolver(tr, toks) {
  let ok = true;
  const usados = new Set();
  let r = tr.replace(/\[\s*(\d+)\s*\]/g, (m, n) => { const i = Number(n) - 1; if (toks[i] == null) { ok = false; return m; } usados.add(i); return toks[i]; });
  if (usados.size !== toks.length) ok = false;
  r = r.replace(/\s+/g, ' ').trim();
  return ok ? r : null;
}

async function google(texto, tl) {
  for (let tentativa = 0; tentativa < 8; tentativa++) {
    try {
      const r = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=pt&tl=${encodeURIComponent(tl)}&dt=t`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: 'q=' + encodeURIComponent(texto),
      });
      if (r.status === 429 || r.status >= 500) throw new Error('http ' + r.status);
      const d = await r.json();
      return (d[0] || []).map((x) => x[0] || '').join('');
    } catch (e) {
      await espera(Math.min(60000, 4000 * 2 ** tentativa));   // o Google segura quem pede rapido demais
    }
  }
  throw new Error('Google Tradutor nao respondeu');
}

/** Traduz uma lista de textos (em lotes separados por linha). Devolve array com a traducao ou null quando falhou. */
async function traduzirLista(textos, tl, aoAndar) {
  const prot = textos.map(proteger);
  const out = new Array(textos.length).fill(null);
  let i = 0;
  while (i < textos.length) {
    const lote = [];
    let tam = 0;
    while (i < textos.length && (lote.length === 0 || tam + prot[i].t.length < 3500) && lote.length < 60) { lote.push(i); tam += prot[i].t.length + 1; i++; }
    let linhas;
    try {
      linhas = (await google(lote.map((k) => prot[k].t).join('\n'), tl)).split('\n');
      if (linhas.length !== lote.length) {          // o tradutor juntou/quebrou linha: vai um por um
        linhas = [];
        for (const k of lote) { linhas.push((await google(prot[k].t, tl)).replace(/\n/g, ' ')); await espera(400); }
      }
    } catch (e) {                                    // desistiu: devolve o que ja tem (o cache guarda; rodar de novo continua)
      console.warn(`\n${tl}: ${e.message} (parou em ${i}/${textos.length})`);
      return out;
    }
    lote.forEach((k, j) => { out[k] = devolver(linhas[j] || '', prot[k].toks); });
    if (aoAndar) aoAndar(i, textos.length);
    await espera(4000);
  }
  return out;
}

// ---- o que traduzir
function textosDoApp() {
  const tsv = fs.readFileSync(path.join(__dirname, 'i18n_app.tsv'), 'utf8');
  const lista = [];
  for (const linha of tsv.split(/\r?\n/)) {
    if (!linha.trim() || linha.startsWith('# ') && linha.split('\t').length < 3) continue;
    const pt = linha.split('\t')[0];
    if (pt) lista.push(pt);
  }
  return [...new Set(lista)];
}
// falas: cada uma vai com o vocativo/genero ja colocado (masculino e feminino), o resto ({eu}, {mins}...) fica protegido
const GENERO = { M: { mano: 'mano', bem: 'Bem-vindo', orgulho: 'orgulhoso' }, F: { mano: 'mana', bem: 'Bem-vinda', orgulho: 'orgulhosa' } };
function falasPraTraduzir() {
  const P = require('../src/main/personalidades.js');
  const itens = new Map();     // chave (molde em pt) -> { M: texto, F: texto|null }
  for (const [sot, chaves] of Object.entries(P.FALAS)) {
    const voc = P.PERSONALIDADES[sot].voc;
    for (const lista of Object.values(chaves)) {
      for (const t of lista) {
        if (itens.has(t)) continue;
        const encher = (g, v) => t.replace(/\{(voc|mano|bem|orgulho)\}/g, (m, k) => (k === 'voc' ? v : GENERO[g][k]));
        const gen = /\{(voc|mano|bem|orgulho)\}/.test(t);
        itens.set(t, { M: encher('M', voc[0]), F: gen ? encher('F', voc[1]) : null });
      }
    }
  }
  return itens;
}

async function main() {
  fs.mkdirSync(PASTA, { recursive: true });
  const pedidos = process.argv.slice(2);
  const alvo = Object.entries(IDIOMAS_AUTO).filter(([l]) => !pedidos.length || pedidos.includes(l));
  const app = textosDoApp();
  const falas = falasPraTraduzir();
  for (const [l, info] of alvo) {
    const arq = path.join(PASTA, `${l}.json`);
    const cache = fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8')) : {};
    cache.app = cache.app || {}; cache.falas = cache.falas || {};
    // traducao antiga que estragou nome de marca: refaz
    for (const sec of [cache.app, cache.falas]) {
      for (const [k, v] of Object.entries(sec)) {
        const m = k.match(new RegExp(TEM_MARCA.source, 'g'));
        if (m && [].concat(v).some((x) => m.some((nome) => !String(x).includes(nome)))) delete sec[k];
      }
    }
    const salvar = () => fs.writeFileSync(arq, JSON.stringify(cache, null, 0).replace(/","/g, '",\n"').replace(/\],"/g, '],\n"') + '\n');

    const faltaApp = info.manual ? [] : app.filter((t) => cache.app[t] == null);   // en/es: o app vem do tsv (a mao)
    if (faltaApp.length) {
      const tr = await traduzirLista(faltaApp, info.google, (a, b) => process.stdout.write(`\r${l} app ${a}/${b}   `));
      faltaApp.forEach((t, k) => { if (tr[k]) cache.app[t] = tr[k]; });
      salvar();
    }
    const faltaFalas = [...falas.entries()].filter(([t]) => cache.falas[t] == null);
    if (faltaFalas.length) {
      const textos = [], ref = [];
      for (const [t, v] of faltaFalas) { textos.push(v.M); ref.push([t, 0]); if (v.F) { textos.push(v.F); ref.push([t, 1]); } }
      const tr = await traduzirLista(textos, info.google, (a, b) => process.stdout.write(`\r${l} falas ${a}/${b}   `));
      const junta = {};
      ref.forEach(([t, g], k) => { (junta[t] = junta[t] || [null, null])[g] = tr[k]; });
      for (const [t, [m, f]] of Object.entries(junta)) {
        if (!m) continue;
        cache.falas[t] = falas.get(t).F ? [m, f || m] : m;
      }
      salvar();
    }
    console.log(`\r${l}: app ${Object.keys(cache.app).length}/${app.length} · falas ${Object.keys(cache.falas).length}/${falas.size}          `);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
