// Testes do motor (sem Electron): node --test test/
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('../src/main/core');
const { Motor } = require('../src/main/motor');

function novo(cfg = {}) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'radeon-'));
  fs.writeFileSync(path.join(pasta, 'config.json'), JSON.stringify({ pasta_eventos: path.join(pasta, 'ev'), ...cfg }));
  const f = { titulo: '', exe: '', ocio: 0 };
  const m = new Motor(pasta, { janela: () => ({ titulo: f.titulo, exe: f.exe }), ocio: () => f.ocio });
  return { m, f, pasta };
}
const BL = 'C:/Steam/blender.exe';

test('conta tempo so com o Blender em foco e sem ocio', () => {
  const { m, f } = novo();
  const a = m.adicionarRapido('Ana dragao 850 sexta 12h');
  f.titulo = 'dragao.blend - Blender 4.5'; f.exe = BL;
  for (let t = 0; t <= 60; t++) m.tick(1000 + t);
  assert.strictEqual(Math.round(m.store.get(a.id).segundos), 60);
  assert.strictEqual(m.estado().estado, 'ativo');
  f.titulo = 'YouTube - Brave'; f.exe = 'C:/x/brave.exe';
  for (let t = 61; t <= 80; t++) m.tick(1000 + t);
  assert.strictEqual(Math.round(m.store.get(a.id).segundos), 60);
  f.titulo = 'dragao.blend - Blender 4.5'; f.exe = BL; f.ocio = 500;
  for (let t = 81; t <= 90; t++) m.tick(1000 + t);
  assert.strictEqual(m.estado().estado, 'ocioso');
  assert.strictEqual(Math.round(m.store.get(a.id).segundos), 60);
});

test('ocio curto fica pendente e conta quando volta', () => {
  const { m, f } = novo();
  const a = m.adicionarRapido('Ana dragao 850 sexta 12h');
  f.titulo = 'dragao.blend - Blender 4.5'; f.exe = BL;
  m.tick(0);
  f.ocio = 30;
  for (let t = 1; t <= 30; t++) m.tick(t);
  assert.strictEqual(Math.round(m.store.get(a.id).segundos), 0);
  assert.strictEqual(Math.round(m.estado().atual.segundos), 30);       // pendente aparece na tela
  f.ocio = 0;
  m.tick(31);
  assert.strictEqual(Math.round(m.store.get(a.id).segundos), 31);
});

test('acha a comissao pelo nome do arquivo', () => {
  const { m, f } = novo();
  m.adicionarRapido('Ana dragao 850 sexta 12h');
  const b = m.adicionarRapido('Bruno rig robo 400 +2 5h');
  f.titulo = 'C:/jobs/robo_v3.blend - Blender 4.5'; f.exe = BL;
  for (let t = 0; t <= 10; t++) m.tick(t);
  assert.strictEqual(Math.round(m.store.get(b.id).segundos), 10);
  assert.ok(m.estado().peloArquivo);
});

test('entregar, desfazer e festa', () => {
  const { m } = novo();
  const a = m.adicionarRapido('Ana dragao 850 sexta 12h');
  const b = m.adicionarRapido('Bruno rig robo 400 +2 5h');
  const eventos = [];
  m.on('entregue', (e) => eventos.push(e));
  m.concluirAtual();
  assert.strictEqual(m.store.get(a.id).status, 'feito');
  assert.strictEqual(m.store.atual().id, b.id);
  assert.strictEqual(eventos.length, 1);
  assert.ok(m.estado().snack);
  assert.ok(m.desfazer());
  assert.strictEqual(m.store.get(a.id).status, 'fila');
  assert.strictEqual(m.store.atual().id, a.id);
});

test('eventos do add-on: render pergunta, entregue conclui, auto conclui', () => {
  const { m, pasta } = novo({ ao_exportar: 'auto' });
  const a = m.adicionarRapido('Ana dragao 850 sexta 12h');
  const b = m.adicionarRapido('Bruno rig robo 400 +2 5h');
  const perguntas = [];
  m.on('perguntar', (p) => perguntas.push(p));
  const ev = path.join(pasta, 'ev');
  fs.mkdirSync(ev, { recursive: true });
  fs.writeFileSync(path.join(ev, '1.json'), JSON.stringify({ tipo: 'render', arquivo: 'C:/j/robo.blend', nome_blend: 'robo.blend' }));
  m.lerEventos();
  assert.strictEqual(perguntas.length, 1);
  assert.strictEqual(perguntas[0].cid, b.id);
  assert.strictEqual(fs.readdirSync(ev).length, 0);
  fs.writeFileSync(path.join(ev, '2.json'), JSON.stringify({ tipo: 'export', formato: 'FBX', arquivo: 'C:/j/robo.blend' }));
  m.lerEventos();
  assert.strictEqual(m.store.get(b.id).status, 'feito');
  fs.writeFileSync(path.join(ev, '3.json'), JSON.stringify({ tipo: 'entregue', arquivo: 'C:/j/dragao_final.blend' }));
  m.lerEventos();
  assert.strictEqual(m.store.get(a.id).status, 'feito');
});

