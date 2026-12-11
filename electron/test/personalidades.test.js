'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/main/personalidades');

const SOTAQUES = ['baiano', 'nordestino', 'carioca', 'paulista', 'sulista', 'mineiro', 'nortista', 'goiano', 'resenha'];
const vars = { virg: ', Ana', nome: 'Bia', eu: 'Vertex', o: 'a espada', O: 'A espada', mins: 7, onde: 'TikTok', tempo: '2 horas',
  falta: '1 hora', n: 4, pos: '2º em foco', app: 'Blender', cumpr: 'Bom dia', quando: 'hoje', mano: 'mano', bem: 'Bem-vindo',
  orgulho: 'orgulhoso', genero: 'M' };

test('personalidade: automatica pra todo mundo, com os sotaques do Brasil todo', () => {
  assert.deepStrictEqual(P.lista().map((x) => x.id), SOTAQUES);
  assert.strictEqual(P.valida(undefined), 'auto');
  assert.strictEqual(P.valida('gentil'), 'auto');                 // quem tinha escolhido antes cai no automatico
  assert.strictEqual(P.valida('__proto__'), 'auto');
  for (const x of P.lista()) assert.ok(x.nome && x.regiao && x.exemplo && x.icone);
});

test('personalidade: toda fala de todo sotaque preenche as variaveis, sem emoji', () => {
  const chaves = Object.keys(P.FALAS.resenha);
  for (const p of SOTAQUES) {
    for (const k of Object.keys(P.FALAS[p])) {
      assert.ok(chaves.includes(k), `${p}.${k} nao existe no resenha (sem reserva)`);
      for (let i = 0; i < P.FALAS[p][k].length; i++) {
        for (const genero of ['M', 'F']) {
          const t = P.fala(p, k, { ...vars, genero }, () => i / P.FALAS[p][k].length);
          assert.ok(t.length > 0, `${p}.${k}`);
          assert.ok(!/[{}]/.test(t), `variavel sobrando em ${p}.${k}: ${t}`);
          assert.ok(!/\p{Extended_Pictographic}/u.test(t), `emoji em fala (vai pra voz) ${p}.${k}`);
        }
      }
    }
  }
});

test('personalidade: o automatico mistura os sotaques e o vocativo segue o genero', () => {
  const vistos = new Set();
  for (let i = 0; i < 9; i++) {
    const t = P.fala('auto', 'entregue', vars, () => (i + 0.5) / 9);
    assert.ok(t.length > 0);
    vistos.add(t);
  }
  assert.ok(vistos.size >= 6, 'cada sorteio puxa um sotaque diferente');
  assert.match(P.fala('baiano', 'cansado', { ...vars, genero: 'F' }, () => 0), /minha rainha/);
  assert.match(P.fala('baiano', 'cansado', { ...vars, genero: 'M' }, () => 0), /meu rei/);
});

test('personalidade: falas da hora do dia e do dia da semana em todos os sotaques', () => {
  for (const k of ['periodo_manha', 'periodo_tarde', 'periodo_noite', 'periodo_madrugada', 'segunda', 'sexta', 'fim_de_semana',
    'madrugada_trampo', 'almoco']) {
    for (const p of SOTAQUES) assert.ok((P.FALAS[p][k] || []).length > 0, `${p}.${k}`);
  }
});

test('personalidade: giria de internet e o limite no prompt da IA', () => {
  const tudo = Object.values(P.FALAS).flatMap((x) => Object.values(x).flat()).join(' ').toLowerCase();
  for (const g of ['aura', 'mog', 'larp', 'based', 'flex', 'six seven', 'resenha', 'npc', 'oxe', 'bah', 'uai', 'égua', 'coé', 'mano']) {
    assert.ok(tudo.includes(g), g);
  }
  assert.ok(P.estilo('auto').includes('nunca'), 'prompt da IA tem limite');
  assert.ok(P.estilo('auto').includes('baiano') && P.estilo('auto').includes('gaúcho') === false || P.estilo('auto').includes('sulista'));
});

test('personalidade: variavel ausente vira vazio e espacos sao arrumados', () => {
  assert.strictEqual(P.fala('resenha', 'obrigado', { mano: 'mano' }, () => 0), 'Tmj, mano!');
});
