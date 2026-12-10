// Cotacoes ao vivo pra aba Analitico: dolar (global e Wise), PayPal (estimado) e o que vale o Robux no DevEx.
// So le paginas publicas (sem chave, sem dado da pessoa). Guarda 60 s pra nao martelar as APIs.
'use strict';

const DEVEX_USD = 0.0038;            // DevEx padrao por Robux ganho (create.roblox.com, desde 05/09/2025)
const DEVEX_18_USD = 0.0054;         // faixa EUA 18+ (gasto qualificado; +42% sobre o padrao)
const TAXA_ROBLOX = 0.30;            // o Roblox fica com 30% das vendas no jogo (passes, produtos): criador recebe 70%
// PayPal Brasil, tabela oficial de tarifas (paypal.com/br/digital-wallet/paypal-consumer-fees):
// pagamento recebido em outra moeda e convertido na hora = 3,50% sobre o cambio; todas as outras conversoes
// (ex.: converter depois um saldo em dolar) = 4,50%. O PayPal nao mostra a cotacao ao vivo sem login: aplica a tabela no dolar ao vivo.
const PAYPAL_RECEBER = 0.035;
const PAYPAL_OUTRAS = 0.045;

let cache = null, quando = 0;

async function json(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Vertex/2 (cotacoes)', Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n < 1000 ? n : null; };

async function cotacoes(forcar = false) {
  if (!forcar && cache && Date.now() - quando < 60000) return cache;
  const [glob, wise] = await Promise.allSettled([
    json('https://economia.awesomeapi.com.br/json/last/USD-BRL'),
    json('https://wise.com/rates/live?source=USD&target=BRL'),
  ]);
  const g = glob.status === 'fulfilled' && glob.value && glob.value.USDBRL ? glob.value.USDBRL : null;
  const global = g ? num(g.bid) : null;
  const w = wise.status === 'fulfilled' && wise.value ? num(wise.value.value) : null;
  const base = global || w || (cache && cache.global) || null;
  cache = {
    em: Date.now(),
    global, globalVar: g ? Number(g.pctChange) || 0 : null, globalMax: g ? num(g.high) : null, globalMin: g ? num(g.low) : null,
    wise: w,
    paypal: base ? Math.round((base / (1 + PAYPAL_RECEBER)) * 10000) / 10000 : null, paypalSpread: PAYPAL_RECEBER,
    paypalSaldo: base ? Math.round((base / (1 + PAYPAL_OUTRAS)) * 10000) / 10000 : null, paypalSaldoSpread: PAYPAL_OUTRAS,
    devex: DEVEX_USD, devex18: DEVEX_18_USD, taxaRoblox: TAXA_ROBLOX,
    falhou: !global && !w,
  };
  quando = Date.now();
  return cache;
}

module.exports = { cotacoes, DEVEX_USD, TAXA_ROBLOX };
