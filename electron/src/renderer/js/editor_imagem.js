// Editor de imagem do perfil (foto e capa): arrastar para enquadrar, zoom (barra ou rodinha), girar 90°, Redefinir.
// A foto e recortada num circulo (sai quadrada, 512x512); a capa numa faixa 5:1 (sai 1600x320). Sai PNG.
//   R.editarImagem(arquivo, { forma: 'circulo' | 'faixa', titulo }) -> { dados, tipo } ou null (cancelou)
'use strict';

(() => {
  const R = window.R;
  const FORMAS = {
    circulo: { palcoL: 440, palcoA: 300, mascL: 250, mascA: 250, saiL: 512, saiA: 512, bytes: 1024 * 1024 },
    faixa: { palcoL: 440, palcoA: 300, mascL: 400, mascA: 80, saiL: 1600, saiA: 320, bytes: 2 * 1024 * 1024 },
  };
  const ZOOM_MAX = 4;

  const abrirImagem = (arquivo) => new Promise((ok, falha) => {
    const url = URL.createObjectURL(arquivo);
    const i = new Image();
    i.onload = () => ok({ img: i, url });
    i.onerror = () => { URL.revokeObjectURL(url); falha(new Error('Não consegui abrir essa imagem. Formatos como HEIC (foto de iPhone) ou PSD precisam ser salvos antes como PNG ou JPG.')); };
    i.src = url;
  });

  R.editarImagem = async (arquivo, { forma = 'circulo', titulo = 'Editar imagem' } = {}) => {
    const F = FORMAS[forma] || FORMAS.circulo;
    const { img, url } = await abrirImagem(arquivo);
    // GIF animado: o editor mostra a animacao e, no Aplicar, recorta todos os quadros (a animacao continua)
    const ehGif = /gif/i.test(arquivo.type) || /\.gif$/i.test(arquivo.name || '');
    const gif = ehGif && R.gifAbrir ? await R.gifAbrir(arquivo) : null;
    const iw = img.naturalWidth || img.width || 1, ih = img.naturalHeight || img.height || 1;
    const st = { zoom: 1, ox: 0, oy: 0, rot: 0 };

    const fundo = document.createElement('div');
    fundo.className = 'ed-fundo';
    fundo.innerHTML = `
      <div class="ed-caixa cartao hud" role="dialog" aria-label="${R.esc(titulo)}"><i class="risco-acc"></i>
        <div class="ed-topo"><h3>${R.esc(titulo)}</h3><button class="ed-x" data-cancelar title="Fechar (Esc)">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
        <div class="ed-palco"><canvas></canvas>${gif ? `<span class="ed-gif">GIF · ${gif.n} quadros · a animação é mantida</span>` : ''}</div>
        <div class="ed-ctrl">
          <svg class="ed-ic peq" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="M7 17l4-5 3 3 2-2 2 4"/></svg>
          <input type="range" min="0" max="1000" value="0" aria-label="Zoom">
          <svg class="ed-ic" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="M5 19l5-6 4 4 2.5-2.5L19 18"/></svg>
          <button class="ed-girar" data-girar title="Girar 90°">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11a7 7 0 0 1 12-4.9L18 8"/><path d="M18 3v5h-5"/><rect x="9" y="13" width="9" height="8" rx="1"/></svg></button>
        </div>
        <div class="ed-pe"><button class="ed-redefinir" data-redefinir>Redefinir</button>
          <span></span><button class="btn" data-cancelar>Cancelar</button><button class="btn primario" data-aplicar>Aplicar</button></div>
      </div>`;
    document.body.appendChild(fundo);
    const cv = fundo.querySelector('canvas');
    const barra = fundo.querySelector('input[type=range]');
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    cv.width = F.palcoL * dpr; cv.height = F.palcoA * dpr;
    cv.style.width = `${F.palcoL}px`; cv.style.height = `${F.palcoA}px`;
    const g = cv.getContext('2d');
    const mx = (F.palcoL - F.mascL) / 2, my = (F.palcoA - F.mascA) / 2;

    // ---------------------------------------------------------------- geometria
    const deitada = () => st.rot % 180 !== 0;
    const ew = () => (deitada() ? ih : iw), eh = () => (deitada() ? iw : ih);
    const base = () => Math.max(F.mascL / ew(), F.mascA / eh());          // zoom 1 = cobre a mascara inteira
    const escala = () => base() * st.zoom;
    function prender() {                                                   // nunca deixa buraco dentro da mascara
      const lx = Math.max(0, (ew() * escala() - F.mascL) / 2), ly = Math.max(0, (eh() * escala() - F.mascA) / 2);
      st.ox = Math.max(-lx, Math.min(lx, st.ox));
      st.oy = Math.max(-ly, Math.min(ly, st.oy));
    }
    function desenharImagem(ctx, src = img) {
      ctx.save();
      ctx.translate(F.palcoL / 2 + st.ox, F.palcoA / 2 + st.oy);
      ctx.rotate((st.rot * Math.PI) / 180);
      const s = escala();
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, (-iw * s) / 2, (-ih * s) / 2, iw * s, ih * s);
      ctx.restore();
    }
    const caminhoMascara = (ctx) => {
      ctx.beginPath();
      if (forma === 'circulo') ctx.arc(F.palcoL / 2, F.palcoA / 2, F.mascL / 2, 0, Math.PI * 2);
      else ctx.rect(mx, my, F.mascL, F.mascA);
    };
    function pintar() {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, F.palcoL, F.palcoA);
      desenharImagem(g);
      g.save();                                                            // fora da mascara: escurece
      g.beginPath();
      g.rect(0, 0, F.palcoL, F.palcoA);
      if (forma === 'circulo') { g.moveTo(F.palcoL / 2 + F.mascL / 2, F.palcoA / 2); g.arc(F.palcoL / 2, F.palcoA / 2, F.mascL / 2, 0, Math.PI * 2, true); }
      else { g.moveTo(mx, my); g.lineTo(mx, my + F.mascA); g.lineTo(mx + F.mascL, my + F.mascA); g.lineTo(mx + F.mascL, my); g.closePath(); }
      g.fillStyle = 'rgba(10, 10, 12, .72)';
      g.fill('evenodd');
      g.restore();
      caminhoMascara(g);
      g.lineWidth = 3;
      g.strokeStyle = '#fff';
      g.stroke();
    }
    const zoomDaBarra = (v) => Math.pow(ZOOM_MAX, v / 1000);
    const barraDoZoom = (z) => Math.round((Math.log(z) / Math.log(ZOOM_MAX)) * 1000);
    function mudarZoom(z, px = F.palcoL / 2, py = F.palcoA / 2) {          // zoom mirando no ponto (px, py)
      z = Math.max(1, Math.min(ZOOM_MAX, z));
      const k = z / st.zoom;
      const cx = F.palcoL / 2 + st.ox, cy = F.palcoA / 2 + st.oy;
      st.ox = px + (cx - px) * k - F.palcoL / 2;
      st.oy = py + (cy - py) * k - F.palcoA / 2;
      st.zoom = z;
      prender();
      barra.value = String(barraDoZoom(z));
      pintar();
    }

    // ---------------------------------------------------------------- controles
    barra.addEventListener('input', () => mudarZoom(zoomDaBarra(Number(barra.value))));
    cv.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const r = cv.getBoundingClientRect();
      mudarZoom(st.zoom * Math.exp(-ev.deltaY * 0.0015), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
    cv.addEventListener('pointerdown', (ev) => {
      cv.setPointerCapture(ev.pointerId);
      cv.classList.add('arrastando');
      let ux = ev.clientX, uy = ev.clientY;
      const mover = (e) => { st.ox += e.clientX - ux; st.oy += e.clientY - uy; ux = e.clientX; uy = e.clientY; prender(); pintar(); };
      const soltar = () => { cv.classList.remove('arrastando'); cv.removeEventListener('pointermove', mover); cv.removeEventListener('pointerup', soltar); cv.removeEventListener('pointercancel', soltar); };
      cv.addEventListener('pointermove', mover);
      cv.addEventListener('pointerup', soltar);
      cv.addEventListener('pointercancel', soltar);
    });
    fundo.querySelector('[data-girar]').onclick = () => { st.rot = (st.rot + 90) % 360; [st.ox, st.oy] = [-st.oy, st.ox]; prender(); pintar(); };
    fundo.querySelector('[data-redefinir]').onclick = () => { Object.assign(st, { zoom: 1, ox: 0, oy: 0, rot: 0 }); barra.value = '0'; pintar(); };
    pintar();
    // GIF: repinta para a previa andar (o <img> do GIF anima sozinho; o canvas copia o quadro atual)
    let anima = 0;
    if (gif) { const passo = () => { pintar(); anima = requestAnimationFrame(passo); }; anima = requestAnimationFrame(passo); }

    // ---------------------------------------------------------------- resultado
    async function exportarGif(botao) {
      // tenta no tamanho cheio; se passar do limite, diminui e depois pula quadros, ate caber
      // (tamanho, de quantos em quantos quadros): antes de ficar pequeno demais, pula quadros (a animacao fica mais seca)
      const tentativas = [[1, 1], [0.8, 1], [0.64, 1], [0.5, 1], [0.64, 2], [0.5, 2], [0.4, 1], [0.4, 2], [0.3, 2], [0.3, 3], [0.22, 3]];
      for (const [f, pular] of tentativas) {
        const k = (F.saiL / F.mascL) * f;
        const sw = Math.max(16, Math.round(F.mascL * k)), sh = Math.max(16, Math.round(F.mascA * k));
        const out = document.createElement('canvas');
        out.width = sw; out.height = sh;
        const o = out.getContext('2d', { willReadFrequently: true });
        const quadros = [];
        let atraso = 0;
        for (let i = 0; i < gif.n; i++) {
          const q = await gif.quadro(i);
          atraso += q.atrasoCs;
          if (i % pular === pular - 1 || i === gif.n - 1) {
            o.setTransform(1, 0, 0, 1, 0, 0);
            o.clearRect(0, 0, sw, sh);
            o.setTransform(k, 0, 0, k, -mx * k, -my * k);
            desenharImagem(o, q.img);
            quadros.push({ dados: o.getImageData(0, 0, sw, sh), atrasoCs: Math.min(65535, atraso) });
            atraso = 0;
          }
          q.img.close();
          if (botao && i % 8 === 0) { botao.textContent = `GIF ${Math.round((i / gif.n) * 100)}%`; await new Promise((ok) => setTimeout(ok, 0)); }
        }
        const dados = R.gifGravar(sw, sh, quadros);
        if (dados.length <= F.bytes) return { dados, tipo: 'image/gif' };
      }
      throw new Error('GIF pesado demais mesmo depois de diminuir. Tente um GIF mais curto.');
    }
    async function exportar() {
      // a mascara vira a imagem de saida; se o PNG passar do limite, diminui ate caber
      let k = F.saiL / F.mascL;
      for (let t = 0; t < 8; t++) {
        const sw = Math.max(1, Math.round(F.mascL * k)), sh = Math.max(1, Math.round(F.mascA * k));
        const out = document.createElement('canvas');
        out.width = sw; out.height = sh;
        const o = out.getContext('2d');
        o.setTransform(k, 0, 0, k, -mx * k, -my * k);
        desenharImagem(o);
        const blob = await new Promise((ok) => out.toBlob(ok, 'image/png'));
        if (blob && blob.size <= F.bytes) return { dados: new Uint8Array(await blob.arrayBuffer()), tipo: 'image/png' };
        k *= 0.8;
      }
      throw new Error('Imagem pesada demais mesmo depois de diminuir. Tente outra.');
    }
    return new Promise((ok, falha) => {
      const fim = (v, erro) => {
        cancelAnimationFrame(anima);
        if (gif) gif.fechar();
        document.removeEventListener('keydown', tecla, true);
        fundo.classList.add('saindo');
        setTimeout(() => fundo.remove(), 160);
        URL.revokeObjectURL(url);
        if (erro) falha(erro); else ok(v);
      };
      const tecla = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); fim(null); }
        else if (e.key === 'Enter') { e.preventDefault(); fundo.querySelector('[data-aplicar]').click(); }
      };
      document.addEventListener('keydown', tecla, true);
      fundo.querySelectorAll('[data-cancelar]').forEach((b) => { b.onclick = () => fim(null); });
      fundo.addEventListener('pointerdown', (e) => { if (e.target === fundo) fim(null); });
      fundo.querySelector('[data-aplicar]').onclick = async (e) => {
        e.currentTarget.disabled = true;
        const bt = e.currentTarget;
        try { fim(await (gif ? exportarGif(bt) : exportar())); } catch (er) { fim(null, er); }
      };
    });
  };
})();
