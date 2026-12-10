// Som do PC MENOS um programa (ex.: o Discord), pelo "process loopback" do Windows 10 2004+ / 11.
// O loopback normal do Chromium pega tudo que sai nas caixas, inclusive a voz da call; aqui o Windows
// entrega o som de todos os programas exceto a arvore de processos escolhida. Via koffi (sem compilar nada).
// Saida: PCM 16 bits, 48 kHz, estereo, em pedacos de ~20 ms.
'use strict';

const TAXA = 48000, CANAIS = 2, BYTES_QUADRO = 4;

let k = null, api = null, T = null;
function carregar() {
  if (api) return api;
  k = require('koffi');
  const mm = k.load('Mmdevapi.dll');
  const kernel32 = k.load('kernel32.dll');
  const GUID = k.struct('VX_GUID', { d1: 'uint32', d2: 'uint16', d3: 'uint16', d4: k.array('uint8', 8) });
  const PROPVARIANT = k.struct('VX_PROPVARIANT', { vt: 'uint16', r1: 'uint16', r2: 'uint16', r3: 'uint16', cb: 'uint32', pad: 'uint32', dados: 'void *' });
  const WAVEFMT = k.struct('VX_WAVEFMT', { tag: 'uint16', canais: 'uint16', taxa: 'uint32', bps: 'uint32', bloco: 'uint16', bits: 'uint16', cbSize: 'uint16' });
  const PARAMS = k.struct('VX_ACT_PARAMS', { tipo: 'int32', pid: 'uint32', modo: 'int32' });
  const PE = k.struct('VX_PROCESSENTRY32W', {
    dwSize: 'uint32', cntUsage: 'uint32', pid: 'uint32', heapId: 'uintptr_t', modId: 'uint32', threads: 'uint32',
    pai: 'uint32', prio: 'int32', flags: 'uint32', exe: k.array('uint16', 260),
  });
  T = {
    GUID, PROPVARIANT, WAVEFMT, PARAMS, PE,
    QI: k.proto('int32 __stdcall VX_QI(void *self, void *riid, void *ppv)'),
    AddRef: k.proto('uint32 __stdcall VX_AddRef(void *self)'),
    Completed: k.proto('int32 __stdcall VX_Completed(void *self, void *op)'),
    GetActivateResult: k.proto('int32 __stdcall VX_GetActivateResult(void *self, _Out_ int32 *hr, _Out_ void **itf)'),
    Initialize: k.proto('int32 __stdcall VX_Initialize(void *self, int32 modo, uint32 flags, int64 dur, int64 per, VX_WAVEFMT *fmt, void *sessao)'),
    SetEventHandle: k.proto('int32 __stdcall VX_SetEventHandle(void *self, void *ev)'),
    GetService: k.proto('int32 __stdcall VX_GetService(void *self, VX_GUID *riid, _Out_ void **itf)'),
    Simples: k.proto('int32 __stdcall VX_Simples(void *self)'),
    GetBuffer: k.proto('int32 __stdcall VX_GetBuffer(void *self, _Out_ void **dados, _Out_ uint32 *quadros, _Out_ uint32 *flags, void *pos, void *qpc)'),
    ReleaseBuffer: k.proto('int32 __stdcall VX_ReleaseBuffer(void *self, uint32 quadros)'),
    NextPacket: k.proto('int32 __stdcall VX_NextPacket(void *self, _Out_ uint32 *n)'),
  };
  api = {
    Activate: mm.func('int32 __stdcall ActivateAudioInterfaceAsync(str16 caminho, VX_GUID *riid, VX_PROPVARIANT *params, void *handler, _Out_ void **op)'),
    CreateEventW: kernel32.func('void * __stdcall CreateEventW(void *a, bool manual, bool inicial, void *nome)'),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(void *h)'),
    Copiar: kernel32.func('void __stdcall RtlMoveMemory(_Out_ uint8 *dst, void *src, size_t n)'),
    Snapshot: kernel32.func('void * __stdcall CreateToolhelp32Snapshot(uint32 flags, uint32 pid)'),
    First: kernel32.func('bool __stdcall Process32FirstW(void *h, _Inout_ VX_PROCESSENTRY32W *e)'),
    Next: kernel32.func('bool __stdcall Process32NextW(void *h, _Inout_ VX_PROCESSENTRY32W *e)'),
  };
  return api;
}

