'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/main/personalidades');

test('personalidades: tres modos, padrao gentil e id desconhecido cai no padrao', () => {
  assert.deepStrictEqual(P.lista().map((x) => x.id), ['gentil', 'agil', 'resenha']);
  assert.strictEqual(P.valida('resenha'), 'resenha');
  assert.strictEqual(P.valida(undefined), 'gentil');
  assert.strictEqual(P.valida('__proto__'), 'gentil');
  for (const x of P.lista()) assert.ok(x.nome && x.desc && x.exemplo && x.icone);
});

test('personalidades: todo momento existe nos tres modos e preenche as variaveis', () => {
  const chaves = Object.keys(P.FALAS.gentil);
  const vars = { virg: ', Ana', nome: 'Bia', o: 'a espada', O: 'A espada', mins: 7, onde: 'TikTok', tempo: '2 horas',
    falta: '1 hora', n: 4, pos: '2º em foco', app: 'Blender', cumpr: 'Bom dia', quando: 'hoje', mano: 'mano', bem: 'Bem-vindo', orgulho: 'orgulhoso' };
  for (const p of ['gentil', 'agil', 'resenha']) {
    assert.deepStrictEqual(Object.keys(P.FALAS[p]).sort(), [...chaves].sort(), `chaves de ${p}`);
    for (const k of chaves) {
      for (let i = 0; i < P.FALAS[p][k].length; i++) {
        const t = P.fala(p, k, vars, () => i / P.FALAS[p][k].length);
        assert.ok(t.length > 0, `${p}.${k}`);
        assert.ok(!/[{}]/.test(t), `variavel sobrando em ${p}.${k}: ${t}`);
        assert.ok(!/\p{Extended_Pictographic}/u.test(t), `emoji em fala (vai pra voz) ${p}.${k}`);
      }
    }
  }
});

test('personalidades: agil e curto, resenha tem giria e bronca', () => {
  const media = (p) => {
    const ts = Object.values(P.FALAS[p]).flat();
    return ts.reduce((s, t) => s + t.length, 0) / ts.length;
  };
  assert.ok(media('agil') < media('gentil') / 2, 'agil bem mais curto');
  const resenha = Object.values(P.FALAS.resenha).flat().join(' ').toLowerCase();
  for (const g of ['larp', 'mog', 'aura', 'porra']) assert.ok(resenha.includes(g), g);
  const gentil = Object.values(P.FALAS.gentil).flat().join(' ').toLowerCase();
  assert.ok(!/porra|caralho|merda/.test(gentil), 'gentil sem palavrao');
  assert.ok(P.PERSONALIDADES.resenha.estilo.includes('nunca'), 'resenha tem limite no prompt da IA');
});

test('personalidades: variavel ausente vira vazio e espacos sao arrumados', () => {
  assert.strictEqual(P.fala('agil', 'ola', { cumpr: 'Oi' }, () => 0), 'Oi.');
  assert.strictEqual(P.fala('nada', 'meta', {}, () => 0), P.fala('gentil', 'meta', {}, () => 0));
});
