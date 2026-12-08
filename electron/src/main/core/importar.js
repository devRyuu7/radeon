// Importar comissoes de uma planilha (CSV): planilha base, leitura do CSV e validacao de cada linha.
// Logica pura (sem Electron): quem chama le o arquivo, mostra a previa e adiciona as linhas validas.
'use strict';

const { TIPOS } = require('./constantes');
const { parseHours, parseDate, semAcento, isoDate, addDays, today, weekday, fmtDate } = require('./analisadores');

// colunas da planilha base, na ordem (o nome em `titulo` e o que vai no cabecalho)
const COLUNAS = [
  { campo: 'cliente', titulo: 'Cliente', dica: 'nome de quem encomendou' },
  { campo: 'descricao', titulo: 'Serviço', dica: 'o que é (ex.: dragão low poly)' },
  { campo: 'tipo', titulo: 'Tipo', dica: TIPOS.join(', ') },
  { campo: 'valor', titulo: 'Valor', dica: 'ex.: 850 ou R$ 1.234,56 ou US$ 50 ou 5000 robux' },
  { campo: 'moeda', titulo: 'Moeda', dica: 'BRL, USD ou ROBUX (vazio = pelo símbolo do valor, senão BRL)' },
  { campo: 'horas_est', titulo: 'Horas estimadas', dica: 'ex.: 12 ou 3h30 ou 2,5' },
  { campo: 'prazo', titulo: 'Prazo (dd/mm/aaaa)', dica: 'dd/mm/aaaa, aaaa-mm-dd, hoje, amanhã, sexta ou +7 (dias)' },
  { campo: 'obs', titulo: 'Observações', dica: 'qualquer anotação (opcional)' },
];

// nomes de cabecalho aceitos (ja normalizados: sem acento, minusculo, so letras e numeros)
const ALIASES = {
  cliente: ['cliente', 'clientes', 'client', 'customer', 'comprador', 'nome', 'nomecliente', 'nomedocliente', 'quem'],
  descricao: ['servico', 'servicos', 'service', 'descricao', 'description', 'desc', 'oque', 'oquee', 'oquefazer',
    'trabalho', 'pedido', 'encomenda', 'comissao', 'projeto', 'item', 'modelo3d'],
  tipo: ['tipo', 'type', 'categoria', 'category'],
  valor: ['valor', 'preco', 'price', 'value', 'pagamento', 'quanto', 'total', 'valortotal', 'cobrado'],
  moeda: ['moeda', 'currency', 'coin'],
  horas_est: ['horas', 'horasestimadas', 'horasestimada', 'horasest', 'horaestimada', 'estimativa', 'estimativahoras',
    'tempo', 'tempoestimado', 'hours', 'estimatedhours', 'duracao'],
  prazo: ['prazo', 'data', 'entrega', 'dataentrega', 'datadeentrega', 'deadline', 'due', 'duedate', 'vencimento', 'para'],
  obs: ['obs', 'observacao', 'observacoes', 'nota', 'notas', 'notes', 'note', 'comentario', 'comentarios', 'anotacoes'],
  apelido: ['apelido', 'nickname', 'arquivo', 'nomenoarquivo', 'arquivoblend'],
};

const normCab = (s) => semAcento(String(s || '')).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');
const plano = (s) => semAcento(String(s || '')).toLowerCase().trim();

function campoDoCabecalho(nome) {
  const n = normCab(nome);
  if (!n) return null;
  for (const [campo, nomes] of Object.entries(ALIASES)) if (nomes.includes(n)) return campo;
  // "Valor cobrado (R$)", "Prazo de entrega" ... -> pelo comeco
  for (const [campo, nomes] of Object.entries(ALIASES)) if (nomes.some((a) => a.length >= 4 && n.startsWith(a))) return campo;
  return null;
}

// ------------------------------------------------------------------ CSV
/** Separador mais provavel pela primeira linha que tem algum (fora de aspas): ; , ou tab. Pula titulos soltos. */
function detectarSeparador(texto) {
  const linhas = String(texto || '').replace(/^﻿/, '').split(/\r?\n/).slice(0, 20);
  for (const linha of linhas) {
    const conta = { ';': 0, ',': 0, '\t': 0 };
    let aspas = false;
    for (const ch of linha) {
      if (ch === '"') aspas = !aspas;
      else if (!aspas && ch in conta) conta[ch]++;
    }
    if (conta[';'] || conta[','] || conta['\t']) return ['\t', ';', ','].reduce((a, b) => (conta[b] > conta[a] ? b : a));
  }
  return ';';
}

