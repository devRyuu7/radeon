'use strict';

const { fromIso, diffDays, today } = require('./analisadores');

// ------------------------------------------------------------------ textos da interface
function labelOf(c, maxlen = 44) {
  if (!c) return '—';
  const s = [c.cliente, c.descricao].filter(Boolean).join(' – ') || c.apelido || '(sem nome)';
  return s.length <= maxlen ? s : s.slice(0, maxlen - 1) + '…';
}

function prazoTxt(c, hoje) {
  const prazo = fromIso(c && c.prazo);
  if (!prazo) return 'sem prazo';
  const n = diffDays(prazo, hoje || today());
  if (n < 0) return `ATRASADO ${-n} dia${n < -1 ? 's' : ''}`;
  if (n === 0) return 'prazo HOJE';
  if (n === 1) return 'prazo amanhã';
  return `prazo em ${n} dias`;
}

module.exports = { labelOf, prazoTxt };
