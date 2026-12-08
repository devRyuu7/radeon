// DMs do Discord pelos toasts do Windows: so fixtures (nunca o banco de verdade do usuario). node --test test/
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../src/main/dms_logica');
const wpn = require('./wpn_ficticio');

const XML_DM = '<toast launch="discord://-/channels/@me/1"><visual><binding template="ToastGeneric">'
  + '<text>Mika</text><text>ei, consegue mandar o preview &amp; o &lt;wire&gt; hoje? &#x1F409;</text>'
  + '<image placement="appLogoOverride" hint-crop="circle" src="C:\\a.png"/></binding></visual></toast>';
const XML_SERV = '<toast><visual><binding template="ToastGeneric"><text>Joao (#geral, Estudio 3D)</text><text>alguem online?</text></binding></visual></toast>';
const XML_GRUPO = '<toast><visual><binding template="ToastGeneric"><text>Ana (Turma do Blender)</text><text>bora call</text></binding></visual></toast>';

test('le titulo e corpo do toast (com entidades e atribuicao)', () => {
  assert.deepStrictEqual(L.parsearToast(XML_DM), { titulo: 'Mika', corpo: 'ei, consegue mandar o preview & o <wire> hoje? 🐉' });
  const comAtrib = '<toast><visual><binding template="ToastGeneric"><text hint-maxLines="1">Bia</text><text>oi</text>'
    + '<text placement="attribution">via Discord</text></binding></visual></toast>';
  assert.deepStrictEqual(L.parsearToast(comAtrib), { titulo: 'Bia', corpo: 'oi' });
  assert.deepStrictEqual(L.parsearToast(''), { titulo: '', corpo: '' });
  assert.deepStrictEqual(L.parsearToast(null), { titulo: '', corpo: '' });
});

test('payload em BLOB utf-8, utf-16 e Uint8Array', () => {
  assert.strictEqual(L.parsearToast(Buffer.from(XML_DM, 'utf8')).titulo, 'Mika');
  assert.strictEqual(L.parsearToast(Buffer.from(XML_DM, 'utf16le')).titulo, 'Mika');
  assert.strictEqual(L.parsearToast(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(XML_DM, 'utf16le')])).titulo, 'Mika');
  assert.strictEqual(L.parsearToast(new Uint8Array(Buffer.from(XML_DM, 'utf8'))).titulo, 'Mika');
});

test('so DM 1:1 passa (servidor, grupo e avisos do proprio Discord nao)', () => {
  assert.strictEqual(L.classificar('Mika', 'oi'), 'dm');
  assert.strictEqual(L.classificar('ana#1234', 'oi'), 'dm');                    // tag antiga com # sem parenteses
  assert.strictEqual(L.classificar('Joao (#geral, Estudio 3D)', 'oi'), 'servidor');
  assert.strictEqual(L.classificar('Joao (#geral)', 'oi'), 'servidor');
  assert.strictEqual(L.classificar('Joao (#🎨-renders, Estudio)', 'oi'), 'servidor');
  assert.strictEqual(L.classificar('Ana (Turma do Blender)', 'oi'), 'grupo');
  assert.strictEqual(L.classificar('Ana (Bia, Caio)', 'oi'), 'grupo');
  assert.strictEqual(L.classificar('Discord', 'atualizacao pronta'), 'outro');
  assert.strictEqual(L.classificar('Mika', ''), 'outro');
  assert.strictEqual(L.classificar('', 'oi'), 'outro');
});

test('dmsDasLinhas: so do Discord, corta textos longos', () => {
  const linhas = [
    { id: 5, app: wpn.DISCORD, payload: Buffer.from(XML_DM), chegada: 100 },
    { id: 6, app: wpn.DISCORD, payload: Buffer.from(XML_SERV), chegada: 101 },
    { id: 7, app: 'com.squirrel.DiscordPTB.DiscordPTB', payload: Buffer.from(XML_GRUPO), chegada: 102 },
    { id: 8, app: 'Microsoft.WindowsStore_8wekyb3d8bbwe!App', payload: Buffer.from(XML_DM), chegada: 103 },
    { id: 9, app: 'com.squirrel.DiscordCanary.DiscordCanary', payload: wpn.toastXml('Caio', 'x'.repeat(400)), chegada: 104 },
  ];
  const r = L.dmsDasLinhas(linhas);
  assert.deepStrictEqual(r.map((d) => d.id), [5, 9]);
  assert.strictEqual(r[0].nome, 'Mika');
  assert.ok(r[1].texto.length <= 180 && r[1].texto.endsWith('…'));
});

