"""Pop-up do RADEON: aviso personalizado no canto da tela (no lugar da notificacao do Windows).

- Cartao escuro com cantos redondos, faixa colorida do tipo do aviso, icone, titulo, texto e botoes.
- Entra deslizando, some sozinho (barra de tempo embaixo) e pausa com o mouse em cima.
- Varios avisos empilham de baixo pra cima. Nao rouba o foco (o Blender continua em foco).
"""

import tkinter as tk

import winapi

KEY = "#010203"            # cor "transparente" (cantos fora do cartao)
LARGURA = 384
MARGEM = 14
ESPACO = 10

TIPOS = {                  # cor de destaque, simbolo, rotulo
    "ok": ("#22dd55", "✔", "ENTREGA"),
    "pergunta": ("#e0182d", "?", "CONFIRMAR"),
    "rank": ("#ffcc33", "▲", "RANKING"),
    "aviso": ("#ff9f1a", "!", "AVISO"),
    "info": ("#e0182d", "i", "RADEON"),
    "voz": ("#ff4d5e", "◉", "FALANDO"),
}


class Popups:
    """Gerencia a pilha de pop-ups. Use app.popups.mostrar(...)."""

    def __init__(self, app, ui):
        self.app, self.ui, self.ativos = app, ui, []

    def mostrar(self, titulo, texto="", tipo="info", botoes=(), timeout=8.0, tag=None, ao_clicar=None):
        """botoes: [(texto, funcao, principal?)] . tag: troca um aviso anterior com a mesma tag."""
        if tag:
            self.fechar(tag, animar=False)
        while len(self.ativos) >= 4:                       # no maximo 4 na tela
            self.ativos[-1].fechar(animar=False)
        try:
            p = _Popup(self, titulo, texto, tipo, botoes, timeout, tag, ao_clicar)
        except tk.TclError:
            return None
        self.ativos.insert(0, p)
        self.arrumar()
        return p

    def fechar(self, tag, animar=True):
        for p in list(self.ativos):
            if p.tag == tag:
                p.fechar(animar)

    def fechar_todos(self):
        for p in list(self.ativos):
            p.fechar(False)

    def _saiu(self, p):
        if p in self.ativos:
            self.ativos.remove(p)
            self.arrumar()

    def arrumar(self):
        """Empilha de baixo pra cima, acima da barra de tarefas."""
        try:
            _, _, dir_, baixo = winapi.work_area()
        except Exception:
            dir_, baixo = self.app.root.winfo_screenwidth(), self.app.root.winfo_screenheight() - 48
        y = baixo - MARGEM
        for p in self.ativos:
            y -= p.h
            p.alvo(dir_ - LARGURA - MARGEM, y)
            y -= ESPACO


