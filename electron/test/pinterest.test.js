'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classificar } = require('../src/main/core/vigia');

test('Pinterest em qualquer navegador conta como referencia', () => {
  for (const exe of ['C:\\x\\chrome.exe', 'C:\\x\\msedge.exe', 'C:\\x\\brave.exe', 'C:\\x\\firefox.exe', 'C:\\x\\opera.exe']) {
    const c = classificar('Pinterest - Ideias de personagem 3D - Google Chrome', exe);
    assert.strictEqual(c.tipo, 'trabalho', exe);
    assert.strictEqual(c.fase, 'referencias');
  }
});

test('fora do Pinterest o navegador e distracao', () => {
  assert.strictEqual(classificar('YouTube - Google Chrome', 'C:\\x\\chrome.exe').tipo, 'distracao');
  assert.strictEqual(classificar('Nova guia - Google Chrome', 'C:\\x\\chrome.exe').tipo, 'distracao');
  assert.strictEqual(classificar('Google - Pesquisa', 'C:\\x\\msedge.exe').tipo, 'distracao');
});

test('liberar o navegador inteiro nas configuracoes nao vale', () => {
  assert.strictEqual(classificar('Netflix - Google Chrome', 'C:\\x\\chrome.exe', { apps_liberados: 'chrome, discord' }).tipo, 'distracao');
  assert.strictEqual(classificar('Discord', 'C:\\x\\discord.exe', { apps_liberados: 'discord' }).tipo, 'liberado');
});
