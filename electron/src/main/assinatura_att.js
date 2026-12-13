// Assinatura das atualizacoes: o pacote que vem do servidor so e instalado se tiver o "carimbo" (Ed25519) feito
// com a chave que fica SO no PC do dono (scripts/assinar.js). Quem invadir o GitHub, o Render ou o servidor
// nao consegue mandar codigo pros PCs: sem a chave privada, a assinatura nao bate e o app recusa.
//
// O arquivo electron/atualizacao.sig.json vai dentro do pacote:
//   { v: 1, em: "2026-12-13T12:00:00.000Z", arquivos: [["electron/src/main/main.js", "<sha256>"], ...], assinatura: "<base64>" }
// A assinatura cobre v + em + a lista inteira (caminho e sha256 de cada arquivo que o app instala).
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ARQ_ASSINATURA = 'atualizacao.sig.json';

/** Texto exato que e assinado (mesma ordem de campos sempre). */
function mensagem(m) {
  return Buffer.from(JSON.stringify({ v: m.v, em: m.em, arquivos: m.arquivos }), 'utf-8');
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Arquivos que o atualizador instala, relativos a pasta do pacote: electron/src/**, electron/package.json e o add-on. */
function arquivosDoPacote(topo) {
  const out = [];
  const andar = (abs, rel) => {
    for (const n of fs.readdirSync(abs)) {
      const a = path.join(abs, n), r = `${rel}/${n}`;
      const st = fs.lstatSync(a);
      if (st.isSymbolicLink()) throw new Error(`pacote com atalho (${r})`);
      if (st.isDirectory()) andar(a, r); else out.push(r);
    }
  };
  andar(path.join(topo, 'electron', 'src'), 'electron/src');
  out.push('electron/package.json');
  if (fs.existsSync(path.join(topo, 'comissoes_addon.py'))) out.push('comissoes_addon.py');
  return out.sort();
}

/**
 * Confere o pacote aberto em `topo`. Lanca Error se algo nao bater; devolve {em} se estiver tudo certo.
 * @param {string} topo pasta do pacote (a que tem electron/package.json)
 * @param {string} chavePublicaPem chave publica Ed25519 (PEM) que vem dentro do app
 * @param {string} emLocal data da assinatura da versao instalada (nao aceita pacote mais velho)
 */
function conferirPacote(topo, chavePublicaPem, emLocal = '') {
  if (!chavePublicaPem) throw new Error('o app não tem a chave de conferir atualizações');
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(topo, 'electron', ARQ_ASSINATURA), 'utf-8')); }
  catch (_) { throw new Error('a versão nova veio sem assinatura'); }
  if (!m || m.v !== 1 || typeof m.em !== 'string' || !Array.isArray(m.arquivos) || typeof m.assinatura !== 'string') {
    throw new Error('assinatura da versão nova com formato errado');
  }
  let ok = false;
  try { ok = crypto.verify(null, mensagem(m), crypto.createPublicKey(chavePublicaPem), Buffer.from(m.assinatura, 'base64')); }
  catch (_) { ok = false; }
  if (!ok) throw new Error('a assinatura da versão nova não confere (não veio do dono do Vertex)');
  if (emLocal && m.em < emLocal) throw new Error('a versão do servidor é mais velha que a instalada');
  const esperado = new Map();
  for (const it of m.arquivos) {
    if (!Array.isArray(it) || typeof it[0] !== 'string' || !/^[0-9a-f]{64}$/.test(String(it[1]))) throw new Error('lista de arquivos inválida');
    esperado.set(it[0], it[1]);
  }
  const tem = arquivosDoPacote(topo);
  for (const rel of tem) {
    const h = esperado.get(rel);
    if (!h) throw new Error(`arquivo fora da assinatura: ${rel}`);
    if (sha256(fs.readFileSync(path.join(topo, ...rel.split('/')))) !== h) throw new Error(`arquivo alterado: ${rel}`);
  }
  if (tem.length !== esperado.size) throw new Error('faltam arquivos na versão nova');
  return { em: m.em };
}

module.exports = { ARQ_ASSINATURA, mensagem, sha256, arquivosDoPacote, conferirPacote };
