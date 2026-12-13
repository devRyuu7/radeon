// Aba ADMIN: so aparece pra conta do dono do RADEON.
'use strict';

(() => {
  const pg = R.$('#pg-admin');
  pg.innerHTML = `
    <div class="cab entra"><h1><small>04 · Admin</small>Painel</h1></div>
    <div class="cartao entra">
      <div class="kick">Reinício geral</div>
      <p class="mudo peq-txt">Reinicia o Vertex de todo mundo que estiver com o app aberto (em até 1 min). Útil logo depois de uma atualização.</p>
      <div class="aj-bts"><button class="btn peq" id="ad-forcar-reinicio">🔁 Forçar reinício de todo mundo</button></div>
      <div class="aj-status" id="ad-forcar-st"></div>
    </div>
    <div class="cartao entra mt">
      <div class="kick">Trocar senha de alguém</div>
      <p class="mudo peq-txt">Define uma senha nova pra qualquer conta (ex.: alguém perdeu o acesso). A pessoa é deslogada de todos os dispositivos.</p>
      <div class="campo"><label>Usuário</label><input type="text" id="ad-ts-usuario" placeholder="usuario" spellcheck="false" autocomplete="off"></div>
      <div class="campo mt"><label>Senha nova</label><input type="password" id="ad-ts-senha" placeholder="mínimo 6 caracteres" spellcheck="false" autocomplete="off"></div>
      <div class="aj-bts mt"><button class="btn peq primario" id="ad-ts-ok">Trocar senha</button></div>
      <div class="aj-status" id="ad-ts-st"></div>
    </div>
    <div class="cartao entra mt">
      <div class="kick">🛡️ Logs de acesso</div>
      <p class="mudo peq-txt">Quem entrou, quando, de qual IP, se foi pelo app ou pelo navegador e de qual PC. Digite um usuário (ou um IP) ou deixe vazio pra ver os últimos de todo mundo. Guarda 90 dias.</p>
      <div class="campo"><div class="ad-linha"><input type="text" id="ad-log-u" placeholder="usuario ou IP (vazio = todos)" spellcheck="false" autocomplete="off"><button class="btn peq" id="ad-log-eu" title="A minha conta">eu</button><button class="btn peq primario" id="ad-log-ok">Ver logs</button></div></div>
      <div class="aj-status" id="ad-log-st" style="white-space:pre-line"></div>
      <div id="ad-log-lista" class="ad-log-lista"></div>
    </div>
    <div class="cartao entra mt">
      <div class="kick">📩 Avisos no seu privado do Discord</div>
      <p class="mudo peq-txt">O bot te manda no privado quando alguém entra na sua conta, erra a sua senha ou um banido tenta voltar. Vazio = usa o Discord que já está ligado à sua conta.</p>
      <div class="campo"><label>Seu ID do Discord</label><input type="text" id="ad-al-id" placeholder="botão direito no seu nome → Copiar ID" spellcheck="false" autocomplete="off"></div>
      <div class="campo mt"><label>Canal reserva <span class="mudo">(se o privado não der, vai pra cá)</span></label><input type="text" id="ad-al-canal" placeholder="id de um canal só seu" spellcheck="false" autocomplete="off"></div>
      <div class="campo mt"><label>Avisar também todo login de qualquer pessoa</label>
        <div class="segm ad-segm" id="ad-al-todos"><button data-v="0" class="on">Só os importantes</button><button data-v="1">Todos os logins</button></div></div>
      <div class="aj-bts mt"><button class="btn peq primario" id="ad-al-liga">Ligar avisos</button><button class="btn peq" id="ad-al-teste">Mandar teste</button><button class="btn peq" id="ad-al-desliga">Desligar</button></div>
      <div class="aj-status" id="ad-al-st"></div>
    </div>
    <div class="ad-grade mt">
      <div class="cartao entra ad-cartao ad-vermelho">
        <div class="ad-tag">BAN</div>
        <div class="kick">Banir alguém</div>
        <p class="mudo peq-txt">Tira a pessoa de todos os dispositivos, some do ranking e ela não entra até o fim do prazo. <b>Pra sempre</b> também bane os computadores dela: nenhuma conta entra mais por eles.</p>
        <div class="campo"><label>Usuário</label><input type="text" id="ad-ban-u" placeholder="usuario" spellcheck="false" autocomplete="off"></div>
        <div class="campo mt"><label>Por quanto tempo</label>
          <div class="segm ad-segm" id="ad-ban-h"><button data-v="1">1h</button><button data-v="24" class="on">24h</button><button data-v="168">7 dias</button><button data-v="720">30 dias</button><button data-v="0">Pra sempre</button></div></div>
        <div class="campo mt"><label>Motivo</label><input type="text" id="ad-ban-m" maxlength="200" placeholder="ex.: autoclicker no foco" spellcheck="false"></div>
        <div class="aj-bts mt"><button class="btn peq ad-perigo" id="ad-ban-ok">Banir</button><button class="btn peq" id="ad-ban-tira">Desbanir</button></div>
        <div class="aj-status" id="ad-ban-st"></div>
      </div>
      <div class="cartao entra ad-cartao ad-vermelho">
        <div class="ad-tag">⛔</div>
        <div class="kick">Banidos</div>
        <p class="mudo peq-txt">Quem está banido agora. Desbanir devolve a conta, o ranking e os computadores.</p>
        <div id="ad-banidos" class="ad-lista"><p class="mudo peq-txt">Carregando…</p></div>
        <div class="aj-bts mt"><button class="btn peq" id="ad-banidos-at">Atualizar</button></div>
      </div>
      <div class="cartao entra ad-cartao">
        <div class="ad-tag">DC</div>
        <div class="kick">Verificação pelo Discord</div>
        <p class="mudo peq-txt">O bot posta um botão no canal. A pessoa clica, recebe um código que só ela vê e digita no app. Assim você sabe quem é quem.</p>
        <div class="campo"><label>Id do canal de verificação</label><input type="text" id="ad-vf-canal" value="1581767391338176635" placeholder="botão direito no canal → Copiar ID" spellcheck="false" autocomplete="off"></div>
        <div class="campo mt"><label>Convite do servidor</label><input type="text" id="ad-vf-conv" placeholder="https://discord.gg/..." spellcheck="false" autocomplete="off"></div>
        <div class="aj-bts mt"><button class="btn peq primario" id="ad-vf-postar">Postar/atualizar o botão</button></div>
        <div class="campo mt"><label>Exigir verificação pra usar o app</label>
          <div class="aj-bts"><button class="btn peq ad-perigo" id="ad-vf-liga">Exigir</button><button class="btn peq" id="ad-vf-desliga">Não exigir</button></div></div>
        <div class="aj-status" id="ad-vf-st"></div>
      </div>
      <div class="cartao entra ad-cartao">
        <div class="ad-tag">?</div>
        <div class="kick">Quem é quem</div>
        <p class="mudo peq-txt">Mostra o Discord ligado à conta (pelo código do bot) e o Discord que o app viu aberto no PC.</p>
        <div class="campo"><label>Usuário</label><input type="text" id="ad-quem-u" placeholder="usuario" spellcheck="false" autocomplete="off"></div>
        <div class="aj-bts mt"><button class="btn peq primario" id="ad-quem-ok">Ver</button><button class="btn peq" id="ad-quem-tira">Desligar o Discord</button></div>
        <div class="aj-status" id="ad-quem-st" style="white-space:pre-line"></div>
      </div>
      <div class="cartao entra ad-cartao">
        <div class="ad-tag">@</div>
        <div class="kick">Trocar o nome de usuário</div>
        <p class="mudo peq-txt">Muda o @ de alguém (nome ofensivo, pedido da pessoa…). Ela passa a entrar com o nome novo.</p>
        <div class="campo"><label>Usuário atual</label><input type="text" id="ad-nome-u" placeholder="usuario" spellcheck="false" autocomplete="off"></div>
        <div class="campo mt"><label>Nome novo</label><input type="text" id="ad-nome-n" placeholder="novo_nome" maxlength="21" spellcheck="false" autocomplete="off"></div>
        <div class="aj-bts mt"><button class="btn peq primario" id="ad-nome-ok">Trocar nome</button></div>
        <div class="aj-status" id="ad-nome-st"></div>
      </div>
      <div class="cartao entra ad-cartao">
        <div class="ad-tag">ZZ</div>
        <div class="kick">Tempo de ócio</div>
        <p class="mudo peq-txt">Quanto tempo parado até o foco pausar. Padrão do sistema: 50 s. Vale no app da pessoa em até 10 min (ou ao abrir).</p>
        <div class="campo"><label>Usuário</label><div class="ad-linha"><input type="text" id="ad-ocio-u" placeholder="usuario" spellcheck="false" autocomplete="off"><button class="btn peq" id="ad-ocio-eu" title="Colocar o meu usuário">eu</button></div></div>
        <div class="campo mt"><label>Segundos <span class="mudo">(vazio = padrão)</span></label>
          <div class="ad-linha"><input type="number" id="ad-ocio-s" min="15" max="3600" placeholder="50">
            <div class="segm ad-segm" id="ad-ocio-atalho"><button data-v="30">30s</button><button data-v="120">2min</button><button data-v="300">5min</button></div></div></div>
        <div class="aj-bts mt"><button class="btn peq primario" id="ad-ocio-ok">Salvar</button></div>
        <div class="aj-status" id="ad-ocio-st"></div>
        <div class="campo mt"><label>Ócio do dono <span class="mudo">(só a sua conta)</span></label>
          <div class="aj-bts"><button class="btn peq ad-perigo" id="ad-ocio-tira">Tirar o ócio</button><button class="btn peq" id="ad-ocio-poe">Colocar de volta</button></div></div>
        <div class="aj-status" id="ad-ocio-dono-st"></div>
      </div>
      <div class="cartao entra ad-cartao ad-fita">
        <div class="ad-tag">!!</div>
        <div class="kick">Fechar a Comunidade</div>
        <p class="mudo peq-txt">Ninguém manda mensagem enquanto estiver fechada (só você). Todo mundo vê o aviso com o motivo e quando volta.</p>
        <div class="campo"><label>Motivo</label><input type="text" id="ad-com-m" maxlength="240" placeholder="ex.: manutenção, evento, limpeza de spam" spellcheck="false"></div>
        <div class="campo mt"><label>Por quanto tempo</label>
          <div class="segm ad-segm" id="ad-com-h"><button data-v="1" class="on">1h</button><button data-v="6">6h</button><button data-v="24">24h</button><button data-v="0">Até eu reabrir</button></div></div>
        <div class="aj-bts mt"><button class="btn peq ad-perigo" id="ad-com-fecha">Fechar agora</button><button class="btn peq" id="ad-com-abre">Reabrir</button></div>
        <div class="aj-status" id="ad-com-st"></div>
      </div>
    </div>`;

  R.$('#ad-forcar-reinicio').onclick = async () => {
    if (!(await R.confirmar('Forçar reinício', 'Todo mundo que estiver com o Vertex aberto vai reiniciar em até 1 minuto. Continuar?', 'Reiniciar todos'))) return;
    const bt = R.$('#ad-forcar-reinicio');
    bt.disabled = true;
    try {
      await R.acao('forcarReinicioTodos');
      R.$('#ad-forcar-st').textContent = 'Pedido enviado. Todo mundo reinicia em instantes.';
      R.$('#ad-forcar-st').className = 'aj-status verde';
      R.aviso('Admin', 'Pedido enviado. Todo mundo reinicia em instantes.', 'ok');
    } catch (e) { R.erro(e); } finally { bt.disabled = false; }
  };

  R.$('#ad-ts-ok').onclick = async () => {
    const usuario = R.$('#ad-ts-usuario').value.trim();
    const senha = R.$('#ad-ts-senha').value;
    const st = R.$('#ad-ts-st');
    if (!usuario) { st.textContent = 'Digita o usuário.'; st.className = 'aj-status laranja'; return; }
    if (senha.length < 6) { st.textContent = 'A senha precisa ter pelo menos 6 caracteres.'; st.className = 'aj-status laranja'; return; }
    if (!(await R.confirmar('Trocar senha', `Trocar a senha de @${usuario} agora? A pessoa sai de todos os dispositivos.`, 'Trocar senha'))) return;
    const bt = R.$('#ad-ts-ok');
    bt.disabled = true;
    try {
      const r = await R.acao('trocarSenhaAdmin', usuario, senha);
      st.textContent = `Senha de @${r.usuario} trocada.`;
      st.className = 'aj-status verde';
      R.$('#ad-ts-usuario').value = '';
      R.$('#ad-ts-senha').value = '';
    } catch (e) { st.textContent = e.message; st.className = 'aj-status laranja'; } finally { bt.disabled = false; }
  };

  // ---- ban, nome, ocio e comunidade fechada
  const status = (id, txt, cor) => { const el = R.$(id); el.textContent = txt; el.className = `aj-status ${cor}`; };
  const segmV = (id) => (R.$(`${id} button.on`) || {}).dataset?.v;
  R.$$('.ad-segm').forEach((s) => R.$$('button', s).forEach((b) => {
    b.onclick = () => { R.som('clique'); R.$$('button', s).forEach((x) => x.classList.toggle('on', x === b));
      if (s.id === 'ad-ocio-atalho') R.$('#ad-ocio-s').value = b.dataset.v; };
  }));
  const usuarioDe = (id) => R.$(id).value.trim().replace(/^@/, '');
  async function rodar(bt, fn) { bt.disabled = true; try { await fn(); } finally { bt.disabled = false; } }

  R.$('#ad-ban-ok').onclick = () => rodar(R.$('#ad-ban-ok'), async () => {
    const u = usuarioDe('#ad-ban-u'), h = Number(segmV('#ad-ban-h') || 24), m = R.$('#ad-ban-m').value.trim();
    if (!u) return status('#ad-ban-st', 'Digita o usuário.', 'laranja');
    const quanto = h === 0 ? 'pra sempre' : h >= 24 ? `${h / 24} dia(s)` : `${h}h`;
    if (!(await R.confirmar('Banir', `Banir @${u} ${quanto}? A pessoa sai de todos os dispositivos agora.`, 'Banir'))) return;
    try {
      const r = await R.acao('adminBanir', u, h, m);
      status('#ad-ban-st', `@${r.usuario} banido ${quanto}.${r.pcs ? ` ${r.pcs} computador(es) banido(s) junto.` : ''}`, 'verde');
      carregarBanidos();
    }
    catch (e) { status('#ad-ban-st', e.message, 'laranja'); }
  });
  R.$('#ad-ban-tira').onclick = () => rodar(R.$('#ad-ban-tira'), async () => {
    const u = usuarioDe('#ad-ban-u');
    if (!u) return status('#ad-ban-st', 'Digita o usuário.', 'laranja');
    try { const r = await R.acao('adminDesbanir', u); status('#ad-ban-st', `@${r.usuario} pode entrar de novo.`, 'verde'); carregarBanidos(); }
    catch (e) { status('#ad-ban-st', e.message, 'laranja'); }
  });
  R.$('#ad-nome-ok').onclick = () => rodar(R.$('#ad-nome-ok'), async () => {
    const u = usuarioDe('#ad-nome-u'), n = usuarioDe('#ad-nome-n');
    if (!u || !n) return status('#ad-nome-st', 'Preenche os dois nomes.', 'laranja');
    if (!(await R.confirmar('Trocar nome', `Trocar @${u} para @${n}?`, 'Trocar'))) return;
    try { const r = await R.acao('adminRenomear', u, n); status('#ad-nome-st', `@${r.antes} agora é @${r.usuario}.`, 'verde'); R.$('#ad-nome-u').value = ''; R.$('#ad-nome-n').value = ''; }
    catch (e) { status('#ad-nome-st', e.message, 'laranja'); }
  });
  R.$('#ad-ocio-eu').onclick = () => { R.$('#ad-ocio-u').value = (R.conta && R.conta.usuario) || ''; };
  R.$('#ad-ocio-ok').onclick = () => rodar(R.$('#ad-ocio-ok'), async () => {
    const u = usuarioDe('#ad-ocio-u'), s = R.$('#ad-ocio-s').value.trim();
    if (!u) return status('#ad-ocio-st', 'Digita o usuário.', 'laranja');
    try { const r = await R.acao('adminOcio', u, s || null); status('#ad-ocio-st', r.ocio_seg ? `Ócio de @${r.usuario}: ${r.ocio_seg}s.` : `@${r.usuario} voltou pro padrão.`, 'verde'); }
    catch (e) { status('#ad-ocio-st', e.message, 'laranja'); }
  });
  // ocio do dono: tirando, o foco nunca pausa por estar parado (o anti-autoclicker continua valendo)
  const ocioDono = (bt, valor, txt) => rodar(bt, async () => {
    const eu = (R.conta && R.conta.usuario) || '';
    if (!eu) return status('#ad-ocio-dono-st', 'Entra na conta do dono primeiro.', 'laranja');
    try { await R.acao('adminOcio', eu, valor); status('#ad-ocio-dono-st', txt, 'verde'); }
    catch (e) { status('#ad-ocio-dono-st', e.message, 'laranja'); }
  });
  R.$('#ad-ocio-tira').onclick = () => ocioDono(R.$('#ad-ocio-tira'), 'sem', 'Ócio tirado: o seu foco não pausa mais por ficar parado. Vale em até 10 min (ou ao abrir o app).');
  R.$('#ad-ocio-poe').onclick = () => ocioDono(R.$('#ad-ocio-poe'), null, 'Ócio de volta no padrão. Vale em até 10 min (ou ao abrir o app).');
  R.$('#ad-com-fecha').onclick = () => rodar(R.$('#ad-com-fecha'), async () => {
    const m = R.$('#ad-com-m').value.trim(), h = Number(segmV('#ad-com-h') || 0);
    if (!m) return status('#ad-com-st', 'Escreve o motivo: é o que a galera vai ver.', 'laranja');
    if (!(await R.confirmar('Fechar a Comunidade', `Fechar ${h ? `por ${h}h` : 'até você reabrir'}? Ninguém manda mensagem enquanto isso.`, 'Fechar'))) return;
    try { await R.acao('adminComunidade', true, m, h); status('#ad-com-st', 'Comunidade fechada. A galera já vê o aviso.', 'verde'); }
    catch (e) { status('#ad-com-st', e.message, 'laranja'); }
  });
  R.$('#ad-com-abre').onclick = () => rodar(R.$('#ad-com-abre'), async () => {
    try { await R.acao('adminComunidade', false); status('#ad-com-st', 'Comunidade aberta de novo.', 'verde'); }
    catch (e) { status('#ad-com-st', e.message, 'laranja'); }
  });

  // ---- lista de banidos (cada um com o seu Desbanir)
  async function carregarBanidos() {
    const caixa = R.$('#ad-banidos');
    try {
      const { itens } = await R.acao('adminBanidos');
      if (!itens.length) { caixa.innerHTML = '<p class="mudo peq-txt">Ninguém banido.</p>'; return; }
      caixa.innerHTML = itens.map((b) => `<div class="ad-ban-item"><div><b>@${R.esc(b.usuario)}</b>
        <span class="mudo">${b.pra_sempre ? 'pra sempre' : `até ${R.esc(new Date(b.ate * 1000).toLocaleString('pt-BR'))}`}</span>
        ${b.discord ? `<div class="mudo peq-txt">Discord: ${R.esc(b.discord)}</div>` : ''}
        ${b.motivo ? `<div class="mudo peq-txt">${R.esc(b.motivo)}</div>` : ''}</div>
        <button class="btn peq" data-desbanir="${R.esc(b.usuario)}">Desbanir</button></div>`).join('');
      R.$$('[data-desbanir]', caixa).forEach((bt) => {
        bt.onclick = () => rodar(bt, async () => {
          const u = bt.dataset.desbanir;
          if (!(await R.confirmar('Desbanir', `Desbanir @${u}? A conta, o ranking e os computadores dela voltam.`, 'Desbanir'))) return;
          try { await R.acao('adminDesbanir', u); R.aviso('Admin', `@${u} desbanido.`, 'ok'); carregarBanidos(); } catch (e) { R.erro(e); }
        });
      });
    } catch (e) { caixa.innerHTML = `<p class="mudo peq-txt">${R.esc(e.message)}</p>`; }
  }
  R.$('#ad-banidos-at').onclick = () => rodar(R.$('#ad-banidos-at'), carregarBanidos);

  // ---- verificacao pelo Discord
  const verif = (bt, o, ok) => rodar(bt, async () => {
    try {
      const r = await R.acao('adminVerificacao', o);
      if (r.convite) R.$('#ad-vf-conv').value = r.convite;
      if (r.canal) R.$('#ad-vf-canal').value = r.canal;
      status('#ad-vf-st', `${ok} Agora: ${r.exigir ? 'exigindo' : 'sem exigir'}.`, 'verde');
    } catch (e) { status('#ad-vf-st', e.message, 'laranja'); }
  });
  R.$('#ad-vf-postar').onclick = () => {
    const canal = R.$('#ad-vf-canal').value.trim(), convite = R.$('#ad-vf-conv').value.trim();
    if (!canal) return status('#ad-vf-st', 'Cola o id do canal.', 'laranja');
    verif(R.$('#ad-vf-postar'), { canal, convite }, 'Botão no canal.');
  };
  R.$('#ad-vf-liga').onclick = async () => {
    if (!(await R.confirmar('Exigir verificação', 'Quem ainda não verificou fica travado no app até digitar o código do bot. Continuar?', 'Exigir'))) return;
    verif(R.$('#ad-vf-liga'), { exigir: true, convite: R.$('#ad-vf-conv').value.trim() }, 'Verificação ligada.');
  };
  R.$('#ad-vf-desliga').onclick = () => verif(R.$('#ad-vf-desliga'), { exigir: false }, 'Verificação desligada.');

  // ---- quem e quem
  R.$('#ad-quem-ok').onclick = () => rodar(R.$('#ad-quem-ok'), async () => {
    const u = usuarioDe('#ad-quem-u');
    if (!u) return status('#ad-quem-st', 'Digita o usuário.', 'laranja');
    try {
      const r = await R.acao('adminQuem', u);
      const ln = [`@${r.usuario} · conta de ${String(r.criado || '').slice(0, 10)}`,
        r.discord ? `Discord verificado: ${r.discord.discord_nome} (id ${r.discord.discord_id})` : 'Discord verificado: nenhum',
        r.discord_visto ? `Discord aberto no PC: ${r.discord_visto.discord_nome} (id ${r.discord_visto.discord_id})` : 'Discord aberto no PC: nunca visto',
        r.ban ? 'BANIDO' : ''].filter(Boolean);
      status('#ad-quem-st', ln.join('\n'), 'verde');
    } catch (e) { status('#ad-quem-st', e.message, 'laranja'); }
  });
  R.$('#ad-quem-tira').onclick = () => rodar(R.$('#ad-quem-tira'), async () => {
    const u = usuarioDe('#ad-quem-u');
    if (!u) return status('#ad-quem-st', 'Digita o usuário.', 'laranja');
    if (!(await R.confirmar('Desligar o Discord', `Desligar o Discord de @${u}? Se a verificação estiver ligada, a pessoa vai ter que verificar de novo.`, 'Desligar'))) return;
    try { await R.acao('adminDesvincular', u); status('#ad-quem-st', `Discord de @${u} desligado.`, 'verde'); }
    catch (e) { status('#ad-quem-st', e.message, 'laranja'); }
  });

  // ---- logs de acesso
  const quando = (t) => new Date(t * 1000).toLocaleString('pt-BR');
  async function verLogs() {
    const alvo = R.$('#ad-log-u').value.trim().replace(/^@/, '');
    const ehIp = /^[\d.:a-fA-F]+$/.test(alvo) && /[.:]/.test(alvo);
    const lista = R.$('#ad-log-lista');
    try {
      const r = await R.acao('adminAcessos', ehIp ? '' : alvo, ehIp ? alvo : '');
      const s = r.resumo;
      status('#ad-log-st', s ? [`@${s.usuario}: ${s.ips.length} IP(s), ${s.pcs.length} PC(s).`,
        s.mesmo_pc.length ? `⚠️ Mesmo PC que: ${s.mesmo_pc.map((x) => '@' + x).join(', ')}` : 'Nenhuma outra conta no mesmo PC.',
        s.mesmo_ip.length ? `Mesmo IP que: ${s.mesmo_ip.map((x) => '@' + x).join(', ')}` : 'Nenhuma outra conta no mesmo IP.'].join('\n')
        : `${r.itens.length} registro(s).`, s && s.mesmo_pc.length ? 'laranja' : 'verde');
      lista.innerHTML = r.itens.length ? r.itens.map((i) => `<div class="ad-log-item t-${R.esc(i.tipo)}">
        <div><b>${R.esc(i.o_que)}</b> ${i.usuario ? `<span>@${R.esc(i.usuario)}</span>` : ''} <span class="mudo">${R.esc(quando(i.em))}</span></div>
        <div class="mudo peq-txt">IP <code>${R.esc(i.ip || '?')}</code> · ${R.esc(i.origem || '?')}${i.pc ? ` · PC <code>${R.esc(i.pc)}</code>` : ''}${i.detalhe ? ` · ${R.esc(i.detalhe)}` : ''}</div>
      </div>`).join('') : '<p class="mudo peq-txt">Nada registrado ainda.</p>';
    } catch (e) { status('#ad-log-st', e.message, 'laranja'); lista.innerHTML = ''; }
  }
  R.$('#ad-log-ok').onclick = () => rodar(R.$('#ad-log-ok'), verLogs);
  R.$('#ad-log-u').onkeydown = (e) => { if (e.key === 'Enter') R.$('#ad-log-ok').click(); };
  R.$('#ad-log-eu').onclick = () => { R.$('#ad-log-u').value = (R.conta && R.conta.usuario) || ''; R.$('#ad-log-ok').click(); };

  // ---- avisos no privado
  const alertas = (bt, o, ok) => rodar(bt, async () => {
    try {
      const r = await R.acao('adminAlertas', o);
      if (r.discord_id) R.$('#ad-al-id').value = r.discord_id;
      if (r.canal) R.$('#ad-al-canal').value = r.canal;
      const onde = r.teste_enviado === 'privado' ? ' Chegou no seu privado.' : r.teste_enviado === 'canal' ? ' O privado não deu: foi pro canal reserva.' : '';
      status('#ad-al-st', `${ok}${onde} Agora: ${r.ligado ? (r.todos ? 'ligado (todos os logins)' : 'ligado (só os importantes)') : 'desligado'}.`, 'verde');
    } catch (e) { status('#ad-al-st', e.message, 'laranja'); }
  });
  R.$('#ad-al-liga').onclick = () => alertas(R.$('#ad-al-liga'),
    { discord_id: R.$('#ad-al-id').value.trim(), canal: R.$('#ad-al-canal').value.trim(), ligado: true, todos: segmV('#ad-al-todos') === '1' }, 'Avisos ligados.');
  R.$('#ad-al-teste').onclick = () => alertas(R.$('#ad-al-teste'),
    { discord_id: R.$('#ad-al-id').value.trim(), canal: R.$('#ad-al-canal').value.trim(), teste: true }, 'Teste enviado.');
  R.$('#ad-al-desliga').onclick = () => alertas(R.$('#ad-al-desliga'), { ligado: false }, 'Avisos desligados.');

  R.paginas.admin = { abrir: () => { carregarBanidos(); } };
})();
