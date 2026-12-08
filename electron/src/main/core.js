// Logica do RADEON sem interface: dados, timer, metas, eventos do add-on, entregas.
// Porte fiel do core.py (mesmo formato de dados.json / config.json, entao os dados do app antigo valem aqui).
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MOEDAS = ['BRL', 'USD', 'ROBUX'];
const MOEDA_TXT = { BRL: 'R$', USD: 'US$', ROBUX: 'Robux' };
const TAXAS_BRL = { BRL: 1.0, USD: 5.40, ROBUX: 0.0189 };
const TIPOS = ['modelo', 'rig', 'textura', 'render', 'animação', 'cenário', 'personagem', 'outro'];
const MODOS = ['perguntar', 'auto', 'ignorar'];

function defaultEventsDir() {
  const base = process.env.APPDATA || require('os').homedir();
  return path.join(base, 'Comissoes3D', 'eventos');
}

const DEFAULT_CFG = {
  overlay_pos: null, overlay_visivel: true, janela_pos: null,
  ocio_seg: 120, exigir_processo_blender: true, meta_minima_h: 0.0, horas_max_dia: 8.0,
  dias_trabalho: [0, 1, 2, 3, 4, 5],          // 0 = segunda ... 6 = domingo
  pasta_eventos: '', pasta_entregas: '',
  ao_renderizar: 'perguntar', ao_exportar: 'perguntar', ao_entregar_pasta: 'auto',
  notificacao_windows: true, sons: true, volume_sons: 'médio',
  webhook_url: '', discord_ao_concluir: true, n8n_url: '', n8n_segredo: '',
  taxas_brl: { ...TAXAS_BRL },
  vigiar_procrastinacao: true, procrastinacao_min: 3, apps_liberados: 'discord', apps_trabalho_extra: '',
  x_minimiza: false, avisar_amigo_online: true,
  discord_presence: true, discord_procrastinacao: true, discord_mostrar_projeto: true, discord_app_id: '',
  presenca_modo: 'auto', mostrar_atividade: true, compartilhar_tela: false,
  tema_cor: '', fundo_imagem: '', fundo_modo: 'banner', fundo_intensidade: 35, janela_opacidade: 100,
};

// ------------------------------------------------------------------ util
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
  return cfg;
}

const eventsDir = (cfg) => cfg.pasta_eventos || defaultEventsDir();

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

// ------------------------------------------------------------------ qual app esta em foco
const APPS_TRABALHO = [
  [['blender'], 'Blender', 'modelagem', 'modelando'],
  [['substance 3d painter', 'substance painter', 'substancepainter'], 'Substance Painter', 'pintura', 'pintando'],
  [['substance 3d designer', 'substance designer'], 'Substance Designer', 'materiais', 'criando materiais'],
  [['substance 3d sampler', 'substance sampler'], 'Substance Sampler', 'materiais', 'criando materiais'],
  [['zbrush'], 'ZBrush', 'escultura', 'esculpindo o high poly'],
  [['mudbox'], 'Mudbox', 'escultura', 'esculpindo'],
  [['toolbag', 'marmoset'], 'Marmoset Toolbag', 'render', 'renderizando'],
  [['rizomuv'], 'RizomUV', 'uv', 'abrindo as UVs'],
  [['pureref'], 'PureRef', 'referencias', 'olhando as referências'],
  [['robloxstudio'], 'Roblox Studio', 'teste', 'testando no Roblox Studio'],
  [['maya'], 'Maya', 'modelagem', 'modelando'],
  [['3dsmax'], '3ds Max', 'modelagem', 'modelando'],
  [['houdini', 'houdinifx'], 'Houdini', 'modelagem', 'modelando'],
  [['photoshop'], 'Photoshop', 'textura', 'editando as texturas'],
];
const APPS_SISTEMA = new Set(['explorer', 'applicationframehost', 'shellexperiencehost', 'searchhost', 'searchapp',
  'startmenuexperiencehost', 'lockapp', 'taskmgr', 'textinputhost', 'systemsettings', 'openwith', 'rundll32',
  'dllhost', 'consent', 'pickerhost', 'snippingtool', 'screenclippinghost', 'shellhost', 'radeon',
  'desinstalar radeon', 'radeon-instalador', 'python', 'pythonw', 'electron']);
