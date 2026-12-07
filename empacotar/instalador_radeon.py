"""Instalador personalizado do RADEON (vira RADEON-Instalador.exe com o PyInstaller, ver build.py).

- Instala por usuario (sem pedir administrador) em %LOCALAPPDATA%\\Programs\\RADEON
- Atalho na area de trabalho e no Menu Iniciar, abrir com o Windows (opcional), add-on do Blender (opcional)
- Aparece em "Aplicativos instalados" do Windows com desinstalador proprio
- Reinstalar/atualizar mantem os dados (comissoes, conta, chaves): o pacote nao traz esses arquivos

O mesmo .exe, copiado como "Desinstalar RADEON.exe", faz a desinstalacao (--desinstalar).
"""

import ctypes
import json
import os
import queue
import shutil
import subprocess
import sys
import threading
import time
import tkinter as tk
import winreg
import zipfile
from tkinter import filedialog

NOME = "RADEON"
BG, CARD, CARD2, LINE = "#0b0b0d", "#151518", "#1d1d21", "#2a2a30"
RED, RED_HOVER, TXT, MUTED, OK = "#e0182d", "#ff2a40", "#f2f2f2", "#8a8a93", "#3ddc84"
NUM_FONT, UI_FONT, MONO = "Bahnschrift", "Segoe UI", "Cascadia Mono"
SEM_JANELA = 0x08000000
CHAVE_DESINST = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\RADEON"
CHAVE_RUN = r"Software\Microsoft\Windows\CurrentVersion\Run"
DADOS = ("dados.json", "config.json", "conta.json", "voz.json", "memoria.json")
ESCALA = 1.0                                               # escala de tela do Windows (125%, 150%...)
PASTA_PADRAO = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "Programs", NOME)


def recurso(nome):
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, nome)


def _ps(script, timeout=30):
    try:
        return subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
                              capture_output=True, text=True, timeout=timeout, creationflags=SEM_JANELA,
                              stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return None


def _q(s):
    return s.replace("'", "''")


def pasta_especial(nome):
    r = _ps(f"[Environment]::GetFolderPath('{nome}')")
    p = r.stdout.strip() if r and r.returncode == 0 else ""
    if p:
        return p
    return os.path.join(os.path.expanduser("~"), "Desktop") if nome == "Desktop" else os.path.join(
        os.environ.get("APPDATA", ""), "Microsoft", "Windows", "Start Menu", "Programs")


def criar_atalho(lnk, alvo, pasta, icone):
    _ps(f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{_q(lnk)}');$s.TargetPath='{_q(alvo)}';"
        f"$s.WorkingDirectory='{_q(pasta)}';$s.IconLocation='{_q(icone)},0';"
        f"$s.Description='RADEON - foco no Blender, comissões e ranking';$s.Save()")


def atalhos():
    return [os.path.join(pasta_especial("Desktop"), "RADEON.lnk"),
            os.path.join(pasta_especial("Programs"), "RADEON.lnk")]


def fechar_radeon(pasta):
    """Fecha o app e o servidor que rodam DESTA pasta (para poder trocar os arquivos)."""
    eu = f"{os.getpid()},{os.getppid()}"                  # nao fecha o proprio desinstalador (e o pai do PyInstaller)
    _ps("$eu=@(" + eu + "); Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and "
        "$_.ExecutablePath.StartsWith('" + _q(os.path.abspath(pasta)) + "', 'OrdinalIgnoreCase') -and "
        "($eu -notcontains $_.ProcessId) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }")


def instalado_em():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, CHAVE_DESINST) as k:
            return winreg.QueryValueEx(k, "InstallLocation")[0]
    except OSError:
        return ""


def tamanho_kb(pasta):
    t = 0
    for raiz, _, arqs in os.walk(pasta):
        for a in arqs:
            try:
                t += os.path.getsize(os.path.join(raiz, a))
            except OSError:
                pass
    return t // 1024


