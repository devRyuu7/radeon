// Tela de verificacao pelo Discord: aparece quando o servidor diz que a conta ainda nao foi verificada
// (so quando o dono ligou a exigencia). A pessoa entra no servidor, clica no botao do bot e digita o codigo aqui.
'use strict';

(() => {
  let aberta = null;          // funcao que fecha a tela, enquanto ela esta aberta
  let pendente = null;        // {convite} enquanto falta verificar

  function abrir() {
    if (aberta || !pendente) return;
    const conv = /^https:\/\//.test(pendente.convite || '') ? pendente.convite : '';
    aberta = R.modal(`<h3>Verifique sua conta</h3>
      <p class="mudo">Pra usar o Vertex, ligue sua conta ao seu Discord. Leva 1 minuto:</p>
      <ol class="vf-passos">
        <li>Entre no servidor do Vertex no Discord${conv ? '' : ' (peça o convite ao dono)'}.</li>
        <li>No canal de <b>verificação</b>, clique em <b>Gerar meu código</b>.</li>
        <li>O bot te mostra um código (só você vê). Digite ele aqui embaixo.</li>
      </ol>
      ${conv ? '<div class="bts"><button class="btn" data-conv>Abrir o servidor no Discord</button></div>' : ''}
      <div class="campo mt"><input type="text" class="vf-codigo" data-cod maxlength="16" placeholder="VTX-XXXX-XXXX" spellcheck="false" autocomplete="off"></div>
      <div class="aj-status" data-st></div>
      <div class="bts"><button class="btn" data-sair>Sair da conta</button><button class="btn primario" data-ok>Verificar</button></div>`,
    (cx, fechar) => {
      const st = cx.querySelector('[data-st]'), cod = cx.querySelector('[data-cod]'), ok = cx.querySelector('[data-ok]');
      const conv2 = cx.querySelector('[data-conv]');
      if (conv2) conv2.onclick = () => R.acao('abrirLink', conv);
      cx.querySelector('[data-sair]').onclick = () => { fechar(); R.acao('sairConta').catch(R.erro); };
      const enviar = async () => {
        const c = cod.value.trim();
        if (!c) { st.textContent = 'Digite o código que o bot te mandou.'; st.className = 'aj-status laranja'; return; }
        ok.disabled = true;
        try {
          const r = await R.acao('verificarDiscord', c);
          pendente = null;
          fechar();
          R.aviso('Conta verificada', `Ligada ao Discord ${r.discord || ''}. Pode usar o Vertex à vontade.`, 'ok');
          if (R.carregarConta) R.carregarConta();
        } catch (e) { st.textContent = e.message; st.className = 'aj-status laranja'; } finally { ok.disabled = false; }
      };
      ok.onclick = enviar;
      cod.onkeydown = (e) => { if (e.key === 'Enter') enviar(); };
      setTimeout(() => cod.focus(), 50);
    });
    // fechou sem verificar (Esc/clique fora): volta daqui a pouco, o servidor nao deixa usar sem isso
    const m = R.$('#modal');
    const olhar = setInterval(() => {
      if (!m.classList.contains('escondido') && m.querySelector('.vf-codigo')) return;
      clearInterval(olhar); aberta = null;
      if (pendente) setTimeout(abrir, 45000);
    }, 1000);
  }

  window.radeon.on('conta', (c) => {
    pendente = c && c.logado && c.verificarDiscord ? c.verificarDiscord : null;
    if (pendente) abrir();
  });
})();
