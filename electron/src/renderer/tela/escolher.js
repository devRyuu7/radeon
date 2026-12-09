// Painel "qual tela mostrar?": quem transmite clica na miniatura do monitor que a pessoa pode ver (ou Todas / Recusar).
'use strict';

(() => {
  const T = window.radeonTela;
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const fotoOk = (u) => /^data:image\/(png|jpeg);base64,[a-z0-9+/=]+$/i.test(String(u || ''));
  let foi = false;
  const escolher = (monitor) => { if (foi) return; foi = true; T.evento('escolha', { monitor }); };

  $('#esc-recusar').onclick = () => { if (!foi) { foi = true; T.evento('recusar'); } };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#esc-recusar').click(); });

  (async () => {
    const info = await T.info();
    const tit = $('#esc-tit');
    tit.textContent = '';
    tit.append(el('em', '', `@${info.de}`), ' quer ver sua tela');
    document.title = `@${info.de} quer ver sua tela — RADEON`;
    $('#esc-tempo').style.animationDuration = `${info.seg || 30}s`;
    const lista = $('#esc-lista');
    const ms = Array.isArray(info.monitores) ? info.monitores : [];
    ms.forEach((m, i) => {
      const b = el('button', 'esc-op');
      b.type = 'button';
      const f = el('div', 'esc-foto', fotoOk(m.foto) ? '' : String(i + 1));
      if (fotoOk(m.foto)) f.style.backgroundImage = `url("${m.foto}")`;
      b.append(f, el('b', '', `Tela ${i + 1}`), el('small', '', `${m.largura}×${m.altura} · só esta tela (tecla ${i + 1})`));
      b.onclick = () => escolher(m.id);
      lista.append(b);
    });
    const todas = el('button', 'esc-op todas');
    todas.type = 'button';
    const ft = el('div', 'esc-foto');
    ms.forEach((m) => { const sp = el('span'); if (fotoOk(m.foto)) sp.style.backgroundImage = `url("${m.foto}")`; ft.append(sp); });
    todas.append(ft, el('b', '', 'Todas as telas'), el('small', '', `as ${ms.length} lado a lado (tecla 0)`));
    todas.onclick = () => escolher('todas');
    lista.append(todas);
    document.addEventListener('keydown', (e) => {
      if (e.key === '0') escolher('todas');
      else if (/^[1-9]$/.test(e.key) && ms[Number(e.key) - 1]) escolher(ms[Number(e.key) - 1].id);
    });
  })();
})();
