// Janela em primeiro plano no Windows (titulo + caminho do .exe), via koffi (FFI, sem compilar nada).
// O ocio vem do Electron (powerMonitor.getSystemIdleTime) e o atalho global do globalShortcut.
'use strict';

let api = null;
let koffiRef = null;
try {
  const koffi = require('koffi');
  koffiRef = koffi;
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  api = {
    GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()'),
    GetWindowTextLengthW: user32.func('int __stdcall GetWindowTextLengthW(void* hWnd)'),
    GetWindowTextW: user32.func('int __stdcall GetWindowTextW(void* hWnd, _Out_ uint16_t* lpString, int nMaxCount)'),
    GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(void* hWnd, _Out_ uint32_t* pid)'),
    OpenProcess: kernel32.func('void* __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
    QueryFullProcessImageNameW: kernel32.func(
      'bool __stdcall QueryFullProcessImageNameW(void* h, uint32_t flags, _Out_ uint16_t* buf, _Inout_ uint32_t* size)'),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(void* h)'),
  };
} catch (e) {
  console.error('[win] koffi indisponivel:', e.message);
}

const cacheExe = new Map();

function utf16(buf, n) {
  return Buffer.from(buf.buffer, buf.byteOffset, n * 2).toString('utf16le');
}

function exeDoPid(pid) {
  if (cacheExe.has(pid)) return cacheExe.get(pid);
  let exe = '';
  const h = api.OpenProcess(0x1000, false, pid);       // PROCESS_QUERY_LIMITED_INFORMATION
  if (h) {
    try {
      const buf = new Uint16Array(1024);
      const size = [1024];
      if (api.QueryFullProcessImageNameW(h, 0, buf, size)) exe = utf16(buf, size[0]);
    } finally {
      api.CloseHandle(h);
    }
  }
  if (cacheExe.size > 300) cacheExe.clear();
  cacheExe.set(pid, exe);
  return exe;
}

/** {titulo, exe, pid} da janela em foco. */
function janelaEmFoco() {
  if (!api) return { titulo: '', exe: '', pid: 0 };
  const h = api.GetForegroundWindow();
  if (!h) return { titulo: '', exe: '', pid: 0 };
  const n = api.GetWindowTextLengthW(h);
  let titulo = '';
  if (n > 0) {
    const buf = new Uint16Array(n + 1);
    const got = api.GetWindowTextW(h, buf, n + 1);
    titulo = utf16(buf, got);
  }
  const pid = [0];
  api.GetWindowThreadProcessId(h, pid);
  return { titulo, exe: pid[0] ? exeDoPid(pid[0]) : '', pid: pid[0] };
}

/** HWND da janela em foco como texto decimal (o mesmo numero do id "window:HWND:0" do desktopCapturer), ou ''. */
function hwndEmFoco() {
  if (!api) return '';
  try {
    const h = api.GetForegroundWindow();
    return h ? String(koffiRef.address(h)) : '';
  } catch (_) { return ''; }
}

module.exports = { janelaEmFoco, hwndEmFoco, disponivel: () => !!api };

// RADEON antigo (Python) aberto? Ele segura o mutex "Local\Comissoes3D_single_instance".
let _openMutex = null;
function appAntigoAberto() {
  try {
    if (!_openMutex) {
      const koffi = require('koffi');
      const k32 = koffi.load('kernel32.dll');
      _openMutex = {
        open: k32.func('void* __stdcall OpenMutexW(uint32_t access, bool inherit, const char16_t* name)'),
        close: k32.func('bool __stdcall CloseHandle(void* h)'),
      };
    }
    const h = _openMutex.open(0x00100000, false, 'Local\\Comissoes3D_single_instance');
    if (h) { _openMutex.close(h); return true; }
  } catch (_) { /* sem koffi */ }
  return false;
}
module.exports.appAntigoAberto = appAntigoAberto;
