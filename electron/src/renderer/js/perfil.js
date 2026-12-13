// 03 CONTA > Meu perfil: seu cartao publico + editar perfil, foto/capa, e-mail e 2 etapas, senha, sair e excluir.
'use strict';

(() => {
  const pg = R.$('#pg-perfil');
  const CORES_PERFIL = ['#ff1f3d', '#ff7a1a', '#ffcc33', '#22dd55', '#00a88f', '#2979ff', '#7c4dff', '#c2185b', '#dcdcdc'];
  let eu = null;

  pg.innerHTML = `
    <div class="cab entra"><h1><small>03 · Conta</small>Meu perfil</h1>
      <div class="dir"><button class="btn peq" id="pf-recarregar">↻ Atualizar</button></div></div>
    <div id="pf-cartao" class="entra"><div class="vazio carregando"><b>Carregando…</b></div></div>
    <div class="grade g2 mt pf-edit entra">
      <div class="cartao hud"><i class="risco-acc"></i><span class="kick">Editar perfil</span>
        <div class="campo mt"><label>Nome que aparece</label><input type="text" id="pf-nome" maxlength="40"></div>
        <div class="campo mt"><label>Bio (até 160)</label><textarea id="pf-bio" maxlength="160" rows="3"></textarea></div>
        <div class="campo mt"><label>Cor do perfil</label><div class="cores" id="pf-cores">${CORES_PERFIL.map((c) => `<button data-c="${c}" style="--c:${c}"></button>`).join('')}<label class="cor-livre" id="pf-cor-livre" title="Qualquer cor"><input type="color"></label></div></div>
        <div class="acoes mt"><button class="btn primario" id="pf-salvar">Salvar perfil</button></div>
        <div class="kick mt">Imagens</div>
        <div class="acoes mt pf-imgs">
          <button class="btn peq" data-img="foto">📷 Trocar foto</button><button class="btn peq" data-tira="foto">Tirar foto</button>
          <button class="btn peq" data-img="capa">🖼 Trocar capa</button><button class="btn peq" data-tira="capa">Tirar capa</button></div>
        <input type="file" id="pf-arq" accept="image/*,.heic,.avif,.ico,.bmp,.svg,.tif,.tiff" hidden></div>
      <div class="cartao hud"><i class="risco-acc"></i><span class="kick">E-mail e segurança</span>
        <div id="pf-seg"></div>
        <div class="kick mt">Trocar senha</div>
        <div class="grade g2 mt"><div class="campo"><label>Senha atual</label><input type="password" id="pf-atual"></div>
          <div class="campo"><label>Senha nova (mín. 6)</label><input type="password" id="pf-nova"></div></div>
        <div class="acoes mt"><button class="btn" id="pf-trocar">Trocar senha</button></div>
        <div class="kick mt">Sessão</div>
        <div class="acoes mt"><button class="btn perigo" id="pf-excluir">Excluir conta</button></div>
        <p class="mudo peq-txt">Servidor: <span id="pf-serv"></span></p></div>
    </div>
    <div class="cartao hud mt entra"><i class="risco-acc"></i><span class="kick">Blender na Steam</span>
      <p class="mudo">Se você usa o Blender pela Steam, o Vertex lê as horas da sua conta da Steam neste PC (sem senha, sem internet) e mostra no seu perfil.</p>
      <div id="pf-steam" class="mt"></div></div>`;

  const pintarCores = (cor) => {
    cor = String(cor || '').toLowerCase();
    let achou = false;
    R.$$('#pf-cores button').forEach((b) => { const on = b.dataset.c.toLowerCase() === cor; achou = achou || on; b.classList.toggle('on', on); });
    const livre = R.$('#pf-cor-livre');
    const ehLivre = !achou && /^#[0-9a-f]{6}$/.test(cor);
    livre.classList.toggle('on', ehLivre);
    livre.style.setProperty('--c', ehLivre ? cor : 'transparent');
    if (/^#[0-9a-f]{6}$/.test(cor)) livre.querySelector('input').value = cor;
  };
  R.$$('#pf-cores button').forEach((b) => { b.onclick = () => { pintarCores(b.dataset.c); if (eu) eu._cor = b.dataset.c; }; });
  R.$('#pf-cor-livre input').oninput = (e) => { const c = e.target.value.toLowerCase(); pintarCores(c); if (eu) eu._cor = c; };

  function pintarSeg() {
    const s = R.$('#pf-seg');
    const temEmail = !!eu.email;
    s.innerHTML = `
      <div class="campo mt"><label>E-mail ${temEmail ? (eu.email_verificado ? '<span class="chip verde">confirmado</span>' : '<span class="chip laranja">não confirmado</span>') : ''}</label>
        <div class="rapido"><input type="text" id="pf-email" value="${R.esc(eu.email || '')}" spellcheck="false" placeholder="seu@email.com"><button class="btn" id="pf-email-ok">${temEmail ? 'Trocar' : 'Salvar'}</button></div></div>
      ${temEmail && !eu.email_verificado ? `<div class="campo mt"><label>Código que chegou no e-mail</label>
        <div class="rapido"><input type="text" id="pf-cod" class="codigo" maxlength="6"><button class="btn primario" id="pf-cod-ok">Confirmar</button><button class="btn peq" id="pf-reenviar">Reenviar</button></div></div>` : ''}
      <div class="aj-linha mt"><div><b>Verificação em 2 etapas</b><span class="mudo">${eu.email_verificado ? 'Pede um código do e-mail quando você entra.' : 'Confirme o e-mail para ligar.'}</span></div>
        <div class="toggle ${eu.dois_fatores ? 'on' : ''} ${eu.email_verificado ? '' : 'trava'}" id="pf-2fa"></div></div>`;
    const salvarEmail = async (email, senha) => {
      const r = await R.acao('definirEmail', email, senha);
      R.aviso('E-mail salvo', r.email_verificado ? 'Esse e-mail já está confirmado.' : 'Mandamos um código para confirmar.', 'ok');
      carregar();
    };
    R.$('#pf-email-ok').onclick = async () => {
      const email = R.$('#pf-email').value.trim();
      if (!(eu.email_verificado && email.toLowerCase() !== String(eu.email || '').toLowerCase())) {
        try { await salvarEmail(email, ''); } catch (e) { R.erro(e); }
        return;
      }
      // trocar um e-mail ja confirmado pede a senha
      R.modal(`<h3>Trocar e-mail</h3><p class="mudo">Confirme com sua senha para trocar o e-mail da conta.</p>
        <div class="campo"><label>Senha</label><input type="password" name="s"></div>
        <div class="bts"><button class="btn" data-n>Cancelar</button><button class="btn primario" data-s>Trocar</button></div>`, (cx, fechar) => {
        cx.querySelector('[name=s]').focus();
        cx.querySelector('[data-n]').onclick = fechar;
        cx.querySelector('[data-s]').onclick = async () => {
          try { await salvarEmail(email, cx.querySelector('[name=s]').value); fechar(); } catch (e) { R.erro(e); }
        };
      });
    };
    const cod = R.$('#pf-cod-ok');
    if (cod) {
      cod.onclick = async () => {
        try { await R.acao('verificarEmail', R.$('#pf-cod').value.trim()); R.som('meta'); R.aviso('E-mail confirmado', 'Verificação em 2 etapas ligada.', 'ok'); carregar(); } catch (e) { R.erro(e); }
      };
      R.$('#pf-reenviar').onclick = () => R.acao('reenviarEmail').then(() => R.aviso('Código reenviado', 'Confira o e-mail (e o spam).')).catch(R.erro);
    }
    R.$('#pf-2fa').onclick = async () => {
      if (!eu.email_verificado) { R.aviso('Confirme o e-mail', 'A verificação em 2 etapas usa o seu e-mail.'); return; }
      const ligar = !eu.dois_fatores;
      if (ligar) { try { await R.acao('seguranca', true, ''); carregar(); } catch (e) { R.erro(e); } return; }
      R.modal(`<h3>Desligar 2 etapas</h3><p class="mudo">Confirme com sua senha. Sem isso, qualquer um com a senha entra direto.</p>
        <div class="campo"><label>Senha</label><input type="password" name="s"></div>
        <div class="bts"><button class="btn" data-n>Cancelar</button><button class="btn perigo" data-s>Desligar</button></div>`, (cx, fechar) => {
        cx.querySelector('[name=s]').focus();
        cx.querySelector('[data-n]').onclick = fechar;
        cx.querySelector('[data-s]').onclick = async () => {
          try { await R.acao('seguranca', false, cx.querySelector('[name=s]').value); fechar(); carregar(); } catch (e) { R.erro(e); }
        };
      });
    };
  }


  // ---------------- Blender na Steam
  const horasTxt = (min) => { const h = (min || 0) / 60; return h >= 100 ? `${Math.round(h).toLocaleString('pt-BR')}h` : `${h.toFixed(1).replace('.', ',')}h`; };
  async function pintarSteam() {
    const box = R.$('#pf-steam');
    let r;
    try { r = await R.acao('steamInfo'); } catch (e) { box.innerHTML = `<span class="mudo">${R.esc(e.message)}</span>`; return; }
    if (!r.temSteam) { box.innerHTML = '<span class="mudo">Não achei a Steam neste PC.</span>'; return; }
    if (!r.contas.length) {
      box.innerHTML = `<span class="mudo">Nenhuma conta da Steam deste PC tem o Blender${r.instalado ? ' registrado ainda: abra o Blender pela Steam uma vez' : ''}.
        Ele é de graça na Steam; abra por lá e volte aqui.</span>`;
      return;
    }
    const esc = r.escolhida;
    box.innerHTML = r.contas.map((c) => {
      const minha = esc && esc.conta === c.id;
      return `<div class="aj-linha"><div><b>${R.esc(c.nome)}</b><span class="mudo">${horasTxt(c.minutos)} de Blender${c.recente ? ' · última conta usada' : ''}</span></div>
        ${minha ? `<span class="chip verde">${esc.mostrar ? 'no seu perfil' : 'escolhida'}</span>
            <div class="toggle ${esc.mostrar ? 'on' : ''}" data-st-mostrar="${c.id}" title="Mostrar no perfil"></div>
            <button class="btn peq" data-st-tirar>Tirar</button>`
          : `<button class="btn peq primario" data-st-usar="${c.id}">É a minha</button>`}</div>`;
    }).join('') + (r.contas.length > 1 && !esc ? '<p class="mudo peq-txt">Tem mais de uma conta da Steam neste PC: escolha a sua.</p>' : '');
    R.$$('[data-st-usar]', box).forEach((b) => {
      b.onclick = async () => { try { await R.acao('steamUsar', b.dataset.stUsar, true); R.aviso('Blender na Steam', 'As horas foram para o seu perfil.', 'ok'); carregar(); } catch (e) { R.erro(e); } };
    });
    R.$$('[data-st-mostrar]', box).forEach((t) => {
      t.onclick = async () => { try { await R.acao('steamUsar', t.dataset.stMostrar, !t.classList.contains('on')); carregar(); } catch (e) { R.erro(e); } };
    });
    const tirar = R.$('[data-st-tirar]', box);
    if (tirar) tirar.onclick = async () => { try { await R.acao('steamTirar'); carregar(); } catch (e) { R.erro(e); } };
  }

  async function carregar() {
    pintarSteam();
    if (!R.conta.logado) return;
    try {
      eu = await R.acao('eu');
      R.conta = { ...R.conta, avatar: eu.avatar, cor: eu.cor, nome: eu.nome };
      R.contaMudou && R.contaMudou({});
      R.$('#pf-cartao').innerHTML = R.cartaoPerfil(eu);
      R.$('#pf-nome').value = eu.nome || '';
      R.$('#pf-bio').value = eu.bio || '';
      eu._cor = eu.cor;
      pintarCores(eu.cor);
      pintarSeg();
      R.$('#pf-serv').textContent = R.conta.servidor;
    } catch (e) {
      R.$('#pf-cartao').innerHTML = `<div class="vazio"><b>Não carregou</b>${R.esc(e.message)}</div>`;
    }
  }
  R.carregarConta = async () => {
    const c = await R.acao('conta');
    R.contaMudou(c);
    carregar();
    R.paginas.amigos.abrir();
    if (R.aba === 'rank') R.paginas.rank.abrir();
  };

  R.$('#pf-recarregar').onclick = carregar;
  R.$('#pf-salvar').onclick = async () => {
    try {
      await R.acao('atualizarPerfil', { nome: R.$('#pf-nome').value.trim(), bio: R.$('#pf-bio').value.trim(), cor: eu ? eu._cor : undefined });
      R.aviso('Perfil salvo', '', 'ok');
      carregar();
    } catch (e) { R.erro(e); }
  };

  let alvo = 'foto';
  const arq = R.$('#pf-arq');
  R.$$('[data-img]').forEach((b) => { b.onclick = () => { alvo = b.dataset.img; arq.value = ''; arq.click(); }; });
  arq.onchange = async () => {
    const f = arq.files[0];
    if (!f) return;
    if (f.size > 40 * 1024 * 1024) { R.aviso('Imagem grande demais', 'Use uma imagem de até 40 MB.', 'mau'); return; }
    try {
      // tudo passa pelo editor (enquadrar, zoom, girar); GIF animado continua animado (o editor recorta cada quadro)
      const pronto = await R.editarImagem(f, alvo === 'foto' ? { forma: 'circulo', titulo: 'Editar foto' } : { forma: 'faixa', titulo: 'Editar capa' });
      if (!pronto) return;                                  // cancelou
      const { dados, tipo } = pronto;
      await R.acao(alvo === 'foto' ? 'enviarFoto' : 'enviarCapa', dados, tipo);
      R.aviso(alvo === 'foto' ? 'Foto trocada' : 'Capa trocada', '', 'ok');
      carregar();
    } catch (e) { R.erro(e); }
  };
  R.$$('[data-tira]').forEach((b) => {
    b.onclick = async () => {
      try { await R.acao(b.dataset.tira === 'foto' ? 'removerFoto' : 'removerCapa'); carregar(); } catch (e) { R.erro(e); }
    };
  });

  R.$('#pf-trocar').onclick = async () => {
    try {
      await R.acao('trocarSenha', R.$('#pf-atual').value, R.$('#pf-nova').value);
      R.$('#pf-atual').value = ''; R.$('#pf-nova').value = '';
      R.aviso('Senha trocada', '', 'ok');
    } catch (e) { R.erro(e); }
  };
  // sair da conta: botao no pe do menu (perfil la embaixo)
  R.sairConta = async () => {
    if (!(await R.confirmar('Sair da conta', 'O tempo para de contar até você entrar de novo.', 'Sair'))) return;
    try { await R.acao('sairConta'); eu = null; R.mostrarLogin('entrar'); } catch (e) { R.erro(e); }
  };
  R.$('#pf-excluir').onclick = () => {
    R.modal(`<h3>Excluir conta</h3><p class="mudo">Apaga seu perfil, amigos e posição no ranking do servidor. Seus dados de trabalho neste PC ficam. Não dá para desfazer.</p>
      <div class="campo"><label>Senha</label><input type="password" name="s"></div>
      <div class="bts"><button class="btn" data-n>Cancelar</button><button class="btn perigo" data-s>Excluir para sempre</button></div>`, (cx, fechar) => {
      cx.querySelector('[name=s]').focus();
      cx.querySelector('[data-n]').onclick = fechar;
      cx.querySelector('[data-s]').onclick = async () => {
        try { await R.acao('excluirConta', cx.querySelector('[name=s]').value); fechar(); eu = null; R.mostrarLogin('criar', 'Conta excluída.'); } catch (e) { R.erro(e); }
      };
    });
  };

  R.paginas.perfil = { velho: false, abrir() { if (!eu || this.velho) { this.velho = false; carregar(); } } };
})();
