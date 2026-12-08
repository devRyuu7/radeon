// DMs do Discord enquanto trabalha: le os toasts que o proprio Discord manda pro Windows (banco de notificacoes
// do usuario, wpndatabase.db) e separa as DMs (pessoa -> voce) das mensagens de servidor/grupo.
// Sem token, sem login no Discord. Este arquivo nao usa o Electron (da pra testar com node --test).
// O banco do usuario e aberto SEMPRE so para leitura (ou uma copia temporaria dele): nunca escreve nele.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const POSICOES = ['auto', 'esq-topo', 'esq-meio', 'esq-baixo', 'dir-topo', 'dir-meio', 'dir-baixo'];
const ANIMACOES = ['deslizar', 'aparecer', 'pular', 'nenhuma'];
const MAX_NOME = 60;
const MAX_TEXTO = 180;
// FILETIME (100 ns desde 1601) -> ms desde 1970
const FILETIME_EPOCA_MS = 11644473600000;

function caminhoPadrao() {
  if (process.env.RADEON_WPN_DB) return process.env.RADEON_WPN_DB;
  return path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db');
}

// ---------------- toast XML

function desescapar(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { const n = parseInt(h, 16); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
    .replace(/&#(\d+);/g, (_, d) => { const n = Number(d); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e]));
}

/** Payload do banco (BLOB ou texto; UTF-8 ou UTF-16) -> string. */
function payloadTexto(p) {
  if (p == null) return '';
  if (typeof p === 'string') return p;
  const b = Buffer.isBuffer(p) ? p : Buffer.from(p);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.slice(2).toString('utf16le');
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.slice(3).toString('utf8');
  // UTF-16 sem BOM: "<\0t\0..."
  if (b.length >= 4 && b[1] === 0 && b[3] === 0) return b.toString('utf16le');
  return b.toString('utf8');
}

/** Textos do toast (<text> do binding), sem o de atribuicao. -> { titulo, corpo } */
function parsearToast(xml) {
  const s = payloadTexto(xml);
  const textos = [];
  const re = /<text\b([^>]*?)(?:\/>|>([\s\S]*?)<\/text>)/gi;
  let m;
  while ((m = re.exec(s))) {
    if (/placement\s*=\s*["']attribution["']/i.test(m[1] || '')) continue;
    const t = desescapar((m[2] || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    textos.push(t);
  }
  return { titulo: textos[0] || '', corpo: textos.slice(1).filter(Boolean).join(' ') };
}

/**
 * Discord no Windows:
 *   DM 1:1         -> titulo "Nome"                       corpo = mensagem
 *   servidor       -> titulo "Nome (#canal, Servidor)"
 *   grupo          -> titulo "Nome (Nome do grupo)"
 * So 'dm' aparece. Na duvida (titulo terminando em "(...)"), nao mostra.
 */
function classificar(titulo, corpo) {
  const t = String(titulo || '').trim();
  if (!t) return 'outro';
  if (/\([^()]*#[^()]*\)\s*$/.test(t)) return 'servidor';
  if (/\([^()]*\)\s*$/.test(t)) return 'grupo';
  if (/^discord(\s+(ptb|canary|development))?$/i.test(t)) return 'outro';
  if (!String(corpo || '').trim()) return 'outro';
  return 'dm';
}

const ehDiscord = (appId) => /discord/i.test(String(appId || ''));

function cortar(s, n) {
  s = String(s || '');
  const arr = Array.from(s);
  return arr.length > n ? `${arr.slice(0, n - 1).join('').trimEnd()}…` : s;
}

/** Linhas do banco -> DMs prontas pra mostrar (so Discord, so DM 1:1). */
function dmsDasLinhas(linhas) {
  const out = [];
  for (const l of linhas || []) {
    if (!ehDiscord(l.app)) continue;
    const { titulo, corpo } = parsearToast(l.payload);
    if (classificar(titulo, corpo) !== 'dm') continue;
    out.push({ id: Number(l.id), nome: cortar(titulo, MAX_NOME), texto: cortar(corpo, MAX_TEXTO), chegada: Number(l.chegada) || 0 });
  }
  return out;
}

const filetimeParaMs = (ft) => Number(BigInt(ft) / 10000n) - FILETIME_EPOCA_MS;

// ---------------- posicao dos cartoes na tela

/**
 * @param {string} pos  um de POSICOES ('auto' = lado oposto ao overlay)
 * @param {{x,y,width,height}} area  workArea do monitor
 * @param {{x,y,width,height}|null} ov  bounds do overlay (ilha), se existir
 * @returns {{x, y, lado: 'esq'|'dir', vert: 'topo'|'meio'|'baixo'}}
 */
function posicaoCartoes(pos, area, ov, larg, alt, margem = 8) {
  let lado, vert;
  if (POSICOES.includes(pos) && pos !== 'auto') [lado, vert] = pos.split('-');
  else if (ov) {
    lado = ov.x + ov.width / 2 >= area.x + area.width / 2 ? 'esq' : 'dir';
    vert = ov.y + ov.height / 2 < area.y + area.height / 2 ? 'topo' : 'baixo';
  } else { lado = 'esq'; vert = 'topo'; }
  alt = Math.max(0, Math.min(alt, area.height - 2 * margem));
  const x = lado === 'esq' ? area.x + margem : area.x + area.width - larg - margem;
  const y = vert === 'topo' ? area.y + margem
    : vert === 'meio' ? area.y + Math.round((area.height - alt) / 2) : area.y + area.height - alt - margem;
  return { x: Math.round(x), y: Math.round(y), lado, vert };
}

/** Ajustes do usuario sempre validos (o setCfg aceita qualquer valor). */
function ajustesDm(cfg) {
  const c = cfg || {};
  const d = Number(c.dm_duracao_s);
  return {
    ativo: !!c.dm_ativo,
    posicao: POSICOES.includes(c.dm_posicao) ? c.dm_posicao : 'auto',
    animacao: ANIMACOES.includes(c.dm_animacao) ? c.dm_animacao : 'deslizar',
    duracao: Number.isFinite(d) ? Math.max(2, Math.min(30, Math.round(d))) : 6,
  };
}

// ---------------- leitura do banco (so leitura)

const SQL_TOASTS = `SELECT n.Id AS id, h.PrimaryId AS app, n.Payload AS payload,
    CAST(n.ArrivalTime / 10000 - ${FILETIME_EPOCA_MS} AS INTEGER) AS chegada
  FROM Notification n JOIN NotificationHandler h ON h.RecordId = n.HandlerId
  WHERE n.Id > ? AND n.Type = 'toast' AND h.PrimaryId LIKE '%discord%'
  ORDER BY n.Id DESC LIMIT ?`;

/**
 * @param {{caminho?: () => string, log?: (m) => void}} o
 */
function criarLeitor(o = {}) {
  const caminho = o.caminho || caminhoPadrao;
  const log = o.log || (() => {});
  let modoCopia = false;

  function abrir(arq) {
    const { DatabaseSync } = require('node:sqlite');
    return new DatabaseSync(arq, { readOnly: true });
  }
  /** Abre, roda fn e fecha. Se o Windows nao deixar abrir direto, le uma copia temporaria (e apaga em seguida). */
  function comBanco(fn) {
    const arq = caminho();
    if (!arq || !fs.existsSync(arq)) { const e = new Error('banco de notificações do Windows não encontrado'); e.code = 'sem_db'; throw e; }
    if (!modoCopia) {
      let db = null;
      try { db = abrir(arq); return fn(db); } catch (e) {
        if (!/locked|busy|readonly|cantopen|unable to open|disk i\/o/i.test(String(e.message))) throw e;
        modoCopia = true;
        log(`DMs: não deu pra ler o banco direto (${e.message}); usando uma cópia temporária`);
      } finally { try { if (db) db.close(); } catch (_) { /* ok */ } }
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radeon-wpn-'));
    let db = null;
    try {
      const dest = path.join(tmp, 'wpn.db');
      fs.copyFileSync(arq, dest);
      for (const suf of ['-wal', '-shm']) if (fs.existsSync(arq + suf)) fs.copyFileSync(arq + suf, dest + suf);
      db = abrir(dest);
      return fn(db);
    } finally {
      try { if (db) db.close(); } catch (_) { /* ok */ }
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ok */ }
    }
  }
  const maxId = (db) => Number(db.prepare('SELECT COALESCE(MAX(Id), 0) AS m FROM Notification').get().m) || 0;

  return {
    /** Para a linha de Ajustes: 'ok' | 'sem_db' | 'sem_discord' | 'erro'. */
    status() {
      try {
        return comBanco((db) => {
          const hs = db.prepare("SELECT PrimaryId AS app FROM NotificationHandler WHERE PrimaryId LIKE '%discord%'").all();
          return hs.length ? { estado: 'ok', apps: hs.map((h) => String(h.app)) } : { estado: 'sem_discord', apps: [] };
        });
      } catch (e) { return { estado: e.code === 'sem_db' ? 'sem_db' : 'erro', erro: e.message, apps: [] }; }
    },
    /** Maior Id agora (ao ligar comeca daqui: nada de historico). */
    ultimoId: () => comBanco(maxId),
    /** DMs com Id > desde (no maximo `limite` das mais novas) e o novo marcador. */
    novas(desde, limite = 50) {
      return comBanco((db) => {
        const max = maxId(db);
        if (max < desde) return { dms: [], maxId: max };            // banco foi limpo: recomeca do atual
        const linhas = db.prepare(SQL_TOASTS).all(desde, limite).reverse();
        return { dms: dmsDasLinhas(linhas), maxId: max };
      });
    },
    get modoCopia() { return modoCopia; },
  };
}

module.exports = { POSICOES, ANIMACOES, caminhoPadrao, parsearToast, payloadTexto, classificar, ehDiscord, dmsDasLinhas,
  filetimeParaMs, posicaoCartoes, ajustesDm, criarLeitor, cortar };