test('posicao: auto vai pro lado oposto ao overlay; fixas respeitam o ajuste', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const ovDirTopo = { x: 1570, y: 6, width: 342, height: 200 };
  assert.deepStrictEqual(L.posicaoCartoes('auto', area, ovDirTopo, 352, 100), { x: 8, y: 8, lado: 'esq', vert: 'topo' });
  const ovEsqBaixo = { x: 10, y: 900, width: 190, height: 100 };
  assert.deepStrictEqual(L.posicaoCartoes('auto', area, ovEsqBaixo, 352, 100), { x: 1920 - 352 - 8, y: 1040 - 100 - 8, lado: 'dir', vert: 'baixo' });
  assert.deepStrictEqual(L.posicaoCartoes('auto', area, null, 352, 100), { x: 8, y: 8, lado: 'esq', vert: 'topo' });
  assert.deepStrictEqual(L.posicaoCartoes('dir-meio', area, ovDirTopo, 352, 100), { x: 1560, y: 470, lado: 'dir', vert: 'meio' });
  assert.deepStrictEqual(L.posicaoCartoes('lixo', area, ovDirTopo, 352, 100).lado, 'esq');
  // segundo monitor a esquerda (coordenadas negativas)
  const a2 = { x: -1280, y: 0, width: 1280, height: 984 };
  assert.deepStrictEqual(L.posicaoCartoes('auto', a2, { x: -400, y: 10, width: 342, height: 100 }, 352, 50), { x: -1272, y: 8, lado: 'esq', vert: 'topo' });
});

test('ajustes invalidos viram o padrao', () => {
  assert.deepStrictEqual(L.ajustesDm({}), { ativo: false, posicao: 'auto', animacao: 'deslizar', duracao: 6 });
  assert.deepStrictEqual(L.ajustesDm({ dm_ativo: true, dm_posicao: 'x', dm_animacao: 'pular', dm_duracao_s: 999 }),
    { ativo: true, posicao: 'auto', animacao: 'pular', duracao: 30 });
  assert.strictEqual(L.ajustesDm({ dm_duracao_s: 0 }).duracao, 2);
  assert.strictEqual(L.filetimeParaMs(wpn.filetime(1700000000000)), 1700000000000);
});

test('banco de mentira: comeca do mais novo, so DMs novas, nunca escreve no banco', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radeon-dms-teste-'));
  const arq = path.join(dir, 'wpndatabase.db');
  try {
    const leitor = L.criarLeitor({ caminho: () => arq });
    assert.strictEqual(leitor.status().estado, 'sem_db');
    wpn.criar(arq);
    assert.strictEqual(leitor.status().estado, 'sem_discord');
    wpn.inserir(arq, { app: 'Microsoft.Outlook', titulo: 'Email', corpo: 'oi' });
    wpn.inserir(arq, { titulo: 'Velha', corpo: 'historico nao aparece' });
    const st = leitor.status();
    assert.strictEqual(st.estado, 'ok');
    assert.deepStrictEqual(st.apps, [wpn.DISCORD]);

    const inicio = leitor.ultimoId();
    assert.strictEqual(inicio, 2);
    assert.deepStrictEqual(leitor.novas(inicio).dms, []);

    const antes = fs.statSync(arq).mtimeMs;
    const agora = Date.now();
    wpn.inserir(arq, { titulo: 'Mika', corpo: 'oi, tudo bem?', quando: agora });
    wpn.inserir(arq, { titulo: 'Joao (#geral, Estudio 3D)', corpo: 'servidor nao aparece', quando: agora });
    wpn.inserir(arq, { titulo: 'Ana (Turma)', corpo: 'grupo nao aparece', quando: agora });
    wpn.inserir(arq, { titulo: 'Bia', corpo: 'ja te mando', tipo: 'tile' });            // tile, nao toast
    const r = leitor.novas(inicio);
    assert.deepStrictEqual(r.dms.map((d) => [d.nome, d.texto]), [['Mika', 'oi, tudo bem?']]);
    assert.ok(Math.abs(r.dms[0].chegada - agora) < 5);
    assert.strictEqual(r.maxId, 6);
    assert.deepStrictEqual(leitor.novas(r.maxId).dms, []);

    // banco limpo pelo Windows (Ids menores que o marcador): recomeca do atual
    assert.deepStrictEqual(leitor.novas(999), { dms: [], maxId: 6 });
    // a leitura nao mexeu no arquivo
    const mtimeDepois = fs.statSync(arq).mtimeMs;
    assert.ok(mtimeDepois >= antes);
    const tam = fs.statSync(arq).size;
    leitor.novas(0); leitor.status();
    assert.strictEqual(fs.statSync(arq).size, tam);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
