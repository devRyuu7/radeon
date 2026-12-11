'use strict';

const path = require('path');

const { parseMoney, parseHours, weekday, isoDate, addDays, parseDate, semAcento, today } = require('./analisadores');

// ------------------------------------------------------------------ qual app esta em foco
const APPS_TRABALHO = [
  [['blender'], 'Blender', 'modelagem', 'modelando'],
  [['substance 3d painter', 'substance painter', 'substancepainter'], 'Substance Painter', 'pintura', 'pintando'],
  [['substance 3d designer', 'substance designer'], 'Substance Designer', 'materiais', 'criando materiais'],
  [['substance 3d sampler', 'substance sampler'], 'Substance Sampler', 'materiais', 'criando materiais'],
  [['zbrush'], 'ZBrush', 'escultura', 'esculpindo o high poly'],
  [['3dcoat', '3d-coat'], '3D-Coat', 'textura', 'texturizando no 3D-Coat'],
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
  const navegador = base in NAVEGADORES || base in APPS_CONHECIDOS || base === 'applicationframehost';
  // No navegador, so o Pinterest vale (pegar referencia, igual o PureRef). Qualquer outro site e distracao.
  if ((base in NAVEGADORES || base === 'applicationframehost') && tl.includes('pinterest')) {
    return { tipo: 'trabalho', nome: 'Pinterest', fase: 'referencias', verbo: 'pegando referências no Pinterest' };
  }
  for (const x of lista(cfg.apps_trabalho_extra)) {
    if (navegador || x in NAVEGADORES || x in APPS_CONHECIDOS) continue;     // "chrome" como app de trabalho nao vale
    if (base.includes(x) || (x && tl.includes(x))) return { tipo: 'trabalho', nome: titleCase(x), fase: 'outro', verbo: 'trabalhando' };
  }
  if (isBlender(t, exe, cfg.exigir_processo_blender ?? true)) {
    return { tipo: 'trabalho', nome: 'Blender', fase: 'modelagem', verbo: 'modelando' };
  }
  for (const x of lista(cfg.apps_liberados ?? 'discord')) {
    if (base in NAVEGADORES) break;                                         // navegador inteiro nunca fica liberado: so o Pinterest
    if (base.includes(x) || (!navegador && tl.includes(x))) {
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

module.exports = { classificar, isBlender, Vigia, parseQuick };