# ------------------------------------------------------------------ instalar / desinstalar (sem interface)
def instalar(pasta, desktop=True, menu=True, iniciar_com_windows=False, blender=True, aviso=None):
    aviso = aviso or (lambda t, f=None: None)
    pasta = os.path.abspath(pasta)
    os.makedirs(pasta, exist_ok=True)
    aviso("Fechando o RADEON, se estiver aberto…", None)
    fechar_radeon(pasta)
    time.sleep(0.4)
    with zipfile.ZipFile(recurso("payload.zip")) as z:
        nomes = [n for n in z.namelist() if not n.endswith("/")]
        for i, n in enumerate(nomes):
            alvo = os.path.join(pasta, *n.split("/"))
            if os.path.basename(n) in DADOS and os.path.exists(alvo):
                continue                                  # nunca sobrescreve dados de quem usa
            os.makedirs(os.path.dirname(alvo), exist_ok=True)
            for tentativa in range(10):
                try:
                    with z.open(n) as src, open(alvo + ".novo", "wb") as dst:
                        shutil.copyfileobj(src, dst)
                    os.replace(alvo + ".novo", alvo)
                    break
                except PermissionError:                   # arquivo ainda preso pelo app fechando
                    time.sleep(0.5)
            else:
                raise RuntimeError(f"não consegui gravar {n}. Feche o RADEON e tente de novo.")
            if i % 25 == 0 or i == len(nomes) - 1:
                aviso(f"Copiando arquivos… {i + 1}/{len(nomes)}", (i + 1) / len(nomes) * 0.85)
    exe = os.path.join(pasta, "RADEON.exe")
    icone = os.path.join(pasta, "radeon.ico")
    if not os.path.exists(icone):
        icone = exe

    aviso("Criando o desinstalador…", 0.88)
    desinst = os.path.join(pasta, "Desinstalar RADEON.exe")
    if getattr(sys, "frozen", False) and os.path.abspath(sys.executable) != os.path.abspath(desinst):
        try:
            shutil.copy2(sys.executable, desinst)
        except OSError:
            pass
    try:
        versao = json.load(open(os.path.join(pasta, ".radeon_versao.json"), encoding="utf-8")).get("sha", "")[:7]
    except (OSError, ValueError):
        versao = ""
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, CHAVE_DESINST) as k:
        for nome, val in (("DisplayName", "RADEON"), ("Publisher", "RADEON"), ("DisplayIcon", icone),
                          ("DisplayVersion", versao or "1.0"), ("InstallLocation", pasta),
                          ("UninstallString", f'"{desinst}" --desinstalar'),
                          ("QuietUninstallString", f'"{desinst}" --desinstalar --silencioso')):
            winreg.SetValueEx(k, nome, 0, winreg.REG_SZ, val)
        winreg.SetValueEx(k, "NoModify", 0, winreg.REG_DWORD, 1)
        winreg.SetValueEx(k, "NoRepair", 0, winreg.REG_DWORD, 1)
        winreg.SetValueEx(k, "EstimatedSize", 0, winreg.REG_DWORD, tamanho_kb(pasta))

    aviso("Criando atalhos…", 0.92)
    lnk_desk, lnk_menu = atalhos()
    for quer, lnk in ((desktop, lnk_desk), (menu, lnk_menu)):
        if quer:
            criar_atalho(lnk, exe, pasta, icone)
        elif os.path.exists(lnk):
            os.remove(lnk)
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, CHAVE_RUN) as k:
        if iniciar_com_windows:
            winreg.SetValueEx(k, "RADEON", 0, winreg.REG_SZ, f'"{exe}"')
        else:
            try:
                winreg.DeleteValue(k, "RADEON")
            except OSError:
                pass

    if blender:
        aviso("Instalando o add-on no Blender…", 0.96)
        try:
            sys.path.insert(0, pasta)
            import instalador as addon                     # o da pasta instalada
            if addon.versoes():
                addon.instalar(os.path.join(pasta, "comissoes_addon.py"))
        except Exception:
            pass                                           # o app tambem oferece instalar depois
    aviso("Pronto!", 1.0)
    return exe


