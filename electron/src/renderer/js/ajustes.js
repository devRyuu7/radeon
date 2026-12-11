// Aba AJUSTES: trabalho, Blender e entregas, avisos, procrastinacao, Discord, aparencia e registro.
'use strict';

(() => {
  const pg = R.$('#pg-ajustes');
  const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const MODOS = [['perguntar', 'Perguntar'], ['auto', 'Concluir sozinho'], ['ignorar', 'Ignorar']];
  const POS_DM = [['auto', 'Automático (lado oposto ao overlay)'], ['esq-topo', 'Esquerda · topo'], ['esq-meio', 'Esquerda · meio'],
    ['esq-baixo', 'Esquerda · embaixo'], ['dir-topo', 'Direita · topo'], ['dir-meio', 'Direita · meio'], ['dir-baixo', 'Direita · embaixo']];
  const CORES = ['#ff7a1a', '#ff4417', '#ff1f3d', '#e91e8c', '#7c4dff', '#2979ff', '#00b8d4', '#00c26e', '#ffcc33', '#c3c3c3'];

  const linha = (titulo, sub, controle) => `<div class="aj-linha"><div class="txt"><b>${titulo}</b>${sub ? `<small>${sub}</small>` : ''}</div>${controle}</div>`;
  const tog = (k) => `<div class="toggle" data-tog="${k}"></div>`;
  const num = (k, passo = 1) => `<input type="number" data-num="${k}" step="${passo}" min="0">`;
  // telinha do monitor: cada vaga e um lugar da borda (lado + comeco/meio/fim); o meio e o modo solto
  const VAGAS = [['topo', 'inicio'], ['topo', 'meio'], ['topo', 'fim'], ['esquerda', 'meio'], ['direita', 'meio'],
    ['baixo', 'inicio'], ['baixo', 'meio'], ['baixo', 'fim'], ['esquerda', 'inicio'], ['direita', 'inicio'], ['esquerda', 'fim'], ['direita', 'fim']];
  const MONITOR = `<div class="aj-monitor" id="aj-monitor">${VAGAS.map(([e, a]) => `<button class="vaga ${e} ${a}" data-e="${e}" data-a="${a}" title="${e} · ${a}"></button>`).join('')}<button class="vaga solta" data-e="flutuante" data-a="meio" title="Solto (arrasta pra onde quiser)">solto</button></div>`;
  const segm = (k, ops) => `<div class="segm" data-seg="${k}">${ops.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div>`;

  pg.innerHTML = `
    <div class="cab entra"><h1><small>03 · Conta</small>Ajustes</h1></div>
    <div class="aj-grade">
      <div class="cartao entra"><div class="kick">Idioma · Language</div>
        ${linha('Idioma', 'o app, o overlay e os avisos mudam na hora', window.VX_I18N ? VX_I18N.seletor('aj-idioma') : '')}
      </div>
      <div class="cartao entra"><div class="kick">Trabalho e metas</div>
        ${linha('Dias de trabalho', 'a meta é dividida só por esses dias', `<div class="dias" id="aj-dias">${DIAS.map((d, i) => `<button data-d="${i}">${d}</button>`).join('')}</div>`)}
        ${linha('Outros programas de trabalho', 'separados por vírgula', '<input type="text" data-txt="apps_trabalho_extra">')}
      </div>
      <div class="cartao entra"><div class="kick">Blender e entregas</div>
        ${linha('Ao terminar um render', '', segm('ao_renderizar', MODOS))}
        ${linha('Ao exportar (FBX, glTF…)', '', segm('ao_exportar', MODOS))}
        ${linha('Arquivo novo na pasta de entregas', '', segm('ao_entregar_pasta', MODOS))}
        ${linha('Pasta de entregas', '<span id="aj-pasta">nenhuma</span>', '<button class="btn peq" id="aj-pasta-bt">Escolher</button>')}
        ${linha('Só contar o blender.exe', 'ignora abas “Blender” no navegador', tog('exigir_processo_blender'))}
      </div>
      <div class="cartao entra"><div class="kick">Avisos</div>
        ${linha('Overlay', 'mini timer por cima de tudo', '<div class="aj-par"><button class="btn peq" id="aj-recentrar" title="Volta o overlay flutuante pro canto">Centralizar</button><div class="toggle" id="aj-overlay"></div></div>')}
        ${linha('Onde fica o overlay', 'clique num lugar da telinha · ou arraste o overlay até a borda (ela acende) · no meio = solto', MONITOR)}
        ${linha('Tamanho do overlay', '', segm('overlay_tamanho', [['p', 'Pequeno'], ['m', 'Médio'], ['g', 'Grande']]))}
        ${linha('Pop-ups', '', '<div class="aj-par"><button class="btn peq" id="aj-t-pop">Testar</button><div class="toggle" data-tog="notificacao_windows"></div></div>')}
        ${linha('Sons', '', '<div class="aj-par"><button class="btn peq" id="aj-t-som">Testar</button><div class="segm" id="aj-som"><button data-v="off">Off</button><button data-v="baixo">Baixo</button><button data-v="médio">Médio</button><button data-v="alto">Alto</button></div></div>')}
        ${linha('Som do chat da Comunidade', 'toca quando chega mensagem · 0 = sem som', '<div class="aj-par"><button class="btn peq" id="aj-chat-teste" title="Ouvir">▶</button><input type="range" min="0" max="100" id="aj-chat-vol"><span class="aj-status" id="aj-chat-vol-n"></span></div>')}
        ${linha('Bronca ao procrastinar', 'YouTube, TikTok… no meio do trabalho', `<div class="aj-par"><span class="aj-min">após ${num('procrastinacao_min', 1)} min</span>${tog('vigiar_procrastinacao')}</div>`)}
        ${linha('Trazer o Blender de volta', 'da 2ª bronca em diante, abre o app de 3D na sua frente', tog('trazer_blender'))}
        ${linha('O X só minimiza', 'fica na bandeja contando', tog('x_minimiza'))}
        ${linha('Abrir com o Windows', 'só aparece quando abre Blender, ZBrush ou Substance', tog('iniciar_com_windows'))}
      </div>
      <div class="cartao entra"><div class="kick">Tela ao vivo</div>
        ${linha('Pedidos para ver minha tela', 'amigos só conseguem pedir quando você está online', segm('tela_pedidos', [['perguntar', 'Perguntar'], ['aprovar', 'Aprovar sempre'], ['negar', 'Negar sempre']]))}
      </div>
      <div class="cartao entra"><div class="kick">Discord e automações</div>
        ${linha('Webhook', '<span id="aj-wh">resumo no canal a cada entrega</span>', '<div class="aj-par"><input type="text" data-txt="webhook_url" placeholder="https://discord.com/api/webhooks/…" style="width:190px"><button class="btn peq" id="aj-wh-bt">Testar</button></div>')}
        ${linha('Avisar ao entregar', '', '<div class="aj-par"><button class="btn peq" id="aj-resumo" title="Manda o resumo de hoje agora">Enviar resumo</button><div class="toggle" data-tog="discord_ao_concluir"></div></div>')}
        ${linha('Status no perfil', '<span id="aj-drpc">“Jogando Vertex · Pintando no Substance”</span>', tog('discord_presence'))}
        ${linha('No status, mostrar', '', '<div class="aj-par"><button class="btn peq aj-chip" data-tog="discord_mostrar_projeto">Projeto</button><button class="btn peq aj-chip" data-tog="discord_procrastinacao">Procrastinação</button></div>')}
      </div>
      <div class="cartao entra"><div class="kick">DMs do Discord</div>
        ${linha('Mostrar DMs do Discord enquanto trabalho', 'só quando o timer está contando · só DM de pessoa (servidor e grupo não) · só leitura', tog('dm_ativo'))}
        ${linha('Onde aparece', 'clique no quadrado da telinha onde a notificação vai aparecer',
    `<div class="dm-mapa-caixa"><div class="dm-mapa" id="aj-dm-pos">${POS_DM.filter(([v]) => v !== 'auto').map(([v, t]) => `<button type="button" class="dm-slot ${v}" data-v="${v}" title="${t}"></button>`).join('')}<i class="dm-barra"></i></div>
    <button type="button" class="btn peq dm-auto" data-v="auto" title="Fica no lado contrário ao overlay do Vertex">Automático</button></div>`)}
        ${linha('Animação', '', segm('dm_animacao', [['deslizar', 'Deslizar'], ['aparecer', 'Aparecer'], ['pular', 'Pular'], ['nenhuma', 'Nenhuma']]))}
        ${linha('Tempo na tela (s)', 'de 2 a 30', '<input type="number" id="aj-dm-dur" min="2" max="30" step="1">')}
        <div class="aj-status" id="aj-dm-st"></div>
        <div class="aj-bts"><button class="btn peq" id="aj-dm-teste">Testar</button></div>
        <p class="mudo peq-txt">Lê as notificações que o próprio Discord mostra no Windows (sem token, sem login). As notificações do Discord precisam estar ativadas no Windows.</p>
      </div>
      <div class="cartao entra"><div class="kick">Voz do <span data-nome-ia>Vertex</span></div>
        ${linha('Nome do assistente', 'é assim que ele se apresenta e aparece na conversa', '<div class="aj-par"><input type="text" id="aj-nome-ia" maxlength="16" style="width:150px" spellcheck="false"><button class="btn peq" id="aj-nome-ia-ok">Salvar</button></div>')}
        ${linha('Falar comigo', '', '<div class="toggle" id="aj-voz-on"></div>')}
        ${linha('Voz', '', '<div class="aj-par"><select id="aj-voz-id" style="width:170px"></select><button class="btn peq" id="aj-voz-busca">Procurar</button><button class="btn peq" id="aj-voz-teste" title="Testar voz">▶</button></div>')}
        ${linha('Jeito', '', '<div class="segm" id="aj-pers"><button data-v="gentil">Gentil</button><button data-v="agil">Ágil</button><button data-v="resenha">Resenha</button></div>')}
        ${linha('Volume da voz', 'só a voz do Vertex, não mexe no resto do PC', '<div class="aj-par"><input type="range" min="0" max="100" id="aj-voz-vol"><span class="aj-status" id="aj-voz-vol-n"></span></div>')}
        ${linha('Quanto fala', '', '<div class="segm" id="aj-voz-freq"><button data-v="pouco">Pouco</button><button data-v="normal">Normal</button><button data-v="bastante">Bastante</button></div>')}
        ${linha('IA na conversa', '', '<div class="toggle" id="aj-ia-on"></div>')}
        <div class="aj-bts"><button class="btn peq" id="aj-conversar">Conversar</button><button class="btn peq" id="aj-calar">Calar</button><span class="aj-status" id="aj-voz-st"></span></div>
      </div>
      <div class="cartao entra"><div class="kick">Add-on do Blender</div>
        <p class="mudo peq-txt">Avisa o app quando o render termina ou você exporta, e mostra o nome do projeto no Discord.</p>
        <div class="aj-bts"><button class="btn primario" id="aj-addon">⚡ Instalar no Blender</button><button class="btn peq" id="aj-addon-rm">Remover</button>
          <button class="btn peq" id="aj-leia">LEIA-ME</button></div>
        <div class="aj-status" id="aj-addon-st"></div>
        <div class="kick mt">Atualização</div>
        <div class="aj-status" id="aj-att-st"></div>
      </div>
      <div class="cartao entra"><div class="kick">Aparência</div>
        ${linha('Cor de destaque', 'muda o laranja do app inteiro', `<div class="cores" id="aj-cores">${CORES.map((c) => `<button style="--c:${c}" data-c="${c}"></button>`).join('')}<label class="cor-livre" id="aj-cor-livre" title="Qualquer cor"><input type="color"></label></div>`)}
        ${linha('Tema', 'noite (escuro) ou dia (claro) · também no botão do topo', `<div class="segm" id="aj-modo"><button data-m="noite">☾ Noite</button><button data-m="dia">☀ Dia</button></div>`)}
        ${linha('Cor do fundo', 'o cinza do app inteiro · cada tema guarda a sua', `<div class="cores" id="aj-fundos"></div>`)}
        ${linha('Imagem no topo', 'PNG/JPG · aparece atrás do cabeçalho', '<div class="aj-bts" style="margin:0"><button class="btn peq" id="aj-fundo">Escolher…</button><button class="btn peq" id="aj-fundo-rm">Remover</button></div>')}
        ${linha('Força da imagem', 'quanto a imagem aparece', '<input type="range" min="10" max="100" id="aj-inten">')}
        ${linha('Opacidade da janela', 'menos = janela translúcida', '<input type="range" min="60" max="100" id="aj-opac">')}
      </div>
      <div class="cartao entra"><div class="kick">Registro <span class="dir"><a href="#" id="aj-abrir">abrir pasta dos dados</a></span></div>
        <div class="log" id="aj-log"></div></div>
    </div>`;

  // ---------------- categorias: menuzinho na esquerda, uma categoria por vez (sem buraco entre cartoes de alturas diferentes)
  const CATS = [
    ['trabalho', 'Trabalho', 'dias, Blender e entregas', 'cubo'],
    ['avisos', 'Avisos', 'overlay, pop-ups e sons', 'sino'],
    ['social', 'Discord e tela', 'webhook, status e DMs', 'discord'],
    ['voz', 'Voz do Vertex', 'voz, jeito e conversa', 'mic'],
    ['aparencia', 'Aparência', 'cores, tema e fundo', 'paleta'],
    ['sistema', 'Sistema', 'add-on, versão e registro', 'servidor'],
  ];
  const CAT_DO_CARTAO = ['trabalho', 'trabalho', 'avisos', 'social', 'social', 'social', 'voz', 'sistema', 'aparencia', 'sistema'];
  const grade = R.$('.aj-grade', pg);
  [...grade.children].forEach((c, i) => { c.dataset.cat = CAT_DO_CARTAO[i] || 'sistema'; });
  const corpo = document.createElement('div');
  corpo.className = 'aj-corpo entra';
  corpo.innerHTML = `<nav class="aj-nav">${CATS.map(([id, t, d, ic]) => `<button type="button" data-cat="${id}">
    <i>${R.ic(ic)}</i><span><b>${t}</b><small>${d}</small></span></button>`).join('')}</nav>`;
  grade.replaceWith(corpo);
  corpo.appendChild(grade);
  let catAtual = localStorage.getItem('aj-cat') || 'trabalho';
  function mostrarCat(id) {
    catAtual = CATS.some((c) => c[0] === id) ? id : 'trabalho';
    localStorage.setItem('aj-cat', catAtual);
    R.$$('.aj-nav button', pg).forEach((b) => b.classList.toggle('on', b.dataset.cat === catAtual));
    [...grade.children].forEach((c) => { c.hidden = c.dataset.cat !== catAtual; if (!c.hidden) { c.classList.remove('aj-mostra'); void c.offsetWidth; c.classList.add('aj-mostra'); } });
    pg.scrollTop = 0;
  }
  R.$$('.aj-nav button', pg).forEach((b) => { b.onclick = () => { R.som('clique'); mostrarCat(b.dataset.cat); }; });
  mostrarCat(catAtual);
  R.ajustesCat = mostrarCat;

  const set = (k, v) => R.acao('setCfg', k, v).then((cfg) => { R.dados.cfg = cfg; pintar(R.dados); }).catch(R.erro);
  R.$$('[data-tog]', pg).forEach((t) => { t.onclick = () => { R.som('clique'); set(t.dataset.tog, !R.dados.cfg[t.dataset.tog]); }; });
  R.$$('[data-num]', pg).forEach((i) => { i.onchange = () => { const v = Number(i.value); if (!Number.isNaN(v) && v >= 0) set(i.dataset.num, v); }; });
  R.$$('[data-txt]', pg).forEach((i) => { i.onchange = () => set(i.dataset.txt, i.value.trim()); });
  R.$$('[data-seg]', pg).forEach((s) => R.$$('button', s).forEach((b) => { b.onclick = () => { R.som('clique'); set(s.dataset.seg, b.dataset.v); }; }));
  R.$$('#aj-monitor .vaga', pg).forEach((b) => {
    b.onclick = async () => { R.som('clique'); await R.acao('setCfg', 'overlay_ancora', b.dataset.a); set('overlay_estilo', b.dataset.e); };
  });
  R.$$('#aj-dias button').forEach((b) => {
    b.onclick = () => {
      const d = Number(b.dataset.d);
      const atual = new Set(R.dados.cfg.dias_trabalho || []);
      atual.has(d) ? atual.delete(d) : atual.add(d);
      set('dias_trabalho', [...atual].sort());
    };
  });
  R.$$('#aj-cores button').forEach((b) => { b.onclick = () => set('tema_cor', b.dataset.c === '#ff7a1a' ? '' : b.dataset.c); });
  // qualquer cor: mostra ao vivo enquanto arrasta e salva quando solta
  const livre = R.$('#aj-cor-livre input');
  livre.oninput = () => R.aplicarTema(livre.value);
  livre.onchange = () => set('tema_cor', livre.value.toLowerCase());
  R.$$('#aj-modo button').forEach((b) => { b.onclick = () => R.trocarModo(b.dataset.m); });
  R.$('#aj-pasta-bt').onclick = async () => { const p = await R.acao('escolherPasta'); if (p) set('pasta_entregas', p); };
  R.$('#aj-wh-bt').onclick = async () => { R.$('#aj-wh').textContent = 'enviando…'; R.$('#aj-wh').textContent = await R.acao('testarWebhook'); };
  const st = (id, txt, cor = '') => { const e = R.$(id); e.textContent = txt; e.className = `aj-status ${cor}`; };
  R.$('#aj-leia').onclick = () => R.acao('abrirDoc', 'LEIA-ME.md');
  R.$('#aj-resumo').onclick = () => R.acao('resumoDiscord').then((m) => R.aviso('Discord', m || 'Resumo enviado.', 'ok')).catch(R.erro);
  R.$('#aj-overlay').onclick = async () => { R.dados.cfg.overlay_visivel = await R.acao('setOverlay', R.dados.cfg.overlay_visivel === false); pintar(R.dados); };
  R.$('#aj-t-som').onclick = () => R.som('entregue');
  // sons: Off desliga; o resto liga e escolhe o volume
  R.$$('#aj-som button').forEach((b) => { b.onclick = async () => {
    if (b.dataset.v === 'off') return set('sons', false);
    await R.acao('setCfg', 'volume_sons', b.dataset.v); set('sons', true); R.som('clique');
  }; });
  R.$('#aj-t-pop').onclick = () => R.acao('testarPopup');
  R.$('#aj-recentrar').onclick = () => R.acao('recentralizarOverlay');
  // DMs do Discord
  async function pintarDm() { try { const d = await R.acao('dmInfo'); st('#aj-dm-st', `● ${d.txt}`, d.cor); } catch (_) { /* ok */ } }
  R.$$('.dm-mapa-caixa [data-v]').forEach((b) => { b.onclick = () => set('dm_posicao', b.dataset.v); });
  R.$('#aj-dm-dur').onchange = (e) => {
    const v = Math.round(Number(e.target.value));
    if (!Number.isNaN(v)) set('dm_duracao_s', Math.max(2, Math.min(30, v)));
  };
  R.$('#aj-dm-teste').onclick = () => R.acao('dmTestar');
  R.$('[data-tog="dm_ativo"]', pg).addEventListener('click', () => setTimeout(pintarDm, 400));
  // aparencia
  R.$('#aj-fundo').onclick = async () => { if (await R.acao('escolherImagem')) R.aplicarFundo(); };
  R.$('#aj-fundo-rm').onclick = () => set('fundo_imagem', '').then(() => R.aplicarFundo());
  R.$('#aj-inten').oninput = (e) => { R.dados.cfg.fundo_intensidade = Number(e.target.value); R.aplicarFundo(false); };
  R.$('#aj-inten').onchange = (e) => set('fundo_intensidade', Number(e.target.value));
  R.$('#aj-opac').onchange = (e) => R.acao('setOpacidade', Number(e.target.value));
  // voz
  async function pintarVoz(v) {
    v = v || await R.acao('vozInfo');
    R.$('#aj-voz-on').classList.toggle('on', !!v.cfg.ligada);
    R.$('#aj-ia-on').classList.toggle('on', !!v.cfg.ia_ligada);
    const sel = R.$('#aj-voz-id');
    sel.innerHTML = `<option value="">Automática (${R.esc(v.vozNome)})</option>` + v.vozes.map((x) => `<option value="${x.id}">${x.genero === 'F' ? '♀' : '♂'} ${R.esc(x.nome)}</option>`).join('');
    if (v.cfg.voz_id && !v.vozes.some((x) => x.id === v.cfg.voz_id)) {
      sel.insertAdjacentHTML('beforeend', `<option value="${R.esc(v.cfg.voz_id)}">★ ${R.esc(v.vozNome)}</option>`);
    }
    sel.value = v.cfg.voz_id || '';
    R.$$('#aj-voz-freq button').forEach((b) => b.classList.toggle('on', (v.cfg.frequencia || 'normal') === b.dataset.v));
    R.$$('#aj-pers button').forEach((b) => b.classList.toggle('on', (v.cfg.personalidade || 'gentil') === b.dataset.v));
    if (document.activeElement !== R.$('#aj-nome-ia')) R.$('#aj-nome-ia').value = v.cfg.nome_ia || 'Vertex';
    st('#aj-voz-st', v.ultimoErro ? `último erro: ${v.ultimoErro}` : (v.realista ? '' : 'sem internet: voz do Windows'), v.ultimoErro ? 'laranja' : '');
  }
  const setVoz = (k, val) => R.acao('setVoz', k, val).then(pintarVoz).catch(R.erro);
  R.$('#aj-voz-on').onclick = () => setVoz('ligada', !R.$('#aj-voz-on').classList.contains('on'));
  R.$('#aj-ia-on').onclick = () => setVoz('ia_ligada', !R.$('#aj-ia-on').classList.contains('on'));
  R.$('#aj-voz-id').onchange = (e) => setVoz('voz_id', e.target.value);
  R.$$('#aj-voz-freq button').forEach((b) => { b.onclick = () => setVoz('frequencia', b.dataset.v); });
  R.$$('#aj-pers button').forEach((b) => { b.onclick = () => setVoz('personalidade', b.dataset.v).then(() => R.acao('testarVoz')); });
  R.pintarPersonalidade = () => pintarVoz();
  R.$('#aj-nome-ia-ok').onclick = async () => {
    const nome = R.$('#aj-nome-ia').value.trim();
    try { await R.acao('setVoz', 'nome_ia', nome); R.pintarNomeIa(nome); R.acao('apresentarNome').catch(() => {}); R.aviso('Assistente', `Agora o nome é ${nome}.`, 'ok'); }
    catch (e) { R.erro(e); }
  };
  R.$('#aj-voz-busca').onclick = () => procurarVoz(pintarVoz);
  // volume so da voz do Vertex (0..1), guardado neste PC (conversa.js aplica na fala que estiver tocando)
  R.volumeVoz = () => { const t = localStorage.getItem('voz-vol'); const v = Number(t); return t !== null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; };
  R.setVolumeVoz = (v) => { localStorage.setItem('voz-vol', String(Math.min(1, Math.max(0, v)))); if (R.aoVolumeVoz) R.aoVolumeVoz(); };
  {
    const vol = R.$('#aj-voz-vol'), n = R.$('#aj-voz-vol-n');
    const pintar = () => { vol.value = String(Math.round(R.volumeVoz() * 100)); n.textContent = vol.value + '%'; };
    pintar();
    vol.oninput = () => { R.setVolumeVoz(Number(vol.value) / 100); n.textContent = vol.value + '%'; };
  }
  {
    const vol = R.$('#aj-chat-vol'), n = R.$('#aj-chat-vol-n');
    const txt = () => (Number(vol.value) ? vol.value + '%' : 'mudo');
    vol.value = String(Math.round(R.volumeChat() * 100)); n.textContent = txt();
    vol.oninput = () => { R.setVolumeChat(Number(vol.value) / 100); n.textContent = txt(); };
    vol.onchange = () => R.somChat(true);
    R.$('#aj-chat-teste').onclick = () => R.somChat(true);
  }
  R.$('#aj-voz-teste').onclick = () => R.acao('testarVoz').then(() => setTimeout(() => pintarVoz(), 4000));
  R.$('#aj-conversar').onclick = () => R.abrirConversa();
  R.$('#aj-calar').onclick = () => R.acao('calar');
  // add-on e atualizacao
  async function pintarAddon() {
    const a = await R.acao('addonStatus');
    if (!a.versoes.length) st('#aj-addon-st', 'Não achei o Blender neste PC (abra o Blender uma vez).', 'laranja');
    else if (!a.instalado.length) st('#aj-addon-st', `Blender ${a.versoes.join(', ')} encontrado · add-on ainda não instalado.`, 'laranja');
    else st('#aj-addon-st', `✔ Instalado no Blender ${a.instalado.join(', ')}${a.desatualizado.length ? ` · desatualizado em ${a.desatualizado.join(', ')}` : ''}`, a.desatualizado.length ? 'laranja' : 'verde');
  }
  R.$('#aj-addon').onclick = () => R.acao('instalarAddon').then((m) => { R.aviso('Add-on', m, 'ok', [], 10); pintarAddon(); }).catch((e) => { R.erro(e); pintarAddon(); });
  R.$('#aj-addon-rm').onclick = async () => {
    if (!(await R.confirmar('Remover do Blender', 'Tirar o add-on do Vertex do Blender?', 'Remover'))) return;
    const vs = await R.acao('removerAddon');
    R.aviso('Add-on', vs.length ? `Removido (${vs.join(', ')}). Feche e abra o Blender.` : 'O add-on não estava instalado.');
    pintarAddon();
  };
  async function pintarVersao() {
    const v = await R.acao('versaoApp');
    st('#aj-att-st', `Vertex ${v.versao}${v.sha ? ` · ${v.sha.slice(0, 7)}` : ''}${v.empacotado ? '' : ' · rodando do código'} · atualiza sozinho toda vez que abre`);
  }
  async function pintarDiscord() { const d = await R.acao('discordInfo'); st('#aj-drpc', `● ${d.txt}`, d.cor); }
  const abrirAjustes = () => { pintarVoz(); pintarAddon(); pintarVersao(); pintarDiscord(); pintarDm(); };
  setInterval(() => { if (R.aba === 'ajustes') pintarDiscord(); }, 5000);
  R.$('#aj-abrir').onclick = (e) => { e.preventDefault(); R.acao('abrirPasta'); };

  function pintar(d) {
    const cfg = d.cfg;
    R.$$('[data-tog]', pg).forEach((t) => t.classList.toggle('on', !!cfg[t.dataset.tog]));
    R.$$('[data-num]', pg).forEach((i) => { if (document.activeElement !== i) i.value = cfg[i.dataset.num] ?? ''; });
    R.$$('[data-txt]', pg).forEach((i) => { if (document.activeElement !== i) i.value = cfg[i.dataset.txt] || ''; });
    R.$$('[data-seg]', pg).forEach((s) => R.$$('button', s).forEach((b) => b.classList.toggle('on', cfg[s.dataset.seg] === b.dataset.v)));
    R.$$('#aj-monitor .vaga', pg).forEach((b) => b.classList.toggle('on', (cfg.overlay_estilo || 'topo') === b.dataset.e
      && (b.dataset.e === 'flutuante' || (cfg.overlay_ancora || 'meio') === b.dataset.a)));
    R.$$('#aj-dias button').forEach((b) => b.classList.toggle('on', (cfg.dias_trabalho || []).includes(Number(b.dataset.d))));
    R.$$('#aj-cores button').forEach((b) => b.classList.toggle('on', (cfg.tema_cor || '#ff7a1a') === b.dataset.c));
    const corAtual = (cfg.tema_cor || '#ff7a1a').toLowerCase();
    const ehLivre = !CORES.includes(corAtual);
    R.$('#aj-cor-livre').classList.toggle('on', ehLivre);
    R.$('#aj-cor-livre').style.setProperty('--c', ehLivre ? corAtual : 'transparent');
    if (document.activeElement !== R.$('#aj-cor-livre input')) R.$('#aj-cor-livre input').value = corAtual;
    R.$$('#aj-som button').forEach((b) => b.classList.toggle('on', cfg.sons ? cfg.volume_sons === b.dataset.v : b.dataset.v === 'off'));
    R.$('#aj-pasta').textContent = cfg.pasta_entregas || 'nenhuma';
    R.$('#aj-overlay').classList.toggle('on', cfg.overlay_visivel !== false);
    R.$$('.dm-mapa-caixa [data-v]').forEach((b) => b.classList.toggle('on', (cfg.dm_posicao || 'auto') === b.dataset.v));
    if (document.activeElement !== R.$('#aj-dm-dur')) R.$('#aj-dm-dur').value = cfg.dm_duracao_s ?? 6;
    R.$('#aj-inten').value = cfg.fundo_intensidade || 35;
    R.$('#aj-opac').value = cfg.janela_opacidade || 100;
    R.aplicarTema(cfg.tema_cor);
    pintarFundos(cfg);
    R.$('#aj-log').innerHTML = d.logs.slice().reverse().map((l) => `<div><time>${l.hora}</time>${R.esc(l.msg)}</div>`).join('');
  }
  R.paginas.ajustes = { dados: pintar, abrir: abrirAjustes };
  R.logNovo = (l) => {
    const box = R.$('#aj-log');
    box.insertAdjacentHTML('afterbegin', `<div><time>${l.hora}</time>${R.esc(l.msg)}</div>`);
  };

  // imagem no topo (atras do cabecalho)
  const fundo = document.createElement('div');
  fundo.className = 'fundo-img';
  document.body.prepend(fundo);
  R.aplicarFundo = async (recarregar = true) => {
    const cfg = R.dados ? R.dados.cfg : {};
    if (recarregar) {
      const url = cfg.fundo_imagem ? await R.acao('imagemFundo') : '';
      fundo.style.backgroundImage = url ? `url("${url}")` : '';
    }
    fundo.style.opacity = (Number(cfg.fundo_intensidade) || 35) / 100;
  };

  // ---------------- tema noite/dia + cor do fundo (cada tema guarda a sua)
  const FUNDOS = {
    noite: [['', '#0c0c0e', 'Carvão'], ['#141416', '#141416', 'Grafite'], ['#0b1018', '#0b1018', 'Azul-noite'], ['#110c18', '#110c18', 'Roxo'],
      ['#0a1310', '#0a1310', 'Verde-escuro'], ['#16100c', '#16100c', 'Café'], ['#000000', '#000000', 'Preto']],
    dia: [['', '#eceef1', 'Névoa'], ['#ffffff', '#ffffff', 'Branco'], ['#f3efe6', '#f3efe6', 'Areia'], ['#e9f0f7', '#e9f0f7', 'Gelo'],
      ['#efe9f5', '#efe9f5', 'Lilás'], ['#e8f2ea', '#e8f2ea', 'Menta'], ['#dfe1e5', '#dfe1e5', 'Cimento']],
  };
  const modoDe = (cfg) => (cfg && cfg.tema_modo === 'dia' ? 'dia' : 'noite');
  const ehHex = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
  function fundoDe(cfg, modo = modoDe(cfg)) {
    const c = cfg ? cfg[`fundo_${modo}`] : '';
    return ehHex(c) ? c : FUNDOS[modo][0][1];
  }
  function pintarFundos(cfg) {
    const box = R.$('#aj-fundos');
    if (!box || !cfg) return;
    const modo = modoDe(cfg), atual = (cfg[`fundo_${modo}`] || '').toLowerCase();
    R.$$('#aj-modo button').forEach((b) => b.classList.toggle('on', b.dataset.m === modo));
    if (box.dataset.modo !== modo) {
      box.dataset.modo = modo;
      box.innerHTML = FUNDOS[modo].map(([v, c, n]) => `<button style="--c:${c}" data-f="${v}" title="${n}"></button>`).join('')
        + '<label class="cor-livre" title="Qualquer cor"><input type="color"></label>';
      R.$$('button', box).forEach((b) => { b.onclick = () => set(`fundo_${modoDe(R.dados.cfg)}`, b.dataset.f).then(() => R.aplicarModo(R.dados.cfg)); });
      const livre = R.$('input', box);
      livre.oninput = () => R.aplicarModo({ ...R.dados.cfg, [`fundo_${modoDe(R.dados.cfg)}`]: livre.value });
      livre.onchange = () => set(`fundo_${modoDe(R.dados.cfg)}`, livre.value.toLowerCase()).then(() => R.aplicarModo(R.dados.cfg));
    }
    const pronta = FUNDOS[modo].some(([v]) => v === atual);
    R.$$('button', box).forEach((b) => b.classList.toggle('on', b.dataset.f === atual));
    const lv = R.$('.cor-livre', box);
    lv.classList.toggle('on', !pronta);
    lv.style.setProperty('--c', pronta ? 'transparent' : atual);
    if (document.activeElement !== R.$('input', box)) R.$('input', box).value = fundoDe(cfg);
  }

  /** Pinta as variaveis de cor do app a partir do tema (noite/dia) e da cor do fundo. */
  R.aplicarModo = (cfg) => {
    const modo = modoDe(cfg), base = fundoDe(cfg, modo), r = document.documentElement;
    const m = (c, p) => `color-mix(in srgb, ${base}, ${c} ${p}%)`;
    const v = modo === 'dia'
      ? { '--bg': base, '--sup': m('#fff', 55), '--card': m('#fff', 78), '--card2': m('#000', 5), '--borda': m('#000', 12), '--linha': m('#000', 20),
        '--menu-bg': m('#000', 3), '--txt': '#1a1a1f', '--mudo': '#5d5d68', '--apagado': '#8b8b96', '--cruz': '#9a9aa4', '--forte': '#000', '--mira-c': '#16161a',
        '--verde': '#13a03f', '--laranja': '#c96d00', '--ouro': '#a87900' }
      : { '--bg': base, '--sup': m('#fff', 3), '--card': m('#fff', 6), '--card2': m('#fff', 9.5), '--borda': m('#fff', 13), '--linha': m('#fff', 18),
        '--menu-bg': m('#fff', 1.2), '--txt': '#dcdcdc', '--mudo': '#8c8c92', '--apagado': '#5a5a62', '--cruz': '#6e6e75', '--forte': '#fff', '--mira-c': '#fff',
        '--verde': '#22dd55', '--laranja': '#ff9f1a', '--ouro': '#ffcc33' };
    const mudouModo = r.dataset.tema !== modo;
    for (const [k, val] of Object.entries(v)) r.style.setProperty(k, val);
    r.dataset.tema = modo;
    if (mudouModo && R.dados) R.aplicarTema(R.dados.cfg.tema_cor);          // o tom claro do destaque depende do tema
    const bt = R.$('#tema-bt');
    if (bt) { bt.classList.toggle('dia', modo === 'dia'); bt.title = modo === 'dia' ? 'Mudar para o tema escuro (noite)' : 'Mudar para o tema claro (dia)'; }
    pintarFundos(cfg);
  };

  /** Troca noite <-> dia com a "mare": agua com ondinhas sobe na cor do tema novo, troca por baixo e some. */
  R.trocandoModo = false;
  R.trocarModo = async (para) => {
    if (!R.dados || R.trocandoModo) return;
    const cfg = R.dados.cfg;
    const de = modoDe(cfg);
    para = para || (de === 'dia' ? 'noite' : 'dia');
    if (para === de) return;
    R.trocandoModo = true;
    const novo = { ...cfg, tema_modo: para };
    const cor = fundoDe(novo, para);
    const onda = (y, a) => `M0 ${y} C 100 ${y - a}, 200 ${y - a}, 300 ${y} S 500 ${y + a}, 600 ${y} S 800 ${y - a}, 900 ${y} S 1100 ${y + a}, 1200 ${y}`;
    const mare = document.createElement('div');
    mare.className = `mare para-${para}`;
    mare.style.setProperty('--mare', cor);
    mare.innerHTML = `<div class="mare-agua">
        <svg class="mare-onda o2" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="${onda(30, 18)} V60 H0Z"/></svg>
        <svg class="mare-onda o1" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="${onda(34, 14)} V60 H0Z"/><path class="crista" d="${onda(34, 14)}"/></svg>
      </div>`;
    document.body.appendChild(mare);
    const reduzido = matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      if (R.som) R.som('clique');
      const salvo = R.acao('setCfg', 'tema_modo', para);
      await new Promise((ok) => setTimeout(ok, reduzido ? 0 : 620));          // agua cobriu a tela
      R.aplicarModo(novo);
      try { R.dados.cfg = await salvo; } catch (e) { R.aplicarModo(cfg); R.erro(e); }   // nao salvou: volta
    } finally {
      mare.classList.add('sai');
      setTimeout(() => { if (mare.parentNode) mare.parentNode.removeChild(mare); R.trocandoModo = false; }, reduzido ? 0 : 520);
    }
  };

  // cor de destaque no app inteiro
  R.aplicarTema = (cor) => {
    cor = /^#[0-9a-f]{6}$/i.test(cor || '') ? cor : '#ff7a1a';
    const r = document.documentElement.style;
    const [x, y, z] = [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16));
    const dia = document.documentElement.dataset.tema === 'dia';      // no claro o "tom claro" escurece (senao some no branco)
    const claro = '#' + [x, y, z].map((v) => Math.round(dia ? v * 0.82 : v + (255 - v) * 0.25).toString(16).padStart(2, '0')).join('');
    r.setProperty('--acc', cor);
    r.setProperty('--acc-claro', claro);
    r.setProperty('--acc-fundo', `rgba(${x}, ${y}, ${z}, .12)`);
  };
})();

