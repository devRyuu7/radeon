// Liga tudo: menu por categorias, estado ao vivo, atalhos e eventos do motor.
'use strict';

(() => {
  // papel rasgado: pedacinhos que voam da ponta direita quando a tira entra
  const ABAS = ['foco', 'fila', 'hoje', 'analise', 'hist', 'rank', 'amigos', 'comunidade', 'perfil', 'ajustes', 'admin'];
  const VIVO = {
    ativo: (e) => [`AO VIVO · ${e.verbo.toUpperCase()}`, 'ativo'],
    ocioso: () => ['PAUSADO · ÓCIO', 'ocioso'],
    sem_comissao: (e) => [`${e.app.toUpperCase()} · FILA VAZIA`, ''],
    distraido: (e) => [`PROCRASTINANDO · ${e.onde.toUpperCase().slice(0, 18)}`, 'distraido'],
    fora: () => ['FORA DO TRABALHO', 'fora'],
    pausa: (e) => [`EM PAUSA · ${R.fmtDur(e.pausaSeg || 0).toUpperCase()}`, 'pausa'],
  };

  // ---------------- menu
  const ind = R.$('#menu-ind');
  const mira = R.$('#menu-mira');
  /** Barrinha vermelha + cantinhos em L no item do menu da aba aberta (o admin nao tem item: fica sem). */
  function marcarMenu(trava) {
    const a = R.$(`.menu a[data-aba="${R.aba}"]`);
    if (!a) { ind.style.height = '0px'; mira.classList.remove('on'); return; }
    ind.style.top = `${a.offsetTop}px`;
    ind.style.height = `${a.offsetHeight}px`;
    mira.style.top = `${a.offsetTop}px`;
    mira.style.height = `${a.offsetHeight}px`;
    mira.classList.add('on');
    if (trava) { mira.classList.remove('trava'); void mira.offsetWidth; mira.classList.add('trava'); }
  }
  function irPara(aba) {
    if (!ABAS.includes(aba)) return;
    if (aba === 'admin' && !(R.conta && R.conta.admin)) return;
    if (aba !== R.aba) R.som('clique');
    R.aba = aba;
    R.$$('.pagina').forEach((p) => p.classList.toggle('ativa', p.id === `pg-${aba}`));
    R.$$('.menu a').forEach((a) => {
      a.classList.toggle('ativa', a.dataset.aba === aba);
    });
    R.$$('.cat').forEach((c) => c.classList.toggle('ativa', !!c.querySelector(`[data-aba="${aba}"]`)));
    marcarMenu(true);
    R.$('#eu-admin').classList.toggle('on', aba === 'admin');
    R.$('#eu-ajustes').classList.toggle('on', aba === 'ajustes');
    // replay das animacoes de entrada
    R.$$(`#pg-${aba} .entra`).forEach((el) => { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; });
    if (R.dados && R.paginas[aba] && R.paginas[aba].dados) R.paginas[aba].dados(R.dados);
    if (R.estado && R.paginas[aba] && R.paginas[aba].estado) R.paginas[aba].estado(R.estado);
    if (R.paginas[aba] && R.paginas[aba].abrir) R.paginas[aba].abrir();
  }
  R.irPara = irPara;

  // rodinha do mouse em cima do menu = troca de pagina (pra baixo: proxima; pra cima: anterior)
  let rodaAcum = 0, rodaPausa = 0;
  R.$('#menu').addEventListener('wheel', (e) => {
    if (e.target.closest('.menu-pe')) return;              // a parte de baixo (perfil) fica quieta
    e.preventDefault();
    if (Date.now() < rodaPausa) return;
    rodaAcum += e.deltaY;
    if (Math.abs(rodaAcum) < 40) return;                    // touchpad: espera juntar um "clique" de rodinha
    const i = ABAS.indexOf(R.aba), j = Math.max(0, Math.min(ABAS.length - 1, i + (rodaAcum > 0 ? 1 : -1)));
    rodaAcum = 0;
    rodaPausa = Date.now() + 220;
    if (j !== i && !(ABAS[j] === 'admin' && !(R.conta && R.conta.admin))) irPara(ABAS[j]);
  }, { passive: false });
  R.$$('.menu a').forEach((a) => { a.onclick = () => irPara(a.dataset.aba); });

  // ---------------- entregar
  R.entregar = async (cid) => {
    try { await R.acao('concluir', cid, 'manual'); } catch (e) { R.erro(e); }
  };
  R.entregarAtual = async () => {
    try { if (!(await R.acao('concluirAtual'))) R.aviso('Fila vazia', 'Nada para entregar.'); } catch (e) { R.erro(e); }
  };

  // ---------------- menu recolhido (so os icones) / aberto: Ctrl+B ou o botao no topo do menu
  const MENU_K = 'radeon.menuRecolhido';
  function recolher(sim, salvar = true) {
    document.body.classList.toggle('menu-fechado', sim);
    const bt = R.$('#menu-recolhe');
    bt.title = sim ? 'Mostrar o menu (Ctrl+B)' : 'Ocultar o menu (Ctrl+B)';
    R.$$('.menu a[data-aba]').forEach((a) => { a.title = sim ? a.querySelector('span').textContent : ''; });
    if (salvar) try { localStorage.setItem(MENU_K, sim ? '1' : '0'); } catch (_) { /* sem localStorage */ }
    setTimeout(() => marcarMenu(false), 320);           // depois da animacao da largura
  }
  R.$('#tema-bt').onclick = () => R.trocarModo();
  R.$('#menu-recolhe').onclick = () => recolher(!document.body.classList.contains('menu-fechado'));
  try { if (localStorage.getItem(MENU_K) === '1') recolher(true, false); } catch (_) { /* sem localStorage */ }

  // ---------------- perfil no pe do menu: foto, nome, admin e ajustes
  R.$('#eu-ajustes').innerHTML = R.ic('ajustes');
  R.$('#eu-admin').innerHTML = R.ic('escudo');
  R.$('#eu-sair').innerHTML = R.ic('sair');
  R.$('#eu-sair').onclick = () => R.sairConta && R.sairConta();
  R.$('#eu-ajustes').onclick = () => irPara('ajustes');
  R.$('#eu-admin').onclick = () => irPara('admin');
  const COR_ESTADO = { ativo: 'var(--verde)', ocioso: 'var(--laranja)', distraido: 'var(--acc)', pausa: 'var(--laranja)' };
  const COR_MODO = { online: ['var(--verde)', 'Online'], ausente: ['var(--laranja)', 'Ausente'], ocupado: ['#ff4d5e', 'Ocupado'],
    invisivel: ['var(--apagado)', 'Invisível'] };

  // ---------------- status: clicar na foto abre um menuzinho em cima (troca na hora, o servidor e avisado por tras)
  const IC_ST = {
    auto: '<svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.6h-2.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    online: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="currentColor"/></svg>',
    ausente: '<svg viewBox="0 0 16 16"><path d="M10.5 2.2A6 6 0 1 0 13.8 10 5 5 0 0 1 10.5 2.2z" fill="currentColor"/></svg>',
    ocupado: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="currentColor"/><rect x="4.5" y="7" width="7" height="2" rx="1" fill="#141416"/></svg>',
    invisivel: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="2.8"/></svg>',
  };
  const OPC_ST = [['online', 'Online', 'var(--verde)', 'amigos veem você'], ['ausente', 'Ausente', 'var(--laranja)', 'aparece como fora'],
    ['ocupado', 'Ocupado', '#ff4d5e', 'não perturbe'], ['invisivel', 'Invisível', 'var(--apagado)', 'aparece offline pra todos'],
    ['auto', 'Automático', 'var(--acc)', 'muda sozinho com o foco']];
  const stMenu = document.createElement('div');
  stMenu.className = 'st-menu escondido';
  stMenu.id = 'st-menu';
  document.body.appendChild(stMenu);                     // fora do menu (que corta o que passa da borda quando fechado)
  const modoAtual = () => (R.dados && R.dados.cfg.presenca_modo) || 'auto';
  function pintarStMenu() {
    const m = modoAtual();
    const at = OPC_ST.find((o) => o[0] === m) || OPC_ST[4];
    stMenu.innerHTML = `<div class="st-atual"><small>Status atual</small><b style="color:${at[2]}">${IC_ST[at[0]]}${at[1]}</b></div>
      ${OPC_ST.map(([v, t, cor, d]) => `<button type="button" data-st="${v}" class="${v === m ? 'on' : ''}" style="--c:${cor}">
        <i>${IC_ST[v]}</i><span><b>${t}</b><small>${d}</small></span></button>`).join('')}
      <button type="button" class="st-perfil" data-st="perfil">Ver meu perfil</button>`;
  }
  const fecharSt = () => stMenu.classList.add('escondido');
  R.$('#eu-quem').onclick = (ev) => {
    ev.stopPropagation();
    if (!(R.conta && R.conta.logado)) { R.mostrarLogin('entrar'); return; }
    if (!stMenu.classList.contains('escondido')) { fecharSt(); return; }
    pintarStMenu();
    const r = R.$('#eu-quem').getBoundingClientRect();
    stMenu.style.left = `${Math.round(r.left)}px`;
    stMenu.style.bottom = `${Math.round(window.innerHeight - r.top + 8)}px`;
    stMenu.classList.remove('escondido');
  };
  stMenu.onclick = (ev) => {
    ev.stopPropagation();
    const b = ev.target.closest('[data-st]');
    if (!b) return;
    const v = b.dataset.st;
    fecharSt();
    if (v === 'perfil') { irPara('perfil'); return; }
    if (R.dados) R.dados.cfg.presenca_modo = v;          // pinta na hora, sem esperar o servidor
    pintarPonto();
    R.acao('setPresenca', v).catch(R.erro);
  };
  document.addEventListener('click', (ev) => { if (!stMenu.contains(ev.target)) fecharSt(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') fecharSt(); });

  // bolinha da foto: com um status escolhido mostra ele; no automatico, o estado do foco (verde trabalhando, laranja parado...)
  function pintarPonto() {
    const e = R.estado || {};
    const fixo = COR_MODO[modoAtual()];
    const txt = R.$('#ao-vivo').lastElementChild.textContent;
    R.$('#eu-pe').style.setProperty('--estado', fixo ? fixo[0] : (COR_ESTADO[e.estado] || 'var(--verde)'));
    R.$('#eu-pe').title = fixo ? `${fixo[1]} · ${txt}` : txt;
  }
  function pintarEuPe() {
    const c = R.conta || {};
    const nome = c.logado ? (c.nome || c.usuario) : 'Sem conta';
    R.$('#eu-av').innerHTML = R.avatarDe && c.logado ? R.avatarDe({ usuario: c.usuario, nome, avatar: c.avatar, cor: c.cor }, 'mini') : R.avatar(nome, 'mini');
    R.$('#eu-nome').textContent = nome;
    R.$('#eu-user').textContent = c.logado ? `@${c.usuario}` : 'clique para entrar';
    R.$('#eu-quem').title = c.logado ? `@${c.usuario} · trocar status` : 'Entrar na conta';
    R.$('#eu-admin').classList.toggle('escondido', !c.admin);
    R.$('#eu-sair').classList.toggle('escondido', !c.logado);
    if (!c.admin && R.aba === 'admin') irPara('foco');
  }
  R.pintarEuPe = pintarEuPe;

  // ---------------- ping ate o servidor (rodape), a cada 15 s com a janela visivel
  async function medirPing() {
    if (document.hidden) return;
    let ms = null;
    try { ms = await R.acao('ping'); } catch (_) { /* sem resposta */ }
    const el = R.$('#sb-ping');
    el.lastChild.textContent = ms == null ? 'PING —' : `PING ${ms} MS`;
    el.className = `sb-ping ${ms == null ? 'acc' : ms < 120 ? 'verde' : ms < 300 ? 'laranja' : 'acc'}`;
    el.title = ms == null ? 'O servidor do Vertex não respondeu' : `Tempo de resposta até o servidor do Vertex: ${ms} ms`;
  }
  setTimeout(medirPing, 1500);
  setInterval(medirPing, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) medirPing(); });

  // ---------------- efeito de selecao: cantinhos em L que fecham em volta do que foi clicado
  const CLICAVEL = 'button, a, .chip-bt, .tg, [role="button"], [data-aba], select, label.op, .seg > *';
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const el = e.target.closest(CLICAVEL);
    if (!el || el.disabled || el.closest('.menu a[data-aba]') || el.closest('.sem-mira')) return;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.width > 520 || r.height > 160) return;
    const fx = document.createElement('div');
    fx.className = 'mira mira-fx';
    fx.innerHTML = '<i></i><i></i><i></i><i></i>';
    // segue o botao enquanto aparece (ex.: o de ocultar o menu anda junto com a barra)
    const ate = performance.now() + 700;
    const seguir = () => {
      const q = el.isConnected ? el.getBoundingClientRect() : r;
      Object.assign(fx.style, { left: `${q.left}px`, top: `${q.top}px`, width: `${q.width}px`, height: `${q.height}px` });
      if (performance.now() < ate && fx.isConnected) requestAnimationFrame(seguir);
    };
    document.body.appendChild(fx);
    seguir();
    setTimeout(() => fx.remove(), 700);          // some mesmo se a janela estiver escondida (sem quadros de animacao)
  }, true);

  // ---------------- atalhos
  document.addEventListener('keydown', (e) => {
    if (!R.$('#gate').classList.contains('escondido')) return;     // tela de entrada aberta
    const digitando = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (e.ctrlKey && /^[1-9]$/.test(e.key)) { irPara(ABAS[Number(e.key) - 1]); e.preventDefault(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'n') { irPara('fila'); setTimeout(R.focarRapido, 60); e.preventDefault(); }
    else if (e.ctrlKey && e.key === 'Enter' && !R.$('#modal').innerHTML) { R.entregarAtual(); e.preventDefault(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'b' && !digitando) { recolher(!document.body.classList.contains('menu-fechado')); e.preventDefault(); }
    else if (e.key === 'Escape' && digitando) document.activeElement.blur();
  });

  // ---------------- "AO VIVO" no topo: so aparece quando alguem esta vendo sua tela; clicar para na hora
  const telaBt = R.$('#tela-topo');
  function pintarTelaTopo(t) {
    if (!telaBt) return;
    const quem = t && t.logado && Array.isArray(t.espectadores) ? t.espectadores : [];
    if (!quem.length) { telaBt.className = 'tela-topo off escondido'; return; }
    telaBt.className = `tela-topo vivo chat${t.chatAberto ? ' aberto' : ''}`;
    telaBt.lastElementChild.textContent = t.chatAberto ? `MINIMIZAR CHAT · ${quem.length}` : `ABRIR CHAT · ${quem.length}`;
    telaBt.title = `${quem.map((u) => '@' + u).join(', ')} ${quem.length > 1 ? 'estão' : 'está'} vendo sua tela agora. Clique para ${t.chatAberto ? 'minimizar' : 'abrir'} o chat da transmissão (lá também dá pra parar).`;
  }
  R.pintarTelaTopo = pintarTelaTopo;
  if (telaBt) {
    // abre o chat da live (la tem o botao de parar de transmitir)
    telaBt.onclick = async () => { try { await R.acao('alternarChatTela'); } catch (e) { R.erro(e); } };
  }

  // ---------------- estado ao vivo (1x por segundo)
  window.radeon.on('estado', (e) => {
    R.estado = e;
    R.pintarTelaTopo(e.tela);
    if (R.pintarPrevia) R.pintarPrevia(e.tela, e.previaSolta);
    const [txt, cls] = e.antigoAberto ? ['RADEON ANTIGO ABERTO · PAUSADO', 'antigo'] : (VIVO[e.estado] || VIVO.fora)(e);
    const v = R.$('#ao-vivo');
    v.className = `ao-vivo ${cls}`;
    v.lastElementChild.textContent = txt;
    pintarPonto();
    R.$('#sb-blender').textContent = e.blender ? `BLENDER ${e.blender.blender || ''} · ${e.blender.objetos} OBJ` : 'ADD-ON —';
    const p = R.paginas[R.aba];
    if (p && p.estado) p.estado(e);
    if (R.aba !== 'foco') R.paginas.foco.estado(e);       // mantem o foco pronto
    if (e.snack && !R._snack) {
      R._snack = R.aviso('Entregue', e.snack.msg, 'ok', [['Desfazer', () => R.acao('desfazer').catch(R.erro)], ['OK', null, true]], 14);
      setTimeout(() => { R._snack = null; }, 15000);
    }
  });

  window.radeon.on('dados', (d) => {
    R.dados = d;
    R.aplicarTema(d.cfg.tema_cor);
    // nao repinta no meio da troca dia/noite nem enquanto escolhe a cor do fundo
    if (!R.trocandoModo && document.activeElement !== R.$('#aj-fundos input')) R.aplicarModo(d.cfg);
    R.$('#n-fila').textContent = d.fila.length || '';
    for (const [aba, p] of Object.entries(R.paginas)) if (p.dados && (aba === R.aba || aba === 'foco' || aba === 'fila')) p.dados(d);
  });
  // ---------------- conta (ranking/amigos/perfil)
  function contaNaBarra(c) {
    const p = c.posicoes || {};
    const sb = R.$('#sb-rank');
    sb.textContent = !c.logado ? 'SEM CONTA' : c.enviando ? 'RANK · ENVIANDO…'
      : `@${c.usuario} · RANK ${['foco', 'entregas', 'faturamento'].map((k) => (p[k] ? `#${p[k]}` : '—')).join(' / ')}`;
    sb.className = c.erroEnvio ? 'laranja' : '';
    sb.title = c.erroEnvio || 'posição em foco / entregas / faturamento';
  }
  window.radeon.on('conta', (c) => {
    const entrou = c.logado && !R.conta.logado;
    R.contaMudou(c);
    contaNaBarra(c);
    pintarEuPe();
    if (entrou) { R.carregarConta(); setTimeout(() => R.escolherPersonalidade && R.escolherPersonalidade(), 600); }
  });
  window.radeon.on('log', (l) => R.logNovo && R.logNovo(l));
  window.radeon.on('som', (s) => R.som(s));
  window.radeon.on('aviso', (msg) => R.aviso('Vertex', msg));
  window.radeon.on('festa', (f) => R.festa(f.tipo, f.titulo, f.texto, f.elo || null));
  window.radeon.on('perguntar', (p) => {
    R.aviso(`Foi a entrega de “${p.label}”?`, p.motivo, '', [['Agora não', null],
      ['✔ Concluir', () => R.acao('concluir', p.cid, p.origem).catch(R.erro), true]], 60);
  });
  window.radeon.on('procrastinando', (p) => {
    R.aviso('📵 Volta pro trabalho!', `Você está no ${p.onde} há ${R.fmtDur(p.seg)}.`, 'mau', [], 10);
  });

  // primeira pintura
  R.acao('conta').then((c) => {
    R.contaMudou(c);
    contaNaBarra(c);
    pintarEuPe();
    if (c.logado) { R.carregarConta(); setTimeout(() => R.escolherPersonalidade && R.escolherPersonalidade(), 600); }
    else R.mostrarLogin('entrar');          // a escolha do nome abre depois de entrar (junto com a do jeito)
  });
  window.radeon.on('irPara', (aba) => irPara(aba));
  // pedido para ver a tela: tambem aqui dentro (alem do aviso do canto); respondeu em qualquer lugar, os dois fecham
  const pedidosTela = new Map();
  window.radeon.on('pedidoTela', (p) => {
    if (!p || !p.id || pedidosTela.has(p.id)) return;
    const responder = (sim) => { pedidosTela.delete(p.id); R.acao('telaResponder', p.id, sim).catch(R.erro); };
    pedidosTela.set(p.id, R.aviso(`@${p.de} quer ver sua tela`, 'Se aceitar, a pessoa vê a sua tela inteira até você parar.', '',
      [['Recusar', () => responder(false)], ['Aceitar', () => responder(true), true]], 30));
  });
  window.radeon.on('pedidoTelaFim', (id) => { const f = pedidosTela.get(id); pedidosTela.delete(id); if (f) f(); });
  window.radeon.on('abrirPerfil', (u) => { if (u && R.abrirPerfil && R.conta && R.conta.logado) R.abrirPerfil(String(u)); });
  R.acao('dados').then((d) => {
    R.dados = d;
    R.aplicarTema(d.cfg.tema_cor);
    R.aplicarModo(d.cfg);
    R.aplicarFundo();
    irPara('foco');
    for (const p of Object.values(R.paginas)) if (p.dados) p.dados(d);
  });
  window.addEventListener('resize', () => marcarMenu(false));
})();
