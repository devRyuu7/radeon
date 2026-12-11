'use strict';

// Seguranca do foco: o tempo so conta se e a pessoa trabalhando, nao um programa fazendo por ela.
//  - programa de automacao aberto (autoclicker, macro, mouse jiggler...) -> o tempo para de contar
//  - "atividade" sem o mouse sair do lugar por minutos (clique/tecla repetida por programa) -> para de contar
//  - trazerBlender(): poe a janela do Blender (ou outro app de 3D aberto) de volta na frente
const koffi = require('koffi');
const somSem = require('./som_sem');

const AUTOMACAO = [
  ['autohotkey', 'AutoHotkey'], ['autoit', 'AutoIt'], ['opautoclicker', 'OP Auto Clicker'], ['gsautoclicker', 'GS Auto Clicker'],
  ['autoclicker', 'Auto Clicker'], ['autoclick', 'Auto Clicker'], ['fastclicker', 'Fast Clicker'], ['speedautoclicker', 'Speed Auto Clicker'],
  ['murgee', 'Murgee Auto Clicker'], ['tinytask', 'TinyTask'], ['macrorecorder', 'Macro Recorder'], ['jitbit', 'Jitbit Macro Recorder'],
  ['macrocreator', 'Pulover Macro Creator'], ['macroexpress', 'Macro Express'], ['jiggler', 'Mouse Jiggler'], ['movemouse', 'Move Mouse'],
  ['clickermann', 'Clickermann'], ['ghostmouse', 'Ghost Mouse'], ['mouserecorder', 'Mouse Recorder'], ['perfectautomation', 'Perfect Automation'],
  ['robotask', 'RoboTask'], ['xmacro', 'xMacro'], ['pulover', 'Pulover Macro Creator'], ['keymacro', 'Key Macro'],
];
const APPS_3D = ['blender', 'zbrush', '3dcoat', '3d-coat', 'substance', 'maya', '3dsmax', 'houdini', 'robloxstudio'];

let api = null;
function carregar() {
  if (api) return api;
  const u = koffi.load('user32.dll');
  const POINT = koffi.struct('VX_POINT', { x: 'int32_t', y: 'int32_t' });
  const EnumProc = koffi.proto('bool __stdcall VxEnumProc(void* hwnd, intptr_t lp)');
  api = {
    GetCursorPos: u.func('bool __stdcall GetCursorPos(_Out_ VX_POINT* p)'),
    EnumWindows: u.func('bool __stdcall EnumWindows(VxEnumProc* cb, intptr_t lp)'),
    GetWindowThreadProcessId: u.func('uint32_t __stdcall GetWindowThreadProcessId(void* hWnd, _Out_ uint32_t* pid)'),
    IsWindowVisible: u.func('bool __stdcall IsWindowVisible(void* hWnd)'),
    IsIconic: u.func('bool __stdcall IsIconic(void* hWnd)'),
    GetWindowTextLengthW: u.func('int __stdcall GetWindowTextLengthW(void* hWnd)'),
    ShowWindow: u.func('bool __stdcall ShowWindow(void* hWnd, int cmd)'),
    SetForegroundWindow: u.func('bool __stdcall SetForegroundWindow(void* hWnd)'),
    BringWindowToTop: u.func('bool __stdcall BringWindowToTop(void* hWnd)'),
    keybd_event: u.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)'),
    EnumProc, POINT,
  };
  return api;
}

const baseExe = (exe) => String(exe || '').toLowerCase().replace(/\.exe$/, '');

/** Programas de automacao abertos agora: [{exe, nome}] */
function automacaoAberta(lista = null) {
  const ps = lista || somSem.processos();
  const achados = new Map();
  for (const p of ps) {
    const b = baseExe(p.exe);
    const hit = AUTOMACAO.find(([k]) => b.includes(k));
    if (hit && !achados.has(hit[1])) achados.set(hit[1], { exe: p.exe, nome: hit[1] });
  }
  return [...achados.values()];
}