/** Le CSV (RFC 4180 + o que o Excel faz): aspas, "" dentro de aspas, quebras de linha dentro de aspas, BOM. */
function lerCsv(texto, sep) {
  texto = String(texto || '').replace(/^﻿/, '');
  sep = sep || detectarSeparador(texto);
  const linhas = [];
  let linha = [], campo = '', aspas = false, i = 0;
  const n = texto.length;
  while (i < n) {
    const ch = texto[i];
    if (aspas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i += 2; continue; }
        aspas = false; i++; continue;
      }
      campo += ch; i++; continue;
    }
    if (ch === '"' && campo.trim() === '') { aspas = true; campo = ''; i++; continue; }
    if (ch === sep) { linha.push(campo); campo = ''; i++; continue; }
    if (ch === '\r' || ch === '\n') {
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
      i += ch === '\r' && texto[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    campo += ch; i++;
  }
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  return { linhas, sep };
}

// ------------------------------------------------------------------ valores
const MOEDA_ALIAS = { brl: 'BRL', 'r$': 'BRL', real: 'BRL', reais: 'BRL', rs: 'BRL',
  usd: 'USD', 'us$': 'USD', 'u$': 'USD', $: 'USD', dolar: 'USD', dolares: 'USD', dollar: 'USD', dollars: 'USD',
  robux: 'ROBUX', rbx: 'ROBUX' };

function lerMoeda(txt) {
  const t = plano(txt).replace(/\s+/g, '');
  if (!t) return '';
  return MOEDA_ALIAS[t] || null;
}

/**
 * "R$ 1.234,56" / "1234.56" / "US$ 50" / "500 robux" / "1,5k" -> { valor, moeda } (moeda '' se o texto nao diz).
 * Lanca Error('valor inválido') se nao for numero.
 */
function lerValor(txt, moedaDada = '') {
  let t = plano(txt).replace(/\s+/g, '');
  if (!t) return { valor: 0, moeda: '' };
  let moeda = '';
  const simb = /^(us\$|u\$|r\$|\$)|(usd|brl|reais|real|robux|rbx|dolares|dolar|r\$|\$)$/.exec(t);
  if (simb) {
    moeda = MOEDA_ALIAS[simb[1] || simb[2]] || '';
    t = t.replace(/^(us\$|u\$|r\$|\$)/, '').replace(/(usd|brl|reais|real|robux|rbx|dolares|dolar|r\$|\$)$/, '');
  }
  const m = moeda || moedaDada;
  let mult = 1;
  if (/k$/.test(t)) { mult = 1000; t = t.slice(0, -1); }
  if (!/^\d[\d.,]*$/.test(t) || /[.,]{2}/.test(t) || /[.,]$/.test(t)) throw new Error('valor inválido');
  const pontos = (t.match(/\./g) || []).length, virgulas = (t.match(/,/g) || []).length;
  if (pontos && virgulas) {
    // o ultimo separador e o decimal: 1.234,56 (BR) ou 1,234.56 (US)
    const dec = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
    const mil = dec === ',' ? '.' : ',';
    t = t.split(mil).join('').replace(dec, '.');
  } else if (virgulas) {
    // 1234,56 -> decimal; 1,234,567 -> milhar; 1,234 em dolar -> milhar
    if (virgulas > 1 || (m === 'USD' && /^\d{1,3},\d{3}$/.test(t))) t = t.split(',').join('');
    else t = t.replace(',', '.');
  } else if (pontos) {
    // 1.500 / 1.234.567 (BR, milhar); 12.50 -> decimal
    if (pontos > 1 || (m !== 'USD' && /^\d{1,3}\.\d{3}$/.test(t))) t = t.split('.').join('');
  }
  const v = Number(t) * mult;
  if (!Number.isFinite(v) || v < 0) throw new Error('valor inválido');
  return { valor: m === 'ROBUX' ? Math.round(v) : Math.round(v * 100) / 100, moeda };
}

function lerHoras(txt) {
  let t = plano(txt).replace(/\s+/g, '');
  if (!t) return 0;
  t = t.replace(/(horas|hora|hrs|hr)/g, 'h').replace(/minutos?|mins?/g, 'min').replace(/^(\d+)h(\d{1,2})min$/, '$1h$2');
  let v;
  try { v = parseHours(t); } catch (_) { throw new Error('horas inválidas'); }
  if (!Number.isFinite(v) || v < 0 || v > 10000) throw new Error('horas inválidas');
  return Math.round(v * 100) / 100;
}

