// Testes do importador de planilha (CSV) de servicos: node --test test/
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const imp = require('../src/main/core/importar');

const REF = new Date(2026, 11, 8);          // terca, 08/12/2026

test('lerCsv: aspas, "" escapado, separador e quebra de linha dentro de aspas, BOM, CRLF', () => {
  const t = '﻿a;b;c\r\n"x;y";"diz ""oi""";"linha1\nlinha2"\r\n1;;3';
  const { linhas, sep } = imp.lerCsv(t);
  assert.strictEqual(sep, ';');
  assert.deepStrictEqual(linhas, [['a', 'b', 'c'], ['x;y', 'diz "oi"', 'linha1\nlinha2'], ['1', '', '3']]);
});

test('detectarSeparador: ; , tab (ignorando o que esta entre aspas)', () => {
  assert.strictEqual(imp.detectarSeparador('Cliente;Serviço;Valor'), ';');
  assert.strictEqual(imp.detectarSeparador('Cliente,Serviço,Valor'), ',');
  assert.strictEqual(imp.detectarSeparador('Cliente\tServiço\tValor'), '\t');
  assert.strictEqual(imp.detectarSeparador('"a;b;c;d",x,y'), ',');
  assert.strictEqual(imp.detectarSeparador('\n\nCliente;Valor'), ';');
});

test('cabecalho: aliases sem acento e sem diferenciar maiusculas', () => {
  const c = imp.campoDoCabecalho;
  assert.strictEqual(c('CLIENTE'), 'cliente');
  assert.strictEqual(c('Client'), 'cliente');
  assert.strictEqual(c('Serviço'), 'descricao');
  assert.strictEqual(c('servico'), 'descricao');
  assert.strictEqual(c('Descrição'), 'descricao');
  assert.strictEqual(c('Preço'), 'valor');
  assert.strictEqual(c('preco'), 'valor');
  assert.strictEqual(c('Valor cobrado (R$)'), 'valor');
  assert.strictEqual(c('Moeda'), 'moeda');
  assert.strictEqual(c('Horas'), 'horas_est');
  assert.strictEqual(c('Horas estimadas'), 'horas_est');
  assert.strictEqual(c('Prazo (dd/mm/aaaa)'), 'prazo');
  assert.strictEqual(c('Data'), 'prazo');
  assert.strictEqual(c('Obs'), 'obs');
  assert.strictEqual(c('Observações'), 'obs');
  assert.strictEqual(c('Tipo'), 'tipo');
  assert.strictEqual(c('Coluna maluca'), null);
});

test('lerValor: formatos BR, US, simbolos e robux', () => {
  const v = imp.lerValor;
  assert.deepStrictEqual(v('R$ 1.234,56'), { valor: 1234.56, moeda: 'BRL' });
  assert.deepStrictEqual(v('1234.56'), { valor: 1234.56, moeda: '' });
  assert.deepStrictEqual(v('1234,56'), { valor: 1234.56, moeda: '' });
  assert.deepStrictEqual(v('1.500'), { valor: 1500, moeda: '' });
  assert.deepStrictEqual(v('850'), { valor: 850, moeda: '' });
  assert.deepStrictEqual(v('US$ 50'), { valor: 50, moeda: 'USD' });
  assert.deepStrictEqual(v('$1,250.00'), { valor: 1250, moeda: 'USD' });
  assert.deepStrictEqual(v('1,250', 'USD'), { valor: 1250, moeda: '' });
  assert.deepStrictEqual(v('500 robux'), { valor: 500, moeda: 'ROBUX' });
  assert.deepStrictEqual(v('5.000 Robux'), { valor: 5000, moeda: 'ROBUX' });
  assert.deepStrictEqual(v('1,5k'), { valor: 1500, moeda: '' });
  assert.deepStrictEqual(v('200 reais'), { valor: 200, moeda: 'BRL' });
  assert.deepStrictEqual(v(''), { valor: 0, moeda: '' });
  assert.throws(() => v('combinar'), /valor inválido/);
  assert.throws(() => v('-50'), /valor inválido/);
  assert.throws(() => v('12..5'), /valor inválido/);
});

