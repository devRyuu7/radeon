'use strict';

const { diffDays, weekday, addDays, dayKey, isoDate, fromIso, today, emReais } = require('./analisadores');
const { MOEDAS } = require('./constantes');

// ------------------------------------------------------------------ metas
function diasUteis(inicio, fim, diasTrab) {
  if (fim < inicio) return 0;
  const total = Math.min(diffDays(fim, inicio) + 1, 3660);
  let n = 0;
  for (let i = 0; i < total; i++) if (diasTrab.has(weekday(addDays(inicio, i)))) n += 1;
  return n;
}

function calcMetas(store, cfg, hoje) {
  hoje = hoje || today();
  const diasTrab = new Set(cfg.dias_trabalho && cfg.dias_trabalho.length ? cfg.dias_trabalho : [0, 1, 2, 3, 4, 5, 6]);
  const feitoHoje = store.dia(hoje).por;
  const itens = [], atrasados = [], semPrazo = [];
  for (const c of store.comissoes) {
    if (c.status !== 'fila' && !(c.status === 'feito' && c.id in feitoHoje)) continue;
    const est = Number(c.horas_est || 0) * 3600;
    const antes = (c.segundos || 0) - (feitoHoje[c.id] || 0);
    let resto = Math.max(0, est - antes);
    if (c.status === 'feito') resto = Math.min(resto, feitoHoje[c.id] || 0);
    const prazo = fromIso(c.prazo);
    if (!prazo) { semPrazo.push(c); continue; }
    if (prazo < hoje && c.status === 'fila') atrasados.push(c);
    itens.push([prazo, resto, c]);
  }
  itens.sort((a, b) => a[0] - b[0]);
  const hojeUtil = diasTrab.has(weekday(hoje));
  let necessario = 0, acum = 0, critico = null;
  const linhas = [];
  for (const [prazo, resto, c] of itens) {
    acum += resto;
    const dias = Math.max(1, diasUteis(hoje, prazo > hoje ? prazo : hoje, diasTrab));
    const ritmo = acum / dias;
    linhas.push({ c, prazo: isoDate(prazo), dias: diffDays(prazo, hoje), resto, dias_uteis: dias, ritmo });
    if (ritmo > necessario) { necessario = ritmo; critico = c; }
  }
  const meta = Math.max(necessario, Number(cfg.meta_minima_h || 0) * 3600);
  return { meta: hojeUtil ? meta : 0, necessario, folga: !hojeUtil, atrasados,
    risco: necessario > Number(cfg.horas_max_dia || 24) * 3600, critico, linhas, sem_prazo: semPrazo };
}

function sequencia(store, cfg, hoje) {
  hoje = hoje || today();
  const diasTrab = new Set(cfg.dias_trabalho && cfg.dias_trabalho.length ? cfg.dias_trabalho : [0, 1, 2, 3, 4, 5, 6]);
  const dias = store.data.dias;
  const chaves = Object.keys(dias).filter((k) => fromIso(k));
  if (!chaves.length) return 0;
  const primeiro = fromIso(chaves.sort()[0]);
  let n = 0;
  let rec = dias[dayKey(hoje)];
  if (rec && rec.meta > 0 && rec.total >= rec.meta) n += 1;
  let d = addDays(hoje, -1);
  while (d >= primeiro) {
    rec = dias[dayKey(d)];
    if (rec && rec.meta > 0) {
      if (rec.total >= rec.meta) n += 1; else break;
    } else if (diasTrab.has(weekday(d)) && !rec) break;
    d = addDays(d, -1);
  }
  return n;
}

function resumoHistorico(store, taxas) {
  const feitas = store.feitas();
  const horas = feitas.reduce((s, c) => s + (c.segundos || 0), 0) / 3600;
  const valor = feitas.reduce((s, c) => s + emReais(c.valor, c.moeda, taxas), 0);
  const comEst = feitas.filter((c) => c.horas_est);
  const dentro = comEst.filter((c) => (c.segundos || 0) / 3600 <= Number(c.horas_est)).length;
  return { qtd: feitas.length, horas, valor, rph: horas > 0.01 ? valor / horas : 0,
    dentro_est: comEst.length ? dentro / comEst.length : null };
}

/**
 * Tempo das comissoes entregues que nao foi contado pelo timer (trabalhos antigos que a pessoa cadastrou com as horas):
 * espalha pra tras a partir do dia da entrega, no maximo 8h por dia (contando o que o timer ja marcou nesses dias).
 * So entra no mapa de dias; o ranking de foco continua so com o tempo medido.
 */
function diasEstimados(store, maxDia = 8 * 3600) {
  const dias = store.data.dias || {};
  const medido = {};
  for (const r of Object.values(dias)) for (const [cid, s] of Object.entries(r.por || {})) medido[cid] = (medido[cid] || 0) + s;
  const usado = {};
  for (const [k, r] of Object.entries(dias)) if (r && r.total) usado[k] = r.total;
  const out = {};
  const feitas = store.feitas().filter((c) => /^\d{4}-\d{2}-\d{2}/.test(String(c.concluido || '')));
  for (const c of feitas) {
    let falta = Math.max(0, Number(c.segundos || 0) - (medido[c.id] || 0));
    let d = fromIso(String(c.concluido).slice(0, 10));
    for (let i = 0; falta > 0 && d && i < 120; i++, d = addDays(d, -1)) {
      const k = isoDate(d);
      const cabe = Math.max(0, maxDia - (usado[k] || 0));
      if (!cabe) continue;
      const pos = Math.min(cabe, falta);
      usado[k] = (usado[k] || 0) + pos; out[k] = (out[k] || 0) + pos; falta -= pos;
    }
  }
  return out;
}

function statsDiarios(store, n = 371) {
  const desde = isoDate(addDays(today(), -n));
  const out = {};
  for (const [k, r] of Object.entries(store.data.dias || {})) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(k) && k >= desde && r.total) out[k] = Math.floor(r.total);
  }
  for (const [k, s] of Object.entries(diasEstimados(store))) if (k >= desde) out[k] = Math.floor((out[k] || 0) + s);
  return out;
}

function statsMensais(store) {
  const out = {};
  const mes = (k) => (out[k] = out[k] || { foco_seg: 0, entregas: 0, faturamento: { BRL: 0, USD: 0, ROBUX: 0 } });
  for (const [k, rec] of Object.entries(store.data.dias || {})) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(k) && rec.total) mes(k.slice(0, 7)).foco_seg += Math.floor(rec.total);
  }
  for (const c of store.feitas()) {
    const k = String(c.concluido || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(k)) continue;
    const r = mes(k);
    r.entregas += 1;
    const moeda = MOEDAS.includes(c.moeda) ? c.moeda : 'BRL';
    r.faturamento[moeda] = Math.round((r.faturamento[moeda] + Number(c.valor || 0)) * 100) / 100;
  }
  return out;
}

module.exports = { diasUteis, calcMetas, sequencia, resumoHistorico, diasEstimados, statsDiarios, statsMensais };