/** Monotonia do mouse: com atividade, o cursor fica em <= 3 pontos por 4 min = alguem (ou algo) clicando/teclando parado. */
class Monotonia {
  constructor({ janela = 300, minimo = 240, pontos = 3 } = {}) { Object.assign(this, { janela, minimo, pontos }); this.amostras = []; }
  amostra(t, x, y, idle) {
    if (idle < 3) this.amostras.push({ t, k: `${x >> 2},${y >> 2}` });
    while (this.amostras.length && t - this.amostras[0].t > this.janela) this.amostras.shift();
  }
  suspeito() {
    const a = this.amostras;
    if (a.length < 2) return false;
    let ativo = 0;
    for (let i = 1; i < a.length; i++) ativo += Math.min(5, a[i].t - a[i - 1].t);
    if (ativo < this.minimo) return false;
    return new Set(a.map((s) => s.k)).size <= this.pontos;
  }
  limpar() { this.amostras = []; }
}

class Seguranca {
  constructor({ log = () => {} } = {}) {
    this.log = log; this.mono = new Monotonia(); this.ultScan = 0; this.progs = []; this.ok = true;
  }
  /** Chamado a cada tick. Devolve null (tudo certo) ou { motivo, texto }. */
  checar(agora, idle) {
    if (!this.ok) return null;
    try {
      if (agora - this.ultScan >= 15) { this.ultScan = agora; this.progs = automacaoAberta(); }
      const a = carregar();
      const p = {};
      if (a.GetCursorPos(p)) this.mono.amostra(agora, p.x, p.y, idle);
    } catch (e) { this.ok = false; this.log(`seguranca desligada: ${e.message}`); return null; }
    if (this.progs.length) {
      const nomes = this.progs.map((x) => x.nome).join(', ');
      return { motivo: `prog:${nomes}`, texto: `${nomes} aberto — automação não conta foco. Feche pra voltar a contar.` };
    }
    if (this.mono.suspeito()) {
      return { motivo: 'mouse', texto: 'Atividade sem o mouse sair do lugar há minutos — parece autoclicker/macro. Mexa de verdade pra voltar a contar.' };
    }
    return null;
  }
  /** Traz a janela de um app de 3D aberto (Blender primeiro) pra frente. Devolve o nome do exe ou ''. */
  trazerApp3D() {
    try {
      const a = carregar();
      const ps = somSem.processos();
      const alvos = new Map();
      for (const p of ps) {
        const b = baseExe(p.exe);
        const i = APPS_3D.findIndex((k) => b.includes(k));
        if (i >= 0) alvos.set(p.pid, { i, exe: p.exe });
      }
      if (!alvos.size) return '';
      let melhor = null;
      const cb = koffi.register((hwnd) => {
        const pid = [0];
        a.GetWindowThreadProcessId(hwnd, pid);
        const al = alvos.get(pid[0]);
        if (al && a.IsWindowVisible(hwnd) && a.GetWindowTextLengthW(hwnd) > 0 && (!melhor || al.i < melhor.i)) melhor = { hwnd, ...al };
        return true;
      }, koffi.pointer(a.EnumProc));
      try { a.EnumWindows(cb, 0); } finally { koffi.unregister(cb); }
      if (!melhor) return '';
      if (a.IsIconic(melhor.hwnd)) a.ShowWindow(melhor.hwnd, 9);       // SW_RESTORE
      // o Windows so deixa trocar o foco de quem recebeu input: um ALT solto libera
      a.keybd_event(0x12, 0, 0, 0); a.keybd_event(0x12, 0, 2, 0);
      a.BringWindowToTop(melhor.hwnd);
      a.SetForegroundWindow(melhor.hwnd);
      return melhor.exe.replace(/\.exe$/i, '');
    } catch (e) { this.log(`nao consegui trazer o app de 3D: ${e.message}`); return ''; }
  }
}

module.exports = { Seguranca, Monotonia, automacaoAberta, AUTOMACAO };