function guid(s) {
  const h = s.replace(/[{}-]/g, '');
  const b = [];
  for (let i = 16; i < 32; i += 2) b.push(parseInt(h.slice(i, i + 2), 16));
  return { d1: parseInt(h.slice(0, 8), 16), d2: parseInt(h.slice(8, 12), 16), d3: parseInt(h.slice(12, 16), 16), d4: b };
}
const IID_IAudioClient = guid('1CB9AD4C-DBFA-4C32-B178-C2F568A703B2');
const IID_IAudioCaptureClient = guid('C8ADBD64-E71E-48A0-A4DE-185C395CD317');
const ACEITOS = [guid('00000000-0000-0000-C000-000000000046'),   // IUnknown
  guid('41D949AB-9862-444A-80F6-C261334DA5EB'),                   // IActivateAudioInterfaceCompletionHandler
  guid('94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90')];                  // IAgileObject
const igual = (a, b) => a.d1 === b.d1 && a.d2 === b.d2 && a.d3 === b.d3 && a.d4.every((x, i) => x === b.d4[i]);

const metodo = (obj, i) => k.decode(k.decode(obj, 'void *'), i * 8, 'void *');
const chamar = (obj, i, tipo, ...a) => k.call(metodo(obj, i), tipo, obj, ...a);
const soltar = (obj) => { try { if (obj) chamar(obj, 2, T.Simples); } catch (_) { /* ja solto */ } };

/** Processos (pid, pai, exe) da maquina. */
function processos() {
  carregar();
  const snap = api.Snapshot(0x2, 0);                 // TH32CS_SNAPPROCESS
  const lista = [];
  if (!snap) return lista;
  try {
    const e = { dwSize: k.sizeof(T.PE), exe: new Array(260).fill(0) };
    let ok = api.First(snap, e);
    while (ok) {
      const fim = e.exe.indexOf(0);
      lista.push({ pid: e.pid, pai: e.pai, exe: String.fromCharCode(...e.exe.slice(0, fim < 0 ? 260 : fim)) });
      e.dwSize = k.sizeof(T.PE);
      ok = api.Next(snap, e);
    }
  } finally { api.CloseHandle(snap); }
  return lista;
}

/** pid da raiz do primeiro programa da lista que estiver aberto (ex.: Discord.exe cujo pai nao e Discord.exe). */
function raizDe(nomes) {
  const ps = processos();
  const porPid = new Map(ps.map((p) => [p.pid, p]));
  for (const nome of nomes) {
    const n = nome.toLowerCase();
    const raiz = ps.find((p) => p.exe.toLowerCase() === n && !(porPid.get(p.pai) && porPid.get(p.pai).exe.toLowerCase() === n));
    if (raiz) return { pid: raiz.pid, exe: raiz.exe };
  }
  return null;
}

/**
 * Comeca a capturar o som do PC sem a arvore `excluirPid`. aoPcm(Buffer) recebe Int16 estereo 48 kHz.
 * Devolve uma Promise de { parar() }. Rejeita se o Windows nao suportar (antes do Win10 2004) ou der erro.
 */
