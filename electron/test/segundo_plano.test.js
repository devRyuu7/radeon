// Abrir com o Windows em segundo plano e acordar com Blender/ZBrush/Substance Painter: node --test test/
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { appDeTrabalho, criarSegundoPlano, ARG } = require('../src/main/segundo_plano');

test('reconhece os programas de trabalho pelo exe', () => {
  assert.strictEqual(appDeTrabalho({ exe: 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe', titulo: 'x' }), 'Blender');
  assert.strictEqual(appDeTrabalho({ exe: 'C:\\Program Files\\Maxon ZBrush 2025\\ZBrush.exe', titulo: '' }), 'ZBrush');
  assert.strictEqual(appDeTrabalho({ exe: 'D:\\Adobe\\Adobe Substance 3D Painter\\Adobe Substance 3D Painter.exe' }), 'Substance Painter');
  assert.strictEqual(appDeTrabalho({ exe: 'C:\\Steam\\Substance Painter\\Substance Painter.exe' }), 'Substance Painter');
});

test('ignora o resto (e nao confia no titulo quando o exe e outro)', () => {
  assert.strictEqual(appDeTrabalho({ exe: 'C:\\x\\chrome.exe', titulo: 'Blender tutorial - YouTube' }), '');
  assert.strictEqual(appDeTrabalho({ exe: 'C:\\x\\Code.exe', titulo: 'zbrush.js' }), '');
  assert.strictEqual(appDeTrabalho({ exe: '', titulo: 'Blender 4.2' }), 'Blender');   // sem exe: usa o titulo
  assert.strictEqual(appDeTrabalho(null), '');
});

test('so dorme quando abre com --escondido e acorda uma vez', async () => {
  const app = { isPackaged: false };
  const acordou = [];
  let foco = { exe: 'C:\\x\\explorer.exe', titulo: '' };
  const sp = criarSegundoPlano({ app, argv: ['radeon.exe', ARG], ligado: () => true, janelaEmFoco: () => foco,
    aoAcordar: (m) => acordou.push(m) });
  assert.strictEqual(sp.dormindo, true);
  sp.acordarManual();
  sp.acordarManual();
  assert.deepStrictEqual(acordou, ['aberto pela bandeja']);
  assert.strictEqual(sp.dormindo, false);

  const normal = criarSegundoPlano({ app, argv: ['radeon.exe'], ligado: () => true, janelaEmFoco: () => foco, aoAcordar: () => {} });
  assert.strictEqual(normal.dormindo, false);
});

test('registra no Windows so quando instalado', () => {
  const chamadas = [];
  const fake = (isPackaged) => ({ isPackaged, setLoginItemSettings: (o) => chamadas.push(o) });
  criarSegundoPlano({ app: fake(false), argv: [], ligado: () => true, janelaEmFoco: () => ({}), aoAcordar: () => {} }).aplicarLogin();
  assert.strictEqual(chamadas.length, 0);
  criarSegundoPlano({ app: fake(true), argv: [], ligado: () => false, janelaEmFoco: () => ({}), aoAcordar: () => {} }).aplicarLogin();
  assert.strictEqual(chamadas[0].openAtLogin, false);
  assert.deepStrictEqual(chamadas[0].args, [ARG]);
});
