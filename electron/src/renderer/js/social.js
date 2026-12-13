// 02 SOCIAL: Ranking (foco, entregas, faturamento) e Amigos (presenca, pedidos, tela ao vivo). Perfil de outra pessoa abre num modal.
'use strict';

(() => {
  R.conta = { logado: false, servidor: '', posicoes: {} };
  const MEDALHA = { 1: '#ffcc33', 2: '#c9d1dc', 3: '#d08a4a' };
  const STATUS = { online: ['Online', 'var(--verde)'], ausente: ['Ausente', 'var(--laranja)'], ocupado: ['Ocupado', '#ff4d5e'],
    offline: ['Offline', 'var(--apagado)'], invisivel: ['Invisível', 'var(--apagado)'] };
  const COROA = '<svg viewBox="0 0 24 24"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>';

  // cor que vem de outra pessoa so entra no CSS se for #rrggbb (o escape de HTML nao protege dentro de style)
  R.corOk = (c, reserva = '#dddddd') => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : reserva);
  R.url = (p) => (p ? (/^https?:/.test(p) ? p : R.conta.servidor + p) : '');
  /** Avatar com foto do servidor (ou a letra na cor da pessoa). */
  R.avatarDe = (x, cls = '') => {
    const nome = x.nome || x.usuario || '?';
    const cor = R.corOk(x.cor, R.corDe(x.usuario || nome));
    const img = x.avatar ? `<img src="${R.esc(R.url(x.avatar))}" alt="" onerror="this.remove()">` : '';
    return `<div class="avatar ${cls}" style="background:${R.esc(cor)};color:${R.esc(cor)}"><span style="color:#fff">${R.esc(nome[0].toUpperCase())}</span>${img}</div>`;
  };
  const ponto = (st) => `<i class="ponto" style="--c:${(STATUS[st] || STATUS.offline)[1]}"></i>`;

  const mesIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const nomeMes = (iso) => (iso === 'total' ? 'geral' : `${MESES[Number(iso.slice(5)) - 1]}/${iso.slice(2, 4)}`);

  // ======================================================== RANKING
  const pgR = R.$('#pg-rank');
  const agora = new Date();
  const PERIODOS = [[mesIso(agora), 'Este mês'], [mesIso(new Date(agora.getFullYear(), agora.getMonth() - 1, 1)), 'Mês passado'], ['total', 'Geral']];
  const rk = { periodo: PERIODOS[0][0], por: 'competitivo', moeda: 'BRL', ultimo: null, carregando: false };

  pgR.innerHTML = `
    <div class="cab entra"><h1><small>02 · Social</small>Ranking</h1>
      <div class="dir"><div class="segm" id="rk-per">${PERIODOS.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div></div></div>
    <div class="rk-eu entra" id="rk-eu"></div>
    <div class="rk-barra entra">
      <div class="segm" id="rk-por"><button data-v="competitivo">🏆 Competitivo</button><button data-v="foco">⏱ Foco</button><button data-v="entregas">✔ Entregas</button><button data-v="faturamento">$ Faturamento</button><button data-v="blender">Blender (Steam)</button></div>
      <div class="segm" id="rk-moeda"><button data-v="BRL">R$</button><button data-v="USD">US$</button><button data-v="ROBUX">Robux</button></div>
      <span class="mudo peq-txt" id="rk-info"></span>
      <button class="btn peq" id="rk-enviar">↑ Enviar meus números</button>
    </div>
    <div class="rk-lista entra" id="rk-lista"></div>`;

  const marcar = (id, v) => R.$$(`#${id} button`).forEach((b) => b.classList.toggle('on', b.dataset.v === v));
  function fmtRk(v, por, moeda) {
    if (por === 'foco') return R.fmtHm(v);
    if (por === 'entregas') return `${v} entrega${v === 1 ? '' : 's'}`;
    if (por === 'blender') return `${Math.round(v / 60).toLocaleString('pt-BR')}h`;
    if (por === 'competitivo') return `${v.toLocaleString('pt-BR')} RR`;
    return R.fmtValor(v, moeda);
  }

  // frase de cada elo (igual ao site)
  const FRASE_ELO = ['Todo mundo começa aqui. Entrega a primeira e sai do chão.', 'Já tá pegando o ritmo das comissões.', 'Prazo em dia virou costume.',
    'Foco alto e fila andando toda semana.', 'Entrega adiantada é rotina.', 'Pouca gente chega. Disciplina de verdade.',
    'Elite da galera. Meta do dia batida sem falhar.', 'Quase lá. Só os brabos do mês.', 'O topo. Não tem divisão, só RR.'];
  // ---------------- rank competitivo: meu elo, barra de RR e ultimas "partidas"
  async function pintarMeuElo() {
    let r;
    try { r = await R.acao('competitivo'); } catch (e) { return; }
    if (rk.por !== 'competitivo') return;
    const e = R.eloDe(r.rr), pos = (R.conta.posicoes || {}).competitivo;
    const pct = e.div ? e.rrDiv : 100;
    const part = r.partidas.slice(0, 8).map((p) => `<div class="cp-part ${p.delta > 0 ? 'ganho' : p.delta < 0 ? 'perda' : ''}">
        <b>${p.delta > 0 ? '+' : ''}${p.delta}</b><span>${R.esc(p.titulo)}<small>${R.fmtData(p.quando.slice(0, 10))}${p.motivos.length ? ` · ${R.esc(p.motivos.join(' · '))}` : ''}</small></span></div>`).join('')
      || '<div class="mudo peq-txt">Entregue comissões e bata metas para ganhar RR.</div>';
    const faixa = e.div ? `${e.indice * 300} – ${e.indice * 300 + 299} RR · 3 divisões` : '2400+ RR · sem divisão';
    R.$('#rk-eu').innerHTML = `<div class="cartao cp-meu" style="--ec:${e.cor};--el:${e.clara}"><i class="cp-luz"></i>
      <div class="cp-emb">${R.emblema(e, 140)}</div>
      <div class="cp-info"><small class="cp-elo-n">Elo ${e.indice + 1} de 9${pos ? ` · #${pos} no geral` : ''}</small>
        <b class="cp-nome">${R.esc(R.nomeElo(e))}</b>
        <span class="cp-faixa">${faixa}</span>
        <p class="cp-frase">${FRASE_ELO[e.indice]}</p>
        <div class="cp-rr"><b>${e.div ? e.rrDiv : e.rrDiv.toLocaleString('pt-BR')}</b><span>${e.div ? '/ 100 RR' : 'RR acima do topo'}</span></div>
        <div class="cp-barra"><i style="width:${pct}%"></i></div>
        <span class="mudo peq-txt">${e.prox ? `faltam <b>${e.prox} RR</b> para ${R.esc(R.nomeElo(R.eloDe(r.rr + e.prox)))}` : 'você está no topo: agora é disputar o #1'} · ${r.total_partidas} partida${r.total_partidas === 1 ? '' : 's'}</span>
        <div class="aj-bts"><button class="btn peq" id="cp-como">Como funciona</button></div></div>
      <div class="cp-hist"><span class="kick">Últimas partidas</span>${part}</div></div>`;
    R.$('#cp-como').onclick = comoFunciona;
  }
  function comoFunciona() {
    R.modal(`<h3>Rank competitivo</h3>
      <div class="cp-elos">${R.ELOS.map((x, i) => `<div>${R.emblema(i, 58, i === 8 ? null : 3)}<small>${x.nome}</small></div>`).join('')}</div>
      <p class="mudo">Cada elo tem 3 divisões de 100 RR (o Astral não tem teto: quem tem mais RR lidera). Cada comissão entregue é uma partida:</p>
      <ul class="cp-regras">
        <li><b>Foco nela</b>: 12 RR + mais quanto mais horas (curva que cresce devagar).</li>
        <li><b>Prazo</b>: no dia +8, adiantado 2+ dias +10. <b>Atrasou = perde RR</b> (5 + 3 por dia de atraso).</li>
        <li><b>Estimativa</b>: terminou dentro das horas +5; estourou mais de 50% −3.</li>
        <li><b>Meta do dia batida</b>: +3, e +1 por dia seguido (até +7).</li>
        <li>Quanto mais alto o elo, <b>menos RR por vitória e mais por derrota</b>.</li>
        <li>Contra farm: comissão com menos de 15 min de foco vale pouco; da 4ª no mesmo dia em diante vale metade; comissão “já feita” vale metade.</li>
      </ul>
      <div class="bts"><button class="btn primario" data-n>Bora subir</button></div>`, (cx, fechar) => { cx.querySelector('[data-n]').onclick = fechar; });
  }

  function pintarEu() {
    if (rk.por === 'competitivo') { pintarMeuElo(); R.$('#rk-enviar').disabled = !!R.conta.enviando; return; }
    const c = R.conta, p = c.posicoes || {};
    const caixa = (k, t, ic) => `<div class="rk-pos ${p[k] ? '' : 'sem'}" style="--m:${MEDALHA[p[k]] || 'var(--txt)'}">
      <small>${ic} ${t}</small><b>${p[k] ? `#${p[k]}` : '—'}</b></div>`;
    const envio = c.enviando ? 'enviando…' : c.erroEnvio ? `⚠ ${c.erroEnvio}` : c.ultimoEnvio ? `enviado ${R.fmtData(c.ultimoEnvio)} ${c.ultimoEnvio.slice(11, 16)}` : 'ainda não enviado';
    R.$('#rk-eu').innerHTML = `<div class="cartao hud rk-eu-in"><i class="risco-acc"></i>
      <div class="rk-quem">${R.avatarDe({ usuario: c.usuario, nome: c.usuario, avatar: c.avatar, cor: c.cor })}
        <div><span class="kick">Sua posição · ${nomeMes(p.periodo || PERIODOS[0][0])}</span><b>@${R.esc(c.usuario || '—')}</b>
        <span class="${c.erroEnvio ? 'acc-txt' : 'mudo'} peq-txt">${R.esc(envio)}</span></div></div>
      ${caixa('foco', 'Foco', '⏱')}${caixa('entregas', 'Entregas', '✔')}${caixa('faturamento', 'Faturamento', '$')}${caixa('blender', 'Blender', '◆')}</div>`;
    R.$('#rk-enviar').disabled = !!c.enviando;
  }

  async function carregarRanking() {
    if (!R.conta.logado || rk.carregando) return;
    rk.carregando = true;
    marcar('rk-per', rk.periodo); marcar('rk-por', rk.por); marcar('rk-moeda', rk.moeda);
    R.$('#rk-moeda').style.visibility = rk.por === 'faturamento' ? '' : 'hidden';
    R.$('#rk-per').style.visibility = rk.por === 'blender' || rk.por === 'competitivo' ? 'hidden' : '';     // totais, nao mudam por mes
    pintarEu();
    const lista = R.$('#rk-lista');
    if (!rk.ultimo) lista.innerHTML = '<div class="vazio carregando"><b>Carregando…</b>O servidor grátis pode levar uns segundos para acordar.</div>';
    try {
      const r = await R.acao('ranking', rk.periodo, rk.por, rk.moeda);
      rk.ultimo = r;
      pintarRanking(r);
    } catch (e) {
      lista.innerHTML = `<div class="vazio"><b>Sem ranking agora</b>${R.esc(e.message)}<div class="mt"><button class="btn peq" id="rk-tentar">Tentar de novo</button></div></div>`;
      R.$('#rk-tentar').onclick = carregarRanking;
    } finally { rk.carregando = false; }
  }

  function pintarRanking(r) {
    const lista = R.$('#rk-lista');
    R.$('#rk-info').textContent = `${r.participantes} pessoa${r.participantes === 1 ? '' : 's'} · ${r.por === 'blender' ? 'horas de Blender na Steam (total)' : r.por === 'competitivo' ? 'rank competitivo' : nomeMes(r.periodo)}`;
    if (!r.itens.length && r.por === 'competitivo') {
      lista.innerHTML = `<div class="vazio"><b>Ninguém ranqueado ainda</b>Entregue uma comissão e clique em “Enviar meus números” pra aparecer aqui.</div>`;
      return;
    }
    if (!r.itens.length && r.por === 'blender') {
      lista.innerHTML = `<div class="vazio"><b>Ninguém no ranking de Blender ainda</b>Usa o Blender pela Steam? Vá em Meu perfil › Blender na Steam e clique em “É a minha”.</div>`;
      return;
    }
    if (!r.itens.length) {
      lista.innerHTML = `<div class="vazio"><b>Ninguém pontuou ainda</b>Trabalhe no Blender e entregue comissões — seus números sobem sozinhos a cada 5 minutos.</div>`;
      return;
    }
    const topo = r.itens[0].valor || 1;
    const linha = (x, i) => {
      const eu = x.usuario === R.conta.usuario;
      const med = MEDALHA[x.pos];
      const ex = r.por === 'competitivo' ? R.eloDe(x.valor) : null;
      const sub = ex ? `<span style="color:${ex.clara}">${R.esc(R.nomeElo(ex))}</span> · ${x.partidas} partida${x.partidas === 1 ? '' : 's'}` : r.por === 'blender' ? 'no Blender pela Steam' : r.por === 'foco' ? `${x.entregas} entrega${x.entregas === 1 ? '' : 's'}` : `${R.fmtHm(x.foco_seg)} de foco`;
      return `<div class="rk-linha ${eu ? 'eu' : ''} ${med ? 'podio' : ''} ${ex ? 'com-elo' : ''}" data-u="${R.esc(x.usuario)}" style="--i:${i};--m:${med || 'var(--linha)'};--k:${Math.max(.02, x.valor / topo)}">
        <span class="rk-n">${med ? `<svg class="rk-estrela" viewBox="0 0 24 24"><path class="st-b" d="M12 2l3 6.5 7 .8-5.2 4.8 1.4 7L12 17.6 5.8 21.1l1.4-7L2 9.3l7-.8z"/><path class="st-l" d="M12 12.4L12 2 9 8.5 2 9.3z"/><path class="st-e" d="M12 12.4l4.8 1.7 1.4 7L12 17.6z"/></svg>` : ''}<b>${x.pos}</b></span>
        ${ex ? `<span class="rk-emb">${R.emblema(ex, 40)}</span>` : ''}${R.avatarDe(x, 'mini')}
        <div class="rk-nome"><b>${R.esc(x.nome)}${R.selo(x)}${eu ? ' <span class="chip acc">você</span>' : ''}</b><span>@${R.esc(x.usuario)} · ${sub}${x.roblox ? ` · roblox ${R.esc(x.roblox)}` : ''}</span></div>
        <div class="rk-val"><b>${fmtRk(x.valor, r.por, r.moeda)}</b><i class="rk-barra-v"></i></div></div>`;
    };
    let html = r.itens.map(linha).join('');
    if (r.eu && !r.itens.some((x) => x.usuario === R.conta.usuario)) html += `<div class="rk-sep">· · ·</div>${linha(r.eu, r.itens.length)}`;
    lista.innerHTML = html;
    R.$$('.rk-linha', lista).forEach((l) => { l.onclick = () => R.abrirPerfil(l.dataset.u); });
  }

  R.$$('#rk-per button').forEach((b) => { b.onclick = () => { rk.periodo = b.dataset.v; R.som('clique'); carregarRanking(); }; });
  R.$$('#rk-por button').forEach((b) => { b.onclick = () => { rk.por = b.dataset.v; R.som('clique'); carregarRanking(); }; });
  R.$$('#rk-moeda button').forEach((b) => { b.onclick = () => { rk.moeda = b.dataset.v; carregarRanking(); }; });
  R.$('#rk-enviar').onclick = async () => {
    try {
      const r = await R.acao('enviarAgora');
      if (r) { R.aviso('Enviado', 'Seus números foram para o ranking.', 'ok'); carregarRanking(); }
      else if (R.conta.erroEnvio) R.aviso('Não enviou', R.conta.erroEnvio, 'mau');
    } catch (e) { R.erro(e); }
  };

  // ======================================================== AMIGOS
  const pgA = R.$('#pg-amigos');
  pgA.innerHTML = `
    <div class="cab entra"><h1><small>02 · Social</small>Amigos</h1></div>
    <div class="am-add cartao hud entra"><i class="risco-acc"></i>
      <span class="kick">Adicionar amigo</span>
      <div class="rapido"><input type="text" id="am-novo" placeholder="@usuario" spellcheck="false"><button class="btn primario" id="am-add">Mandar pedido</button></div></div>
    <div class="cartao hud entra mt am-cfg"><i class="risco-acc"></i><span class="kick">Minha presença</span>
      <div class="aj-linha"><div class="txt"><b>Mostrar o que estou fazendo</b><small>ex.: “Pintando no Substance”</small></div><div class="toggle" data-sc="mostrar_atividade"></div></div>
      <div class="aj-linha"><div class="txt"><b>Pedidos para ver minha tela</b><small>quando você está online, amigos podem pedir · tela inteira (todos os monitores) · até 60 fps</small></div>
        <div class="segm" id="am-tpd"><button data-v="perguntar">Perguntar</button><button data-v="aprovar">Aprovar sempre</button><button data-v="negar">Negar sempre</button></div></div>
      <div class="aj-linha"><div class="txt"><b>Qualidade da transmissão</b><small>o máximo que você manda · mais qualidade gasta mais internet</small></div>
        <div class="segm" id="am-tq"><button data-v="720p60">720p60</button><button data-v="1080p60">1080p60</button><button data-v="1080p30">1080p30</button></div></div>
      <div class="aj-linha"><div class="txt"><b>Mandar o som do PC</b><small>quem assiste ouve o que toca no seu PC (música, vídeo, jogo) · o microfone NÃO vai</small></div><div class="toggle" data-sc="tela_som"></div></div>
      <div class="aj-linha"><div class="txt"><b>Rota de retransmissão</b><small id="am-rota-info">só é usada quando a conexão direta não passa</small></div>
        <select id="am-rota"><option value="auto">Automático (menor ping)</option></select></div>
      <div class="aj-linha"><div class="txt"><b>Avisar quando amigo entrar</b><small>pop-up no canto da tela</small></div><div class="toggle" data-sc="avisar_amigo_online"></div></div>
      <div class="aj-bts"><span class="mudo peq-txt" id="am-tela-st"></span></div></div>
    <div id="am-pedidos" class="entra"></div>
    <div class="am-grade entra" id="am-lista"></div>`;

  let amigosUlt = null;
  R.amigosLista = () => (amigosUlt && amigosUlt.amigos) || [];
  function pintarAmigos(d) {
    amigosUlt = d;
    const n = (d.recebidos || []).length;
    const badge = R.$('#n-amigos');
    if (badge) badge.textContent = n || '';
    const ped = [];
    for (const x of d.recebidos || []) ped.push(`<div class="am-ped" data-u="${R.esc(x.usuario)}">${R.avatarDe(x, 'mini')}<div><b>${R.esc(x.nome)}${R.selo(x)}</b><span>@${R.esc(x.usuario)} quer ser seu amigo</span></div>
      <button class="btn peq primario" data-a="aceitar">Aceitar</button><button class="btn peq" data-a="recusar">Recusar</button></div>`);
    for (const x of d.enviados || []) ped.push(`<div class="am-ped enviado" data-u="${R.esc(x.usuario)}">${R.avatarDe(x, 'mini')}<div><b>${R.esc(x.nome)}</b><span>pedido enviado · esperando @${R.esc(x.usuario)}</span></div>
      <button class="btn peq" data-a="cancelar">Cancelar</button></div>`);
    R.$('#am-pedidos').innerHTML = ped.length ? `<div class="kick mt">Pedidos</div><div class="am-peds">${ped.join('')}</div>` : '';
    const amigos = d.amigos || [];
    const on = amigos.filter((x) => x.status !== 'offline').length;
    R.$('#am-lista').innerHTML = amigos.length
      ? `<div class="kick" style="grid-column:1/-1">${on} online · ${amigos.length} amigo${amigos.length === 1 ? '' : 's'}</div>` + amigos.map((x, i) => {
        const [st] = STATUS[x.status] || STATUS.offline;
        const visto = x.status === 'offline' && x.visto_ha_seg != null ? ` · visto há ${R.fmtDur(x.visto_ha_seg)}` : '';
        return `<div class="am-card cartao ${x.status}" data-u="${R.esc(x.usuario)}" style="--i:${i}">
          <div class="am-topo">${R.avatarDe(x)}${ponto(x.status)}
            <div class="am-nome"><b>${R.esc(x.nome)}${R.selo(x)}${x.dono ? ` <span class="tag-dono so-ic" title="Dono do Vertex">${COROA}</span>` : ''}</b><span>@${R.esc(x.usuario)}</span></div>
            <button class="btn peq am-x" data-a="remover" title="Desfazer amizade">✕</button></div>
          <div class="am-ativ ${x.atividade && x.atividade.estado === 'trabalhando' ? 'trab' : ''}">${R.esc(x.atividade_txt || st + visto)}</div>
          ${x.tela && Number(x.tela_v) >= 2 ? '<button class="btn peq primario am-tela" data-a="assistir">● Ver tela ao vivo</button>'
            : x.tela ? '<div class="mudo peq-txt">transmitindo pelo app antigo: peça para atualizar o RADEON</div>' : ''}</div>`;
      }).join('')
      : `<div class="vazio" style="grid-column:1/-1"><b>Nenhum amigo ainda</b>Mande um pedido pelo @usuario. Amigos veem se você está no Blender e quanto focou hoje.</div>`;
  }

  async function acaoAmigo(a, u, el) {
    try {
      if (a === 'aceitar') { await R.acao('aceitarAmigo', u); R.som('meta'); R.aviso('Amizade aceita', `Agora você e @${u} são amigos.`, 'ok'); }
      else if (a === 'recusar' || a === 'cancelar') await R.acao('removerAmigo', u);
      else if (a === 'remover') { if (await R.confirmar('Desfazer amizade', `Tirar @${u} dos seus amigos?`, 'Desfazer')) await R.acao('removerAmigo', u); }
      else if (a === 'assistir') await R.acao('assistirTela', u);
    } catch (e) { R.erro(e); }
  }
  pgA.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    const card = e.target.closest('[data-u]');
    if (b && card) { e.stopPropagation(); acaoAmigo(b.dataset.a, card.dataset.u, b); return; }
    if (card && card.classList.contains('am-card')) R.abrirPerfil(card.dataset.u);
  });
  const adicionar = async () => {
    const u = R.$('#am-novo').value.trim();
    if (!u) return;
    try { await R.acao('adicionarAmigo', u); R.$('#am-novo').value = ''; R.aviso('Pedido mandado', `Esperando @${u.replace(/^@/, '')} aceitar.`, 'ok'); } catch (e) { R.erro(e); }
  };
  R.$('#am-add').onclick = adicionar;
  R.$('#am-novo').addEventListener('keydown', (e) => { if (e.key === 'Enter') adicionar(); });

  const pintarSc = (cfg) => R.$$('[data-sc]', pgA).forEach((t) => t.classList.toggle('on', !!cfg[t.dataset.sc]));
  R.$$('[data-sc]', pgA).forEach((t) => {
    t.onclick = async () => { try { const cfg = await R.acao('setSocialCfg', t.dataset.sc, !t.classList.contains('on')); R.dados.cfg = cfg; pintarSc(cfg); } catch (e) { R.erro(e); } };
  });
  // ---------------- tela ao vivo: qualidade e rota (com o ping medido ate cada rota)
  function pintarTela(cfg) {
    marcar('am-tq', cfg.tela_qualidade || '720p60');
    marcar('am-tpd', cfg.tela_pedidos || 'perguntar');
    const sel = R.$('#am-rota');
    if (![...sel.options].some((o) => o.value === (cfg.tela_rota || 'auto'))) {
      const o = document.createElement('option'); o.value = cfg.tela_rota; o.textContent = cfg.tela_rota; sel.appendChild(o);
    }
    sel.value = cfg.tela_rota || 'auto';
  }
  async function carregarRotas(forcar = false) {
    const info = R.$('#am-rota-info');
    try {
      const r = await R.acao('telaRotas', forcar);
      const sel = R.$('#am-rota');
      const ms = (v) => (v == null ? 'sem resposta' : `${v} ms`);
      sel.innerHTML = `<option value="auto">Automático (menor ping)</option>` + r.rotas.map((x) =>
        `<option value="${R.esc(x.id)}">${R.esc(x.nome)} · ${ms(x.ping)}</option>`).join('');
      sel.value = r.rotas.some((x) => x.id === r.preferida) ? r.preferida : 'auto';
      const esc = r.rotas.find((x) => x.id === r.escolhida);
      info.textContent = r.rotas.length
        ? `só é usada quando a conexão direta não passa · agora: ${esc ? `${esc.nome} (${ms(esc.ping)})` : '—'} · servidor do Vertex ${ms(r.servidorPing)}`
        : `sem rotas de retransmissão no servidor: só conexão direta · servidor do Vertex ${ms(r.servidorPing)}`;
    } catch (e) { info.textContent = 'não consegui medir o ping agora'; }
  }
  R.$$('#am-tq button').forEach((b) => {
    b.onclick = async () => { try { const cfg = await R.acao('telaCfg', 'tela_qualidade', b.dataset.v); R.dados.cfg = cfg; pintarTela(cfg); } catch (e) { R.erro(e); } };
  });
  R.$$('#am-tpd button').forEach((b) => {
    b.onclick = async () => { try { const cfg = await R.acao('setCfg', 'tela_pedidos', b.dataset.v); R.dados.cfg = cfg; pintarTela(cfg); } catch (e) { R.erro(e); } };
  });
  R.$('#am-rota').onchange = async (ev) => {
    try { const cfg = await R.acao('telaCfg', 'tela_rota', ev.target.value); R.dados.cfg = cfg; pintarTela(cfg); carregarRotas(); } catch (e) { R.erro(e); }
  };
  setInterval(async () => {
    if (R.aba !== 'amigos' || !R.conta.logado) return;
    try {
      const st = await R.acao('telaEstado');
      const n = st.espectadores.length;
      R.$('#am-tela-st').textContent = n ? `● ao vivo: ${st.espectadores.map((u) => '@' + u).join(', ')} ${n > 1 ? 'estão' : 'está'} vendo sua tela inteira` : '';
    } catch (_) { /* ok */ }
  }, 3000);

  // ======================================================== perfil de outra pessoa
  R.heatmap = (dias, semanas = 26) => {
    const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
    const ini = new Date(hoje); ini.setDate(ini.getDate() - ((hoje.getDay() + 6) % 7) - (semanas - 1) * 7);
    const vals = Object.values(dias || {});
    const max = Math.max(3600, ...vals);
    let cols = '';
    for (let w = 0; w < semanas; w++) {
      let c = '';
      for (let d = 0; d < 7; d++) {
        const dt = new Date(ini); dt.setDate(ini.getDate() + w * 7 + d);
        if (dt > hoje) { c += '<i class="fut"></i>'; continue; }
        const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        const v = (dias || {})[iso] || 0;
        const n = v <= 0 ? 0 : Math.min(4, 1 + Math.floor((v / max) * 4));
        c += `<i class="n${n}" title="${R.fmtData(iso)} · ${v ? R.fmtHm(v) : 'sem foco'}"></i>`;
      }
      cols += `<div style="--w:${w}">${c}</div>`;
    }
    return `<div class="heat">${cols}</div><div class="heat-leg">menos <i class="n0"></i><i class="n1"></i><i class="n2"></i><i class="n3"></i><i class="n4"></i> mais</div>`;
  };
  R.fatTxt = (f) => {
    const p = ['BRL', 'USD', 'ROBUX'].filter((m) => (f || {})[m]).map((m) => R.fmtValor(f[m], m));
    return p.length ? p.join(' + ') : R.fmtValor(0);
  };
  R.cartaoPerfil = (p, extra = '') => {
    const capa = p.capa ? `background-image:linear-gradient(180deg,transparent 30%,var(--card) 100%),url('${R.esc(R.url(p.capa))}')` : '';
    const pos = p.posicoes || {};
    const chipPos = (k, t) => (pos[k] ? `<span class="chip" style="color:${MEDALHA[pos[k]] || ''}">#${pos[k]} ${t}</span>` : '');
    const st = p.status ? `<span class="chip">${ponto(p.status)} ${(STATUS[p.status] || STATUS.offline)[0]}</span>` : '';
    return `<div class="pf-card cartao hud" style="--cor:${R.esc(R.corOk(p.cor, R.corDe(p.usuario)))}"><i class="risco-acc"></i>
      <div class="pf-capa" style="${capa}"></div>
      <div class="pf-topo">${R.avatarDe(p, 'grande')}
        <div class="pf-nome"><b>${R.esc(p.nome)}${R.selo(p)}${p.dono ? ` <span class="tag-dono" title="Dono do Vertex">${COROA}<em>Owner</em></span>` : ''}</b><span>@${R.esc(p.usuario)}${p.desde ? ` · desde ${R.fmtData(p.desde)}` : ''}</span></div>${extra}</div>
      ${p.bio ? `<p class="pf-bio">${R.esc(p.bio)}</p>` : ''}
      <div class="pf-chips">${st}${chipPos('foco', 'foco')}${chipPos('entregas', 'entregas')}${chipPos('faturamento', 'faturamento')}${chipPos('blender', 'blender')}${p.competitivo ? (() => { const e = R.eloDe(p.competitivo.rr); return `<span class="chip chip-elo" style="color:${e.clara};border-color:${e.cor}">${R.emblema(e, 18)} ${R.esc(R.nomeElo(e))} · ${p.competitivo.rr} RR</span>`; })() : ''}${p.roblox ? `<span class="chip">roblox · ${R.esc(p.roblox.usuario || p.roblox.nome || '')}</span>` : ''}${p.blender_steam ? `<span class="chip acc" title="Horas no Blender pela Steam">blender · ${Math.round((p.blender_steam.minutos || 0) / 60).toLocaleString('pt-BR')}h na steam</span>` : ''}${p.visualizacoes ? `<span class="chip" title="${p.visualizacoes.pessoas} ${p.visualizacoes.pessoas === 1 ? 'pessoa diferente' : 'pessoas diferentes'} (a mesma pessoa conta 1 vez a cada 10 min)">👁 ${p.visualizacoes.total.toLocaleString('pt-BR')} ${p.visualizacoes.total === 1 ? 'visualização' : 'visualizações'}</span>` : ''}</div>
      <div class="grade g3 mt pf-tiles">
        <div class="tile"><small>Foco no mês</small><b>${R.fmtHm((p.mes || {}).foco_seg)}</b><span>total ${R.fmtHm((p.total || {}).foco_seg)}</span></div>
        <div class="tile"><small>Entregas no mês</small><b>${(p.mes || {}).entregas || 0}</b><span>total ${(p.total || {}).entregas || 0}</span></div>
        <div class="tile"><small>Faturamento no mês</small><b class="pf-fat">${R.fatTxt((p.mes || {}).faturamento)}</b><span>total ${R.fatTxt((p.total || {}).faturamento)}</span></div></div>
      <div class="kick mt">Foco nos últimos 6 meses</div>${R.heatmap(p.dias)}</div>`;
  };
  R.abrirPerfil = async (usuario) => {
    if (usuario === R.conta.usuario) { R.irPara('perfil'); return; }
    const fechar = R.modal('<div class="vazio carregando"><b>Carregando perfil…</b></div>');
    try {
      const p = await R.acao('perfil', usuario);
      const amigo = amigosUlt && (amigosUlt.amigos || []).some((x) => x.usuario === usuario);
      const pendente = amigosUlt && [...(amigosUlt.enviados || []), ...(amigosUlt.recebidos || [])].some((x) => x.usuario === usuario);
      const bt = amigo ? '<span class="chip verde">amigo</span>' : pendente ? '<span class="chip">pedido pendente</span>'
        : '<button class="btn peq primario" data-add>+ Adicionar</button>';
      R.modal(`<div class="pf-modal">${R.cartaoPerfil(p, `<div class="pf-acao">${bt}</div>`)}</div>`, (cx) => {
        cx.classList.add('larga');
        const add = cx.querySelector('[data-add]');
        if (add) add.onclick = async () => { try { await R.acao('adicionarAmigo', usuario); add.outerHTML = '<span class="chip">pedido enviado</span>'; } catch (e) { R.erro(e); } };
      });
    } catch (e) { fechar(); R.erro(e); }
  };

  // ======================================================== ligacao
  R.paginas.rank = { estado() {}, abrir: carregarRanking };
  let rotasMedidas = false;
  R.paginas.amigos = { estado() {}, abrir: () => {
    if (!R.conta.logado) return;
    R.acao('amigos').then(pintarAmigos).catch(() => {});
    if (!rotasMedidas) { rotasMedidas = true; carregarRotas(); }
  } };
  R.paginas.amigos.dados = (d) => { pintarSc(d.cfg); pintarTela(d.cfg); };

  R.contaMudou = (c) => {
    const antes = R.conta;
    R.conta = { ...antes, ...c };
    pintarEu();
    if (R.pintarEuPe) R.pintarEuPe();                    // foto/nome/admin no pe do menu
    if (c.ultimoEnvio && c.ultimoEnvio !== antes.ultimoEnvio && R.paginas.perfil) R.paginas.perfil.velho = true;
    if (c.posicoes && JSON.stringify(c.posicoes) !== JSON.stringify(antes.posicoes) && R.aba === 'rank') carregarRanking();
  };
  window.radeon.on('amigos', pintarAmigos);
  setInterval(() => { if (R.aba === 'rank' && R.conta.logado) carregarRanking(); }, 60000);
})();