const NAVEGADORES = { brave: 'Brave', chrome: 'Chrome', msedge: 'Edge', firefox: 'Firefox', opera: 'Opera',
  opera_gx: 'Opera GX', vivaldi: 'Vivaldi', arc: 'Arc', iexplore: 'Internet Explorer' };
const SITES = [['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['instagram', 'Instagram'], ['twitter', 'X (Twitter)'],
  ['netflix', 'Netflix'], ['twitch', 'Twitch'], ['reddit', 'Reddit'], ['facebook', 'Facebook'],
  ['whatsapp', 'WhatsApp'], ['kwai', 'Kwai'], ['prime video', 'Prime Video'], ['disney+', 'Disney+'],
  ['shopee', 'Shopee'], ['mercado livre', 'Mercado Livre'], ['roblox', 'Roblox']];
const APPS_CONHECIDOS = { whatsapp: 'WhatsApp', tiktok: 'TikTok', instagram: 'Instagram', spotify: 'Spotify',
  steam: 'Steam', steamwebhelper: 'Steam', telegram: 'Telegram', netflix: 'Netflix',
  epicgameslauncher: 'Epic Games', robloxplayerbeta: 'Roblox', valorant: 'Valorant',
  leagueclient: 'League of Legends', 'fortniteclient-win64-shipping': 'Fortnite', minecraft: 'Minecraft',
  javaw: 'Minecraft' };

const lista = (txt) => String(txt || '').split(/[,;\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
const titleCase = (s) => s.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
const baseExe = (exe) => path.win32.basename(exe || '').replace(/\.[^.]*$/, '').toLowerCase();

function isBlender(title, exe, exigirProcesso = true) {
  if (!String(title || '').toLowerCase().includes('blender')) return false;
  if (exe) return path.win32.basename(exe).toLowerCase().includes('blender') || !exigirProcesso;
  return true;
}

function classificar(titulo, exe, cfg = {}) {
  const t = String(titulo || '').trim();
  const tl = t.toLowerCase();
  const base = baseExe(exe);
  const nada = { tipo: 'nada', nome: '', fase: '', verbo: '' };
  if (!base && !t) return nada;
  for (const [trechos, nome, fase, verbo] of APPS_TRABALHO) {
    if (base && trechos.some((x) => base.includes(x))) return { tipo: 'trabalho', nome, fase, verbo };
  }
  for (const x of lista(cfg.apps_trabalho_extra)) {
    if (base.includes(x) || (x && tl.includes(x))) return { tipo: 'trabalho', nome: titleCase(x), fase: 'outro', verbo: 'trabalhando' };
  }
  if (isBlender(t, exe, cfg.exigir_processo_blender ?? true)) {
    return { tipo: 'trabalho', nome: 'Blender', fase: 'modelagem', verbo: 'modelando' };
  }
  for (const x of lista(cfg.apps_liberados ?? 'discord')) {
    if (base.includes(x) || tl.includes(x)) {
      const nome = !base.includes(x) ? titleCase(x) : (t || base).split(' - ').pop().slice(0, 30);
      return { tipo: 'liberado', nome, fase: '', verbo: '' };
    }
  }
  if (APPS_SISTEMA.has(base) && base !== 'applicationframehost') return { tipo: 'sistema', nome: '', fase: '', verbo: '' };
  if (base in NAVEGADORES || base === 'applicationframehost' || base in APPS_CONHECIDOS) {
    const site = (SITES.find(([tr]) => tl.includes(tr)) || [])[1] || '';
    if (base === 'applicationframehost' && !site) return { tipo: 'sistema', nome: '', fase: '', verbo: '' };
    return { tipo: 'distracao', nome: site || NAVEGADORES[base] || APPS_CONHECIDOS[base] || base, fase: '', verbo: '' };
  }
  if (!base) return nada;
  const site = (SITES.find(([tr]) => tl.includes(tr)) || [])[1] || '';
  return { tipo: 'distracao', nome: site || (t ? t.split(' - ').pop().trim().slice(0, 30) : titleCase(base)), fase: '', verbo: '' };
}

class Vigia {
  constructor(cfg) {
    this.cfg = cfg; this.seg = 0; this.onde = ''; this.avisos = 0; this.ultimoAviso = null;
    this.ultimoTrabalho = null; this.last = null; this.distraido = false;
  }
  tick(now, classe, idle, temFila) {
    const dt = this.last === null ? 0 : Math.max(0, Math.min(now - this.last, 5));
    this.last = now;
    if (classe.tipo === 'trabalho') {
      const ev = this.avisos ? ['voltou', this.onde, this.seg] : null;
      Object.assign(this, { ultimoTrabalho: now, seg: 0, avisos: 0, ultimoAviso: null, distraido: false });
      return ev;
    }
    if (!(this.cfg.vigiar_procrastinacao ?? true)) { this.distraido = false; return null; }
    const emSessao = temFila && this.ultimoTrabalho !== null && now - this.ultimoTrabalho < Vigia.SESSAO;
    if (!emSessao) { this.seg = 0; this.avisos = 0; this.distraido = false; return null; }
    if (classe.tipo !== 'distracao' || idle >= Number(this.cfg.ocio_seg ?? 120)) { this.distraido = false; return null; }
    this.seg += dt;
    this.onde = classe.nome || 'outra coisa';
    this.distraido = this.seg >= 20;
    const limite = Math.max(0.5, Number(this.cfg.procrastinacao_min || 3)) * 60;
    if (this.seg >= limite && (this.ultimoAviso === null || now - this.ultimoAviso >= Vigia.REPETIR)) {
      this.avisos += 1;
      this.ultimoAviso = now;
      return ['procrastinando', this.onde, this.seg, this.avisos];
    }
    return null;
  }
}
Vigia.SESSAO = 45 * 60;
Vigia.REPETIR = 5 * 60;

// ------------------------------------------------------------------ adicionar rapido
const DIAS = { seg: 0, segunda: 0, ter: 1, terca: 1, qua: 2, quarta: 2, qui: 3, quinta: 3, sex: 4, sexta: 4,
  sab: 5, sabado: 5, dom: 6, domingo: 6 };
const TIPO_ALIAS = { modelo: 'modelo', modelagem: 'modelo', rig: 'rig', rigging: 'rig', textura: 'textura',
  texturizacao: 'textura', render: 'render', animacao: 'animação', anim: 'animação', cenario: 'cenário',
  personagem: 'personagem', char: 'personagem' };
const MOEDA_ALIAS = { usd: 'USD', dolar: 'USD', dolares: 'USD', 'us$': 'USD', 'u$': 'USD', $: 'USD', robux: 'ROBUX',
  rbx: 'ROBUX', reais: 'BRL', real: 'BRL', brl: 'BRL', 'r$': 'BRL' };
const plain = (w) => semAcento(w).toLowerCase().trim().replace(/^[.,;]+|[.,;]+$/g, '');

function parseQuick(text, ref) {
  ref = ref || today();
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (!words.length) throw new Error('Escreva algo como: Ana dragão 850 sexta 12h');
  const out = { cliente: words[0].replace(/[,;]+$/, ''), descricao: '', tipo: 'modelo', valor: 0.0, prazo: '',
    horas_est: 0.0, apelido: '', moeda: 'BRL' };
  const desc = [];
  let tipoSet = false;
  const resto = words.slice(1);
  resto.forEach((w, i) => {
    const p = plain(w);
    if (!p) return;
    if (p in MOEDA_ALIAS) { out.moeda = MOEDA_ALIAS[p]; return; }
    const mm = /^(us\$|u\$|\$|r\$)?([\d.,]*\d)(usd|dolar(?:es)?|robux|rbx|reais|brl)?$/.exec(p);
    const nxt = i + 1 < resto.length ? plain(resto[i + 1]) : '';
    if (mm && !out.valor && (mm[1] || mm[3] || nxt in MOEDA_ALIAS)) {
      const moeda = MOEDA_ALIAS[mm[1] || mm[3] || nxt] || 'BRL';
      let v = 0;
      try { v = moeda === 'ROBUX' ? Number(mm[2].replace(/[.,]/g, '')) : parseMoney(mm[2]); } catch (_) { v = 0; }
      if (v > 0) { out.valor = v; out.moeda = moeda; return; }
    }
    if (/^(r\$\s*[\d.,]+|[\d.]+,\d{2}|\d{2,}(?:[.,]\d+)?)$/.test(p) && !out.valor
        && !/^\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?$/.test(p)) {
      let v = 0;
      try { v = parseMoney(p.replace('r$', '')); } catch (_) { v = 0; }
      if (v >= 30 || p.startsWith('r$')) { out.valor = v; return; }
    }
    if (/^(\d+([.,]\d+)?h(\d{1,2})?(min|m)?|\d+min)$/.test(p)) {
      try { out.horas_est = parseHours(p.replace(',', '.')); return; } catch (_) { /* segue */ }
      const m2 = /^(\d+(?:\.\d+)?)h/.exec(p.replace(',', '.'));
      if (m2) { out.horas_est = Number(m2[1]); return; }
    }
    if (p in DIAS) {
      const n = ((DIAS[p] - weekday(ref)) % 7 + 7) % 7 || 7;
      out.prazo = isoDate(addDays(ref, n));
      return;
    }
    if (p === 'hoje' || p === 'amanha' || /^(\+\d+d?|\d{1,2}\/\d{1,2}(\/\d{2,4})?)$/.test(p)) {
      out.prazo = parseDate(p, ref);
      return;
    }
    if (p in TIPO_ALIAS && !tipoSet) {
      out.tipo = TIPO_ALIAS[p]; tipoSet = true;
      if (!desc.length) desc.push(w);
      return;
    }
    if (/^\d+([.,]\d+)?$/.test(p) && !out.horas_est) { out.horas_est = Number(p.replace(',', '.')); return; }
    desc.push(w);
  });
  out.descricao = desc.join(' ');
  if (desc.length) {
    const alvo = !tipoSet || desc.length === 1 ? desc[0] : desc[desc.length - 1];
    out.apelido = plain(alvo).replace(/[^a-z0-9]/g, '');
  }
  return out;
}

// ------------------------------------------------------------------ dados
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

// ------------------------------------------------------------------ metas
function diasUteis(inicio, fim, diasTrab) {
  if (fim < inicio) return 0;
  const total = Math.min(diffDays(fim, inicio) + 1, 3660);
  let n = 0;
  for (let i = 0; i < total; i++) if (diasTrab.has(weekday(addDays(inicio, i)))) n += 1;
  return n;
}

function calcMetas(store, cfg, hoje) {
  hoje = hoje || today();
  const diasTrab = new Set(cfg.dias_trabalho && cfg.dias_trabalho.length ? cfg.dias_trabalho : [0, 1, 2, 3, 4, 5, 6]);
  const feitoHoje = store.dia(hoje).por;
  const itens = [], atrasados = [], semPrazo = [];
  for (const c of store.comissoes) {
    if (c.status !== 'fila' && !(c.status === 'feito' && c.id in feitoHoje)) continue;
    const est = Number(c.horas_est || 0) * 3600;
    const antes = (c.segundos || 0) - (feitoHoje[c.id] || 0);
    let resto = Math.max(0, est - antes);
    if (c.status === 'feito') resto = Math.min(resto, feitoHoje[c.id] || 0);
    const prazo = fromIso(c.prazo);
    if (!prazo) { semPrazo.push(c); continue; }
    if (prazo < hoje && c.status === 'fila') atrasados.push(c);
    itens.push([prazo, resto, c]);
  }
  itens.sort((a, b) => a[0] - b[0]);
  const hojeUtil = diasTrab.has(weekday(hoje));
  let necessario = 0, acum = 0, critico = null;
  const linhas = [];
  for (const [prazo, resto, c] of itens) {
    acum += resto;
    const dias = Math.max(1, diasUteis(hoje, prazo > hoje ? prazo : hoje, diasTrab));
    const ritmo = acum / dias;
    linhas.push({ c, prazo: isoDate(prazo), dias: diffDays(prazo, hoje), resto, dias_uteis: dias, ritmo });
    if (ritmo > necessario) { necessario = ritmo; critico = c; }
  }
  const meta = Math.max(necessario, Number(cfg.meta_minima_h || 0) * 3600);
  return { meta: hojeUtil ? meta : 0, necessario, folga: !hojeUtil, atrasados,
    risco: necessario > Number(cfg.horas_max_dia || 24) * 3600, critico, linhas, sem_prazo: semPrazo };
}

function sequencia(store, cfg, hoje) {
  hoje = hoje || today();
  const diasTrab = new Set(cfg.dias_trabalho && cfg.dias_trabalho.length ? cfg.dias_trabalho : [0, 1, 2, 3, 4, 5, 6]);
  const dias = store.data.dias;
  const chaves = Object.keys(dias).filter((k) => fromIso(k));
  if (!chaves.length) return 0;
  const primeiro = fromIso(chaves.sort()[0]);
  let n = 0;
  let rec = dias[dayKey(hoje)];
  if (rec && rec.meta > 0 && rec.total >= rec.meta) n += 1;
  let d = addDays(hoje, -1);
  while (d >= primeiro) {
    rec = dias[dayKey(d)];
    if (rec && rec.meta > 0) {
      if (rec.total >= rec.meta) n += 1; else break;
    } else if (diasTrab.has(weekday(d)) && !rec) break;
    d = addDays(d, -1);
  }
  return n;
}

function resumoHistorico(store, taxas) {
  const feitas = store.feitas();
  const horas = feitas.reduce((s, c) => s + (c.segundos || 0), 0) / 3600;
  const valor = feitas.reduce((s, c) => s + emReais(c.valor, c.moeda, taxas), 0);
  const comEst = feitas.filter((c) => c.horas_est);
  const dentro = comEst.filter((c) => (c.segundos || 0) / 3600 <= Number(c.horas_est)).length;
  return { qtd: feitas.length, horas, valor, rph: horas > 0.01 ? valor / horas : 0,
    dentro_est: comEst.length ? dentro / comEst.length : null };
}

/**
 * Tempo das comissoes entregues que nao foi contado pelo timer (trabalhos antigos que a pessoa cadastrou com as horas):
 * espalha pra tras a partir do dia da entrega, no maximo 8h por dia (contando o que o timer ja marcou nesses dias).
 * So entra no mapa de dias; o ranking de foco continua so com o tempo medido.
 */
function diasEstimados(store, maxDia = 8 * 3600) {
  const dias = store.data.dias || {};
  const medido = {};
  for (const r of Object.values(dias)) for (const [cid, s] of Object.entries(r.por || {})) medido[cid] = (medido[cid] || 0) + s;
  const usado = {};
  for (const [k, r] of Object.entries(dias)) if (r && r.total) usado[k] = r.total;
  const out = {};
  const feitas = store.feitas().filter((c) => /^\d{4}-\d{2}-\d{2}/.test(String(c.concluido || '')));
  for (const c of feitas) {
    let falta = Math.max(0, Number(c.segundos || 0) - (medido[c.id] || 0));
    let d = fromIso(String(c.concluido).slice(0, 10));
    for (let i = 0; falta > 0 && d && i < 120; i++, d = addDays(d, -1)) {
      const k = isoDate(d);
      const cabe = Math.max(0, maxDia - (usado[k] || 0));
      if (!cabe) continue;
      const pos = Math.min(cabe, falta);
      usado[k] = (usado[k] || 0) + pos; out[k] = (out[k] || 0) + pos; falta -= pos;
    }
  }
  return out;
}

function statsDiarios(store, n = 371) {
  const desde = isoDate(addDays(today(), -n));
  const out = {};
  for (const [k, r] of Object.entries(store.data.dias || {})) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(k) && k >= desde && r.total) out[k] = Math.floor(r.total);
  }
  for (const [k, s] of Object.entries(diasEstimados(store))) if (k >= desde) out[k] = Math.floor((out[k] || 0) + s);
  return out;
}

function statsMensais(store) {
  const out = {};
  const mes = (k) => (out[k] = out[k] || { foco_seg: 0, entregas: 0, faturamento: { BRL: 0, USD: 0, ROBUX: 0 } });
  for (const [k, rec] of Object.entries(store.data.dias || {})) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(k) && rec.total) mes(k.slice(0, 7)).foco_seg += Math.floor(rec.total);
  }
  for (const c of store.feitas()) {
    const k = String(c.concluido || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(k)) continue;
    const r = mes(k);
    r.entregas += 1;
    const moeda = MOEDAS.includes(c.moeda) ? c.moeda : 'BRL';
    r.faturamento[moeda] = Math.round((r.faturamento[moeda] + Number(c.valor || 0)) * 100) / 100;
  }
  return out;
}

