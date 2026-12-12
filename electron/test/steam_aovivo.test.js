'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { minutosAoVivo } = require('../src/main/steam');

test('Blender aberto pela Steam: soma o tempo desde a ultima gravacao da Steam, sem contar duas vezes', () => {
  const agora = Date.parse('2026-12-12T12:00:00Z');
  const min = (m) => agora - m * 60000;
  assert.strictEqual(minutosAoVivo({ minutos: 100, gravado: min(300) }, null, agora), 100);          // fechado: so o da Steam
  assert.strictEqual(minutosAoVivo({ minutos: 100, gravado: min(300) }, min(45), agora), 145);       // aberto ha 45 min
  assert.strictEqual(minutosAoVivo({ minutos: 130, gravado: min(10) }, min(45), agora), 140);        // a Steam gravou no meio: conta so dali
  assert.strictEqual(minutosAoVivo({ minutos: 100, gravado: min(-5) }, min(45), agora), 100);        // relogio estranho: nunca negativo
  assert.strictEqual(minutosAoVivo(null, min(45), agora), 0);
});
