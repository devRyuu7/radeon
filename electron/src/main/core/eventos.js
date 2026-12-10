'use strict';

const fs = require('fs');
const path = require('path');

const { emReais, fmtValor } = require('./analisadores');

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

async function sendWebhook(url, title, fields, color = 0xFF7A1A) {
  const payload = { username: 'Vertex', embeds: [{ title, color,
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

module.exports = { readEvents, FolderWatcher, validWebhook, sendWebhook, validN8n, comissaoJson, sendN8n };