test('lerHoras e lerPrazo', () => {
  assert.strictEqual(imp.lerHoras('12'), 12);
  assert.strictEqual(imp.lerHoras('3h30'), 3.5);
  assert.strictEqual(imp.lerHoras('3h30min'), 3.5);
  assert.strictEqual(imp.lerHoras('2,5'), 2.5);
  assert.strictEqual(imp.lerHoras('3:15'), 3.25);
  assert.strictEqual(imp.lerHoras('12 horas'), 12);
  assert.strictEqual(imp.lerHoras('90 min'), 1.5);
  assert.strictEqual(imp.lerHoras(''), 0);
  assert.throws(() => imp.lerHoras('muitas'), /horas inválidas/);

  assert.strictEqual(imp.lerPrazo('20/12/2026', REF), '2026-12-20');
  assert.strictEqual(imp.lerPrazo('20/12/26', REF), '2026-12-20');
  assert.strictEqual(imp.lerPrazo('2026-12-20', REF), '2026-12-20');
  assert.strictEqual(imp.lerPrazo('20/12/2026 00:00', REF), '2026-12-20');
  assert.strictEqual(imp.lerPrazo('amanhã', REF), '2026-12-09');
  assert.strictEqual(imp.lerPrazo('hoje', REF), '2026-12-08');
  assert.strictEqual(imp.lerPrazo('sexta', REF), '2026-12-11');
  assert.strictEqual(imp.lerPrazo('Sexta-feira', REF), '2026-12-11');
  assert.strictEqual(imp.lerPrazo('terça', REF), '2026-12-15');      // hoje e terca: a proxima
  assert.strictEqual(imp.lerPrazo('+7', REF), '2026-12-15');
  assert.strictEqual(imp.lerPrazo('', REF), '');
  assert.throws(() => imp.lerPrazo('31/02/2026', REF), /prazo inválido/);
  assert.throws(() => imp.lerPrazo('logo', REF), /prazo inválido/);
});

test('analisarPlanilha: a planilha base volta sem linhas (so EXEMPLO)', () => {
  const r = imp.analisarPlanilha(imp.planilhaBase(REF), REF);
  assert.strictEqual(r.linhas.length, 0);
  assert.strictEqual(r.ignoradas, 3);
  assert.strictEqual(r.sep, ';');
  assert.deepStrictEqual(r.colunas, ['cliente', 'descricao', 'tipo', 'valor', 'moeda', 'horas_est', 'prazo', 'obs']);
  assert.deepStrictEqual(r.desconhecidas, []);
  assert.ok(imp.planilhaBase(REF).startsWith('﻿Cliente;Serviço;Tipo;Valor;Moeda;Horas estimadas;Prazo (dd/mm/aaaa);Observações\r\n'));
});

test('analisarPlanilha: linhas boas, com erro, EXEMPLO pulado, moeda pelo simbolo, numero da linha', () => {
  const csv = [
    'Cliente;Serviço;Tipo;Valor;Moeda;Horas estimadas;Prazo (dd/mm/aaaa);Observações',
    'EXEMPLO - apague esta linha;Dragão;personagem;R$ 850,00;BRL;12;20/12/2026;',
    'Ana;Dragão low poly;personagem;R$ 1.234,56;;12;20/12/2026;"quer FBX; e OBJ"',
    'Bia;Rig;rigging;US$ 50;;3h30;sexta;',
    'Caio;Espada;modelo;500 robux;;4;+3;',
    ';;;;;;;',
    'Duda;Cenário;cenario;combinar;;2;amanhã;',
    'Edu;Mesa;modelo;100;EUR;2;;',
    ';;modelo;100;;;;sem ninguém',
    'Fábio;Casa;arquitetura;300;BRL;xx;31/02/2026;',
  ].join('\n');
  const r = imp.analisarPlanilha(csv, REF);
  assert.strictEqual(r.ignoradas, 1);
  const por = Object.fromEntries(r.linhas.map((l) => [l.n, l]));
  assert.deepStrictEqual(Object.keys(por).map(Number), [3, 4, 5, 7, 8, 9, 10]);

  assert.strictEqual(por[3].erro, '');
  assert.deepStrictEqual(por[3].campos, { cliente: 'Ana', descricao: 'Dragão low poly', tipo: 'personagem', valor: 1234.56,
    moeda: 'BRL', horas_est: 12, prazo: '2026-12-20', obs: 'quer FBX; e OBJ' });
  assert.deepStrictEqual([por[4].erro, por[4].campos.tipo, por[4].campos.valor, por[4].campos.moeda, por[4].campos.horas_est, por[4].campos.prazo],
    ['', 'rig', 50, 'USD', 3.5, '2026-12-11']);
  assert.deepStrictEqual([por[5].campos.valor, por[5].campos.moeda, por[5].campos.prazo], [500, 'ROBUX', '2026-12-11']);
  assert.match(por[7].erro, /valor inválido/);
  assert.match(por[8].erro, /moeda inválida/);
  assert.match(por[9].erro, /sem cliente nem serviço/);
  assert.match(por[10].erro, /horas inválidas/);
  assert.match(por[10].erro, /prazo inválido/);
  assert.strictEqual(por[10].campos.tipo, 'outro');
  assert.ok(por[10].avisos.some((a) => /virou "outro"/.test(a)));
});

