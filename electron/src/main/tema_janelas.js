'use strict';
// Leva a cor de destaque (Ajustes > Cor de destaque) para as janelinhas (overlay, pop-ups, DMs),
// que tem o proprio CSS com o vermelho fixo.

const { app, webContents } = require('electron');

const PADRAO = '#ff1f3d';

function varsDaCor(cor) {
  cor = /^#[0-9a-f]{6}$/i.test(cor || '') ? cor.toLowerCase() : PADRAO;
  const [x, y, z] = [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16));
  const claro = '#' + [x, y, z].map((v) => Math.round(v + (255 - v) * 0.25).toString(16).padStart(2, '0')).join('');
  return `:root{--acc:${cor} !important;--acc-claro:${claro} !important;--acc-fundo:rgba(${x},${y},${z},.12) !important;}`;
}

function criarTemaJanelas(corAtual) {
  const chaves = new Map();          // webContents.id -> chave do CSS inserido
  const ehMini = (wc) => /[\\/]renderer[\\/](mini|tela)[\\/]/.test(decodeURIComponent(wc.getURL() || ''));

  async function pintar(wc) {
    if (!wc || wc.isDestroyed() || !ehMini(wc)) return;
    try {
      const velha = chaves.get(wc.id);
      if (velha) await wc.removeInsertedCSS(velha).catch(() => {});
      chaves.set(wc.id, await wc.insertCSS(varsDaCor(corAtual())));
    } catch (_) { /* janela fechando */ }
  }

  app.on('web-contents-created', (_e, wc) => {
    const id = wc.id;
    wc.on('did-finish-load', () => { chaves.delete(id); pintar(wc); });
    wc.once('destroyed', () => chaves.delete(id));
  });

  return { atualizar: () => webContents.getAllWebContents().forEach(pintar) };
}

module.exports = { criarTemaJanelas, varsDaCor };
