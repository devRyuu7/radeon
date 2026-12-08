'use strict';

const { MOEDAS, TAXAS_BRL } = require('./constantes');

// ---- datas (strings 'AAAA-MM-DD' no fuso local)
const pad = (n) => String(n).padStart(2, '0');
function isoDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function today() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function fromIso(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 ? d : null;
}
function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function diffDays(a, b) { return Math.round((a - b) / 86400000); }         // a - b em dias
const weekday = (d) => (d.getDay() + 6) % 7;                               // 0 = segunda (como Python)
const dayKey = (d) => isoDate(d || today());
function nowIso() {
  const d = new Date();
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// ---- formatos
function fmtHm(sec) {
  sec = Math.floor(Math.max(0, sec || 0));
  return `${Math.floor(sec / 3600)}h${pad(Math.floor((sec % 3600) / 60))}`;
}
function fmtHms(sec) {
  sec = Math.floor(Math.max(0, sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}h${pad(m)}m${pad(s)}s` : `${m}m${pad(s)}s`;
}
function fmtDur(sec) {
  sec = Math.floor(Math.max(0, sec || 0));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}min`;
  return fmtHm(sec);
}
function fmtMoney(v) {
  const s = (Number(v) || 0).toFixed(2);
  let [int, dec] = s.split('.');
  const neg = int.startsWith('-');
  if (neg) int = int.slice(1);
  int = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${neg ? '-' : ''}${int},${dec}`;
}
function fmtValor(v, moeda = 'BRL') {
  moeda = MOEDAS.includes(moeda) ? moeda : 'BRL';
  if (moeda === 'ROBUX') return `${Math.round(Number(v) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} Robux`;
  const s = fmtMoney(v);
  return moeda === 'BRL' ? s : 'US$ ' + s.slice(3);
}
const valorC = (c) => fmtValor(c.valor, c.moeda || 'BRL');
function emReais(v, moeda = 'BRL', taxas = null) {
  moeda = MOEDAS.includes(moeda) ? moeda : 'BRL';
  const t = taxas || TAXAS_BRL;
  return (Number(v) || 0) * (Number(t[moeda]) || TAXAS_BRL[moeda]);
}
function fmtDate(iso) {
  const d = fromIso(iso);
  return d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}` : '';
}

function parseDate(text, ref) {
  const t = String(text || '').trim().toLowerCase();
  ref = ref || today();
  if (!t) return '';
  if (t === 'hoje') return isoDate(ref);
  if (t === 'amanha' || t === 'amanhã') return isoDate(addDays(ref, 1));
  let m = /^\+\s*(\d+)\s*d?$/.exec(t);
  if (m) return isoDate(addDays(ref, +m[1]));
  if (fromIso(t)) return t;
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t);
  if (!m) throw new Error('Prazo inválido. Use dd/mm/aaaa, dd/mm ou +N (dias).');
  const d = +m[1], mo = +m[2];
  const valida = (y) => {
    const x = new Date(y, mo - 1, d);
    if (x.getMonth() !== mo - 1 || x.getDate() !== d) throw new Error('Prazo inválido. Use dd/mm/aaaa, dd/mm ou +N (dias).');
    return x;
  };
  if (m[3]) {
    let y = +m[3];
    if (y < 100) y += 2000;
    return isoDate(valida(y));
  }
  let cand = valida(ref.getFullYear());
  if (cand < addDays(ref, -30)) cand = valida(ref.getFullYear() + 1);
  return isoDate(cand);
}

function parseMoney(text) {
  let t = String(text || '').trim().replace('R$', '').replace(/ /g, '');
  if (!t) return 0.0;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const v = Number(t);
  if (Number.isNaN(v)) throw new Error(`valor inválido: ${text}`);
  return v;
}

function parseHours(text) {
  const t = String(text || '').trim().toLowerCase().replace(/ /g, '');
  if (!t) return 0.0;
  let m = /^(\d+)h(\d{1,2})?m?$/.exec(t);
  if (m) return +m[1] + (+(m[2] || 0)) / 60;
  m = /^(\d+):(\d{1,2})$/.exec(t);
  if (m) return +m[1] + (+m[2]) / 60;
  m = /^(\d+)min?$/.exec(t);
  if (m) return +m[1] / 60;
  const v = Number(t.replace(/h+$/, '').replace(',', '.'));
  if (Number.isNaN(v)) throw new Error(`horas inválidas: ${text}`);
  return v;
}

function semAcento(s) { return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, ''); }
function norm(text) { return semAcento(text).toLowerCase().replace(/[\s_\-.]+/g, ''); }

function matchCommission(text, comissoes) {
  if (!text) return null;
  const t = norm(String(text).replace(/blender\s*[\d.]*/gi, ' '));
  let best = null;
  for (const c of comissoes) {
    const ap = norm(c.apelido || '');
    if (ap.length >= 2 && t.includes(ap) && (best === null || ap.length > norm(best.apelido).length)) best = c;
  }
  return best;
}

module.exports = {
  isoDate, today, fromIso, addDays, diffDays, weekday, dayKey, nowIso, fmtHm, fmtHms, fmtDur, fmtMoney,
  fmtValor, valorC, emReais, fmtDate, parseDate, parseMoney, parseHours, semAcento, norm, matchCommission,
};