test('analisarPlanilha: virgula como separador, cabecalho em ingles, colunas fora de ordem e desconhecidas', () => {
  const csv = 'Price,Client,Extra,Service,Due\r\n"1.234,56",Ana,x,"Modelo, com virgula",2026-12-31\r\n';
  const r = imp.analisarPlanilha(csv, REF);
  assert.strictEqual(r.sep, ',');
  assert.deepStrictEqual(r.desconhecidas, ['Extra']);
  assert.strictEqual(r.linhas.length, 1);
  assert.strictEqual(r.linhas[0].erro, '');
  assert.deepStrictEqual([r.linhas[0].campos.cliente, r.linhas[0].campos.descricao, r.linhas[0].campos.valor, r.linhas[0].campos.prazo],
    ['Ana', 'Modelo, com virgula', 1234.56, '2026-12-31']);
});

test('analisarPlanilha: tab, titulo antes do cabecalho, aviso de moeda conflitante e prazo passado', () => {
  const csv = 'Minhas comissões\n\nCliente\tServiço\tValor\tMoeda\tPrazo\nAna\tDragão\tUS$ 40\tBRL\t01/12/2026\n';
  const r = imp.analisarPlanilha(csv, REF);
  assert.strictEqual(r.sep, '\t');
  const l = r.linhas[0];
  assert.strictEqual(l.n, 4);
  assert.strictEqual(l.erro, '');
  assert.strictEqual(l.campos.moeda, 'BRL');
  assert.ok(l.avisos.some((a) => /coluna Moeda/.test(a)));
  assert.ok(l.avisos.some((a) => /já passou/.test(a)));
});

test('analisarPlanilha: sem cabecalho reconhecido da erro claro', () => {
  assert.throws(() => imp.analisarPlanilha('a;b;c\n1;2;3'), /cabeçalho/);
  assert.throws(() => imp.analisarPlanilha(''), /cabeçalho/);
});

test('promptIa: traz as colunas exatas da planilha base', () => {
  const p = imp.promptIa();
  assert.ok(p.includes('Cliente;Serviço;Tipo;Valor;Moeda;Horas estimadas;Prazo (dd/mm/aaaa);Observações'));
  assert.ok(/ponto e vírgula/.test(p));
});

test('lerArquivoPlanilha: recusa .xlsx (e zip renomeado), le UTF-8, Windows-1252 e UTF-16', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { lerArquivoPlanilha } = require('../src/main/acoes');
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'radeon-imp-'));
  const arq = (nome, buf) => { const p = path.join(pasta, nome); fs.writeFileSync(p, buf); return p; };
  assert.throws(() => lerArquivoPlanilha(arq('a.xlsx', 'qualquer')), /CSV UTF-8/);
  assert.throws(() => lerArquivoPlanilha(arq('b.csv', Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2]))), /CSV UTF-8/);
  assert.strictEqual(lerArquivoPlanilha(arq('c.csv', '\uFEFFCliente;Serviço\nJoão;Cenário')), 'Cliente;Serviço\nJoão;Cenário');
  assert.strictEqual(lerArquivoPlanilha(arq('d.csv', Buffer.from('Cliente;Servi\xe7o\nJo\xe3o;Cen\xe1rio', 'latin1'))), 'Cliente;Serviço\nJoão;Cenário');
  const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Cliente\tServiço\nJoão\tCenário', 'utf16le')]);
  assert.strictEqual(lerArquivoPlanilha(arq('e.txt', u16)), 'Cliente\tServiço\nJoão\tCenário');
  const r = imp.analisarPlanilha(lerArquivoPlanilha(path.join(pasta, 'd.csv')), REF);
  assert.deepStrictEqual([r.linhas[0].campos.cliente, r.linhas[0].campos.descricao], ['João', 'Cenário']);
  fs.rmSync(pasta, { recursive: true, force: true });
});
