"""Funcoes do Windows usadas pelo Comissoes 3D (copiadas/adaptadas do auto_barra)."""

import ctypes
import ctypes.wintypes as wt
import os
import subprocess
import sys
import threading

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
kernel32.CreateMutexW.restype = wt.HANDLE
kernel32.OpenProcess.restype = wt.HANDLE
user32.GetForegroundWindow.restype = wt.HWND
user32.GetParent.restype = wt.HWND
user32.GetParent.argtypes = [wt.HWND]
user32.GetWindowLongW.argtypes = [wt.HWND, ctypes.c_int]
user32.SetWindowLongW.argtypes = [wt.HWND, ctypes.c_int, ctypes.c_long]


def set_app_id(app_id="RADEON.App"):
    """Barra de tarefas mostra o icone do RADEON (e nao o do Python) e agrupa as janelas dele."""
    if os.name == "nt":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(app_id)
        except Exception:
            pass


def set_dpi_aware():
    try:
        ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)
    except Exception:
        try:
            user32.SetProcessDPIAware()
        except Exception:
            pass


# ------------------------------------------------------------------ ocio
class LASTINPUTINFO(ctypes.Structure):
    _fields_ = [("cbSize", wt.UINT), ("dwTime", wt.DWORD)]


def idle_seconds():
    """Segundos desde o ultimo teclado/mouse (qualquer janela)."""
    lii = LASTINPUTINFO(ctypes.sizeof(LASTINPUTINFO), 0)
    user32.GetLastInputInfo(ctypes.byref(lii))
    return ((kernel32.GetTickCount() - lii.dwTime) & 0xFFFFFFFF) / 1000.0


# ------------------------------------------------------------------ janela em foco
_exe_cache = {}


def _exe_of_pid(pid):
    if pid in _exe_cache:
        return _exe_cache[pid]
    exe = ""
    h = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if h:
        try:
            buf = ctypes.create_unicode_buffer(1024)
            size = wt.DWORD(1024)
            if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
                exe = buf.value
        finally:
            kernel32.CloseHandle(h)
    if len(_exe_cache) > 300:
        _exe_cache.clear()
    _exe_cache[pid] = exe
    return exe


def foreground_info():
    """(titulo, caminho_do_exe) da janela em primeiro plano."""
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return "", ""
    n = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    pid = wt.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return buf.value, _exe_of_pid(pid.value)


# ------------------------------------------------------------------ teclas
_key_state = {}


def key_down(vk):
    return bool(user32.GetAsyncKeyState(vk) & 0x8000)


def combo_pressed_edge(name, vks):
    """True uma vez quando todas as teclas da combinacao ficam apertadas."""
    down = all(key_down(v) for v in vks)
    was = _key_state.get(name, False)
    _key_state[name] = down
    return down and not was


# ------------------------------------------------------------------ instancia unica
_mutex = None


def already_running(name):
    global _mutex
    _mutex = kernel32.CreateMutexW(None, False, f"Local\\{name}_single_instance")
    return ctypes.get_last_error() == 183


# ------------------------------------------------------------------ janelas
COR_BORDA = "#e0182d"      # borda da janela no Windows 11 (segue a cor do tema; o app troca no inicio)


def _colorref(hexcor):
    """'#rrggbb' -> COLORREF do Windows (0x00BBGGRR)."""
    h = (hexcor or "").lstrip("#")
    if len(h) != 6:
        h = COR_BORDA.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return (b << 16) | (g << 8) | r


def definir_cor_borda(hexcor):
    """Cor usada na borda de todas as janelas abertas daqui pra frente."""
    global COR_BORDA
    if isinstance(hexcor, str) and len(hexcor.lstrip("#")) == 6:
        COR_BORDA = "#" + hexcor.lstrip("#").lower()


def _dwm(win, pares):
    try:
        win.update_idletasks()
        hwnd = user32.GetParent(win.winfo_id())
        dwm = ctypes.WinDLL("dwmapi")
        for attr, value in pares:
            v = ctypes.c_int(value)
            dwm.DwmSetWindowAttribute(hwnd, attr, ctypes.byref(v), ctypes.sizeof(v))
    except Exception:
        pass


def dark_titlebar(win, icon=None):
    """Barra de titulo escura no Windows 11, com a borda na cor do tema."""
    if icon and os.path.exists(icon):
        try:
            win.iconbitmap(icon)
        except Exception:
            pass
    _dwm(win, ((20, 1), (35, 0x000B0B0D), (34, _colorref(COR_BORDA)), (36, 0x00F2F2F2)))


def pintar_borda(win, hexcor=None):
    """Troca so a cor da borda de uma janela ja aberta (ex.: mudou a cor do tema)."""
    _dwm(win, ((34, _colorref(hexcor or COR_BORDA)),))


def make_no_activate(win):
    """Janela que nao rouba o foco (clicar nela nao tira o Blender do foco)."""
    try:
        hwnd = user32.GetParent(win.winfo_id())
        style = user32.GetWindowLongW(hwnd, -20)
        user32.SetWindowLongW(hwnd, -20, style | 0x08000000 | 0x00000080)  # NOACTIVATE | TOOLWINDOW
    except Exception:
        pass


def work_area():
    """(esquerda, topo, direita, baixo) da area de trabalho do monitor principal."""
    r = wt.RECT()
    if user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(r), 0):  # SPI_GETWORKAREA
        return r.left, r.top, r.right, r.bottom
    return 0, 0, user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)


# ------------------------------------------------------------------ notificacao do Windows
_PS_TOAST = r"""
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$t = [System.Security.SecurityElement]::Escape($env:C3D_TITULO)
$b = [System.Security.SecurityElement]::Escape($env:C3D_TEXTO)
$xml = "<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual><audio src='ms-winsoundevent:Notification.Default'/></toast>"
$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xml)
$toast = [Windows.UI.Notifications.ToastNotification]::new($doc)
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show($toast)
"""


def toast(titulo, texto, on_error=None):
    """Mostra uma notificacao do Windows (sem abrir janela de console)."""

    def run():
        try:
            env = dict(os.environ, C3D_TITULO=titulo, C3D_TEXTO=texto)
            r = subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                 "-WindowStyle", "Hidden", "-Command", _PS_TOAST],
                env=env, capture_output=True, timeout=30,
                creationflags=0x08000000 if sys.platform == "win32" else 0)  # CREATE_NO_WINDOW
            if r.returncode != 0 and on_error:
                on_error(r.stderr.decode("utf-8", "replace").strip()[-300:])
        except Exception as e:
            if on_error:
                on_error(str(e))

    threading.Thread(target=run, daemon=True).start()


def open_in_explorer(path, select=False):
    try:
        if select:
            subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
        else:
            os.startfile(path)
    except Exception:
        pass
