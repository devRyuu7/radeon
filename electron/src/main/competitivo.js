// RANK COMPETITIVO do RADEON: elos com divisoes e RR (pontos de rank), calculados do historico de trabalho.
//
// Cada comissao entregue e uma "partida": ganha (ou perde) RR conforme
//   - horas de foco nela (curva logaritmica: trabalho longo vale mais, mas sem explodir)
//   - prazo (adiantado/no dia = bonus; atrasado = PERDE RR, mais quanto mais atrasar)
//   - estimativa (terminou dentro das horas estimadas = bonus; estourou muito = perde um pouco)
// e cada dia que bate a meta de foco da um pouquinho de RR (+ bonus de sequencia).
//
// Quanto mais alto o elo, menos RR por vitoria e mais RR por derrota (igual jogo competitivo).
// Contra farm: comissao com quase nenhum foco vale pouco; depois da 3a entrega no mesmo dia, cada uma vale metade;
// comissao "ja feita" (importada, sem foco medido) vale metade.
//
// 9 elos x 3 divisoes x 100 RR. O ultimo elo (RADEON) nao tem divisao: o RR so sobe (e quem tem mais lidera).
'use strict';

const RR_DIV = 100;
const RR_PUNICAO = RR_DIV + 25;      // programa de terceiro (autoclicker, macro...): cai uma patente e mais 25 RR
const ELOS = [
  // nome, cor principal, cor clara (emblema)
  { id: 'ferro', nome: 'Ferro', cor: '#7d8591', clara: '#c3c9d1' },
  { id: 'bronze', nome: 'Bronze', cor: '#b0683a', clara: '#f0a874' },
  { id: 'prata', nome: 'Prata', cor: '#9fb1c4', clara: '#eef4fb' },
  { id: 'ouro', nome: 'Ouro', cor: '#e2a822', clara: '#ffe38a' },
  { id: 'platina', nome: 'Platina', cor: '#21b5a8', clara: '#9ff5e9' },
  { id: 'diamante', nome: 'Diamante', cor: '#a86bff', clara: '#e3ccff' },
  { id: 'lendario', nome: 'Lendário', cor: '#2fd16a', clara: '#b8ffcf' },
  { id: 'mitico', nome: 'Carmesim', cor: '#ff3b55', clara: '#ffb3bf' },
  { id: 'radeon', nome: 'Astral', cor: '#a98bff', clara: '#ffe7a8' },
];
const TOPO = ELOS.length - 1;
const RR_TOPO = TOPO * 3 * RR_DIV;               // 2400 RR = chega no RADEON
// ganho e perda por elo (o mesmo indice de ELOS)
const MULT_GANHO = [1.5, 1.25, 1.05, 0.9, 0.75, 0.62, 0.45, 0.32, 0.3];
const MULT_PERDA = [0.5, 0.65, 0.8, 0.95, 1.1, 1.25, 1.4, 1.55, 1.7];

const dia = (iso) => String(iso || '').slice(0, 10);
const diasEntre = (a, b) => Math.round((Date.parse(`${a}T12:00:00`) - Date.parse(`${b}T12:00:00`)) / 86400000);

/** Elo de um total de RR: {elo, div (1-3 ou null no topo), rrDiv (0-99 ou RR acima do topo), nome, ...} */
function eloDe(rr) {
  rr = Math.max(0, Math.floor(rr));
  if (rr >= RR_TOPO) {
    const e = ELOS[TOPO];
    return { indice: TOPO, id: e.id, nome: e.nome, div: null, rrDiv: rr - RR_TOPO, prox: null, cor: e.cor, clara: e.clara, rr };
  }
  const indice = Math.floor(rr / (3 * RR_DIV));
  const div = Math.floor((rr % (3 * RR_DIV)) / RR_DIV) + 1;
  const e = ELOS[indice];
  return { indice, id: e.id, nome: e.nome, div, rrDiv: rr % RR_DIV, prox: RR_DIV - (rr % RR_DIV), cor: e.cor, clara: e.clara, rr };
}
const nomeElo = (e) => (e.div ? `${e.nome} ${e.div}` : e.nome);

