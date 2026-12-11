// Aba ANALITICO: painel ao vivo (foco, ganho, procrastinacao), quanto voce rendeu e quanto falta, e cotacoes ao vivo
// (dolar global, Wise, PayPal pela tabela oficial, DevEx do Roblox e a taxa de 30% das vendas no jogo).
'use strict';

(() => {
  const pg = R.$('#pg-analise');
  pg.innerHTML = `
    <div class="cab entra"><h1><small>01 · Trabalho</small>Analítico</h1></div>
    <div class="cartao av-painel entra" id="av">
      <div class="av-topo"><span class="av-st" id="av-st"><i></i><b>—</b></span><span class="av-onde" id="av-onde"></span>
        <span class="dir av-hora">ao vivo · atualiza a cada segundo</span></div>
      <div class="av-nums">
        <div><small>Foco hoje</small><b id="av-foco">0h00</b><em id="av-foco-sub">—</em></div>
        <div><small>Ganho hoje</small><b id="av-ganho">R$ 0,00</b><em id="av-ganho-sub">nenhuma entrega hoje</em></div>
        <div><small>Rendendo agora</small><b id="av-rende">—</b><em id="av-rende-sub">comissão atual</em></div>
        <div><small>Procrastinação</small><b id="av-proc" class="av-ruim">0s</b><em id="av-proc-sub">—</em></div>
        <div><small>Aproveitamento</small><b id="av-efic">—</b><em>foco ÷ (foco + procrastinação)</em></div>
      </div>
      <div class="av-graf-cab"><span class="av-periodo" id="av-periodo"><button data-p="hora">Última hora</button><button data-p="hoje">Hoje, hora a hora</button></span>
        <span class="av-leg"><i class="f"></i>foco <i class="p"></i>procrastinação</span></div>
      ${R.gaBotoes('analitico')}
      <div class="av-ga" id="av-graf"></div><p class="av-vazio-txt">o gráfico enche conforme você trabalha com o Vertex aberto</p>
    </div>
    <div class="grade an-dupla mt entra">
      <div class="cartao"><div class="kick">Seu rendimento <span class="dir">últimos 7 dias</span></div>
        <div class="an-nota"><b id="an-nota">—</b><div><strong id="an-nota-txt">—</strong><small id="an-nota-sub"></small></div></div>
        <div class="an-linhas" id="an-linhas"></div></div>
      <div class="cartao"><div class="kick">Quanto falta <span class="dir">pra entregar tudo em dia</span></div>
        <div class="an-linhas" id="an-falta"></div></div>
    </div>
    <div class="cartao mt entra an-cot"><div class="kick">Cotações ao vivo <span class="dir" id="an-cot-quando">carregando…</span></div>
      <div class="an-cards">
        <div class="an-c"><small>Dólar global</small><b id="c-global">—</b><em id="c-global-sub">comercial</em></div>
        <div class="an-c wise"><small>Wise</small><b id="c-wise">—</b><em>quanto a Wise paga por US$ 1</em></div>
        <div class="an-c paypal"><small>PayPal</small><b id="c-paypal">—</b><em id="c-paypal-sub">tarifa oficial do PayPal sobre o câmbio</em></div>
        <div class="an-c devex"><small>Roblox DevEx</small><b id="c-devex">—</b><em id="c-devex-sub">por 1.000 Robux ganhos</em></div>
      </div>
      <div class="an-calc">
        <div class="an-calc-in"><label>Robux vendidos no jogo</label><input type="number" id="an-rbx" min="0" step="100" value="10000"></div>
        <div class="an-seta">→</div>
        <div><small>Roblox fica com 30%</small><b id="an-r1">—</b><em>Robux que chegam pra você</em></div>
        <div class="an-seta">→</div>
        <div><small>DevEx (US$ 0,0038)</small><b id="an-r2">—</b><em id="an-r2-sub">mínimo 30.000 Robux pra sacar</em></div>
        <div class="an-seta">→</div>
        <div><small>Em reais</small><b id="an-r3" class="verde">—</b><em id="an-r3-sub">pela Wise</em></div>
      </div>
      <p class="mudo peq-txt">Dólar global: AwesomeAPI · Wise: cotação pública da Wise · PayPal: tabela oficial de tarifas do PayPal Brasil (3,50% ao receber em dólar convertido na hora; 4,50% ao converter saldo depois) aplicada no dólar ao vivo · DevEx: tabela oficial do Roblox. Atualiza a cada minuto com a aba aberta.</p>
    </div>`;

  // ---------------- painel ao vivo: guarda os ultimos 60 minutos na memoria (foco e procrastinacao por minuto)
  const TAXAS = { BRL: 1, USD: 5.4, ROBUX: 0.0189 };
  const ST = { ativo: ['Trabalhando', 'verde'], ocioso: ['Parado', 'laranja'], distraido: ['Procrastinando', 'vermelho'],
    pausa: ['Em pausa', 'laranja'], fora: ['Fora do trabalho', 'cinza'] };
  const minutos = [];                       // [{ m, foco, proc }]
  let ultFoco = null, ultProc = null;
  const hojeKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function ganhoHoje() {
    const d = R.dados;
    if (!d) return { brl: 0, n: 0 };
    const taxas = { ...TAXAS, ...(d.cfg.taxas_brl || {}) };
    const hoje = (d.feitas || []).filter((c) => String(c.concluido || '').slice(0, 10) === hojeKey());
    return { brl: hoje.reduce((s, c) => s + Number(c.valor || 0) * (taxas[c.moeda] ?? 1), 0), n: hoje.length };
  }
  function pintarAoVivo(e) {
    const [txt, cor] = ST[e.estado] || ST.fora;
    const st = R.$('#av-st');
    st.className = `av-st ${cor}`;
    st.lastElementChild.textContent = txt;
    R.$('#av-onde').textContent = e.estado === 'distraido' ? (e.onde || '') : e.app ? [e.app, e.verbo || e.fase].filter(Boolean).join(' · ') : '';
    // minuto a minuto: soma o que andou desde o ultimo segundo
    const proc = e.procrastinacaoHoje || 0;
    const m = Math.floor(Date.now() / 60000);
    if (!minutos.length || minutos[minutos.length - 1].m !== m) { minutos.push({ m, foco: 0, proc: 0 }); while (minutos.length > 60) minutos.shift(); }
    const cur = minutos[minutos.length - 1];
    if (ultFoco != null && e.hoje >= ultFoco) cur.foco += Math.min(5, e.hoje - ultFoco);
    if (ultProc != null && proc >= ultProc) cur.proc += Math.min(5, proc - ultProc);
    if (e.estado === 'distraido' && ultProc === proc) cur.proc += 1;      // procrastinacao ainda nao somada no dia: mostra igual
    ultFoco = e.hoje; ultProc = proc;
    // numeros
    R.$('#av-foco').textContent = R.fmtHm(e.hoje);
    const sessao = minutos.reduce((s, x) => s + x.foco, 0);
    R.$('#av-foco-sub').textContent = e.meta ? `${Math.min(100, Math.round((e.hoje / e.meta) * 100))}% da meta · ${R.fmtDur(sessao)} na última hora` : `${R.fmtDur(sessao)} na última hora`;
    const g = ganhoHoje();
    R.$('#av-ganho').textContent = R.fmtMoney(g.brl);
    R.$('#av-ganho-sub').textContent = g.n ? `${g.n} entrega${g.n > 1 ? 's' : ''} hoje` : 'nenhuma entrega hoje';
    const c = e.atual;
    if (c && Number(c.valor) > 0 && Number(c.horas_est) > 0) {
      const taxas = { ...TAXAS, ...((R.dados && R.dados.cfg.taxas_brl) || {}) };
      const valorBrl = Number(c.valor) * (taxas[c.moeda] ?? 1);
      const frac = Math.min(1, (c.segundos || 0) / (Number(c.horas_est) * 3600));
      R.$('#av-rende').textContent = R.fmtMoney(valorBrl * frac);
      R.$('#av-rende-sub').textContent = `${Math.round(frac * 100)}% de ${R.fmtMoney(valorBrl)} · ${R.fmtMoney(valorBrl / Number(c.horas_est))}/h`;
    } else {
      R.$('#av-rende').textContent = '—';
      R.$('#av-rende-sub').textContent = c ? 'ponha valor e horas na comissão' : 'nenhuma comissão aberta';
    }
    R.$('#av-proc').textContent = R.fmtDur(proc);
    const procHora = minutos.reduce((s, x) => s + x.proc, 0);
    R.$('#av-proc-sub').textContent = e.estado === 'distraido' ? `agora: ${R.fmtDur(e.procSeg || 0)} em ${e.onde || 'distração'}` : `${R.fmtDur(procHora)} na última hora`;
    const tot = e.hoje + proc;
    const ef = tot ? Math.round((e.hoje / tot) * 100) : null;
    const efEl = R.$('#av-efic');
    efEl.textContent = ef == null ? '—' : `${ef}%`;
    efEl.className = ef == null ? '' : ef >= 85 ? 'av-bom' : ef >= 60 ? 'av-medio' : 'av-ruim';
    ultimoE = e;
    pintarGrafico();
  }
  // grafico: ultima hora (minuto a minuto) ou hoje (hora a hora), no jeito escolhido (grafico, barras, quadrados, pontos, numeros)
  let periodo = localStorage.getItem('av-periodo') || 'hora', ultimoE = null;
  function pintarPeriodo() { R.$$('#av-periodo button').forEach((b) => b.classList.toggle('on', b.dataset.p === periodo)); }
  R.$$('#av-periodo button').forEach((b) => { b.onclick = () => { periodo = b.dataset.p; localStorage.setItem('av-periodo', periodo); pintarPeriodo(); pintarGrafico(); }; });
  pintarPeriodo();
  R.gaAoTrocar('analitico', () => pintarGrafico());
  function pintarGrafico() {
    const hora = (d) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    let serie, o;
    if (periodo === 'hoje') {
      const hh = (ultimoE && ultimoE.hojeHoras) || { f: Array(24).fill(0), p: Array(24).fill(0) };
      const agora = new Date().getHours();
      const ini = Math.min(agora, Math.max(0, hh.f.findIndex((v, i) => v > 0 || hh.p[i] > 0)));
      serie = [];
      for (let h = Math.min(ini < 0 ? agora : ini, Math.max(0, agora - 11)); h <= agora; h++) {
        serie.push({ rot: `${h}h`, f: hh.f[h] || 0, p: hh.p[h] || 0, agora: h === agora });
      }
      o = { max: 3600, cada: 1, unidade: 'hora' };
    } else {
      const agoraM = Math.floor(Date.now() / 60000);
      serie = Array.from({ length: 60 }, (_, i) => {
        const m = agoraM - 59 + i, x = minutos.find((y) => y.m === m);
        return { rot: hora(new Date(m * 60000)), f: x ? Math.min(60, x.foco) : 0, p: x ? Math.min(60, x.proc) : 0, agora: i === 59 };
      });
      o = { max: 60, cada: 10, unidade: 'min' };
    }
    R.$('#av').classList.toggle('av-vazio', !serie.some((x) => x.f || x.p));
    R.$('#av-graf').innerHTML = R.gaDesenhar(serie, R.gaModo('analitico'), o);
  }
  // conta mesmo com a aba fechada (o grafico da ultima hora nao zera quando volta)
  window.radeon.on('estado', (e) => { try { pintarAoVivo(e); } catch (_) { /* ok */ } });


  // ---------------- rendimento (ultimos 7 dias) e quanto falta
  function pintarRendimento(d) {
    const dias = d.dias || [];
    const ult7 = dias.slice(-7), ant7 = dias.slice(-14, -7);
    const soma = (xs, k) => xs.reduce((s, x) => s + (x[k] || 0), 0);
    const foco7 = soma(ult7, 'total'), meta7 = soma(ult7, 'meta'), proc7 = soma(ult7, 'procrastinacao'), focoAnt = soma(ant7, 'total');
    const trab = ult7.filter((x) => x.trabalha).length || 1;
    const bateu = ult7.filter((x) => x.meta > 0 && x.total >= x.meta).length;
    const comMeta = ult7.filter((x) => x.meta > 0).length;
    const pctMeta = meta7 ? Math.min(150, Math.round((foco7 / meta7) * 100)) : null;
    const aprov = foco7 + proc7 ? Math.round((foco7 / (foco7 + proc7)) * 100) : null;
    // nota de 0 a 10: metade cumprir a meta, metade nao procrastinar
    const nota = pctMeta == null && aprov == null ? null
      : Math.round(((Math.min(100, pctMeta ?? 100) / 100) * 6 + ((aprov ?? 100) / 100) * 4) * 10) / 10;
    const [txt, cls] = nota == null ? ['Sem dados ainda', ''] : nota >= 8.5 ? ['Rendendo muito', 'verde'] : nota >= 6.5 ? ['Rendendo bem', 'verde']
      : nota >= 4.5 ? ['Dá pra render mais', 'laranja'] : ['Precisa se esforçar mais', 'vermelho'];
    const n = R.$('#an-nota');
    n.textContent = nota == null ? '—' : String(nota).replace('.', ',');
    n.className = cls;
    R.$('#an-nota-txt').textContent = txt;
    R.$('#an-nota-sub').textContent = 'nota de 0 a 10 · 60% meta cumprida + 40% sem procrastinar';
    const varSem = focoAnt ? Math.round(((foco7 - focoAnt) / focoAnt) * 100) : null;
    const linha = (t, v, extra = '', c = '') => `<div class="an-l"><span>${t}</span><b class="${c}">${v}</b>${extra ? `<small>${extra}</small>` : ''}</div>`;
    R.$('#an-linhas').innerHTML = [
      linha('Foco na semana', R.fmtHm(foco7), meta7 ? `${pctMeta}% da meta (${R.fmtHm(meta7)})` : 'sem meta na semana'),
      linha('Média por dia de trabalho', R.fmtHm(foco7 / trab)),
      linha('Contra a semana passada', varSem == null ? '—' : `${varSem > 0 ? '+' : ''}${varSem}%`, focoAnt ? `antes: ${R.fmtHm(focoAnt)}` : '', varSem == null ? '' : varSem >= 0 ? 'verde' : 'vermelho'),
      linha('Dias batendo a meta', comMeta ? `${bateu} de ${comMeta}` : '—'),
      linha('Procrastinação na semana', R.fmtDur(proc7), aprov == null ? '' : `aproveitamento ${aprov}%`, proc7 > 3600 ? 'vermelho' : ''),
    ].join('');
    // quanto falta
    const m = d.metas || {};
    const media = foco7 / trab;
    const e = R.estado || {};
    const faltaHoje = e.meta ? Math.max(0, e.meta - (e.hoje || 0)) : 0;
    const precisa = m.necessario || 0;
    const dif = precisa - media;
    R.$('#an-falta').innerHTML = [
      linha('Falta hoje', e.folga ? 'folga' : e.meta ? (faltaHoje ? R.fmtHm(faltaHoje) : 'meta batida ✔') : '—', '', faltaHoje ? 'laranja' : 'verde'),
      linha('Ritmo que os prazos pedem', precisa ? `${R.fmtHm(precisa)}/dia` : '—', m.risco ? 'acima do seu máximo por dia: risco de atraso' : ''),
      linha('Seu ritmo real', `${R.fmtHm(media)}/dia`, 'média dos últimos 7 dias'),
      linha(dif > 60 ? 'Precisa render a mais' : 'Folga no ritmo', precisa ? `${dif > 60 ? '+' : ''}${R.fmtHm(Math.abs(dif))}/dia` : '—',
        dif > 60 ? 'por dia de trabalho, até os prazos' : 'no ritmo atual dá tempo', dif > 60 ? 'vermelho' : 'verde'),
      linha('Atrasadas', String((m.atrasados || []).length), '', (m.atrasados || []).length ? 'vermelho' : 'verde'),
    ].join('');
  }

  // ---------------- cotacoes ao vivo (a cada 60 s com a aba aberta)
  let cot = null;
  const brl = (v, casas = 2) => (v == null ? '—' : `R$ ${v.toFixed(casas).replace('.', ',')}`);
  const usd = (v) => `US$ ${v.toFixed(2).replace('.', ',')}`;
  const milhar = (n) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  function pintarCalc() {
    const rbx = Math.max(0, Number(R.$('#an-rbx').value) || 0);
    const liq = rbx * (1 - (cot ? cot.taxaRoblox : 0.3));
    const dol = liq * (cot ? cot.devex : 0.0038);
    const taxa = cot && (cot.wise || cot.global);
    R.$('#an-r1').textContent = `${milhar(liq)} Robux`;
    R.$('#an-r2').textContent = usd(dol);
    R.$('#an-r2-sub').textContent = liq >= 30000 ? 'já dá pra sacar (mín. 30.000)' : `faltam ${milhar(30000 - liq)} Robux pra sacar`;
    R.$('#an-r3').textContent = taxa ? R.fmtMoney(dol * taxa) : '—';
    R.$('#an-r3-sub').textContent = cot && cot.paypal ? `pela Wise · ${R.fmtMoney(dol * cot.paypal)} pelo PayPal` : 'pela Wise';
  }
  async function pintarCotacoes(forcar = false) {
    try { cot = await R.acao('cotacoes', forcar); } catch (_) { cot = null; }
    if (!cot || cot.falhou) { R.$('#an-cot-quando').textContent = 'sem internet: não deu pra buscar as cotações'; pintarCalc(); return; }
    R.$('#c-global').textContent = brl(cot.global, 4);
    const v = cot.globalVar;
    const sub = R.$('#c-global-sub');
    sub.textContent = v == null ? 'comercial' : `${v >= 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(2).replace('.', ',')}% hoje${cot.globalMin ? ` · ${brl(cot.globalMin, 2)} a ${brl(cot.globalMax, 2)}` : ''}`;
    sub.className = v == null ? '' : v >= 0 ? 'sobe' : 'desce';
    R.$('#c-wise').textContent = brl(cot.wise, 4);
    R.$('#c-paypal').textContent = brl(cot.paypal, 4);
    R.$('#c-paypal-sub').textContent = cot.paypalSaldo
      ? `recebendo (tarifa 3,50%) · saldo convertido depois: ${brl(cot.paypalSaldo, 4)} (4,50%)` : 'tarifa oficial do PayPal sobre o câmbio';
    const taxa = cot.wise || cot.global;
    R.$('#c-devex').textContent = taxa ? R.fmtMoney(1000 * cot.devex * taxa) : usd(1000 * cot.devex);
    R.$('#c-devex-sub').textContent = `por 1.000 Robux · US$ ${(cot.devex * 1000).toFixed(2).replace('.', ',')} (EUA 18+: US$ ${(cot.devex18 * 1000).toFixed(2).replace('.', ',')})`;
    pintarCalc();
    quandoCot = cot.em;
  }
  let quandoCot = 0;
  setInterval(() => {
    if (R.aba !== 'analise') return;
    if (quandoCot) {
      const s = Math.round((Date.now() - quandoCot) / 1000);
      R.$('#an-cot-quando').textContent = `● ao vivo · atualizado há ${s < 60 ? `${s}s` : `${Math.floor(s / 60)}min`}`;
    }
    if (!quandoCot || Date.now() - quandoCot > 60000) { quandoCot = Date.now(); pintarCotacoes(); }
  }, 1000);
  R.$('#an-rbx').addEventListener('input', pintarCalc);

  R.paginas.analise = {
    abrir() { pintarCotacoes(); if (R.dados) pintarRendimento(R.dados); },
    dados(d) { pintarRendimento(d); },
  };
})();
