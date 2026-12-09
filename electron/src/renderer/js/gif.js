// GIF animado: ler os quadros (ImageDecoder do Chromium) e gravar um GIF novo (paleta por quadro + LZW), sem bibliotecas.
// Usado pelo editor de imagem do perfil: recorta/diminui o GIF mantendo a animacao (o servidor aceita ate 1 MB a foto
// e 2 MB a capa; antes o GIF grande virava PNG parado).
'use strict';

(() => {
  const R = window.R;

  /** Abre o GIF. -> { largura, altura, n, quadro(i) -> {img: VideoFrame, atrasoCs}, fechar() } ou null se nao der. */
  R.gifAbrir = async (arquivo) => {
    if (typeof ImageDecoder === 'undefined') return null;
    try {
      const dec = new ImageDecoder({ data: await arquivo.arrayBuffer(), type: 'image/gif' });
      await dec.tracks.ready;
      await dec.completed;
      const n = dec.tracks.selectedTrack ? dec.tracks.selectedTrack.frameCount : 0;
      if (n < 2) { dec.close(); return null; }                     // GIF parado: trata como imagem comum
      const primeiro = (await dec.decode({ frameIndex: 0 })).image;
      const largura = primeiro.displayWidth, altura = primeiro.displayHeight;
      primeiro.close();
      return {
        largura, altura, n,
        async quadro(i) {
          const { image } = await dec.decode({ frameIndex: i });
          return { img: image, atrasoCs: Math.max(2, Math.round((image.duration || 100000) / 10000)) };
        },
        fechar() { try { dec.close(); } catch (_) { /* ok */ } },
      };
    } catch (_) { return null; }
  };

  // ---------------------------------------------------------------- paleta (median cut em cores de 5 bits)
  function paleta(px) {
    const hist = new Uint32Array(32768);
    let transp = false;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 128) { transp = true; continue; }
      hist[((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3)]++;
    }
    const cores = [];
    for (let k = 0; k < 32768; k++) if (hist[k]) cores.push(k);
    const maxCores = transp ? 255 : 256;
    const comp = (k, c) => (c === 0 ? k >> 10 : c === 1 ? (k >> 5) & 31 : k & 31);
    const caixas = [{ ini: 0, fim: cores.length }];
    const faixa = (cx) => {
      let melhor = -1, canal = 0;
      for (let c = 0; c < 3; c++) {
        let lo = 31, hi = 0;
        for (let i = cx.ini; i < cx.fim; i++) { const v = comp(cores[i], c); if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo > melhor) { melhor = hi - lo; canal = c; }
      }
      return [melhor, canal];
    };
    while (caixas.length < maxCores) {
      let alvo = -1, alvoF = 0, alvoC = 0, alvoPeso = -1;
      for (let j = 0; j < caixas.length; j++) {
        const cx = caixas[j];
        if (cx.fim - cx.ini < 2) continue;
        if (cx.f === undefined) {
          [cx.f, cx.c] = faixa(cx);
          cx.peso = 0;
          for (let i = cx.ini; i < cx.fim; i++) cx.peso += hist[cores[i]];
        }
        const nota = cx.f * Math.sqrt(cx.peso);
        if (cx.f > 0 && nota > alvoPeso) { alvoPeso = nota; alvo = j; alvoF = cx.f; alvoC = cx.c; }
      }
      if (alvo < 0 || !alvoF) break;
      const cx = caixas[alvo];
      const parte = cores.slice(cx.ini, cx.fim).sort((a, b) => comp(a, alvoC) - comp(b, alvoC));
      for (let i = 0; i < parte.length; i++) cores[cx.ini + i] = parte[i];
      // corta na mediana pelo numero de pixels
      let total = 0, meio = cx.ini + 1;
      for (let i = cx.ini; i < cx.fim; i++) total += hist[cores[i]];
      let acc = 0;
      for (let i = cx.ini; i < cx.fim - 1; i++) { acc += hist[cores[i]]; if (acc >= total / 2) { meio = i + 1; break; } meio = i + 1; }
      caixas.splice(alvo, 1, { ini: cx.ini, fim: meio }, { ini: meio, fim: cx.fim });
    }
    const tabela = new Uint8Array(768);
    const indice = new Uint8Array(32768);
    caixas.forEach((cx, j) => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = cx.ini; i < cx.fim; i++) {
        const k = cores[i], w = hist[k];
        r += ((k >> 10) << 3 | 4) * w; g += ((((k >> 5) & 31) << 3) | 4) * w; b += (((k & 31) << 3) | 4) * w; n += w;
        indice[k] = j;
      }
      if (n) { tabela[j * 3] = Math.round(r / n); tabela[j * 3 + 1] = Math.round(g / n); tabela[j * 3 + 2] = Math.round(b / n); }
    });
    const tIdx = transp ? 255 : -1;
    const idx = new Uint8Array(px.length / 4);
    for (let i = 0, p = 0; i < px.length; i += 4, p++) {
      idx[p] = px[i + 3] < 128 ? tIdx : indice[((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3)];
    }
    return { tabela, idx, transp: tIdx };
  }

  // ---------------------------------------------------------------- LZW do GIF (codigo minimo 8)
  function lzw(idx, saida) {
    const MIN = 8, CLEAR = 256, EOI = 257;
    let tam = MIN + 1, prox = EOI + 1;
    let tab = new Map();
    let cur = 0, bits = 0;
    const bloco = [];
    const byte = (b) => { bloco.push(b); if (bloco.length === 255) { saida.push(255, ...bloco); bloco.length = 0; } };
    const emitir = (c) => { cur |= c << bits; bits += tam; while (bits >= 8) { byte(cur & 255); cur >>>= 8; bits -= 8; } };
    saida.push(MIN);
    emitir(CLEAR);
    let pre = idx[0];
    for (let i = 1; i < idx.length; i++) {
      const k = idx[i];
      const chave = (pre << 8) | k;
      const v = tab.get(chave);
      if (v !== undefined) { pre = v; continue; }
      emitir(pre);
      if (prox === 4096) { emitir(CLEAR); prox = EOI + 1; tam = MIN + 1; tab = new Map(); }
      else { if (prox >= (1 << tam)) tam++; tab.set(chave, prox++); }
      pre = k;
    }
    emitir(pre);
    emitir(EOI);
    if (bits > 0) byte(cur & 255);
    if (bloco.length) saida.push(bloco.length, ...bloco);
    saida.push(0);
  }

  /** Grava o GIF. quadros: [{ dados: ImageData, atrasoCs }] todos do mesmo tamanho. -> Uint8Array */
  R.gifGravar = (largura, altura, quadros) => {
    const s = [];
    const u16 = (v) => s.push(v & 255, (v >> 8) & 255);
    for (const c of 'GIF89a') s.push(c.charCodeAt(0));
    u16(largura); u16(altura); s.push(0, 0, 0);                    // sem paleta global
    s.push(0x21, 0xff, 11); for (const c of 'NETSCAPE2.0') s.push(c.charCodeAt(0)); s.push(3, 1, 0, 0, 0);   // repete sempre
    for (const q of quadros) {
      const { tabela, idx, transp } = paleta(q.dados.data);
      const temT = transp >= 0;
      s.push(0x21, 0xf9, 4, ((temT ? 2 : 1) << 2) | (temT ? 1 : 0)); u16(q.atrasoCs); s.push(temT ? transp : 0, 0);
      s.push(0x2c); u16(0); u16(0); u16(largura); u16(altura); s.push(0x80 | 7);
      for (let i = 0; i < 768; i++) s.push(tabela[i]);
      lzw(idx, s);
    }
    s.push(0x3b);
    return Uint8Array.from(s);
  };
})();