// ------------------------------------------------------------------ eventos do add-on
function readEvents(folder) {
  const out = [];
  if (!folder || !fs.existsSync(folder)) return out;
  for (const name of fs.readdirSync(folder).sort()) {
    if (!name.toLowerCase().endsWith('.json')) continue;
    const p = path.join(folder, name);
    try {
      const ev = JSON.parse(fs.readFileSync(p, 'utf-8'));
      fs.unlinkSync(p);
      if (ev && typeof ev === 'object' && !Array.isArray(ev)) out.push(ev);
    } catch (_) {
      try { if (Date.now() - fs.statSync(p).mtimeMs > 30000) fs.renameSync(p, p + '.ruim'); } catch (_e) { /* ok */ }
    }
  }
  return out;
}

// ------------------------------------------------------------------ pasta de entregas
const IGNORAR_EXT = ['.tmp', '.part', '.crdownload', '.partial', '.blend1', '.blend@', '.ini', '.db'];

class FolderWatcher {
  constructor() { this.folder = null; this.known = new Map(); this.growing = new Map(); }
  _list(folder) {
    const files = new Map();
    const walk = (dir, depth) => {
      let ents = [];
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of ents) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (depth < 1) walk(p, depth + 1); continue; }
        if (/^[~.]/.test(e.name) || IGNORAR_EXT.some((x) => e.name.toLowerCase().endsWith(x))) continue;
        try { const st = fs.statSync(p); files.set(p, `${st.size}|${st.mtimeMs}`); } catch (_) { /* sumiu */ }
      }
    };
    walk(folder, 0);
    return files;
  }
  scan(folder) {
    if (!folder || !fs.existsSync(folder)) { this.folder = null; return []; }
    const files = this._list(folder);
    if (folder !== this.folder) { this.folder = folder; this.known = files; this.growing = new Map(); return []; }
    const novos = [];
    for (const [p, sig] of files) {
      if (this.known.get(p) === sig) continue;
      const size = sig.split('|')[0];
      if (this.growing.get(p) === size) { novos.push(p); this.known.set(p, sig); this.growing.delete(p); }
      else this.growing.set(p, size);
    }
    return novos;
  }
}

