"""Tela de carregamento do RADEON: atualiza pelo GitHub, liga o servidor e puxa os dados da conta
antes de abrir o app. Roda ANTES de importar o app, para o codigo novo ja valer nesta abertura."""

import ctypes
import json
import os
import queue
import sys
import threading
import time
import tkinter as tk

PASTA = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("C3D_DATA_DIR") or PASTA

BG, CARD, LINE = "#0c0c0e", "#1a1a1c", "#3a3a3f"
RED, TXT, MUTED, OK, AMARELO = "#ff4417", "#dcdcdc", "#8c8c92", "#3ddc84", "#ffb020"
try:                                   # cor do tema escolhida em Ajustes > Aparencia
    with open(os.path.join(DATA_DIR, "config.json"), encoding="utf-8") as _f:
        _tema = str(json.load(_f).get("tema_cor") or "").strip().lower()
    if len(_tema) == 7 and _tema.startswith("#") and all(ch in "0123456789abcdef" for ch in _tema[1:]):
        RED = _tema
except (OSError, ValueError, AttributeError):
    pass
NUM_FONT, UI_FONT, MONO = "Bahnschrift", "Segoe UI", "Cascadia Mono"
MUTEX = "Local\\Comissoes3D_single_instance"

ETAPAS = ["Atualizações", "Servidor do ranking", "Sua conta e seus dados", "Abrindo o painel"]


def app_aberto():
    if os.name != "nt":
        return False
    k = ctypes.windll.kernel32
    h = k.OpenMutexW(0x00100000, False, MUTEX)            # SYNCHRONIZE
    if h:
        k.CloseHandle(h)
        return True
    return False


