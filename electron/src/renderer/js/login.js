// Tela de entrada (cobre o app ate entrar): entrar, criar conta, codigo de 2 etapas, confirmar e-mail, recuperar senha.
'use strict';

(() => {
  const gate = document.createElement('div');
  gate.id = 'gate';
  gate.className = 'gate escondido';
  document.body.appendChild(gate);

  const marca = `<div class="gate-marca"><svg class="globo" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13"/><ellipse cx="16" cy="16" rx="6" ry="13"/><line class="eq" x1="3" y1="16" x2="29" y2="16"/></svg>
    <span class="logo">RADE<b>ON</b></span></div><div class="gate-sub"><span class="cruz">✛</span> FOCO NO BLENDER · COMISSÕES · RANKING <span class="cruz">✛</span></div>`;

  function tela(titulo, texto, corpo, rodape = '') {
    gate.innerHTML = `<div class="gate-fundo"></div><div class="gate-caixa">${marca}
      <div class="cartao hud gate-cartao"><i class="risco-acc"></i><h2>${titulo}</h2>${texto ? `<p class="mudo">${texto}</p>` : ''}
      ${corpo}<div class="erro" id="g-erro"></div></div>${rodape}</div>`;
    gate.classList.remove('escondido');
    const prim = gate.querySelector('input');
    if (prim) setTimeout(() => prim.focus(), 60);
  }
  const erro = (msg, ok = false) => { const e = R.$('#g-erro'); e.textContent = msg || ''; e.style.color = ok ? 'var(--verde)' : ''; };
  const val = (n) => (gate.querySelector(`[name=${n}]`) || {}).value?.trim() ?? '';
  async function rodar(botao, fn, carregando = 'Conferindo…') {
    const b = gate.querySelector(botao);
    const txt = b.textContent;
    b.disabled = true; b.textContent = carregando; erro('');
    try { return await fn(); } catch (e) { R.som('erro'); erro(e.message); gate.querySelector('.gate-cartao').animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], 240); return null; }
    finally { if (b.isConnected) { b.disabled = false; b.textContent = txt; } }
  }
  const enter = (fn) => gate.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') fn(); }));

  function entrou() {
    gate.classList.add('sai');
    setTimeout(() => { gate.classList.add('escondido'); gate.classList.remove('sai'); }, 450);
    R.som('meta');      // o canal 'conta' avisa a interface e ela carrega perfil/amigos/ranking
  }

  R.mostrarLogin = (modo = 'entrar', msg = '') => {
    const criar = modo === 'criar';
    tela(criar ? 'Criar conta' : 'Entrar na sua conta',
      criar ? 'A conta guarda seu perfil, seus amigos e sua posição no ranking.' : 'Sua conta guarda seu perfil e sua posição no ranking de foco, entregas e faturamento.',
      `<div class="segm g-modo"><button data-m="entrar" class="${criar ? '' : 'on'}">Entrar</button><button data-m="criar" class="${criar ? 'on' : ''}">Criar conta</button></div>
       <div class="campo"><label>Usuário${criar ? ' (letras, números, _ e .)' : ' ou e-mail'}</label><input type="text" name="usuario" spellcheck="false"></div>
       ${criar ? '<div class="campo"><label>Nome que aparece</label><input type="text" name="nome"></div><div class="campo"><label>E-mail (confirmar a conta e recuperar a senha)</label><input type="text" name="email" spellcheck="false"></div>' : ''}
       <div class="campo"><label>Senha${criar ? ' (mín. 6)' : ''}</label><input type="password" name="senha"></div>
       ${criar ? '<div class="campo"><label>Repita a senha</label><input type="password" name="senha2"></div>' : ''}
       <button class="btn primario largo grande" id="g-ok">${criar ? 'Criar conta' : 'Entrar'}</button>
       ${criar ? '' : '<a class="g-link" id="g-esqueci">Esqueci minha senha</a>'}`,
      `<div class="gate-pe"><span>servidor · <b id="g-serv"></b></span><a class="g-link" id="g-trocar">trocar</a></div>`);
    R.acao('conta').then((c) => { R.$('#g-serv').textContent = c.servidor; });
    if (msg) erro(msg);
    R.$$('.g-modo button', gate).forEach((b) => { b.onclick = () => R.mostrarLogin(b.dataset.m); });
    const esq = R.$('#g-esqueci');
    if (esq) esq.onclick = () => mostrarRecuperar(val('usuario'));
    R.$('#g-trocar').onclick = async () => {
      const atual = R.$('#g-serv').textContent;
      R.modal(`<h3>Servidor da conta</h3><div class="campo"><label>Endereço</label><input type="text" name="s" value="${R.esc(atual)}"></div>
        <div class="bts"><button class="btn" data-n>Cancelar</button><button class="btn primario" data-s>Salvar</button></div>`, (cx, fechar) => {
        cx.querySelector('[data-n]').onclick = fechar;
        cx.querySelector('[data-s]').onclick = async () => {
          try { R.$('#g-serv').textContent = await R.acao('trocarServidor', cx.querySelector('[name=s]').value); fechar(); } catch (e) { R.erro(e); }
        };
      });
    };
    const enviar = () => rodar('#g-ok', async () => {
      const u = val('usuario'), s = gate.querySelector('[name=senha]').value;
      if (!u || !s) throw new Error('Preencha usuário e senha.');
      if (criar) {
        if (s !== gate.querySelector('[name=senha2]').value) throw new Error('As senhas não são iguais.');
        if (!val('email')) throw new Error('Coloque um e-mail para confirmar a conta e recuperar a senha.');
        const r = await R.acao('registrar', u, s, val('nome'), val('email'));
        if (r.verificar_email || r.aviso) mostrarVerificar(r); else entrou();
        return;
      }
      const r = await R.acao('entrar', u, s);
      if (r.dois_fatores) mostrarCodigo(u, s, r); else entrou();
    }, criar ? 'Criando…' : 'Entrando…');
    R.$('#g-ok').onclick = enviar;
    enter(enviar);
  };

  function mostrarCodigo(u, s, r) {
    tela('Verificação em 2 etapas', `Mandamos um código de 6 dígitos para <b>${R.esc(r.email)}</b>. Ele vale por 10 minutos.`,
      `<div class="campo"><label>Código</label><input type="text" name="codigo" class="codigo" maxlength="6" inputmode="numeric" autocomplete="one-time-code"></div>
       <button class="btn primario largo grande" id="g-ok">Entrar</button>
       <div class="g-links"><a class="g-link" id="g-de-novo">Mandar o código de novo</a><a class="g-link" id="g-voltar">Voltar</a></div>`);
    const ok = () => rodar('#g-ok', async () => { await R.acao('entrarCodigo', r.desafio, val('codigo')); entrou(); });
    R.$('#g-ok').onclick = ok;
    enter(ok);
    R.$('#g-de-novo').onclick = async () => {
      try { const n = await R.acao('entrar', u, s); r.desafio = n.desafio; erro('Código novo mandado.', true); } catch (e) { erro(e.message); }
    };
    R.$('#g-voltar').onclick = () => R.mostrarLogin('entrar');
  }

  function mostrarVerificar(r) {
    tela('Confirme seu e-mail', r.aviso ? R.esc(r.aviso)
      : `Mandamos um código para <b>${R.esc(r.email || 'o seu e-mail')}</b>. Confirmando, você consegue recuperar a senha e a conta ganha verificação em 2 etapas.`,
      `<div class="campo"><label>Código</label><input type="text" name="codigo" class="codigo" maxlength="6" inputmode="numeric"></div>
       <button class="btn primario largo grande" id="g-ok">Confirmar</button>
       <div class="g-links"><a class="g-link" id="g-de-novo">Mandar o código de novo</a><a class="g-link" id="g-depois">Fazer depois</a></div>`);
    const ok = () => rodar('#g-ok', async () => { await R.acao('verificarEmail', val('codigo')); entrou(); });
    R.$('#g-ok').onclick = ok;
    enter(ok);
    R.$('#g-de-novo').onclick = async () => { try { await R.acao('reenviarEmail'); erro('Código novo mandado.', true); } catch (e) { erro(e.message); } };
    R.$('#g-depois').onclick = entrou;
  }

  function mostrarRecuperar(login = '') {
    tela('Recuperar a senha', 'Digite seu usuário ou e-mail. Se a conta tiver e-mail confirmado, chega um código para você criar uma senha nova.',
      `<div class="campo"><label>Usuário ou e-mail</label><input type="text" name="login" value="${R.esc(login)}" spellcheck="false"></div>
       <div id="g-passo2" class="escondido">
         <div class="campo"><label>Código do e-mail</label><input type="text" name="codigo" class="codigo" maxlength="6"></div>
         <div class="campo"><label>Senha nova (mín. 6)</label><input type="password" name="nova"></div>
         <div class="campo"><label>Repita a senha nova</label><input type="password" name="nova2"></div></div>
       <button class="btn primario largo grande" id="g-ok">Mandar código</button>
       <div class="g-links"><a class="g-link" id="g-de-novo">Mandar o código de novo</a><a class="g-link" id="g-voltar">Voltar</a></div>`);
    let passo2 = false;
    const pedir = () => rodar('#g-ok', async () => {
      if (!val('login')) throw new Error('Digite seu usuário ou e-mail.');
      const r = await R.acao('esqueciSenha', val('login'));
      erro(r.email ? `Código mandado para ${r.email}.` : (r.msg || 'Se a conta tiver e-mail confirmado, o código chegou.'), true);
      passo2 = true;
      R.$('#g-passo2').classList.remove('escondido');
      R.$('#g-ok').textContent = 'Trocar a senha e entrar';
      gate.querySelector('[name=codigo]').focus();
    }, 'Mandando…');
    const ok = () => {
      if (!passo2) return pedir();
      return rodar('#g-ok', async () => {
        const nova = gate.querySelector('[name=nova]').value;
        if (nova !== gate.querySelector('[name=nova2]').value) throw new Error('As senhas não são iguais.');
        await R.acao('redefinirSenha', val('login'), val('codigo'), nova);
        entrou();
      });
    };
    R.$('#g-ok').onclick = ok;
    enter(ok);
    R.$('#g-de-novo').onclick = () => { passo2 = false; pedir(); };
    R.$('#g-voltar').onclick = () => R.mostrarLogin('entrar');
  }

  window.radeon.on('login', (d) => R.mostrarLogin('entrar', d.erro || ''));
})();