// ------------------------------------------------------------------ Discord / n8n
function validWebhook(url) {
  return typeof url === 'string' && ['https://discord.com/api/webhooks/', 'https://discordapp.com/api/webhooks/',
    'https://ptb.discord.com/api/webhooks/', 'https://canary.discord.com/api/webhooks/'].some((p) => url.startsWith(p));
}

async function sendWebhook(url, title, fields, color = 0xFF1F3D) {
  const payload = { username: 'RADEON', embeds: [{ title, color,
    fields: fields.map(([name, value]) => ({ name, value: String(value), inline: true })),
    timestamp: new Date().toISOString() }] };
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json',
        'User-Agent': 'DiscordBot (radeon, 2.0)' }, body: JSON.stringify(payload) });
      if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 2000)); continue; }
      return r.ok ? `enviado ${new Date().toTimeString().slice(0, 5)}` : `erro ${r.status}`;
    } catch (_) {
      await new Promise((ok) => setTimeout(ok, 2000));
    }
  }
  return 'erro de conexão';
}

function validN8n(url) {
  try {
    const u = new URL(String(url || '').trim());
    return ['http:', 'https:'].includes(u.protocol) && !!u.hostname && !validWebhook(url);
  } catch (_) {
    return false;
  }
}

function comissaoJson(c, taxas) {
  if (!c) return null;
  const seg = Number(c.segundos || 0);
  const valor = Number(c.valor || 0), moeda = c.moeda || 'BRL';
  const brl = emReais(valor, moeda, taxas);
  return { id: c.id, cliente: c.cliente || '', descricao: c.descricao || '', tipo: c.tipo || '', valor, moeda,
    valor_texto: fmtValor(valor, moeda), valor_brl: Math.round(brl * 100) / 100, prazo: c.prazo || '',
    horas_estimadas: Number(c.horas_est || 0), horas_trabalhadas: Math.round(seg / 36) / 100,
    reais_por_hora: seg > 36 ? Math.round(brl / (seg / 3600) * 100) / 100 : null, apelido: c.apelido || '',
    status: c.status || '', criado: c.criado, concluido: c.concluido, origem: c.origem };
}

