'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mensagem, sha256, arquivosDoPacote, conferirPacote, ARQ_ASSINATURA } = require('../src/main/assinatura_att');

function montar(arquivos) {
  const topo = fs.mkdtempSync(path.join(os.tmpdir(), 'att-teste-'));
  for (const [rel, txt] of Object.entries(arquivos)) {
    const p = path.join(topo, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, txt);
  }
  return topo;
}
function assinar(topo, privada, em = '2026-12-13T12:00:00.000Z') {
  const lista = arquivosDoPacote(topo).map((r) => [r, sha256(fs.readFileSync(path.join(topo, ...r.split('/'))))]);
  const m = { v: 1, em, arquivos: lista };
  m.assinatura = crypto.sign(null, mensagem(m), privada).toString('base64');
  fs.writeFileSync(path.join(topo, 'electron', ARQ_ASSINATURA), JSON.stringify(m));
}
const BASE = { 'electron/package.json': '{}', 'electron/src/main/main.js': 'ok', 'electron/src/renderer/index.html': '<p>', 'comissoes_addon.py': 'x=1' };

test('atualização: só instala o que foi assinado com a chave do dono', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const outra = crypto.generateKeyPairSync('ed25519').privateKey;

  const bom = montar(BASE); assinar(bom, privateKey);
  assert.deepStrictEqual(conferirPacote(bom, pub), { em: '2026-12-13T12:00:00.000Z' });

  const semAss = montar(BASE);
  assert.throws(() => conferirPacote(semAss, pub), /sem assinatura/);

  const falsa = montar(BASE); assinar(falsa, outra);                 // servidor invadido assinando com outra chave
  assert.throws(() => conferirPacote(falsa, pub), /não confere/);

  const mexido = montar(BASE); assinar(mexido, privateKey);
  fs.writeFileSync(path.join(mexido, 'electron', 'src', 'main', 'main.js'), 'virus');
  assert.throws(() => conferirPacote(mexido, pub), /alterado/);

  const extra = montar(BASE); assinar(extra, privateKey);
  fs.writeFileSync(path.join(extra, 'electron', 'src', 'main', 'novo.js'), 'virus');
  assert.throws(() => conferirPacote(extra, pub), /fora da assinatura/);

  const faltando = montar(BASE); assinar(faltando, privateKey);
  fs.rmSync(path.join(faltando, 'comissoes_addon.py'));
  assert.throws(() => conferirPacote(faltando, pub), /faltam/);

  // versao velha (assinada antes) nao volta por cima da nova
  assert.throws(() => conferirPacote(bom, pub, '2027-01-01T00:00:00.000Z'), /mais velha/);
  assert.throws(() => conferirPacote(bom, ''), /chave/);

  for (const t of [bom, semAss, falsa, mexido, extra, faltando]) fs.rmSync(t, { recursive: true, force: true });
});

test('atualização: a chave pública do app é Ed25519 válida', () => {
  const k = crypto.createPublicKey(require('../src/main/chave_atualizacao'));
  assert.strictEqual(k.asymmetricKeyType, 'ed25519');
});
