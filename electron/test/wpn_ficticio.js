// Banco de notificacoes do Windows de MENTIRA (mesmo formato do wpndatabase.db) para testar as DMs do Discord
// sem tocar no banco de verdade do usuario. Usado pelo dms.test.js e por testes manuais (RADEON_WPN_DB=...).
'use strict';

const { DatabaseSync } = require('node:sqlite');

const DISCORD = 'com.squirrel.Discord.Discord';

function criar(caminho) {
  const db = new DatabaseSync(caminho);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS NotificationHandler (RecordId INTEGER PRIMARY KEY AUTOINCREMENT, PrimaryId TEXT NOT NULL,
      HandlerType TEXT, WNSId TEXT, CreatedTime INTEGER, ModifiedTime INTEGER);
    CREATE TABLE IF NOT EXISTS Notification (Id INTEGER PRIMARY KEY AUTOINCREMENT, HandlerId INTEGER NOT NULL, ActivityId BLOB,
      Type TEXT, Payload BLOB, Tag TEXT, "Group" TEXT, ExpiryTime INTEGER, ArrivalTime INTEGER, DataVersion INTEGER,
      PayloadType TEXT, BootId INTEGER, ExpiresOnReboot INTEGER);`);
  db.close();
}

const xmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const toastXml = (titulo, corpo) => `<toast launch="discord://"><visual><binding template="ToastGeneric"><text>${xmlEsc(titulo)}</text>`
  + `<text>${xmlEsc(corpo)}</text><image placement="appLogoOverride" hint-crop="circle" src="C:\\x\\avatar.png"/></binding></visual>`
  + '<audio silent="true"/></toast>';
const filetime = (ms) => (BigInt(ms) + 11644473600000n) * 10000n;

/** Insere um toast e devolve o Id. app = AppUserModelID (padrao: Discord). */
function inserir(caminho, { app = DISCORD, titulo, corpo, quando = Date.now(), tipo = 'toast', payload } = {}) {
  const db = new DatabaseSync(caminho);
  try {
    let h = db.prepare('SELECT RecordId AS id FROM NotificationHandler WHERE PrimaryId = ?').get(app);
    if (!h) { db.prepare("INSERT INTO NotificationHandler (PrimaryId, HandlerType) VALUES (?, 'app:desktop')").run(app); h = db.prepare('SELECT last_insert_rowid() AS id').get(); }
    const p = payload != null ? payload : Buffer.from(toastXml(titulo, corpo), 'utf8');
    db.prepare('INSERT INTO Notification (HandlerId, Type, Payload, ArrivalTime, ExpiryTime) VALUES (?, ?, ?, ?, ?)')
      .run(h.id, tipo, p, filetime(quando), filetime(quando + 3 * 86400000));
    return Number(db.prepare('SELECT last_insert_rowid() AS id').get().id);
  } finally { db.close(); }
}

module.exports = { DISCORD, criar, inserir, toastXml, filetime };

// uso manual: node test/wpn_ficticio.js <db> criar | <db> dm "Nome" "texto" | <db> servidor ...
if (require.main === module) {
  const [arq, cmd, titulo, corpo, app] = process.argv.slice(2);
  if (cmd === 'criar') criar(arq);
  else console.log(inserir(arq, { titulo, corpo, app: app || DISCORD }));
}