// ---------------- procurar voz na biblioteca do Fish (igual ao site: pesquisa, ouve a amostra e usa)
function procurarVoz(aoUsar) {
  const IDIOMAS = [['pt', 'Português'], ['', 'Todos'], ['en', 'English'], ['es', 'Español'], ['ja', '日本語']];
  let audio = null, pagina = 1, busca = '', idioma = 'pt', vez = 0;
  const num = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K` : String(n));
  const parar = () => { if (audio) { audio.pause(); audio = null; } R.$$('.vz-play.on').forEach((b) => { b.classList.remove('on'); b.textContent = '▶'; }); };
  const fecharModal = R.modal(`<h3>Procurar voz</h3><p class="mudo peq-txt">Abre com as vozes oficiais do Fish. Pesquise qualquer nome pra ver a biblioteca inteira; ▶ toca a amostra.</p>
    <div class="vz-barra"><input type="text" id="vz-q" placeholder="Pesquisar voz… (ex.: jarvis, narrador, locutora)">
      <select id="vz-lang">${IDIOMAS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></div>
    <div class="vz-lista" id="vz-lista"></div>
    <div class="bts"><button class="btn peq" id="vz-mais">Carregar mais</button><button class="btn" data-f>Fechar</button></div>`,
  (cx, fechar) => {
    cx.classList.add('larga');
    cx.querySelector('[data-f]').onclick = () => { parar(); fechar(); };
    const lista = cx.querySelector('#vz-lista');
    const carregar = async (mais = false) => {
      const eu = ++vez;
      pagina = mais ? pagina + 1 : 1;
      if (!mais) lista.innerHTML = '<p class="mudo carregando"><b>procurando vozes…</b></p>';
      try {
        const r = await R.acao('buscarVozes', busca, idioma, pagina);
        if (eu !== vez) return;
        if (!mais) lista.innerHTML = '';
        if (!r.itens.length && !mais) lista.innerHTML = '<p class="mudo">Nenhuma voz achada. Tente outra palavra ou "Todos" os idiomas.</p>';
        lista.insertAdjacentHTML('beforeend', r.itens.map((v) => `
          <div class="vz-item" data-id="${R.esc(v.id)}">
            <div class="vz-capa" style="${v.capa ? `background-image:url('${R.esc(v.capa)}')` : ''}"></div>
            <div class="vz-txt"><b>${R.esc(v.nome)}</b> <small>· ${R.esc(v.autor)}</small>
              <div class="vz-desc">${R.esc(v.descricao)}</div>
              <div class="vz-tags">${v.genero ? `<span>${v.genero === 'F' ? 'Feminino' : 'Masculino'}</span>` : ''}${v.tags.map((t) => `<span>${R.esc(t)}</span>`).join('')}</div>
              <div class="vz-num">▮ ${num(v.usos)} · ♡ ${num(v.curtidas)}</div></div>
            <div class="vz-bts">${v.amostra ? `<button class="btn peq vz-play" title="Ouvir amostra">▶</button>` : ''}<button class="btn peq primario vz-usar">Usar</button></div>
          </div>`).join(''));
        r.itens.forEach((v) => {
          const el = lista.querySelector(`.vz-item[data-id="${v.id}"]:not([data-ok])`);
          if (!el) return;
          el.dataset.ok = '1';
          const play = el.querySelector('.vz-play');
          if (play) play.onclick = () => {
            const tocando = play.classList.contains('on');
            parar();
            if (tocando) return;
            audio = new Audio(v.amostra); audio.volume = 0.9;
            audio.play().catch(() => R.aviso('Amostra', 'Não consegui tocar a amostra.', 'aviso'));
            audio.onended = parar;
            play.classList.add('on'); play.textContent = '■';
          };
          el.querySelector('.vz-usar').onclick = async () => {
            parar();
            try {
              const info = await R.acao('usarVoz', { id: v.id, nome: v.nome, genero: v.genero });
              fechar(); aoUsar && aoUsar(info);
              R.aviso('Voz trocada', `Agora a voz é “${v.nome}”.`, 'ok');
              R.acao('testarVoz');
            } catch (e) { R.erro(e); }
          };
        });
        cx.querySelector('#vz-mais').style.display = r.itens.length >= 20 ? '' : 'none';
      } catch (e) { if (eu === vez) lista.innerHTML = `<p class="mudo">${R.esc(e.message)}</p>`; }
    };
    let t = null;
    const q = cx.querySelector('#vz-q');
    q.oninput = () => { clearTimeout(t); t = setTimeout(() => { busca = q.value; carregar(); }, 350); };
    cx.querySelector('#vz-lang').onchange = (e) => { idioma = e.target.value; carregar(); };
    cx.querySelector('#vz-mais').onclick = () => carregar(true);
    q.focus();
    carregar();
  });
  return fecharModal;
}

// idioma do app -> processo principal (a IA da conversa responde nesse idioma)
(() => {
  if (!window.VX_I18N) return;
  const mandar = (l) => { R.acao('setCfg', 'idioma_ui', l).catch(() => {}); };
  mandar(VX_I18N.idioma);
  VX_I18N.aoMudar(mandar);
})();