/** RR "cru" de uma comissao entregue (antes do multiplicador do elo). Devolve {rr, motivo[]} */
function rrDaComissao(c, nDoDia) {
  const motivos = [];
  const anterior = c.origem === 'anterior';
  const h = Math.max(0, Number(c.segundos || 0) / 3600);
  let base;
  if (h < 0.25 && !anterior) { base = 4; motivos.push('quase sem foco'); } else { base = 12 + 10 * Math.log(1 + h); }
  let rr = base;
  const prazo = dia(c.prazo), entregue = dia(c.concluido);
  let perdeu = false;
  if (prazo && entregue) {
    const folga = diasEntre(prazo, entregue);     // >0 = adiantado
    if (folga >= 0) {
      const b = folga >= 2 ? 10 : 8;
      rr += b; motivos.push(folga >= 2 ? 'adiantado' : 'no prazo');
    } else {
      const atraso = -folga;
      rr = -(5 + 3 * Math.min(atraso, 8));       // atrasou: e derrota
      perdeu = true;
      motivos.push(`${atraso} dia${atraso > 1 ? 's' : ''} atrasado`);
    }
  }
  const est = Number(c.horas_est || 0);
  if (!perdeu && est > 0 && h > 0) {
    const r = h / est;
    if (r <= 1) { rr += 5; motivos.push('dentro da estimativa'); } else if (r <= 1.25) { rr += 2; } else if (r > 1.5) { rr -= 3; motivos.push('estourou a estimativa'); }
  }
  if (!perdeu && nDoDia > 3) { rr *= 0.5; motivos.push('muitas no mesmo dia'); }
  if (anterior && rr > 0) { rr *= 0.5; motivos.push('já feita (vale metade)'); }
  return { rr, motivos };
}

/**
 * Calcula tudo a partir do historico (comissoes entregues + dias de foco), em ordem de data.
 * store: core.Store. Devolve {rr, elo, partidas: [{quando, tipo, titulo, delta, rr, elo, motivos}] (mais novas primeiro)}
 */
function calcular(store) {
  const eventos = [];
  const porDia = {};
  for (const c of store.comissoes) {
    if (c.status !== 'feito' || !c.concluido) continue;
    eventos.push({ quando: String(c.concluido), tipo: 'comissao', c });
  }
  eventos.sort((a, b) => a.quando.localeCompare(b.quando));
  for (const ev of eventos) { const d = dia(ev.quando); porDia[d] = (porDia[d] || 0) + 1; ev.n = porDia[d]; }
  // dias que bateram a meta (meta guardada no dia; sem meta = 2h de foco)
  const dias = store.data.dias || {};
  for (const k of Object.keys(dias).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))) {
    const rec = dias[k] || {};
    const alvo = rec.meta > 0 ? rec.meta : 2 * 3600;
    if ((rec.total || 0) >= alvo && rec.total > 0) eventos.push({ quando: `${k}T23:59:00`, tipo: 'meta', dia: k });
  }
  // punicoes da seguranca do foco (gravadas pelo app quando pega automacao aberta)
  for (const p of (store.data && store.data.punicoes) || []) {
    if (p && p.quando) eventos.push({ quando: String(p.quando), tipo: 'punicao', motivo: String(p.motivo || 'automação') });
  }
  eventos.sort((a, b) => a.quando.localeCompare(b.quando));

  let rr = 0, seq = 0, ultimoDiaMeta = null;
  const partidas = [];
  for (const ev of eventos) {
    const e = eloDe(rr);
    let cru, titulo, motivos;
    if (ev.tipo === 'comissao') {
      ({ rr: cru, motivos } = rrDaComissao(ev.c, ev.n));
      titulo = [ev.c.cliente, ev.c.descricao].filter(Boolean).join(' · ') || 'Comissão';
    } else {
      seq = ultimoDiaMeta && diasEntre(ev.dia, ultimoDiaMeta) === 1 ? seq + 1 : 1;
      ultimoDiaMeta = ev.dia;
      cru = 3 + Math.min(4, seq - 1);
      titulo = 'Meta do dia batida';
      motivos = seq > 1 ? [`${seq} dias seguidos`] : [];
    }
    if (ev.tipo === 'punicao') {          // punicao nao tem multiplicador: perde a patente em qualquer elo
      const delta = -Math.min(rr, RR_PUNICAO);
      rr += delta;
      partidas.push({ quando: ev.quando, tipo: 'punicao', titulo: 'Punição: programa de terceiro', delta, rr, elo: nomeElo(eloDe(rr)),
        motivos: [ev.motivo] });
      continue;
    }
    const mult = cru >= 0 ? MULT_GANHO[e.indice] : MULT_PERDA[e.indice];
    let delta = Math.round(cru * mult);
    if (rr + delta < 0) delta = -rr;          // nao fica negativo
    rr += delta;
    partidas.push({ quando: ev.quando, tipo: ev.tipo, titulo, delta, rr, elo: nomeElo(eloDe(rr)), motivos });
  }
  partidas.reverse();
  return { rr, elo: eloDe(rr), nome: nomeElo(eloDe(rr)), partidas: partidas.slice(0, 30), total_partidas: partidas.length };
}

module.exports = { ELOS, RR_DIV, RR_TOPO, RR_PUNICAO, MULT_GANHO, MULT_PERDA, eloDe, nomeElo, rrDaComissao, calcular };