def desinstalar(pasta, apagar_dados=False):
    pasta = os.path.abspath(pasta)
    fechar_radeon(pasta)
    time.sleep(0.5)
    for lnk in atalhos():
        try:
            os.remove(lnk)
        except OSError:
            pass
    for chave, valor in ((CHAVE_RUN, "RADEON"),):
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, chave, 0, winreg.KEY_SET_VALUE) as k:
                winreg.DeleteValue(k, valor)
        except OSError:
            pass
    try:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, CHAVE_DESINST)
    except OSError:
        pass
    guardar = set() if apagar_dados else {os.path.join(pasta, d) for d in DADOS}
    if not apagar_dados:
        guardar.add(os.path.join(pasta, "servidor", "dados"))
    eu = os.path.abspath(sys.executable) if getattr(sys, "frozen", False) else ""
    for raiz, dirs, arqs in os.walk(pasta, topdown=False):
        if any(raiz == g or raiz.startswith(g + os.sep) for g in guardar):
            continue
        for a in arqs:
            p = os.path.join(raiz, a)
            if p in guardar or p == eu:
                continue
            try:
                os.remove(p)
            except OSError:
                pass
        try:
            os.rmdir(raiz)
        except OSError:
            pass
    if eu and os.path.dirname(eu) == pasta:                # o desinstalador se apaga depois de fechar
        resto = f'"{pasta}"' if apagar_dados else f'"{eu}"'
        cmd = (f'ping -n 6 127.0.0.1 >nul & del /f /q "{eu}" & '
               + (f'rmdir /s /q {resto}' if apagar_dados else f'rmdir "{pasta}"'))
        # texto direto (lista faria o Python escapar as aspas de um jeito que o cmd nao entende)
        subprocess.Popen(f'cmd /c "{cmd}"', creationflags=SEM_JANELA | 0x00000008, close_fds=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


# ------------------------------------------------------------------ interface
class Botao(tk.Canvas):
    def __init__(self, master, texto, cmd, tipo="red", w=150, h=38):
        w, h = int(w * ESCALA), int(h * ESCALA)
        super().__init__(master, width=w, height=h, bg=master["bg"], highlightthickness=0, bd=0, cursor="hand2")
        self.texto, self.cmd, self.tipo, self.w, self.h, self.ativo, self.hover = texto, cmd, tipo, w, h, True, False
        self.bind("<Enter>", lambda e: self._h(True))
        self.bind("<Leave>", lambda e: self._h(False))
        self.bind("<Button-1>", lambda e: self.ativo and self.cmd())
        self.draw()

    def _h(self, v):
        self.hover = v
        self.draw()

    def set(self, texto=None, ativo=None):
        if texto is not None:
            self.texto = texto
        if ativo is not None:
            self.ativo = ativo
            self.configure(cursor="hand2" if ativo else "arrow")
        self.draw()

    def draw(self):
        self.delete("all")
        w, h, r = self.w, self.h, int(8 * ESCALA)
        if self.tipo == "red":
            fill = (RED_HOVER if self.hover else RED) if self.ativo else "#4a1018"
            fg = TXT if self.ativo else "#a07078"
            out = fill
        else:
            fill = CARD2 if self.hover and self.ativo else CARD
            fg, out = (TXT if self.ativo else MUTED), LINE
        pts = [r, 0, w - r, 0, w, 0, w, r, w, h - r, w, h, w - r, h, r, h, 0, h, 0, h - r, 0, r, 0, 0]
        self.create_polygon(pts, smooth=True, fill=fill, outline=out)
        self.create_text(w // 2, h // 2, text=self.texto, fill=fg, font=(UI_FONT, 10, "bold"))


class Opcao(tk.Frame):
    def __init__(self, master, titulo, sub, valor=True):
        super().__init__(master, bg=CARD, cursor="hand2")
        self.v = valor
        self.cx = tk.Canvas(self, width=20, height=20, bg=CARD, highlightthickness=0, bd=0)
        self.cx.pack(side="left", padx=(12, 10), pady=8)
        txt = tk.Frame(self, bg=CARD)
        txt.pack(side="left", fill="x", expand=True, pady=6)
        a = tk.Label(txt, text=titulo, bg=CARD, fg=TXT, font=(UI_FONT, 10), anchor="w")
        a.pack(fill="x")
        b = tk.Label(txt, text=sub, bg=CARD, fg=MUTED, font=(UI_FONT, 8), anchor="w")
        b.pack(fill="x")
        for w in (self, self.cx, txt, a, b):
            w.bind("<Button-1>", lambda e: self.trocar())
        self.draw()

    def trocar(self):
        self.v = not self.v
        self.draw()

    def draw(self):
        c = self.cx
        c.delete("all")
        if self.v:
            c.create_rectangle(1, 1, 19, 19, fill=RED, outline=RED)
            c.create_line(5, 10, 9, 14, 15, 6, fill=TXT, width=2)
        else:
            c.create_rectangle(1, 1, 19, 19, fill=BG, outline=LINE)


class Janela:
    W, H = 600, 500

    def __init__(self, modo="instalar"):
        self.modo = modo
        self.q = queue.Queue()
        r = self.root = tk.Tk()
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            pass
        r.title("Instalar RADEON" if modo == "instalar" else "Desinstalar RADEON")
        r.overrideredirect(True)
        r.configure(bg=RED)
        try:
            r.iconbitmap(recurso("radeon.ico"))
        except tk.TclError:
            pass
        global ESCALA
        ESCALA = max(1.0, r.winfo_fpixels("1i") / 96)
        self.W, self.H = int(self.W * ESCALA), int(self.H * ESCALA)
        x = (r.winfo_screenwidth() - self.W) // 2
        y = (r.winfo_screenheight() - self.H) // 2
        r.geometry(f"{self.W}x{self.H}+{x}+{y}")
        self.box = tk.Frame(r, bg=BG)
        self.box.place(x=1, y=1, width=self.W - 2, height=self.H - 2)
        r.after(10, self._mostrar_na_barra)

        topo = tk.Frame(self.box, bg=BG, height=44)
        topo.pack(fill="x")
        tk.Frame(self.box, bg=RED, height=2).place(x=0, y=0, relwidth=1)
        tk.Label(topo, text=("INSTALADOR" if modo == "instalar" else "DESINSTALADOR"), bg=BG, fg=MUTED,
                 font=(MONO, 8)).pack(side="left", padx=18, pady=(14, 0))
        fechar = tk.Label(topo, text="✕", bg=BG, fg=MUTED, font=(UI_FONT, 11), cursor="hand2")
        fechar.pack(side="right", padx=14, pady=(10, 0))
        fechar.bind("<Button-1>", lambda e: self.sair())
        fechar.bind("<Enter>", lambda e: fechar.configure(fg=RED))
        fechar.bind("<Leave>", lambda e: fechar.configure(fg=MUTED))
        for w in (topo,) + tuple(topo.winfo_children()[:1]):
            w.bind("<ButtonPress-1>", self._ini_arrastar)
            w.bind("<B1-Motion>", self._arrastar)

        logo = tk.Frame(self.box, bg=BG)
        logo.pack(anchor="w", padx=30, pady=(6, 0))
        try:
            self.png = tk.PhotoImage(file=recurso("radeon.png"))
            tk.Label(logo, image=self.png, bg=BG).pack(side="left", padx=(0, 12))
        except tk.TclError:
            pass
        tl = tk.Frame(logo, bg=BG)
        tl.pack(side="left")
        nm = tk.Frame(tl, bg=BG)
        nm.pack(anchor="w")
        tk.Label(nm, text="RADE", bg=BG, fg=TXT, font=(NUM_FONT, 28, "bold"), bd=0, padx=0).pack(side="left")
        tk.Label(nm, text="ON", bg=BG, fg=RED, font=(NUM_FONT, 28, "bold"), bd=0, padx=0).pack(side="left")
        tk.Label(tl, text="▸ FOCO NO BLENDER · COMISSÕES · RANKING · VOZ", bg=BG, fg=MUTED,
                 font=(MONO, 8)).pack(anchor="w")

        self.corpo = tk.Frame(self.box, bg=BG)
        self.corpo.pack(fill="both", expand=True, padx=30, pady=(18, 0))
        self.rodape = tk.Frame(self.box, bg=BG)
        self.rodape.pack(fill="x", padx=30, pady=20)
        (self.tela_opcoes if modo == "instalar" else self.tela_desinstalar)()

    # ---- janela sem borda: arrastar e aparecer na barra de tarefas
    def _mostrar_na_barra(self):
        try:
            u = ctypes.windll.user32
            h = u.GetParent(self.root.winfo_id())
            est = u.GetWindowLongW(h, -20)
            u.SetWindowLongW(h, -20, (est & ~0x80) | 0x40000)    # tira TOOLWINDOW, poe APPWINDOW
            self.root.withdraw()
            self.root.after(10, self.root.deiconify)
        except Exception:
            pass

    def _ini_arrastar(self, e):
        self._dx, self._dy = e.x_root - self.root.winfo_x(), e.y_root - self.root.winfo_y()

    def _arrastar(self, e):
        self.root.geometry(f"+{e.x_root - self._dx}+{e.y_root - self._dy}")

    def limpar(self):
        for f in (self.corpo, self.rodape):
            for w in f.winfo_children():
                w.destroy()

    def caber(self):
        """Cresce a janela ate caber tudo (fontes maiores com escala de tela do Windows)."""
        self.root.update_idletasks()
        precisa = sum(w.winfo_reqheight() for w in self.box.pack_slaves()) + int(70 * ESCALA)
        if precisa > self.H:
            self.H = min(precisa, self.root.winfo_screenheight() - 80)
            x = self.root.winfo_x()
            y = max(20, (self.root.winfo_screenheight() - self.H) // 2)
            self.root.geometry(f"{self.W}x{self.H}+{x}+{y}")
            self.box.place_configure(height=self.H - 2)

    def sair(self):
        if getattr(self, "trabalhando", False):
            return
        self.root.destroy()

    # ---- telas
    def tela_opcoes(self):
        self.limpar()
        ja = instalado_em()
        tk.Label(self.corpo, text=("Atualizar o RADEON" if ja else "Bem-vindo ao RADEON"), bg=BG, fg=TXT,
                 font=(UI_FONT, 14, "bold"), anchor="w").pack(fill="x")
        tk.Label(self.corpo, text=("Seus dados, sua conta e suas chaves continuam como estão." if ja else
                                   "Cronômetro de foco no Blender, fila de comissões, ranking com os amigos e "
                                   "um companheiro que fala com você."),
                 bg=BG, fg=MUTED, font=(UI_FONT, 9), anchor="w", justify="left", wraplength=int(530 * ESCALA)).pack(fill="x")
        tk.Label(self.corpo, text="PASTA", bg=BG, fg=MUTED, font=(MONO, 8)).pack(anchor="w", pady=(14, 2))
        lin = tk.Frame(self.corpo, bg=BG)
        lin.pack(fill="x")
        self.pasta = tk.StringVar(value=ja or PASTA_PADRAO)
        e = tk.Entry(lin, textvariable=self.pasta, bg=CARD, fg=TXT, insertbackground=TXT, relief="flat",
                     font=(UI_FONT, 9), highlightthickness=1, highlightbackground=LINE, highlightcolor=RED)
        e.pack(side="left", fill="x", expand=True, ipady=6)
        Botao(lin, "Alterar…", self.escolher, "ghost", 90, 32).pack(side="left", padx=(8, 0))
        ops = tk.Frame(self.corpo, bg=BG)
        ops.pack(fill="x", pady=(12, 0))
        self.op_desk = Opcao(ops, "Atalho na área de trabalho", "ícone do RADEON na sua tela inicial")
        self.op_menu = Opcao(ops, "Atalho no Menu Iniciar", "pra achar digitando RADEON")
        self.op_win = Opcao(ops, "Abrir junto com o Windows", "o cronômetro já fica pronto quando você liga o PC",
                            False)
        self.op_bl = Opcao(ops, "Instalar o add-on no Blender", "detecta entregas, renders e exportações")
        for o in (self.op_desk, self.op_menu, self.op_win, self.op_bl):
            o.pack(fill="x", pady=2)
        self.bt = Botao(self.rodape, "ATUALIZAR" if ja else "INSTALAR", self.comecar, "red", 160, 40)
        self.bt.pack(side="right")
        Botao(self.rodape, "Cancelar", self.sair, "ghost", 100, 40).pack(side="right", padx=8)
        tk.Label(self.rodape, text="sem administrador · atualiza sozinho pelo GitHub", bg=BG, fg=MUTED,
                 font=(UI_FONT, 8)).pack(side="left")
        self.caber()

    def escolher(self):
        p = filedialog.askdirectory(parent=self.root, initialdir=os.path.dirname(self.pasta.get()))
        if p:
            p = os.path.normpath(p)
            self.pasta.set(p if os.path.basename(p).upper() == NOME else os.path.join(p, NOME))

    def tela_progresso(self, titulo):
        self.limpar()
        tk.Label(self.corpo, text=titulo, bg=BG, fg=TXT, font=(UI_FONT, 14, "bold"), anchor="w").pack(fill="x")
        self.st = tk.Label(self.corpo, text="Preparando…", bg=BG, fg=MUTED, font=(UI_FONT, 9), anchor="w")
        self.st.pack(fill="x", pady=(4, 14))
        self.barra = tk.Canvas(self.corpo, height=8, bg=CARD, highlightthickness=0, bd=0)
        self.barra.pack(fill="x")
        self.frac, self.alvo, self.t0 = 0.0, 0.0, time.time()

    def _anima(self):
        if not self.barra.winfo_exists():
            return
        self.frac += (self.alvo - self.frac) * 0.15
        w = max(self.barra.winfo_width(), 1)
        self.barra.delete("all")
        self.barra.create_rectangle(0, 0, int(w * self.frac), 8, fill=RED, width=0)
        try:
            while True:
                k, *a = self.q.get_nowait()
                if k == "aviso":
                    self.st.configure(text=a[0])
                    if a[1] is not None:
                        self.alvo = a[1]
                elif k == "ok":
                    self.trabalhando = False
                    return self.root.after(300, lambda: self.tela_fim(a[0]))
                elif k == "erro":
                    self.trabalhando = False
                    return self.tela_erro(a[0])
        except queue.Empty:
            pass
        self.root.after(16, self._anima)

    def comecar(self):
        pasta = self.pasta.get().strip()
        if not pasta:
            return
        ops = dict(desktop=self.op_desk.v, menu=self.op_menu.v, iniciar_com_windows=self.op_win.v,
                   blender=self.op_bl.v)
        self.tela_progresso("Instalando…")
        self.trabalhando = True

        def job():
            try:
                exe = instalar(pasta, aviso=lambda t, f=None: self.q.put(("aviso", t, f)), **ops)
                self.q.put(("ok", exe))
            except Exception as e:
                self.q.put(("erro", str(e) or e.__class__.__name__))
        threading.Thread(target=job, daemon=True).start()
        self._anima()

    def tela_fim(self, exe):
        self.limpar()
        tk.Label(self.corpo, text="✓", bg=BG, fg=OK, font=(UI_FONT, 30, "bold")).pack(anchor="w")
        tk.Label(self.corpo, text="RADEON instalado!", bg=BG, fg=TXT, font=(UI_FONT, 14, "bold"),
                 anchor="w").pack(fill="x")
        tk.Label(self.corpo, text="Toda vez que abrir, ele procura atualização no GitHub e já abre na versão "
                                  "mais nova. Crie sua conta na primeira tela.",
                 bg=BG, fg=MUTED, font=(UI_FONT, 9), anchor="w", justify="left", wraplength=int(530 * ESCALA)).pack(fill="x")
        self.op_abrir = Opcao(self.corpo, "Abrir o RADEON agora", "")
        self.op_abrir.pack(fill="x", pady=(16, 0))

        def concluir():
            if self.op_abrir.v:
                subprocess.Popen([exe], cwd=os.path.dirname(exe), close_fds=True)
            self.root.destroy()
        Botao(self.rodape, "CONCLUIR", concluir, "red", 160, 40).pack(side="right")

    def tela_erro(self, msg):
        self.limpar()
        tk.Label(self.corpo, text="Não deu pra terminar", bg=BG, fg=RED, font=(UI_FONT, 14, "bold"),
                 anchor="w").pack(fill="x")
        tk.Label(self.corpo, text=msg, bg=BG, fg=MUTED, font=(UI_FONT, 9), anchor="w", justify="left",
                 wraplength=int(530 * ESCALA)).pack(fill="x", pady=(6, 0))
        Botao(self.rodape, "Tentar de novo", self.tela_opcoes if self.modo == "instalar"
              else self.tela_desinstalar, "red", 160, 40).pack(side="right")
        Botao(self.rodape, "Fechar", self.root.destroy, "ghost", 100, 40).pack(side="right", padx=8)

    def tela_desinstalar(self):
        self.limpar()
        pasta = instalado_em() or os.path.dirname(os.path.abspath(sys.executable))
        tk.Label(self.corpo, text="Desinstalar o RADEON?", bg=BG, fg=TXT, font=(UI_FONT, 14, "bold"),
                 anchor="w").pack(fill="x")
        tk.Label(self.corpo, text=f"Tira o app, os atalhos e o item de \"Aplicativos instalados\".\n{pasta}",
                 bg=BG, fg=MUTED, font=(UI_FONT, 9), anchor="w", justify="left", wraplength=int(530 * ESCALA)).pack(fill="x")
        self.op_dados = Opcao(self.corpo, "Apagar também meus dados",
                              "comissões, horas, conta, chaves e o que o RADEON aprendeu (não tem volta)", False)
        self.op_dados.pack(fill="x", pady=(16, 0))

        def ir():
            apagar = self.op_dados.v
            self.tela_progresso("Desinstalando…")
            self.trabalhando = True

            def job():
                try:
                    self.q.put(("aviso", "Fechando o RADEON e tirando os arquivos…", 0.5))
                    desinstalar(pasta, apagar)
                    self.q.put(("aviso", "Pronto.", 1.0))
                    time.sleep(0.5)
                    self.q.put(("ok", ""))
                except Exception as e:
                    self.q.put(("erro", str(e)))
            threading.Thread(target=job, daemon=True).start()
            self._anima()
        self.tela_fim = lambda _exe: self._fim_desinst(apagar_dados=self.op_dados.v)
        Botao(self.rodape, "DESINSTALAR", ir, "red", 160, 40).pack(side="right")
        Botao(self.rodape, "Cancelar", self.sair, "ghost", 100, 40).pack(side="right", padx=8)

    def _fim_desinst(self, apagar_dados):
        self.limpar()
        tk.Label(self.corpo, text="RADEON desinstalado.", bg=BG, fg=TXT, font=(UI_FONT, 14, "bold"),
                 anchor="w").pack(fill="x")
        tk.Label(self.corpo, text=("Seus dados foram apagados." if apagar_dados else
                                   "Seus dados ficaram guardados na pasta: se instalar de novo, está tudo lá."),
                 bg=BG, fg=MUTED, font=(UI_FONT, 9), anchor="w").pack(fill="x")
        Botao(self.rodape, "FECHAR", self.root.destroy, "red", 160, 40).pack(side="right")

    def rodar(self):
        self.root.mainloop()


def main():
    args = sys.argv[1:]
    modo = "desinstalar" if "--desinstalar" in args else "instalar"
    if "--silencioso" in args:                             # para scripts: sem janela
        if modo == "desinstalar":
            desinstalar(instalado_em() or os.path.dirname(os.path.abspath(sys.executable)), "--apagar-dados" in args)
        else:
            pasta = next((a.split("=", 1)[1] for a in args if a.startswith("--pasta=")), PASTA_PADRAO)
            instalar(pasta, desktop="--sem-atalhos" not in args, menu="--sem-atalhos" not in args,
                     blender="--sem-blender" not in args)
        return
    Janela(modo).rodar()


if __name__ == "__main__":
    main()