class _Popup:
    def __init__(self, mgr, titulo, texto, tipo, botoes, timeout, tag, ao_clicar):
        U = mgr.ui
        self.mgr, self.tag, self.ao_clicar = mgr, tag, ao_clicar
        self.cor, simbolo, rotulo = TIPOS.get(tipo, TIPOS["info"])
        if self.cor in ("#e0182d", "#ff4d5e"):             # vermelho padrao -> cor do tema
            self.cor = U.RED if self.cor == "#e0182d" else U.ACCENT_TXT
        self.total = self.resta = max(2.0, float(timeout or 8))
        self.fechando, self.x, self.y, self.ty, self.alpha = False, None, None, None, 0.0
        self.desliza = 34

        w = self.win = tk.Toplevel(mgr.app.root)
        w.withdraw()
        w.overrideredirect(True)
        w.configure(bg=KEY)
        w.attributes("-topmost", True)
        try:
            w.attributes("-transparentcolor", KEY)
            w.attributes("-alpha", 0.0)
        except tk.TclError:
            pass
        cv = self.cv = tk.Canvas(w, bg=KEY, highlightthickness=0, width=LARGURA, height=60)
        cv.pack()

        body = self.body = tk.Frame(cv, bg=U.CARD)
        topo = tk.Frame(body, bg=U.CARD)
        topo.pack(fill="x")
        ic = tk.Canvas(topo, width=40, height=40, bg=U.CARD, highlightthickness=0)
        ic.create_oval(1, 1, 39, 39, fill=U.mix(self.cor, U.CARD, 0.80), outline=U.mix(self.cor, U.CARD, 0.45))
        ic.create_text(20, 20, text=simbolo, fill=self.cor, font=(U.NUM_FONT, 15, "bold"))
        ic.pack(side="left", anchor="n", padx=(0, 12))
        col = tk.Frame(topo, bg=U.CARD)
        col.pack(side="left", fill="x", expand=True)
        lin = tk.Frame(col, bg=U.CARD)
        lin.pack(fill="x")
        tk.Label(lin, text="RADEON  ·  " + rotulo, bg=U.CARD, fg=self.cor, font=(U.MONO, 7, "bold")).pack(side="left")
        x = tk.Label(lin, text="✕", bg=U.CARD, fg="#6a6a73", font=(U.FONT, 10), cursor="hand2")
        x.pack(side="right")
        x.bind("<Button-1>", lambda e: (self.fechar(), "break")[1])
        x.bind("<Enter>", lambda e: x.configure(fg=U.TXT))
        x.bind("<Leave>", lambda e: x.configure(fg="#6a6a73"))
        self.x_lbl = x
        wrap = LARGURA - 2 * 18 - 52
        tk.Label(col, text=titulo, bg=U.CARD, fg=U.TXT, font=(U.TITLE_FONT, 11), anchor="w", justify="left",
                 wraplength=wrap).pack(fill="x", pady=(2, 0))
        if texto:
            tk.Label(col, text=texto, bg=U.CARD, fg=U.MUTED, font=(U.FONT, 9), anchor="w", justify="left",
                     wraplength=wrap).pack(fill="x", pady=(2, 0))
        if botoes:
            bt = tk.Frame(body, bg=U.CARD)
            bt.pack(fill="x", pady=(12, 0))
            for txt, fn, principal in reversed(list(botoes)):
                def run(fn=fn):
                    self.fechar()
                    try:
                        if fn:
                            fn()
                    except Exception:
                        pass
                if principal:
                    b = U.PillButton(bt, txt, run, font=(U.FONT, 9, "bold"), padx=14, pady=5, radius=9, outer=U.CARD)
                else:
                    b = U.PillButton(bt, txt, run, bg=U.CARD, hover=U.CARD2, fg=U.TXT, outline=U.LINE,
                                     font=(U.FONT, 9, "bold"), padx=14, pady=5, radius=9, outer=U.CARD)
                b.pack(side="right", padx=(8, 0))

        px, py = 18, 15
        cv.create_window(px + 4, py, window=body, anchor="nw", width=LARGURA - 2 * px - 4)
        body.update_idletasks()
        self.h = body.winfo_reqheight() + 2 * py + 4
        cv.configure(height=self.h)
        self._desenhar()

        for wd in U.walk(body):                       # clicar no cartao abre o app
            if not isinstance(wd, U.PillButton) and wd is not x:
                wd.bind("<Button-1>", self._clique)
        cv.bind("<Button-1>", self._clique)

    def _desenhar(self):
        U, cv, W, H = self.mgr.ui, self.cv, LARGURA, self.h
        cv.delete("fundo")
        U.rounded_rect(cv, 1, 1, W - 2, H - 2, 14, fill=U.CARD, outline=U.mix(self.cor, U.BORDER, 0.70), width=1,
                       tags="fundo")
        cv.create_rectangle(2, 14, 5, H - 14, fill=self.cor, outline="", tags="fundo")     # faixa da cor do aviso
        k, L = 7, 14                                                                         # cantoneiras HUD
        for (x, y, dx, dy) in ((W - k - 1, k, -1, 1), (W - k - 1, H - k - 1, -1, -1)):
            cv.create_line(x, y + dy * L, x, y, x + dx * L, y, fill=self.cor, width=2, tags="fundo")
        cv.create_line(18, H - 5, W - 18, H - 5, fill=U.LINE, width=2, tags="fundo")
        self.barra = cv.create_line(18, H - 5, W - 18, H - 5, fill=self.cor, width=2, tags="fundo")
        cv.tag_lower("fundo")

    # ---- movimento
    def alvo(self, x, y):
        if self.x is None:                          # primeira vez: entra deslizando da direita
            self.x, self.y, self.tx, self.ty = x + self.desliza, y, x, y
            self.win.geometry(f"{LARGURA}x{self.h}+{int(self.x)}+{int(self.y)}")
            self.win.deiconify()
            self.win.after(60, lambda: winapi.make_no_activate(self.win))
            self._anim()
            self._relogio()
        else:
            self.tx, self.ty = x, y
            self._anim()

    def _anim(self):
        if getattr(self, "_job", None):
            return
        self._job = self.win.after(15, self._passo)

    def _passo(self):
        self._job = None
        try:
            alvo_a = 0.0 if self.fechando else 1.0
            self.alpha += (alvo_a - self.alpha) * 0.28
            dx = (self.tx + (self.desliza if self.fechando else 0)) - self.x
            dy = self.ty - self.y
            self.x += dx * 0.28
            self.y += dy * 0.28
            self.win.attributes("-alpha", max(0.0, min(1.0, self.alpha)))
            self.win.geometry(f"+{int(round(self.x))}+{int(round(self.y))}")
            if self.fechando and self.alpha < 0.04:
                self._destruir()
                return
            if abs(dx) > 0.6 or abs(dy) > 0.6 or abs(alvo_a - self.alpha) > 0.02:
                self._anim()
        except tk.TclError:
            pass

    def _relogio(self):
        if self.fechando:
            return
        try:
            px, py = self.win.winfo_pointerxy()
            dentro = (self.win.winfo_rootx() <= px <= self.win.winfo_rootx() + LARGURA and
                      self.win.winfo_rooty() <= py <= self.win.winfo_rooty() + self.h)
            if not dentro:                           # mouse em cima: pausa
                self.resta -= 0.05
            f = max(0.0, self.resta / self.total)
            self.cv.coords(self.barra, 18, self.h - 5, 18 + (LARGURA - 36) * f, self.h - 5)
            if self.resta <= 0:
                self.fechar()
                return
            self.win.after(50, self._relogio)
        except tk.TclError:
            pass

    # ---- acoes
    def _clique(self, e=None):
        fn = self.ao_clicar
        self.fechar()
        try:
            (fn or self.mgr.app.show_main)()
        except Exception:
            pass

    def fechar(self, animar=True):
        if self.fechando:
            return
        self.fechando = True
        self.mgr._saiu(self)
        if animar and self.x is not None:
            self._anim()
        else:
            self._destruir()

    def _destruir(self):
        try:
            self.win.destroy()
        except tk.TclError:
            pass