test('reordenar a fila arrastando e salvar no dados.json', () => {
  const { m, pasta } = novo();
  const a = m.adicionarRapido('Ana dragao 850 sexta 12h');
  const b = m.adicionarRapido('Bruno rig robo 400 +2 5h');
  const c = m.adicionarRapido('Carla render garrafa 300 15/12 4h');
  m.concluir(b.id, 'manual');
  m.reordenar([c.id, a.id]);
  assert.deepStrictEqual(m.store.fila().map((x) => x.id), [c.id, a.id]);
  const salvo = JSON.parse(fs.readFileSync(path.join(pasta, 'dados.json'), 'utf-8'));
  assert.deepStrictEqual(salvo.comissoes.filter((x) => x.status === 'fila').map((x) => x.id), [c.id, a.id]);
  assert.strictEqual(salvo.comissoes.length, 3);
});

test('meta do dia batida dispara uma vez', () => {
  const { m, f } = novo({ dias_trabalho: [0, 1, 2, 3, 4, 5, 6] });
  m.cfg.meta_minima_h = 0.01;                 // a meta agora e fixa no sistema; aqui so encurta pra testar o aviso
  m.adicionarRapido('Ana dragao 850 12h');
  let metas = 0;
  m.on('meta', () => { metas += 1; });
  f.titulo = 'dragao.blend - Blender 4.5'; f.exe = BL;
  for (let t = 0; t <= 80; t++) m.tick(t);
  assert.strictEqual(metas, 1);
});

test('le dados.json do app antigo (Python) sem perder nada', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'radeon-'));
  const antigo = { versao: 1, atual_id: 'abc', extra_do_python: 42, comissoes: [{ id: 'abc', cliente: 'X', status: 'fila', segundos: 10 }],
    dias: { '2026-12-01': { total: 100, por: { abc: 100 }, meta: 0 } } };
  fs.writeFileSync(path.join(pasta, 'dados.json'), JSON.stringify(antigo));
  const s = new core.Store(path.join(pasta, 'dados.json'));
  s.addTime('abc', 5, new Date(2026, 11, 1));
  s.save();
  const d = JSON.parse(fs.readFileSync(path.join(pasta, 'dados.json'), 'utf-8'));
  assert.strictEqual(d.extra_do_python, 42);
  assert.strictEqual(d.comissoes[0].segundos, 15);
  assert.strictEqual(d.dias['2026-12-01'].total, 105);
});

test('ocio, metas e apps liberados ficam fixos: config.json e Ajustes nao trocam', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'radeon-'));
  const p = path.join(pasta, 'config.json');
  fs.writeFileSync(p, JSON.stringify({ ocio_seg: 28800, meta_minima_h: 0, horas_max_dia: 99, apps_liberados: 'youtube' }));
  const cfg = core.loadCfg(p);
  assert.deepStrictEqual([cfg.ocio_seg, cfg.horas_max_dia, cfg.apps_liberados], [50, 8, core.CFG_FIXA.apps_liberados]);
  assert.ok(!cfg.apps_liberados.includes('youtube'));
});

test('punicao por programa de terceiro tira uma patente (125 RR) e nunca deixa o RR negativo', () => {
  const cp = require('../src/main/competitivo');
  const com = (d, i) => ({ status: 'feito', concluido: `2026-11-${String(d).padStart(2, '0')}T10:00:00`, horas_est: 20, valor: 900, moeda: 'BRL', cliente: `C${i}` });
  const store = { comissoes: Array.from({ length: 25 }, (_, i) => com(1 + i, i)), data: { dias: {}, punicoes: [] } };
  const antes = cp.calcular(store);
  store.data.punicoes.push({ quando: '2026-11-30T10:00:00', motivo: 'AutoHotkey aberto' });
  const depois = cp.calcular(store);
  assert.strictEqual(depois.partidas[0].tipo, 'punicao');
  assert.strictEqual(depois.rr, Math.max(0, antes.rr - cp.RR_PUNICAO));
  assert.ok(antes.rr >= cp.RR_PUNICAO, `precisa de RR pra testar: ${antes.rr}`);
  assert.ok(Math.floor(depois.rr / cp.RR_DIV) < Math.floor(antes.rr / cp.RR_DIV), `caiu de patente: ${antes.rr} -> ${depois.rr}`);
});

test('guarda o foco por hora do dia (grafico analitico do overlay ja abre com o dia todo)', () => {
  const { m, f } = novo();
  m.adicionarRapido('Ana dragao 850 sexta 12h');
  f.titulo = 'dragao.blend - Blender 4.5'; f.exe = BL;
  const t0 = Date.now() / 1000;
  for (let t = 0; t <= 60; t++) m.tick(t0 + t);
  const hh = m.estado().hojeHoras;
  assert.ok(hh && hh.f.length === 24 && hh.p.length === 24);
  assert.ok(Math.abs(hh.f.reduce((a, b) => a + b, 0) - 60) <= 1, `foco por hora: ${hh.f.reduce((a, b) => a + b, 0)}`);
});

test('sem ocio (dono): parado continua contando, autoclicker continua travando', () => {
  const { m, f } = novo();
  const a = m.adicionarRapido('Ana dragao 850 sexta 12h');
  m.semOcio = true;
  f.titulo = 'dragao.blend - Blender 4.5'; f.exe = BL; f.ocio = 5000;
  for (let t = 0; t <= 60; t++) m.tick(1000 + t);
  assert.strictEqual(m.estado().estado, 'ativo');
  assert.strictEqual(Math.round(m.store.get(a.id).segundos), 60);
  m.fontes.seguranca = () => ({ motivo: 'auto', texto: 'autoclicker' });
  for (let t = 61; t <= 70; t++) m.tick(1000 + t);
  assert.strictEqual(m.estado().estado, 'ocioso');
  assert.strictEqual(Math.round(m.store.get(a.id).segundos), 60);
});
