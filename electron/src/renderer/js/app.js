// Liga tudo: menu por categorias, estado ao vivo, atalhos e eventos do motor.
'use strict';

(() => {
  const ABAS = ['foco', 'fila', 'hoje', 'hist', 'rank', 'amigos', 'perfil', 'ajustes', 'admin'];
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
  function irPara(aba) {
    if (!ABAS.includes(aba)) return;
    if (aba === 'admin' && !(R.conta && R.conta.admin)) return;
    if (aba !== R.aba) R.som('clique');
    R.aba = aba;
    R.$$('.pagina').forEach((p) => p.classList.toggle('ativa', p.id === `pg-${aba}`));
    R.$$('.menu a').forEach((a) => a.classList.toggle('ativa', a.dataset.aba === aba));
    R.$$('.cat').forEach((c) => c.classList.toggle('ativa', !!c.querySelector(`[data-aba="${aba}"]`)));
    const a = R.$(`.menu a[data-aba="${aba}"]`);
    ind.style.top = `${a.offsetTop}px`;
    ind.style.height = `${a.offsetHeight}px`;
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
    if (e.target.closest('.menu-pe')) return;              // a parte de baixo (meta/entreguei) fica quieta
    e.preventDefault();
    if (Date.now() < rodaPausa) return;
    rodaAcum += e.deltaY;
    if (Math.abs(rodaAcum) < 40) return;                    // touchpad: espera juntar um "clique" de rodinha
    const i = ABAS.indexOf(R.aba), j = Math.max(0, Math.min(ABAS.length - 1, i + (rodaAcum > 0 ? 1 : -1)));
    rodaAcum = 0;
    rodaPausa = Date.now() + 220;
    if (j !== i) irPara(ABAS[j]);
  }, { passive: false });
  R.$$('.menu a').forEach((a) => { a.onclick = () => irPara(a.dataset.aba); });

  // ---------------- entregar
  R.entregar = async (cid) => {
    try { await R.acao('concluir', cid, 'manual'); } catch (e) { R.erro(e); }
  };
  R.entregarAtual = async () => {
    try { if (!(await R.acao('concluirAtual'))) R.aviso('Fila vazia', 'Nada para entregar.'); } catch (e) { R.erro(e); }
  };
  R.$('#btn-entregar-menu').onclick = R.entregarAtual;

  // ---------------- atalhos
  document.addEventListener('keydown', (e) => {
    if (!R.$('#gate').classList.contains('escondido')) return;     // tela de entrada aberta
    const digitando = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (e.ctrlKey && /^[1-9]$/.test(e.key)) { irPara(ABAS[Number(e.key) - 1]); e.preventDefault(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'n') { irPara('foco'); setTimeout(R.focarRapido, 60); e.preventDefault(); }
    else if (e.ctrlKey && e.key === 'Enter' && !R.$('#modal').innerHTML) { R.entregarAtual(); e.preventDefault(); }
    else if (e.key === 'Escape' && digitando) document.activeElement.blur();
  });

  // ---------------- botao "transmitir tela" no topo (espelha Amigos › Transmitir minha tela)
  const telaBt = R.$('#tela-topo');
  function pintarTelaTopo(t) {
    if (!telaBt) return;
    if (!t || !t.logado) { telaBt.className = 'tela-topo off escondido'; return; }
    const quem = Array.isArray(t.espectadores) ? t.espectadores : [];
    let cls, txt, tit;
    if (t.ligado && quem.length) {
      cls = 'vivo'; txt = `AO VIVO · ${quem.length}`;
      tit = `${quem.map((u) => '@' + u).join(', ')} ${quem.length > 1 ? 'estão' : 'está'} vendo sua tela inteira agora. Clique para parar e desligar a transmissão.`;
    } else if (t.ligado && t.disponivel) {
      cls = 'disponivel'; txt = 'TRANSMITINDO';
      tit = 'Amigos podem assistir sua tela inteira (todos os monitores). Nada é capturado até alguém abrir. Clique para desligar.';
    } else if (t.ligado) {
      cls = 'pausada'; txt = 'TELA · INVISÍVEL';
      tit = 'Transmissão ligada, mas você está invisível: ninguém consegue assistir. Clique para desligar.';
    } else {
      cls = 'off'; txt = 'TRANSMITIR TELA';
      tit = 'Deixar os amigos assistirem sua tela inteira (todos os monitores), até 60 fps. Só começa quando alguém abrir.';
    }
    telaBt.className = `tela-topo ${cls}`;
    telaBt.lastElementChild.textContent = txt;
    telaBt.title = tit;
  }
  R.pintarTelaTopo = pintarTelaTopo;
  if (telaBt) {
    telaBt.onclick = async () => {
      telaBt.disabled = true;
      try {
        const r = await R.acao('alternarTela');
        if (R.dados && r && r.cfg) {
          R.dados.cfg = r.cfg;
          if (R.paginas.amigos && R.paginas.amigos.dados) R.paginas.amigos.dados(R.dados);
        }
        if (r) pintarTelaTopo(r.tela);
        if (r && r.tela && r.tela.ligado) R.aviso('Transmissão ligada', 'Seus amigos já podem assistir sua tela inteira. Nada é capturado até alguém abrir.', 'ok');
      } catch (e) { R.erro(e); } finally { telaBt.disabled = false; }
    };
  }

  // ---------------- estado ao vivo (1x por segundo)
  const ESTADO_SB = { ativo: 'verde', ocioso: 'laranja', distraido: 'acc' };
  window.radeon.on('estado', (e) => {
    R.estado = e;
    R.pintarTelaTopo(e.tela);
    const [txt, cls] = e.antigoAberto ? ['RADEON ANTIGO ABERTO · PAUSADO', 'antigo'] : (VIVO[e.estado] || VIVO.fora)(e);
    const v = R.$('#ao-vivo');
    v.className = `ao-vivo ${cls}`;
    v.lastElementChild.textContent = txt;
    // mini meta do menu
    R.$('#mm-hoje').textContent = R.fmtHm(e.hoje);
    R.$('#mm-meta').textContent = e.folga ? 'folga' : e.meta ? R.fmtHm(e.meta) : '—';
    const k = e.meta ? Math.min(1, e.hoje / e.meta) : 0;
    R.$('#mm-barra').style.width = `${k * 100}%`;
    R.$('#mm-barra').parentElement.classList.toggle('batida', e.meta > 0 && e.hoje >= e.meta);
    R.$('#mm-seq').textContent = e.streak ? `🔥 ${e.streak} dia${e.streak > 1 ? 's' : ''} seguido${e.streak > 1 ? 's' : ''}` : '';
    R.$('#btn-entregar-menu').disabled = !e.atual;
    // barra de status
    const foco = ['ativo', 'ocioso', 'sem_comissao'].includes(e.estado);
    const sbApp = R.$('#sb-app');
    sbApp.textContent = foco ? `● ${e.app} em foco` : e.estado === 'distraido' ? `📵 ${e.onde}` : '○ fora do trabalho';
    sbApp.className = ESTADO_SB[e.estado] || '';
    const m = foco ? /([^\\/[\]*]+\.blend)/i.exec(e.titulo || '') : null;
    const arq = m ? m[1].trim() : foco ? 'não salvo' : '—';
    R.$('#sb-arq').textContent = `ARQUIVO ${arq.length > 26 ? arq.slice(0, 25) + '…' : arq}${foco && e.atual ? ` → ${(e.atual.cliente || R.label(e.atual)).slice(0, 16)}` : ''}`;
    const ocio = R.$('#sb-ocio');
    ocio.textContent = `ÓCIO ${Math.min(e.ocio, 9999)}s/${e.ocioLimite}s`;
    ocio.className = e.ocio >= e.ocioLimite * 0.6 ? 'laranja' : '';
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
    if (entrou) R.carregarConta();
  });
  window.radeon.on('log', (l) => R.logNovo && R.logNovo(l));
  window.radeon.on('som', (s) => R.som(s));
  window.radeon.on('aviso', (msg) => R.aviso('RADEON', msg));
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
    if (c.logado) R.carregarConta(); else R.mostrarLogin('entrar');
  });
  window.radeon.on('irPara', (aba) => irPara(aba));
  R.acao('dados').then((d) => {
    R.dados = d;
    R.aplicarTema(d.cfg.tema_cor);
    R.aplicarFundo();
    irPara('foco');
    for (const p of Object.values(R.paginas)) if (p.dados) p.dados(d);
  });
  window.addEventListener('resize', () => {
    const a = R.$(`.menu a[data-aba="${R.aba}"]`);
    if (a) { ind.style.top = `${a.offsetTop}px`; ind.style.height = `${a.offsetHeight}px`; }
  });
})();
