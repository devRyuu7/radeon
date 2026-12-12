// Horas de Blender da Steam (appid 365670), lidas dos arquivos que a propria Steam guarda neste PC:
//   config/loginusers.vdf                      -> contas que ja entraram aqui (nome e qual foi a ultima)
//   userdata/<conta>/config/localconfig.vdf    -> apps > 365670 > Playtime (minutos jogados)
//   steamapps/libraryfolders.vdf + appmanifest -> se o Blender da Steam esta instalado
// Nao precisa de login, chave nem internet; nada sai do PC a nao ser os minutos (quando a pessoa escolhe mostrar).
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BLENDER_APPID = '365670';
const BASE_STEAMID = 76561197960265728n;

/** Parser simples do formato KeyValues (VDF texto) da Valve. Chaves ficam em minusculas. */
function parseVdf(txt) {
  const raiz = {};
  const pilha = [raiz];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])/g;
  let chave = null, m;
  while ((m = re.exec(txt))) {
    const atual = pilha[pilha.length - 1];
    if (m[2] === '{') {
      const novo = {};
      if (chave != null) { atual[chave] = novo; chave = null; }
      pilha.push(novo);
    } else if (m[2] === '}') {
      if (pilha.length > 1) pilha.pop();
      chave = null;
    } else {
      const s = m[1].replace(/\\(.)/g, '$1');
      if (chave == null) chave = s.toLowerCase();
      else { atual[chave] = s; chave = null; }
    }
  }
  return raiz;
}

const ler = (p) => { try { return parseVdf(fs.readFileSync(p, 'utf-8')); } catch (_) { return null; } };
const em = (o, ...ks) => ks.reduce((a, k) => (a && typeof a === 'object' ? a[k] : undefined), o);

function pastaSteam() {
  const tentativas = [];
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf-8', windowsHide: true, timeout: 5000 });
    const m = out.match(/SteamPath\s+REG_SZ\s+(.+)/);
    if (m) tentativas.push(m[1].trim());
  } catch (_) { /* sem steam no registro */ }
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  tentativas.push(path.join(pf86, 'Steam'), path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Steam'));
  return tentativas.map((p) => path.normalize(p)).find((p) => fs.existsSync(path.join(p, 'steam.exe')) || fs.existsSync(path.join(p, 'config'))) || null;
}

function bibliotecas(steam) {
  const libs = new Set([steam]);
  const lf = ler(path.join(steam, 'steamapps', 'libraryfolders.vdf'));
  for (const v of Object.values(em(lf, 'libraryfolders') || {})) {
    if (v && typeof v === 'object' && v.path) libs.add(path.normalize(v.path));
  }
  return [...libs];
}

/**
 * {temSteam, instalado, contas: [{id, nome, minutos, recente}]}
 * contas = quem ja entrou na Steam deste PC e tem o Blender registrado (minutos pode ser 0).
 */
function blenderNaSteam() {
  const steam = pastaSteam();
  if (!steam) return { temSteam: false, instalado: false, contas: [] };
  const instalado = bibliotecas(steam).some((l) => fs.existsSync(path.join(l, 'steamapps', `appmanifest_${BLENDER_APPID}.acf`)));
  const logins = em(ler(path.join(steam, 'config', 'loginusers.vdf')), 'users') || {};
  const nomes = {};
  for (const [sid, u] of Object.entries(logins)) {
    try {
      const conta = String(BigInt(sid) - BASE_STEAMID);
      nomes[conta] = { nome: u.personaname || u.accountname || conta, recente: u.mostrecent === '1' };
    } catch (_) { /* id estranho */ }
  }
  const contas = [];
  let dirs = [];
  try { dirs = fs.readdirSync(path.join(steam, 'userdata')).filter((d) => /^\d+$/.test(d) && d !== '0'); } catch (_) { /* sem userdata */ }
  for (const d of dirs) {
    const arq = path.join(steam, 'userdata', d, 'config', 'localconfig.vdf');
    const cfg = ler(arq);
    const app = em(cfg, 'userlocalconfigstore', 'software', 'valve', 'steam', 'apps', BLENDER_APPID);
    if (!app || typeof app !== 'object') continue;
    const minutos = Math.max(0, parseInt(app.playtime, 10) || 0);
    const n = nomes[d] || { nome: `conta ${d}`, recente: false };
    let gravado = 0;
    try { gravado = fs.statSync(arq).mtimeMs; } catch (_) { /* sem data */ }
    contas.push({ id: d, nome: n.nome, minutos, recente: n.recente, gravado });
  }
  contas.sort((a, b) => (b.recente - a.recente) || (b.minutos - a.minutos));
  return { temSteam: true, instalado, contas };
}

/**
 * Quando o Blender aberto pela Steam comecou (ms), ou null se nao esta aberto.
 * A Steam so grava as horas no localconfig.vdf quando o Blender fecha: enquanto ele esta aberto o Vertex soma o tempo
 * que passou desde a ultima gravacao, pro ranking andar ao vivo (quando a Steam grava, o arquivo ja inclui esse tempo).
 */
function blenderSteamAbertoDesde() {
  let out = '';
  try {
    out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-Process blender -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Path + '|' + $_.StartTime.ToUniversalTime().ToString('o') } catch {} }"],
    { encoding: 'utf-8', windowsHide: true, timeout: 15000 });
  } catch (_) { return null; }
  let desde = null;
  for (const linha of out.split(/\r?\n/)) {
    const [exe, ini] = linha.split('|');
    if (!exe || !/[\\/]steamapps[\\/]common[\\/]/i.test(exe)) continue;
    const ms = Date.parse(ini);
    if (Number.isFinite(ms) && (desde === null || ms < desde)) desde = ms;
  }
  return desde;
}

/** Minutos de Blender da conta agora: o que a Steam gravou + o tempo do Blender aberto desde essa gravacao. */
function minutosAoVivo(conta, abertoDesde, agora = Date.now()) {
  if (!conta) return 0;
  if (!abertoDesde) return conta.minutos;
  const desde = Math.max(abertoDesde, conta.gravado || 0);
  return conta.minutos + Math.max(0, Math.floor((agora - desde) / 60000));
}

module.exports = { parseVdf, blenderNaSteam, blenderSteamAbertoDesde, minutosAoVivo, BLENDER_APPID };
