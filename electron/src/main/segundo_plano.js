'use strict';
// Abre junto com o Windows em segundo plano (so na bandeja, calado) e "acorda" quando a pessoa
// abre um programa de trabalho (Blender, ZBrush ou Substance Painter): ai a janela aparece e o RADEON fala.

const path = require('path');

const ARG = '--escondido';
// nome do .exe (sem extensao) ou titulo da janela
const APPS = [
  [/^blender/, /blender/i, 'Blender'],
  [/^zbrush/, /zbrush/i, 'ZBrush'],
  [/substance ?(3d ?)?painter|^painter$/, /substance (3d )?painter/i, 'Substance Painter'],
];

/** Qual programa de trabalho esta em foco ({titulo, exe}) ou ''. */
function appDeTrabalho(foco) {
  const exe = path.win32.basename(String((foco && foco.exe) || '')).replace(/\.[^.]*$/, '').toLowerCase();
  const titulo = String((foco && foco.titulo) || '');
  for (const [reExe, reTit, nome] of APPS) {
    if (exe && reExe.test(exe)) return nome;
    if (!exe && reTit.test(titulo)) return nome;
  }
  return '';
}

function criarSegundoPlano({ app, argv = process.argv, ligado, janelaEmFoco, aoAcordar, log = () => {} }) {
  let dormindo = argv.includes(ARG);
  let timer = null;

  function aplicarLogin() {
    // so o app instalado se registra (rodando do codigo-fonte abriria o Electron puro)
    if (!app.isPackaged) return;
    try {
      app.setLoginItemSettings({ openAtLogin: !!ligado(), path: process.execPath, args: [ARG] });
    } catch (e) { log('não consegui ajustar o iniciar com o Windows:', e.message); }
  }

  function acordar(motivo = '') {
    if (!dormindo) return;
    dormindo = false;
    if (timer) { clearInterval(timer); timer = null; }
    log(`RADEON acordou${motivo ? ` (${motivo})` : ''}.`);
    try { aoAcordar(motivo); } catch (e) { log('erro ao acordar:', e.message); }
  }

  function iniciar() {
    aplicarLogin();
    if (!dormindo) return;
    log('aberto em segundo plano: fico calado até abrir o Blender, ZBrush ou Substance Painter.');
    timer = setInterval(() => {
      let nome = '';
      try { nome = appDeTrabalho(janelaEmFoco()); } catch (_) { /* sem koffi: fica dormindo ate a pessoa abrir */ }
      if (nome) acordar(nome);
    }, 2000);
  }

  return {
    iniciar, aplicarLogin,
    /** A pessoa abriu a janela na mao (bandeja/atalho): acorda sem esperar o programa de trabalho. */
    acordarManual: () => acordar('aberto pela bandeja'),
    get dormindo() { return dormindo; },
    parar: () => { if (timer) clearInterval(timer); timer = null; },
  };
}

module.exports = { criarSegundoPlano, appDeTrabalho, ARG };
