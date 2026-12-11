// Ponte segura entre a interface e o processo principal (a interface nao tem acesso ao Node).
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const CANAIS = ['estado', 'dados', 'log', 'som', 'aviso', 'festa', 'perguntar', 'procrastinando', 'conta', 'login', 'amigos',
  'banner', 'popup', 'popupFechar', 'falar', 'calar', 'conversa', 'abrirConversa', 'irPara', 'setup', 'setupProg', 'att', 'attProg', 'focoBom',
  'dm', 'dmLimpar', 'abrirPerfil', 'pedidoTela', 'pedidoTelaFim', 'comAvisos', 'borda'];

contextBridge.exposeInMainWorld('radeon', {
  acao: (nome, ...args) => ipcRenderer.invoke('acao', nome, ...args),
  on: (canal, fn) => {
    if (!CANAIS.includes(canal)) throw new Error(`canal desconhecido: ${canal}`);
    const h = (_e, dados) => fn(dados);
    ipcRenderer.on(canal, h);
    return () => ipcRenderer.removeListener(canal, h);
  },
});
