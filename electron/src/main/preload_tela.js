// Ponte minima das janelas da tela ao vivo (transmitir e assistir). Sem Node na pagina: so estes verbos.
// O processo principal confere quem chamou (qual janela) e completa destino/sessao; a pagina nao escolhe para quem manda.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const ouvir = (canal, fn) => {
  const h = (_e, dados) => fn(dados);
  ipcRenderer.on(canal, h);
  return () => ipcRenderer.removeListener(canal, h);
};

contextBridge.exposeInMainWorld('radeonTela', {
  info: () => ipcRenderer.invoke('tela:info'),
  // transmissor: enviar(sessao, tipo, dados) · espectador: enviar(tipo, dados)
  enviar: (...a) => ipcRenderer.invoke('tela:enviar', ...a.slice(0, 3)),
  evento: (nome, dados) => ipcRenderer.invoke('tela:evento', String(nome), dados === undefined ? null : dados),
  onSinal: (fn) => ouvir('tela:sinal', fn),
  onTeto: (fn) => ouvir('tela:teto', fn),
  onSom: (fn) => ouvir('tela:som', fn),
  onPcm: (fn) => ouvir('tela:pcm', fn),                    // so quem transmite: som do PC sem a call (PCM 16 bits 48 kHz estereo)                    // quem transmite ligou/desligou o som do PC nos ajustes
  onMonitores: (fn) => ouvir('tela:monitores', fn),        // so a janela que transmite recebe (monitor entrou/saiu)
  onChat: (fn) => ouvir('tela:chat', fn),                  // chat da tela ao vivo (quem transmite e a janela de chat dele)
});