function capturar({ excluirPid, aoPcm, aoErro }) {
  carregar();
  return new Promise((resolve, reject) => {
    // objeto COM do "terminou de ativar": so precisa existir e responder QueryInterface; o resultado vem por polling
    const cbs = [];
    const reg = (fn, tipo) => { const p = k.register(fn, k.pointer(tipo)); cbs.push(p); return p; };
    const vt = k.alloc('uint64', 4);
    const self = k.alloc('uint64', 1);
    const qi = reg((eu, riid, ppv) => {
      const g = k.decode(riid, T.GUID);
      if (!ACEITOS.some((a) => igual(a, g))) { k.encode(ppv, 'uint64', 0n); return 0x80004002 | 0; }   // E_NOINTERFACE
      k.encode(ppv, 'uint64', k.address(self));
      return 0;
    }, T.QI);
    const ref = reg(() => 1, T.AddRef);
    const pronto = reg(() => 0, T.Completed);
    [qi, ref, ref, pronto].forEach((p, i) => k.encode(vt, i * 8, 'uint64', BigInt(p)));
    k.encode(self, 0, 'uint64', k.address(vt));
    const liberarCbs = () => { for (const p of cbs) { try { k.unregister(p); } catch (_) { /* */ } } };

    const params = k.alloc(T.PARAMS, 1);
    k.encode(params, T.PARAMS, { tipo: 1, pid: excluirPid >>> 0, modo: 1 });   // PROCESS_LOOPBACK, EXCLUDE_TARGET_PROCESS_TREE
    const pv = { vt: 65, r1: 0, r2: 0, r3: 0, cb: k.sizeof(T.PARAMS), pad: 0, dados: params };   // VT_BLOB
    const op = [null];
    const hr0 = api.Activate('VAD\\Process_Loopback', IID_IAudioClient, pv, self, op);
    if (hr0 < 0) { liberarCbs(); reject(new Error('ActivateAudioInterfaceAsync 0x' + (hr0 >>> 0).toString(16))); return; }

    let tentativas = 0;
    const esperar = () => {
      const hr = [0], itf = [null];
      const r = chamar(op[0], 3, T.GetActivateResult, hr, itf);
      if (r === (0x8000000E | 0) && ++tentativas < 200) { setTimeout(esperar, 10); return; }   // E_ILLEGAL_METHOD_CALL: ainda nao
      soltar(op[0]);
      if (r < 0 || hr[0] < 0 || !itf[0]) { liberarCbs(); reject(new Error('ativar 0x' + ((r < 0 ? r : hr[0]) >>> 0).toString(16))); return; }
      try { resolve(iniciar(itf[0], liberarCbs)); } catch (e) { soltar(itf[0]); liberarCbs(); reject(e); }
    };
    setTimeout(esperar, 5);
  });

  function iniciar(cliente, liberarCbs) {
    const fmt = { tag: 1, canais: CANAIS, taxa: TAXA, bps: TAXA * BYTES_QUADRO, bloco: BYTES_QUADRO, bits: 16, cbSize: 0 };
    const FLAGS = 0x00020000 | 0x00040000 | 0x80000000 | 0x08000000;   // LOOPBACK | EVENTCALLBACK | AUTOCONVERTPCM | SRC_DEFAULT_QUALITY
    let hr = chamar(cliente, 3, T.Initialize, 0, FLAGS >>> 0, 2000000n, 0n, fmt, null);
    if (hr < 0) throw new Error('Initialize 0x' + (hr >>> 0).toString(16));
    const ev = api.CreateEventW(null, false, false, null);
    hr = chamar(cliente, 13, T.SetEventHandle, ev);
    if (hr < 0) throw new Error('SetEventHandle 0x' + (hr >>> 0).toString(16));
    const cap = [null];
    hr = chamar(cliente, 14, T.GetService, IID_IAudioCaptureClient, cap);
    if (hr < 0 || !cap[0]) throw new Error('GetService 0x' + (hr >>> 0).toString(16));
    hr = chamar(cliente, 10, T.Simples);   // Start
    if (hr < 0) throw new Error('Start 0x' + (hr >>> 0).toString(16));

    let parado = false;
    const ler = () => {
      if (parado) return;
      const partes = [];
      try {
        for (let voltas = 0; voltas < 50; voltas++) {
          const n = [0];
          if (chamar(cap[0], 5, T.NextPacket, n) < 0 || !n[0]) break;
          const dados = [null], quadros = [0], flags = [0];
          if (chamar(cap[0], 3, T.GetBuffer, dados, quadros, flags, null, null) < 0) break;
          const bytes = quadros[0] * BYTES_QUADRO;
          if (bytes) {
            const b = Buffer.alloc(bytes);                       // o Electron nao deixa ver memoria de fora: copia
            if (!(flags[0] & 0x2) && dados[0]) api.Copiar(b, dados[0], bytes);   // 0x2 = SILENT (fica zerado)
            partes.push(b);
          }
          chamar(cap[0], 4, T.ReleaseBuffer, quadros[0]);
        }
      } catch (e) { parar(); if (aoErro) aoErro(e); return; }
      if (partes.length) aoPcm(partes.length === 1 ? partes[0] : Buffer.concat(partes));
    };
    const timer = setInterval(ler, 20);
    function parar() {
      if (parado) return;
      parado = true;
      clearInterval(timer);
      try { chamar(cliente, 11, T.Simples); } catch (_) { /* Stop */ }
      soltar(cap[0]); soltar(cliente);
      try { api.CloseHandle(ev); } catch (_) { /* */ }
      liberarCbs();
    }
    return { parar };
  }
}

module.exports = { capturar, raizDe, processos, TAXA, CANAIS };