const DIAS = { seg: 0, segunda: 0, segundafeira: 0, ter: 1, terca: 1, tercafeira: 1, qua: 2, quarta: 2, quartafeira: 2,
  qui: 3, quinta: 3, quintafeira: 3, sex: 4, sexta: 4, sextafeira: 4, sab: 5, sabado: 5, dom: 6, domingo: 6 };

function lerPrazo(txt, ref) {
  ref = ref || today();
  let t = plano(txt);
  if (!t) return '';
  t = t.replace(/[ t]\d{1,2}:\d{2}(:\d{2})?$/, '').trim();       // "20/12/2026 00:00" / "2026-12-20T00:00:00" do Excel
  const dia = t.replace(/[^a-z]/g, '');
  if (/^[a-z\s-]+$/.test(t) && dia in DIAS) {
    const n = ((DIAS[dia] - weekday(ref)) % 7 + 7) % 7 || 7;
    return isoDate(addDays(ref, n));
  }
  if (t === 'amanha') return isoDate(addDays(ref, 1));
  try { return parseDate(t, ref); } catch (_) { throw new Error('prazo inválido'); }
}

const TIPO_ALIAS = { modelo: 'modelo', modelagem: 'modelo', model: 'modelo', modelo3d: 'modelo', rig: 'rig', rigging: 'rig',
  textura: 'textura', texturas: 'textura', texturizacao: 'textura', texture: 'textura', render: 'render', renders: 'render',
  animacao: 'animação', anim: 'animação', animation: 'animação', cenario: 'cenário', cena: 'cenário', scene: 'cenário',
  personagem: 'personagem', char: 'personagem', character: 'personagem', outro: 'outro', outros: 'outro' };

function lerTipo(txt) {
  const t = plano(txt).replace(/[^a-z0-9]/g, '');
  if (!t) return { tipo: 'modelo', aviso: '' };
  if (TIPO_ALIAS[t]) return { tipo: TIPO_ALIAS[t], aviso: '' };
  return { tipo: 'outro', aviso: `tipo "${String(txt).trim()}" virou "outro"` };
}

const ehExemplo = (cliente) => /^exemplo\b/.test(plano(cliente));

// ------------------------------------------------------------------ planilha inteira
/**
 * Texto do CSV -> { linhas: [{ n, campos, erro, avisos }], ignoradas, sep, colunas, desconhecidas }.
 * `n` e o numero da linha na planilha (1 = cabecalho), igual ao que o Excel mostra.
 * Lanca Error se nao achar um cabecalho com pelo menos Cliente ou Serviço.
 */
function analisarPlanilha(texto, ref) {
  ref = ref || today();
  const { linhas: brutas, sep } = lerCsv(texto);
  // o cabecalho e a primeira linha (entre as 10 primeiras) que tem Cliente ou Serviço
  let cabIdx = -1, mapa = [];
  for (let i = 0; i < Math.min(10, brutas.length); i++) {
    const m = brutas[i].map(campoDoCabecalho);
    if (m.includes('cliente') || m.includes('descricao')) { cabIdx = i; mapa = m; break; }
  }
  if (cabIdx < 0) {
    throw new Error('Não achei o cabeçalho da planilha. A primeira linha precisa ter as colunas (pelo menos "Cliente" ou "Serviço"). Baixe a planilha base para ver o modelo.');
  }
  // coluna repetida: vale a primeira
  const vistos = new Set();
  mapa = mapa.map((c) => { if (!c || vistos.has(c)) return null; vistos.add(c); return c; });
  const desconhecidas = brutas[cabIdx].filter((h, j) => !mapa[j] && String(h).trim()).map((h) => String(h).trim());

  const linhas = [];
  let ignoradas = 0;
  for (let i = cabIdx + 1; i < brutas.length; i++) {
    const cel = brutas[i];
    if (!cel.some((x) => String(x).trim())) continue;                  // linha vazia
    const bruto = {};
    mapa.forEach((campo, j) => { if (campo) bruto[campo] = String(cel[j] ?? '').trim(); });
    if (ehExemplo(bruto.cliente)) { ignoradas++; continue; }
    linhas.push({ n: i + 1, ...validarLinha(bruto, ref), bruto });
  }
  return { linhas, ignoradas, sep, colunas: mapa.filter(Boolean), desconhecidas };
}

