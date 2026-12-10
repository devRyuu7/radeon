// Primeira vez: confere se o plugin RADEON esta no Blender. Se nao estiver, mostra o aviso,
// instala as dependencias com uma barra de progresso e reinicia o app sozinho.
'use strict';

(() => {
  let aberto = null;

  function montar(s) {
    if (aberto) aberto.remove();
    const el = document.createElement('div');
    el.className = 'setup';
    el.innerHTML = `<div class="setup-caixa cartao hud"><i class="risco-acc"></i>
      <div class="setup-ic">${R.emblema ? R.emblema(8, 64, null) : ''}</div>
      <h3 id="st-tit"></h3>
      <p class="mudo" id="st-txt"></p>
      <div class="setup-vs" id="st-vs"></div>
      <div class="setup-barra escondido" id="st-barra"><i id="st-fill"></i></div>
      <div class="setup-prog escondido" id="st-prog"><span id="st-passo"></span><b id="st-pct">0%</b></div>
      <div class="bts" id="st-bts"></div></div>`;
    document.body.appendChild(el);
    aberto = el;
    pintar(s);
  }

  function pintar(s) {
    const $ = (id) => aberto.querySelector(id);
    const bts = $('#st-bts');
    if (!s.versoes.length) {
      $('#st-tit').textContent = 'Não achei o Blender';
      $('#st-txt').textContent = 'O Vertex precisa instalar o plugin dele no Blender. Instale o Blender (ou abra ele uma vez, pra ele criar as pastas) e clique em tentar de novo.';
      $('#st-vs').innerHTML = '';
      bts.innerHTML = '<button class="btn" data-n>Agora não</button><button class="btn primario" data-t>Tentar de novo</button>';
      bts.querySelector('[data-n]').onclick = fechar;
      bts.querySelector('[data-t]').onclick = async () => {
        const novo = await R.acao('setupConferir');
        if (novo.ok) fechar(); else pintar(novo);
      };
      return;
    }
    $('#st-tit').textContent = 'Instalar as dependências';
    $('#st-txt').textContent = 'Pra funcionar, o Vertex precisa do plugin dele no Blender: ele avisa quando o render termina, quando você exporta e mostra o projeto no Discord. Leva poucos segundos e depois o app reinicia sozinho.';
    $('#st-vs').innerHTML = s.versoes.map((v) => `<span class="${s.faltam.includes(v) ? '' : 'ok'}">Blender ${R.esc(v)}${s.faltam.includes(v) ? '' : ' ✔'}</span>`).join('');
    bts.innerHTML = '<button class="btn" data-n>Agora não</button><button class="btn primario" data-i>Instalar agora</button>';
    bts.querySelector('[data-n]').onclick = () => { clearInterval(conta); fechar(); };
    const bt = bts.querySelector('[data-i]');
    let falta = 5;
    const conta = setInterval(() => {                       // comeca sozinho
      falta -= 1;
      bt.textContent = `Instalar agora (${falta})`;
      if (falta <= 0) { clearInterval(conta); instalar(); }
    }, 1000);
    bt.onclick = () => { clearInterval(conta); instalar(); };
  }

  async function instalar() {
    const $ = (id) => aberto.querySelector(id);
    $('#st-bts').innerHTML = '';
    $('#st-barra').classList.remove('escondido');
    $('#st-prog').classList.remove('escondido');
    $('#st-tit').textContent = 'Instalando…';
    try {
      const r = await R.acao('setupInstalar');
      $('#st-tit').textContent = 'Pronto!';
      $('#st-vs').innerHTML = r.versoes.map((v) => `<span class="ok">Blender ${R.esc(v)} ✔</span>`).join('');
      $('#st-txt').textContent = r.blenderAberto
        ? 'Plugin instalado. O Vertex vai reiniciar agora. Feche e abra o Blender pra ele carregar o plugin.'
        : 'Plugin instalado. O Vertex vai reiniciar agora.';
    } catch (e) {
      $('#st-tit').textContent = 'Deu erro';
      $('#st-txt').textContent = e.message;
      $('#st-bts').innerHTML = '<button class="btn" data-n>Fechar</button><button class="btn primario" data-t>Tentar de novo</button>';
      $('#st-bts').querySelector('[data-n]').onclick = fechar;
      $('#st-bts').querySelector('[data-t]').onclick = instalar;
    }
  }

  function progresso(p) {
    if (!aberto) return;
    const pct = Math.max(0, Math.min(100, Math.round(p.p)));
    aberto.querySelector('#st-fill').style.width = `${pct}%`;
    aberto.querySelector('#st-pct').textContent = `${pct}%`;
    aberto.querySelector('#st-passo').textContent = p.txt || '';
  }

  function fechar() {
    if (!aberto) return;
    const el = aberto; aberto = null;
    el.classList.add('sai');
    setTimeout(() => el.remove(), 300);
  }

  // ---------------- atualizacao ao abrir: mesma tela, com a barra de download, e reabre sozinho
  function abrirAtt(a) {
    if (aberto) aberto.remove();
    const el = document.createElement('div');
    el.className = 'setup';
    el.innerHTML = `<div class="setup-caixa cartao hud"><i class="risco-acc"></i>
      <div class="setup-ic">${R.emblema ? R.emblema(8, 64, null) : ''}</div>
      <h3>Atualizando o Vertex</h3>
      <p class="mudo">Saiu uma versão nova. Ela já está sendo baixada e o app reabre sozinho em seguida. Seus dados continuam iguais.</p>
      <div class="setup-vs">${a.de ? `<span>${R.esc(a.de)}</span><span class="seta">→</span>` : ''}<span class="ok">${R.esc(a.para || 'nova')}</span></div>
      <div class="setup-barra"><i id="st-fill"></i></div>
      <div class="setup-prog"><span id="st-passo">Preparando…</span><b id="st-pct">0%</b></div>
      <div class="bts" id="st-bts"></div></div>`;
    document.body.appendChild(el);
    aberto = el;
  }
  function progAtt(p) {
    if (!aberto) return;
    progresso(p);
    if (p.erro) {
      aberto.querySelector('#st-passo').classList.add('erro');
      const bts = aberto.querySelector('#st-bts');
      bts.innerHTML = '<button class="btn">Continuar sem atualizar</button>';
      bts.firstChild.onclick = fechar;
    }
  }
  window.radeon.on('att', abrirAtt);
  window.radeon.on('attProg', progAtt);
  R.abrirAtt = abrirAtt; R.progAtt = progAtt;

  R.abrirSetup = montar;
  window.radeon.on('setup', montar);
  window.radeon.on('setupProg', progresso);
})();