async function sendN8n(url, evento, dados, segredo = '', usuario = '') {
  const corpo = { app: 'RADEON', versao: 1, evento, quando: new Date().toISOString(), usuario: usuario || '',
    dados: dados || {} };
  const h = { 'Content-Type': 'application/json', 'User-Agent': 'RADEON-App/2.0' };
  if (segredo) h['X-RADEON-Segredo'] = segredo;
  let msg = 'erro de conexão';
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify(corpo) });
      if (r.ok) return `${evento} enviado ${new Date().toTimeString().slice(0, 5)} (HTTP ${r.status})`;
      msg = `${evento}: o n8n respondeu erro ${r.status}`;
      if (r.status < 500) break;
    } catch (_) {
      msg = `${evento}: não consegui falar com o n8n`;
    }
    await new Promise((ok) => setTimeout(ok, 1500 * (t + 1)));
  }
  return msg;
}

// ------------------------------------------------------------------ textos da interface
function labelOf(c, maxlen = 44) {
  if (!c) return '—';
  const s = [c.cliente, c.descricao].filter(Boolean).join(' – ') || c.apelido || '(sem nome)';
  return s.length <= maxlen ? s : s.slice(0, maxlen - 1) + '…';
}

function prazoTxt(c, hoje) {
  const prazo = fromIso(c && c.prazo);
  if (!prazo) return 'sem prazo';
  const n = diffDays(prazo, hoje || today());
  if (n < 0) return `ATRASADO ${-n} dia${n < -1 ? 's' : ''}`;
  if (n === 0) return 'prazo HOJE';
  if (n === 1) return 'prazo amanhã';
  return `prazo em ${n} dias`;
}

module.exports = {
  MOEDAS, MOEDA_TXT, TAXAS_BRL, TIPOS, MODOS, DEFAULT_CFG, defaultEventsDir, atomicWriteJson, loadJson, loadCfg,
  eventsDir, today, isoDate, fromIso, addDays, diffDays, weekday, dayKey, nowIso, fmtHm, fmtHms, fmtDur, fmtMoney,
  fmtValor, valorC, emReais, fmtDate, parseDate, parseMoney, parseHours, norm, matchCommission, classificar,
  isBlender, Vigia, parseQuick, Store, Tracker, lerBlenderStatus, diasUteis, calcMetas, sequencia, resumoHistorico,
  statsDiarios, statsMensais, diasEstimados, readEvents, FolderWatcher, validWebhook, sendWebhook, validN8n, comissaoJson, sendN8n,
  labelOf, prazoTxt, chaveProjeto, Projetos,
};