class Carregamento:
    def __init__(self):
        self.q = queue.Queue()
        self.root = tk.Tk()
        r = self.root
        r.withdraw()
        r.title("RADEON · carregando")
        r.overrideredirect(True)
        r.configure(bg=RED)
        r.attributes("-topmost", True)
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            pass
        ico = os.path.join(PASTA, "radeon.ico")
        if os.path.exists(ico):
            try:
                r.iconbitmap(ico)
            except tk.TclError:
                pass
        esc = max(1.0, r.winfo_fpixels("1i") / 96)              # escala de tela do Windows
        W, H = int(500 * esc), int(330 * esc)
        x = (r.winfo_screenwidth() - W) // 2
        y = (r.winfo_screenheight() - H) // 2
        r.geometry(f"{W}x{H}+{x}+{y}")

        box = tk.Frame(r, bg=BG)
        box.place(x=1, y=1, width=W - 2, height=H - 2)
        tk.Frame(box, bg=RED, height=3).pack(fill="x")
        topo = tk.Frame(box, bg=BG)
        topo.pack(anchor="w", padx=28, pady=(22, 0))
        tk.Label(topo, text="RADE", bg=BG, fg=TXT, font=(NUM_FONT, 30, "bold"), bd=0, padx=0).pack(side="left")
        tk.Label(topo, text="ON", bg=BG, fg=RED, font=(NUM_FONT, 30, "bold"), bd=0, padx=0).pack(side="left")
        tk.Label(box, text="✛  FOCO NO BLENDER · COMISSÕES · RANKING", bg=BG, fg=MUTED,
                 font=(MONO, 8)).pack(anchor="w", padx=30)

        lista = tk.Frame(box, bg=BG)
        lista.pack(fill="x", padx=30, pady=(18, 0))
        self.linhas = []
        for nome in ETAPAS:
            f = tk.Frame(lista, bg=BG)
            f.pack(fill="x", pady=1)
            m = tk.Label(f, text="○", bg=BG, fg=LINE, font=(UI_FONT, 10, "bold"), width=2, anchor="w")
            m.pack(side="left")
            n = tk.Label(f, text=nome, bg=BG, fg=MUTED, font=(UI_FONT, 10))
            n.pack(side="left")
            d = tk.Label(f, text="", bg=BG, fg=MUTED, font=(UI_FONT, 9))
            d.pack(side="right")
            self.linhas.append((m, n, d))

        self.barra = tk.Canvas(box, bg=CARD, height=6, highlightthickness=0, bd=0)
        self.barra.pack(fill="x", padx=30, pady=(18, 6))
        self.status = tk.Label(box, text="Iniciando…", bg=BG, fg=TXT, font=(UI_FONT, 9), anchor="w")
        self.status.pack(fill="x", padx=30)
        self.rodape = tk.Label(box, text="", bg=BG, fg=MUTED, font=(MONO, 8), anchor="e")
        self.rodape.pack(side="bottom", fill="x", padx=16, pady=8)

        self.frac = 0.0          # progresso geral desenhado
        self.alvo = 0.0
        self.indet = False       # barra "andando" (sem saber o total)
        self.t0 = time.time()
        self.fim = False
        self.etapa = -1
        self.sub = None
        self.resultado = {}

    # ---- desenho
    def _desenhar(self):
        c = self.barra
        w = max(c.winfo_width(), 1)
        c.delete("all")
        self.frac += (self.alvo - self.frac) * 0.18
        c.create_rectangle(0, 0, int(w * self.frac), 6, fill=RED, width=0)
        if self.indet and not self.fim:
            p = ((time.time() - self.t0) * 0.9) % 1.4 - 0.2
            a = int(w * self.frac + (w - w * self.frac) * max(p, 0))
            c.create_rectangle(a, 0, min(a + 60, w), 6, fill="#5a0a14", width=0)

    def _marcar(self, i, estado, detalhe=""):
        m, n, d = self.linhas[i]
        cor, sim = {"rodando": (RED, "◉"), "ok": (OK, "✓"), "aviso": (AMARELO, "!"), "pulado": (MUTED, "–")}[estado]
        m.configure(text=sim, fg=cor)
        n.configure(fg=TXT if estado == "rodando" else (TXT if estado == "ok" else MUTED))
        d.configure(text=detalhe[:46], fg=AMARELO if estado == "aviso" else MUTED)

    def _loop(self):
        try:
            while True:
                k, *a = self.q.get_nowait()
                if k == "etapa":
                    i, estado, det = a
                    self._marcar(i, estado, det)
                    if estado == "rodando":
                        self.etapa, self.sub = i, None
                    self.alvo = max(self.alvo, (i + (1 if estado != "rodando" else 0.15)) / len(ETAPAS))
                elif k == "texto":
                    self.status.configure(text=a[0])
                    if a[1] is not None and self.etapa >= 0:
                        self.alvo = (self.etapa + 0.15 + 0.8 * a[1]) / len(ETAPAS)
                    self.indet = a[1] is None
                elif k == "rodape":
                    self.rodape.configure(text=a[0])
                elif k == "fim":
                    self.fim = True
                    self.alvo = 1.0
        except queue.Empty:
            pass
        self._desenhar()
        if self.fim and self.frac > 0.985 and time.time() - self.t0 > 1.4:
            self.root.after(250, self.root.destroy)
            return
        self.root.after(16, self._loop)

    # ---- trabalho (thread)
    def _trabalho(self):
        q = self.q

        def texto(t, f=None):
            q.put(("texto", t, f))

        # 1) atualizacao
        q.put(("etapa", 0, "rodando", ""))
        try:
            import atualizador
            v = atualizador.versao_instalada(PASTA)
            q.put(("rodape", f"versão {atualizador.hash_curto(v.get('sha'))}"))
            mudou, msg = atualizador.atualizar(PASTA, texto)
            self.resultado["atualizou"] = mudou
            v = atualizador.versao_instalada(PASTA)
            q.put(("rodape", f"versão {atualizador.hash_curto(v.get('sha'))}"))
            q.put(("etapa", 0, "ok", f"{len(mudou)} arquivo(s) novo(s)" if mudou else "em dia"))
        except Exception as e:                              # sem internet etc: abre a versao atual
            q.put(("etapa", 0, "aviso", str(e) or "não consegui verificar"))

        # 2) servidor + 3) conta
        try:
            import rank_cliente as rc
            c = rc.Conta(DATA_DIR)          # ja troca pro servidor online quando ele existir
            conta = {"token": c.token}
            serv = c.servidor
            q.put(("etapa", 1, "rodando", ""))
            if rc.servidor_local(serv):
                texto("Ligando o servidor do ranking…")
                rc.garantir_servidor(serv, os.path.join(PASTA, "..", "servidor"))
                ok = rc.servidor_responde(serv, 3)
            else:
                texto("Conectando ao ranking online…")
                ok = rc.servidor_responde(serv, 6)
                if not ok:       # servidor gratis dormindo: acorda em ~1 min
                    texto("Acordando o servidor online (até 1 min na 1ª vez do dia)…")
                    ok = rc.servidor_responde(serv, 50)
            q.put(("etapa", 1, "ok" if ok else "aviso", "conectado" if ok else "fora do ar, abro mesmo assim"))

            q.put(("etapa", 2, "rodando", ""))
            if conta.get("token") and ok:
                texto("Puxando seu perfil e seus números…")
                try:
                    eu = rc.Api(serv, conta["token"]).eu()
                    nome = (eu.get("nome") or eu.get("usuario") or "").split(" ")[0]
                    self.resultado["perfil"] = eu
                    q.put(("etapa", 2, "ok", f"oi, {nome}!" if nome else "pronto"))
                except rc.ErroApi as e:
                    q.put(("etapa", 2, "aviso", "sessão expirou: entre de novo" if e.status == 401 else str(e)))
            elif conta.get("token"):
                q.put(("etapa", 2, "aviso", "sem servidor: uso os dados deste PC"))
            else:
                q.put(("etapa", 2, "pulado", "entre na sua conta"))
        except Exception as e:
            q.put(("etapa", 1, "aviso", str(e)[:40]))

        q.put(("etapa", 3, "rodando", ""))
        texto("Abrindo o RADEON…")
        q.put(("etapa", 3, "ok", ""))
        q.put(("fim",))

    def rodar(self):
        self.root.deiconify()
        self.root.update()
        threading.Thread(target=self._trabalho, daemon=True).start()
        self._loop()
        self.root.mainloop()
        return self.resultado


def rodar(argv=None):
    """Mostra a tela e faz tudo. Nunca impede o app de abrir: qualquer erro so vai pro erro.log."""
    argv = sys.argv[1:] if argv is None else argv
    if "--reiniciando" in argv:                            # o app velho ainda esta fechando
        fim = time.time() + 10
        while app_aberto() and time.time() < fim:
            time.sleep(0.2)
    if app_aberto() or "--sem-carregamento" in argv:
        return {}
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("RADEON.App")
    except Exception:
        pass
    try:
        return Carregamento().rodar()
    except Exception:
        import traceback
        try:
            with open(os.path.join(DATA_DIR, "erro.log"), "a", encoding="utf-8") as f:
                f.write(time.strftime("%Y-%m-%d %H:%M:%S") + " (carregamento)\n" + traceback.format_exc() + "\n")
        except OSError:
            pass
        return {}
