// Aba ADMIN: so aparece pra conta do dono do RADEON.
'use strict';

(() => {
  const pg = R.$('#pg-admin');
  pg.innerHTML = `
    <div class="cab entra"><h1><small>04 · Admin</small>Painel</h1></div>
    <div class="cartao entra">
      <div class="kick">Reinício geral</div>
      <p class="mudo peq-txt">Reinicia o RADEON de todo mundo que estiver com o app aberto (em até 1 min). Útil logo depois de uma atualização.</p>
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
    </div>`;

  R.$('#ad-forcar-reinicio').onclick = async () => {
    if (!(await R.confirmar('Forçar reinício', 'Todo mundo que estiver com o RADEON aberto vai reiniciar em até 1 minuto. Continuar?', 'Reiniciar todos'))) return;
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

  R.paginas.admin = {};
})();