/** Campos brutos (texto) -> { campos, erro, avisos }. `erro` vazio = linha pronta para importar. */
function validarLinha(bruto, ref) {
  const erros = [], avisos = [];
  const txt = (k, max = 200) => String(bruto[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const campos = { cliente: txt('cliente', 80), descricao: txt('descricao', 200), tipo: 'modelo', valor: 0, moeda: 'BRL',
    horas_est: 0, prazo: '' };
  if (!campos.cliente && !campos.descricao) erros.push('sem cliente nem serviço');
  const t = lerTipo(bruto.tipo);
  campos.tipo = t.tipo;
  if (t.aviso) avisos.push(t.aviso);
  let moedaCol = '';
  if (String(bruto.moeda ?? '').trim()) {
    moedaCol = lerMoeda(bruto.moeda);
    if (!moedaCol) { erros.push('moeda inválida (use BRL, USD ou ROBUX)'); moedaCol = ''; }
  }
  try {
    const v = lerValor(bruto.valor, moedaCol);
    campos.valor = v.valor;
    campos.moeda = moedaCol || v.moeda || 'BRL';
    if (moedaCol && v.moeda && v.moeda !== moedaCol) avisos.push(`o valor diz ${v.moeda} mas a coluna Moeda diz ${moedaCol}: ficou ${moedaCol}`);
    if (campos.moeda === 'ROBUX') campos.valor = Math.round(campos.valor);
  } catch (e) { erros.push(e.message); }
  try { campos.horas_est = lerHoras(bruto.horas_est); } catch (e) { erros.push(e.message); }
  try {
    campos.prazo = lerPrazo(bruto.prazo, ref);
    if (campos.prazo && campos.prazo < isoDate(ref)) avisos.push(`prazo ${fmtDate(campos.prazo)} já passou`);
  } catch (e) { erros.push(e.message); }
  const obs = txt('obs', 500);
  if (obs) campos.obs = obs;
  const apelido = plano(bruto.apelido).replace(/[^a-z0-9]/g, '').slice(0, 40);
  if (apelido) campos.apelido = apelido;
  return { campos, erro: erros.join('; '), avisos };
}

// ------------------------------------------------------------------ planilha base e prompt para IA
const celula = (v, sep = ';') => {
  const s = String(v ?? '');
  return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV da planilha base: BOM + ';' (o Excel em portugues abre direto em colunas) + 3 linhas de exemplo. */
function planilhaBase(ref) {
  ref = ref || today();
  const d = (n) => fmtDate(isoDate(addDays(ref, n)));
  const exemplos = [
    ['EXEMPLO - apague esta linha', 'Dragão low poly para jogo', 'personagem', 'R$ 850,00', 'BRL', '12', d(14), 'entregar em FBX + texturas'],
    ['EXEMPLO - Ana', 'Rig do personagem principal', 'rig', 'US$ 120', 'USD', '3h30', 'sexta', ''],
    ['EXEMPLO - Lucas', 'Espada lendária', 'modelo', '5000', 'ROBUX', '4', d(7), 'pago metade adiantado'],
  ];
  const linhas = [COLUNAS.map((c) => c.titulo), ...exemplos];
  return '﻿' + linhas.map((l) => l.map((x) => celula(x)).join(';')).join('\r\n') + '\r\n';
}

/** Texto pronto para colar numa IA (ChatGPT, Claude...) junto com conversas/anotacoes. */
function promptIa() {
  return [
    'Monte uma planilha CSV com as encomendas (comissões de modelagem 3D) que estão nas conversas/anotações abaixo.',
    '',
    'Regras:',
    '- Separador: ponto e vírgula (;). Primeira linha = cabeçalho EXATAMENTE assim:',
    `  ${COLUNAS.map((c) => c.titulo).join(';')}`,
    '- Uma linha por encomenda. Se um texto tiver ponto e vírgula ou quebra de linha, coloque entre aspas duplas.',
    ...COLUNAS.map((c) => `- ${c.titulo}: ${c.dica}`),
    '- Se não souber um campo, deixe vazio (não invente valores nem prazos).',
    '- Responda só com o CSV, sem explicações, num bloco de código.',
    '',
    'Conversas/anotações:',
    '(cole aqui)',
  ].join('\n');
}

module.exports = {
  COLUNAS, ALIASES, campoDoCabecalho, detectarSeparador, lerCsv, lerMoeda, lerValor, lerHoras, lerPrazo, lerTipo,
  ehExemplo, analisarPlanilha, validarLinha, planilhaBase, promptIa,
};
