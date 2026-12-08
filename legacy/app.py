"""
COMISSOES 3D - organizador de comissoes do Blender (tema preto e vermelho), sem janela de cmd.
RADEON. Abra pelo arquivo "RADEON.pyw".

- Fila de servicos (cliente, descricao, tipo, valor, prazo, horas estimadas, apelido do .blend)
- Overlay sempre no topo: servico atual, tempo nele, tempo do dia x meta, proximo da fila
- Timer automatico: so conta com o Blender em foco e sem ocio
- Conclusao: add-on do Blender (render/export/entregue), pasta de entregas, botao ou Ctrl+Alt+Shift+C
"""

import datetime as dt
import math
import os
import queue
import re
import sys
import threading
import time
import traceback
import tkinter as tk
import tkinter.font as tkfont
from tkinter import filedialog, messagebox, ttk

import core
import instalador
import atualizador
import companheiro
import popup
import voz
import rank_cliente
import rank_ui
import amigos_ui
import discord_rpc
import sons
import winapi

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("C3D_DATA_DIR") or BASE_DIR
DATA_FILE = os.path.join(DATA_DIR, "dados.json")
CONFIG_FILE = os.path.join(DATA_DIR, "config.json")
ERROR_LOG = os.path.join(DATA_DIR, "erro.log")
ADDON_FILE = os.path.join(BASE_DIR, "..", "addon", "comissoes_addon.py")

HOTKEY = (0x11, 0x12, 0x10, 0x43)       # Ctrl + Alt + Shift + C
HOTKEY_TXT = "Ctrl+Alt+Shift+C"

# tema: techno/street (carvao, linhas finas, cruzinhas, laranja-vermelho)
BG = "#0c0c0e"
CARD = "#1a1a1c"
CARD2 = "#242427"
LINE = "#3a3a3f"
RED = "#ff4417"
RED_DARK = "#a32a0c"
RED_HOVER = "#ff6a3d"
GREEN = "#22dd55"
ORANGE = "#ff9f1a"
GOLD = "#ffcc33"
TXT = "#dcdcdc"
MUTED = "#8c8c92"
FONT = "Segoe UI"


def _cor_do_tema():
    """Cor de destaque escolhida em Ajustes > Aparencia (vale ao abrir o app)."""
    try:
        import json as _j
        with open(CONFIG_FILE, encoding="utf-8") as f:
            c = str(_j.load(f).get("tema_cor") or "").strip().lower()
        return c if re.fullmatch(r"#[0-9a-f]{6}", c) else ""
    except (OSError, ValueError, AttributeError):
        return ""


def _misturar(c1, c2, a):
    p = [int(c1[i:i + 2], 16) for i in (1, 3, 5)]
    q = [int(c2[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{int(x + (y - x) * a):02x}" for x, y in zip(p, q))


TEMA = _cor_do_tema()
if TEMA:
    RED = TEMA
    RED_DARK = _misturar(TEMA, "#000000", 0.4)
    RED_HOVER = _misturar(TEMA, "#ffffff", 0.18)
winapi.definir_cor_borda(RED)          # borda das janelas no Windows 11 na cor do tema

# menu: categorias -> abas (a ordem aqui e a dos atalhos Ctrl+1..8)
CATEGORIAS = (("trabalho", "TRABALHO", (("foco", "Foco"), ("fila", "Fila"), ("hoje", "Hoje e metas"),
                                        ("hist", "Histórico"))),
              ("social", "SOCIAL", (("rank", "Ranking"), ("amigos", "Amigos"))),
              ("conta", "CONTA", (("perfil", "Meu perfil"), ("ajustes", "Ajustes"))))
ABAS = [a for _c, _n, abas in CATEGORIAS for a in abas]
ABAS_DA = {c: [k for k, _n in abas] for c, _n, abas in CATEGORIAS}
CATEGORIA_DE = {k: c for c, ks in ABAS_DA.items() for k in ks}

DIAS_SEMANA = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]
MODO_TXT = {"perguntar": "perguntar", "auto": "concluir sozinho", "ignorar": "ignorar"}


# ------------------------------------------------------------------ textos
def label_of(c, maxlen=44):
    if not c:
        return "—"
    parts = [p for p in (c.get("cliente"), c.get("descricao")) if p]
    s = " – ".join(parts) or c.get("apelido") or "(sem nome)"
    return s if len(s) <= maxlen else s[:maxlen - 1] + "…"


def prazo_txt(c, hoje=None):
    try:
        prazo = dt.date.fromisoformat(c.get("prazo") or "")
    except ValueError:
        return "sem prazo"
    n = (prazo - (hoje or core.today())).days
    if n < 0:
        return f"ATRASADO {-n} dia{'s' if n < -1 else ''}"
    if n == 0:
        return "prazo HOJE"
    if n == 1:
        return "prazo amanhã"
    return f"prazo em {n} dias"


# ------------------------------------------------------------------ widgets
class FlatButton(tk.Label):
    def __init__(self, master, text, command, bg=RED, hover=RED_HOVER, fg="white", font=(FONT, 10, "bold"),
                 padx=12, pady=6, **kw):
        super().__init__(master, text=text, bg=bg, fg=fg, font=font, padx=padx, pady=pady, cursor="hand2", **kw)
        self._bg, self._hover, self.command = bg, hover, command
        self.bind("<Enter>", lambda e: self.configure(bg=self._hover))
        self.bind("<Leave>", lambda e: self.configure(bg=self._bg))
        self.bind("<Button-1>", lambda e: self.command())

    def set_colors(self, bg, hover):
        self._bg, self._hover = bg, hover
        self.configure(bg=bg)


def ghost_button(master, text, command, **kw):
    kw.setdefault("font", (FONT, 9, "bold"))
    kw.setdefault("pady", 4)
    return FlatButton(master, text, command, bg=CARD2, hover=LINE, **kw)


class Toggle(tk.Canvas):
    """Chave liga/desliga vermelha."""

    def __init__(self, master, value, command, bg=CARD):
        super().__init__(master, width=40, height=20, bg=bg, highlightthickness=0, cursor="hand2")
        self.value, self.command = value, command
        self.bind("<Button-1>", self.flip)
        self.draw()

    def draw(self):
        self.delete("all")
        col = RED if self.value else "#3a3a40"
        self.create_oval(0, 0, 20, 20, fill=col, outline=col)
        self.create_oval(20, 0, 40, 20, fill=col, outline=col)
        self.create_rectangle(10, 0, 30, 20, fill=col, outline=col)
        x = 22 if self.value else 2
        self.create_oval(x, 2, x + 16, 18, fill="white", outline="white")

    def flip(self, e=None):
        self.value = not self.value
        self.draw()
        self.command(self.value)

    def set(self, v):
        self.value = v
        self.draw()


class Bar(tk.Canvas):
    """Barrinha de progresso."""

    def __init__(self, master, width=200, height=6, bg="#26262b"):
        super().__init__(master, width=width, height=height, bg=bg, highlightthickness=0)
        self.w, self.h = width, height
        self._last = None

    def set(self, frac, color=RED):
        frac = max(0.0, frac)
        w = self.winfo_width() if self.winfo_width() > 1 else self.w
        key = (round(min(frac, 1.0) * w), color, w)
        if key == self._last:
            return
        self._last = key
        self.delete("all")
        self.create_rectangle(0, 0, w * min(1.0, frac), self.h, fill=color, width=0)


NUM_FONT = "Bahnschrift"           # numeros de cronometro (tabular, estilo DIN)
TITLE_FONT = "Bahnschrift SemiBold"
LABEL_FONT = "Bahnschrift"              # rotulos, abas e botoes em CAIXA ALTA
ACCENT_TXT = _misturar(RED, "#ffffff", 0.3) if TEMA else "#ff7046"   # destaque claro p/ texto pequeno
RED_BG = _misturar(RED, "#0c0c0e", 0.86)       # fundo escuro tingido com a cor do tema (alertas)
RED_APAGADO = _misturar(RED, "#0c0c0e", 0.62)  # barra "dia sem meta" / contornos de perigo
BORDER = "#2e2e33"
SURFACE = "#141416"
CRUZ = "#6e6e75"                           # cruzinhas e linhas de enfeite
TINT = {"ativo": ("#0e2616", GREEN), "ocioso": ("#2b1d08", ORANGE), "fora": ("#1d1d21", MUTED),
        "sem_comissao": ("#1d1d21", MUTED), "alerta": (RED_BG, ACCENT_TXT),
        "distraido": (RED_BG, ACCENT_TXT)}
AVATAR_COLORS = ["#ff4417", "#ff7a1a", "#c2185b", "#7c4dff", "#00a88f", "#2979ff", "#b8860b"]


def rounded_rect(cv, x1, y1, x2, y2, r, **kw):
    r = max(0, min(r, 2, (x2 - x1) / 2, (y2 - y1) / 2))      # visual reto (techno): no maximo 2 px
    if r <= 0:
        return cv.create_rectangle(x1, y1, x2, y2, **{k: v for k, v in kw.items() if k != "smooth"})
    pts = [x1 + r, y1, x2 - r, y1, x2, y1, x2, y1 + r, x2, y2 - r, x2, y2, x2 - r, y2, x1 + r, y2,
           x1, y2, x1, y2 - r, x1, y1 + r, x1, y1]
    return cv.create_polygon(pts, smooth=True, **kw)


def walk(widget):
    yield widget
    for ch in widget.winfo_children():
        yield from walk(ch)


def cruz(cv, x, y, r=4, cor=None, tags=""):
    """Cruzinha de enfeite (+ com ponto no meio), igual aos posters techno."""
    cor = cor or CRUZ
    cv.create_line(x - r, y, x + r + 1, y, fill=cor, tags=tags)
    cv.create_line(x, y - r, x, y + r + 1, fill=cor, tags=tags)


class RoundCard(tk.Canvas):
    """Cartao com cantos arredondados. Coloque os widgets em .body"""

    def __init__(self, master, bg=CARD, outer=BG, radius=14, padx=18, pady=14, border=BORDER, stretch=False,
                 hud=False):
        super().__init__(master, bg=outer, highlightthickness=0, height=20, width=20)
        self.fill, self.r, self.padx, self.pady, self.border, self.stretch = bg, radius, padx, pady, border, stretch
        self.hud = hud
        self.body = tk.Frame(self, bg=bg)
        self._win = self.create_window(padx, pady, window=self.body, anchor="nw")
        self.bind("<Configure>", self._redraw)
        if not stretch:
            self.body.bind("<Configure>", self._fit)
            self.after_idle(self._fit)

    def _fit(self, e=None):
        if self.stretch:
            return
        try:
            h = self.body.winfo_reqheight() + 2 * self.pady
            if int(float(self.cget("height"))) != h:
                self.configure(height=h)
        except tk.TclError:
            pass

    def _redraw(self, e=None):
        w, h = self.winfo_width(), self.winfo_height()
        self.delete("shape")
        rounded_rect(self, 1, 1, w - 2, h - 2, self.r, fill=self.fill, outline=self.border or self.fill,
                     width=1, tags="shape")
        if self.hud:      # cruzinhas nos cantos + risco na cor do tema (estilo poster techno)
            cruz(self, 10, 10, tags="shape")
            cruz(self, w - 11, 10, tags="shape")
            cruz(self, 10, h - 11, tags="shape")
            cruz(self, w - 11, h - 11, tags="shape")
            self.create_line(20, 1, 64, 1, fill=RED, width=3, tags="shape")
        self.tag_lower("shape")
        kw = {"width": max(1, w - 2 * self.padx)}
        if self.stretch:
            kw["height"] = max(1, h - 2 * self.pady)
        self.itemconfigure(self._win, **kw)
        self.after_idle(self._fit)

    def set_border(self, color):
        self.border = color
        self.itemconfigure("shape", outline=color or self.fill)

    def set_fill(self, color):
        self.fill = color
        self.itemconfigure("shape", fill=color)
        for w in walk(self.body):
            try:
                if w.cget("bg") not in (BG,):
                    w.configure(bg=color)
            except tk.TclError:
                pass


def _caixa(t):
    """CAIXA ALTA nos botoes (sem mexer em @usuario, links e emojis)."""
    t = str(t)
    return t if ("@" in t or "://" in t) else t.upper()


class PillButton(tk.Canvas):
    """Botao arredondado (preenchido ou so com contorno)."""

    def __init__(self, master, text, command=None, bg=RED, hover=RED_HOVER, fg="white", font=(FONT, 10, "bold"),
                 padx=16, pady=8, radius=10, outer=CARD, outline=None, width=None):
        font = tuple(font)
        if font and font[0] in (FONT, "Segoe UI Semibold"):     # botoes no estilo techno
            font = ("Bahnschrift SemiBold",) + font[1:2] + tuple(x for x in font[2:] if x != "bold")
        self.font = tkfont.Font(font=font)
        w = width or self.font.measure(_caixa(text)) + 2 * padx
        h = self.font.metrics("linespace") + 2 * pady
        super().__init__(master, width=w, height=h, bg=outer, highlightthickness=0,
                         cursor="hand2" if command else "arrow")
        self.text, self.command, self.fg, self.radius, self.outline = text, command, fg, radius, outline
        self.padx = padx
        self._bg, self._hover, self._cur = bg, hover, bg
        self.draw()
        if command:
            self.bind("<Enter>", lambda e: self._paint(self._hover))
            self.bind("<Leave>", lambda e: self._paint(self._bg))
            self.bind("<Button-1>", lambda e: self.command())

    def draw(self):
        self.delete("all")
        w, h = int(self.cget("width")), int(self.cget("height"))
        rounded_rect(self, 1, 1, w - 1, h - 1, self.radius, fill=self._cur, outline=self.outline or self._cur,
                     width=1, tags="bgr")
        self.create_text(w / 2, h / 2, text=_caixa(self.text), fill=self.fg, font=self.font, tags="txt")

    def _paint(self, color):
        self._cur = color
        self.itemconfigure("bgr", fill=color, outline=self.outline or color)

    def set_colors(self, bg, hover, fg=None):
        self._bg, self._hover = bg, hover
        if fg:
            self.fg = fg
            self.itemconfigure("txt", fill=fg)
        self._paint(bg)

    def set_text(self, text):
        if text != self.text:
            self.text = text
            w = self.font.measure(_caixa(text)) + 2 * self.padx
            self.configure(width=max(w, 10))
            self.draw()


def chip(master, text, fg=MUTED, bg=CARD2, outer=CARD, size=8, padx=9, pady=3):
    return PillButton(master, text, None, bg=bg, hover=bg, fg=fg, font=(FONT, size, "bold"), padx=padx, pady=pady,
                      radius=9, outer=outer)


MONO = "Bahnschrift"                # rotulos pequenos (antes Cascadia Mono)


def mix(c1, c2, a):
    """Mistura duas cores #rrggbb (a=0 -> c1, a=1 -> c2)."""
    a = max(0.0, min(1.0, a))
    p = [int(c1[i:i + 2], 16) for i in (1, 3, 5)]
    q = [int(c2[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{int(x + (y - x) * a):02x}" for x, y in zip(p, q))


class RoundBar(tk.Canvas):
    """Barra de progresso com pontas arredondadas e brilho correndo quando esta contando."""

    def __init__(self, master, width=300, height=10, bg=CARD, track="#26262b"):
        super().__init__(master, width=width, height=height, bg=bg, highlightthickness=0)
        self.h, self.track, self.w0 = height, track, width
        self.frac, self.color = 0.0, RED
        self._key = None
        self.bind("<Configure>", lambda e: self._draw(force=True))

    def _width(self):
        return self.winfo_width() if self.winfo_width() > 1 else self.w0

    def set(self, frac, color=RED, force=False):
        self.frac, self.color = max(0.0, frac), color
        self._draw(force)

    def _draw(self, force=False):
        w, h = self._width(), self.h
        key = (round(min(self.frac, 1) * w), self.color, w)
        if key == self._key and not force:
            return
        self._key = key
        self.delete("base")
        self.create_line(h / 2, h / 2, w - h / 2, h / 2, width=h, fill=self.track, capstyle="round", tags="base")
        if self.frac > 0:
            x = min(self.frac, 1.0) * (w - h)
            self.create_line(h / 2, h / 2, h / 2 + max(x, 0.5), h / 2, width=h, fill=self.color, capstyle="round",
                             tags="base")
        self.tag_lower("base")

    def animate(self, t, active):
        self.delete("shim")
        if not active or self.frac <= 0:
            return
        w, h = self._width(), self.h
        end = h / 2 + min(self.frac, 1.0) * (w - h)
        span = max(end - h / 2, 1)
        p = h / 2 + ((t * 0.45) % 1.0) * (span + 60) - 30
        a, b = max(h / 2, p - 24), min(end, p + 24)
        if b > a:
            self.create_line(a, h / 2, b, h / 2, width=max(2, h - 4), fill=mix(self.color, "#ffffff", 0.45),
                             capstyle="round", tags="shim")


class Avatar(tk.Canvas):
    def __init__(self, master, size=48, bg=CARD):
        super().__init__(master, width=size, height=size, bg=bg, highlightthickness=0)
        self.size = size
        self._name = None

    def set(self, name):
        if name == self._name:
            return
        self._name = name
        self.delete("all")
        s = self.size
        n = (name or "?").strip() or "?"
        col = AVATAR_COLORS[sum(map(ord, n)) % len(AVATAR_COLORS)]
        self.create_oval(1, 1, s - 1, s - 1, fill=col, outline=col)
        self.create_oval(4, 4, s - 4, s - 4, outline=mix(col, "#ffffff", 0.35), width=1)
        self.create_text(s / 2, s / 2, text=n[0].upper(), fill="white", font=(TITLE_FONT, int(s * 0.38)))


class Ring(tk.Canvas):
    """Anel da meta do dia: anima ate o valor, marcacoes em volta e um ponto orbitando quando esta contando."""

    def __init__(self, master, size=180, bg=CARD):
        super().__init__(master, width=size, height=size, bg=bg, highlightthickness=0)
        self.size, self.bgc = size, bg
        self.shown = 0.0
        self.target = (0.0, 0.0, False, False)
        self._key = None

    def draw(self, done, meta, folga=False, counting=False):
        self.target = (done, meta, folga, counting)
        self.animate(time.monotonic())

    def _arc_pts(self, c, r, deg_from, deg_len, step=3):
        n = max(2, int(abs(deg_len) / step))
        pts = []
        for i in range(n + 1):
            a = math.radians(deg_from - deg_len * i / n)
            pts += [c + r * math.cos(a), c - r * math.sin(a)]
        return pts

    def animate(self, t):
        done, meta, folga, counting = self.target
        goal = min(done / meta, 1.0) if meta > 0 else 0.0
        self.shown += (goal - self.shown) * 0.15
        if abs(goal - self.shown) < 0.002:
            self.shown = goal
        key = (round(self.shown, 3), int(done // 20), int(meta // 20), folga, counting,
               int(t * 25) if counting else 0)
        if key == self._key:
            return
        self._key = key
        s, w = self.size, 14
        c, r = s / 2, s / 2 - w / 2 - 12
        ok = meta > 0 and done >= meta
        col = GREEN if ok else RED
        self.delete("all")
        for i in range(60):                       # marcacoes estilo relogio/HUD
            a = math.radians(90 - i * 6)
            big = i % 5 == 0
            r1, r2 = r + w / 2 + 4, r + w / 2 + (9 if big else 6)
            lit = meta > 0 and i / 60 < self.shown
            self.create_line(c + r1 * math.cos(a), c - r1 * math.sin(a), c + r2 * math.cos(a), c - r2 * math.sin(a),
                             fill=mix("#2c2c33", col, 0.55) if lit else ("#3a3a42" if big else "#24242a"),
                             width=2 if big else 1)
        self.create_oval(c - r, c - r, c + r, c + r, outline="#202026", width=w)
        if self.shown > 0:
            ang = self.shown * 360
            if counting:
                self.create_line(*self._arc_pts(c, r, 90, ang), fill=mix(self.bgc, col, 0.28), width=w + 8,
                                 capstyle="round", joinstyle="round")
            self.create_line(*self._arc_pts(c, r, 90, min(ang, 359.4)), fill=col, width=w, capstyle="round",
                             joinstyle="round")
            if counting and not ok:
                a = math.radians(90 - ang)
                ex, ey = c + r * math.cos(a), c - r * math.sin(a)
                p = 0.5 + 0.5 * math.sin(t * 5)
                rr = w / 2 + 2 + 4 * p
                self.create_oval(ex - rr, ey - rr, ex + rr, ey + rr, outline=mix(self.bgc, "#ffffff", 0.5 * (1 - p)),
                                 width=2)
                self.create_oval(ex - 4, ey - 4, ex + 4, ey + 4, fill="white", outline="")
        if counting:                              # ponto orbitando por fora (= esta contando)
            a = math.radians(90 - (t * 40) % 360)
            ro = r + w / 2 + 14
            ox, oy = c + ro * math.cos(a), c - ro * math.sin(a)
            self.create_oval(ox - 2.5, oy - 2.5, ox + 2.5, oy + 2.5, fill=mix(self.bgc, col, 0.9), outline="")
        self.create_text(c, c - 14, text=core.fmt_hm(done), fill=GREEN if ok else TXT, font=(NUM_FONT, 26, "bold"))
        if meta > 0:
            sub = "META BATIDA ✔" if ok else f"de {core.fmt_hm(meta)}"
        else:
            sub = "dia de folga" if folga else "sem meta hoje"
        self.create_text(c, c + 14, text=sub, fill=GREEN if ok else MUTED, font=(FONT, 9, "bold"))
        if meta > 0 and not ok:
            self.create_text(c, c + 31, text=f"{min(done / meta, 9.99) * 100:.0f}%", fill=ACCENT_TXT,
                             font=(MONO, 8, "bold"))


class LiveBadge(tk.Canvas):
    """Selo de status com bolinha que 'respira' quando esta ao vivo."""

    def __init__(self, master, outer=CARD, size=9):
        self.font = tkfont.Font(font=(MONO, size, "bold"))
        self.h = self.font.metrics("linespace") + 12
        super().__init__(master, width=60, height=self.h, bg=outer, highlightthickness=0)
        self.text, self.fg, self.bgc, self.pulse = "", MUTED, CARD2, False
        self._key = None
        self.dx, self.cy = 15, self.h / 2

    def set(self, text, fg, bg, pulse=False):
        key = (text, fg, bg, pulse)
        if key == self._key:
            return
        self._key = key
        self.text, self.fg, self.bgc, self.pulse = key
        w = self.font.measure(text) + 40
        self.configure(width=w)
        self.delete("all")
        rounded_rect(self, 1, 1, w - 1, self.h - 1, self.h / 2, fill=bg, outline=mix(bg, fg, 0.25))
        self.create_oval(self.dx - 4, self.cy - 4, self.dx + 4, self.cy + 4,
                         fill=fg if pulse else "", outline=fg, width=1 if not pulse else 0, tags="dot")
        self.create_text(self.dx + 11, self.cy, text=text, anchor="w", fill=fg, font=self.font)

    def animate(self, t):
        self.delete("halo")
        if not self.pulse:
            return
        p = (t * 0.9) % 1.0
        r = 4 + 7 * p
        self.create_oval(self.dx - r, self.cy - r, self.dx + r, self.cy + r,
                         outline=mix(self.bgc, self.fg, 0.9 * (1 - p)), width=2, tags="halo")
        self.tag_raise("dot")


class Clock(tk.Frame):
    """Cronometro HH:MM:SS com os dois-pontos piscando enquanto conta."""

    def __init__(self, master, size=44, bg=CARD):
        super().__init__(master, bg=bg)
        f = (NUM_FONT, size, "bold")
        self.parts = [tk.Label(self, text=t, bg=bg, fg=TXT, font=f, bd=0, padx=0) for t in ("00", ":", "00", ":", "00")]
        for p in self.parts:
            p.pack(side="left")
        self.color, self.active, self.bgc = TXT, False, bg

    def set(self, sec, color, active):
        sec = int(max(0, sec))
        vals = (f"{sec // 3600:02d}", None, f"{(sec % 3600) // 60:02d}", None, f"{sec % 60:02d}")
        for lbl, v in zip(self.parts, vals):
            if v is not None and lbl.cget("text") != v:
                lbl.configure(text=v)
        if color != self.color or active != self.active:
            self.color, self.active = color, active
            for i, lbl in enumerate(self.parts):
                lbl.configure(fg=color)

    def animate(self, t):
        col = self.color
        if self.active:
            a = 0.5 + 0.5 * math.cos(t * math.pi * 2)
            col = mix(self.color, self.bgc, 0.7 * (1 - a))
        for i in (1, 3):
            if self.parts[i].cget("fg") != col:
                self.parts[i].configure(fg=col)


class Sparkline(tk.Canvas):
    """Mini grafico de barras dos ultimos dias (hoje em destaque, risquinho dourado = meta)."""

    def __init__(self, master, width=180, height=48, bg=CARD):
        super().__init__(master, width=width, height=height, bg=bg, highlightthickness=0)
        self.w, self.h = width, height
        self._key = None

    def set(self, vals, metas, labels):
        key = (tuple(int(v // 60) for v in vals), tuple(int(m // 60) for m in metas))
        if key == self._key:
            return
        self._key = key
        self.delete("all")
        n = len(vals)
        top = max([3600.0] + list(vals) + list(metas)) * 1.15
        bw = self.w / n
        base = self.h - 13
        for i, (v, m, lb) in enumerate(zip(vals, metas, labels)):
            x0, x1 = i * bw + 4, (i + 1) * bw - 4
            hh = (base - 2) * v / top
            ok = m > 0 and v >= m
            today = i == n - 1
            col = GREEN if ok else (RED if today else RED_APAGADO)
            self.create_line((x0 + x1) / 2, base, (x0 + x1) / 2, base - 1, fill="#2a2a30", width=x1 - x0)
            if v > 0:
                self.create_rectangle(x0, base - max(hh, 2), x1, base, fill=col, width=0)
            if m > 0:
                y = base - (base - 2) * m / top
                self.create_line(x0 - 1, y, x1 + 1, y, fill=GOLD, width=1)
            self.create_text((x0 + x1) / 2, self.h - 5, text=lb, fill=TXT if today else "#6a6a73",
                             font=(MONO, 7, "bold" if today else "normal"))


def confetti(root, origin=None, text="ENTREGUE!"):
    """Explosao de confete por cima da janela (nao bloqueia cliques)."""
    import random
    try:
        if root.state() != "normal":
            return
        x, y, w, h = root.winfo_rootx(), root.winfo_rooty(), root.winfo_width(), root.winfo_height()
        top = tk.Toplevel(root)
        top.overrideredirect(True)
        top.attributes("-topmost", True)
        key = "#010203"
        top.configure(bg=key)
        top.attributes("-transparentcolor", key)
        top.geometry(f"{w}x{h}+{x}+{y}")
        cv = tk.Canvas(top, bg=key, highlightthickness=0, width=w, height=h)
        cv.pack()
        top.update_idletasks()
        try:
            hwnd = winapi.user32.GetParent(top.winfo_id())
            st = winapi.user32.GetWindowLongW(hwnd, -20)
            winapi.user32.SetWindowLongW(hwnd, -20, st | 0x20 | 0x80000 | 0x08000000 | 0x80)  # clique atravessa
        except Exception:
            pass
        ox, oy = origin if origin else (w * 0.3, h * 0.5)
        ox, oy = ox - x, oy - y
        colors = [RED, RED_HOVER, GOLD, GREEN, "#ffffff", "#7c4dff", ORANGE, "#2979ff"]
        parts = []
        for _ in range(120):
            ang = random.uniform(-math.pi * 0.95, -math.pi * 0.05)
            sp = random.uniform(7, 19)
            sz = random.uniform(4, 9)
            it = cv.create_rectangle(ox, oy, ox + sz, oy + sz * random.uniform(0.4, 1), width=0,
                                     fill=random.choice(colors))
            parts.append([it, ox, oy, math.cos(ang) * sp, math.sin(ang) * sp, sz])
        msg = cv.create_text(w / 2, h * 0.42, text=text, fill=GREEN, font=(NUM_FONT, 10, "bold"))
        frame = [0]

        def step():
            frame[0] += 1
            f = frame[0]
            for p in parts:
                p[3] *= 0.985
                p[4] += 0.55
                p[1] += p[3]
                p[2] += p[4]
                cv.coords(p[0], p[1], p[2], p[1] + p[5], p[2] + p[5] * 0.6)
            size = min(46, 10 + f * 4)
            cv.itemconfigure(msg, font=(NUM_FONT, int(size), "bold"))
            if f > 30:
                cv.itemconfigure(msg, fill=mix(GREEN, "#0b3a1a", (f - 30) / 15))
            if f < 48:
                top.after(28, step)
            else:
                top.destroy()
        step()
    except Exception:
        pass


def card(master, title, pack=True):
    f = tk.Frame(master, bg=CARD, padx=12, pady=10)
    if pack:
        f.pack(fill="x", padx=12, pady=(0, 10))
    tk.Label(f, text=title.upper(), bg=CARD, fg=RED, font=(LABEL_FONT, 9, "bold")).pack(anchor="w")
    return f


def row(master, bg=CARD):
    r = tk.Frame(master, bg=bg)
    r.pack(fill="x", pady=(6, 0))
    return r


def text_label(master, text, bg=CARD, fg=TXT, size=10, bold=False, **kw):
    return tk.Label(master, text=text, bg=bg, fg=fg, font=(FONT, size, "bold" if bold else "normal"), **kw)


def entry(master, value="", width=10, show=None, justify="left"):
    e = tk.Entry(master, width=width, bg=SURFACE, fg=TXT, insertbackground=TXT, relief="flat",
                 font=(FONT, 10), justify=justify, highlightthickness=1,
                 highlightbackground=LINE, highlightcolor=RED, show=show or "")
    e.insert(0, str(value))
    return e


def instalar_sdk_claude():
    """Roda em thread: instala o SDK oficial do Claude no Python deste PC."""
    import subprocess
    try:
        import anthropic  # noqa: F401
        return "SDK do Claude pronto · IA ligada"
    except ImportError:
        pass
    if getattr(sys, "frozen", False):
        raise RuntimeError("esta versão instalada não trouxe a IA; reinstale pelo instalador mais novo")
    exe = sys.executable
    if os.path.basename(exe).lower() == "pythonw.exe":
        exe = os.path.join(os.path.dirname(exe), "python.exe")
    r = subprocess.run([exe, "-m", "pip", "install", "--user", "anthropic"], capture_output=True, timeout=300,
                       creationflags=0x08000000 if sys.platform == "win32" else 0)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace")[-200:])
    return "SDK do Claude instalado · IA ligada"


# ---- componentes do visual novo (abas Fila / Hoje / Historico / Ajustes)
def kicker(master, text, bg=CARD, fg=ACCENT_TXT):
    return tk.Label(master, text="✛  " + text.upper(), bg=bg, fg=fg, font=(LABEL_FONT, 9, "bold"))


def panel(master, title, sub="", stretch=False, hud=False, padx=18, pady=14):
    """Cartao arredondado com cabecalho estilo HUD. Retorna (cartao, corpo)."""
    pc = RoundCard(master, radius=16, padx=padx, pady=pady, stretch=stretch, hud=hud)
    hd = tk.Frame(pc.body, bg=CARD)
    hd.pack(fill="x")
    kicker(hd, title).pack(side="left")
    if sub:
        tk.Label(hd, text=sub, bg=CARD, fg="#6a6a73", font=(FONT, 8)).pack(side="right")
    return pc, pc.body


class StatTile(RoundCard):
    """Bloco de numero grande: bolinha colorida + rotulo mono + valor + linha de apoio."""

    def __init__(self, master, label, value="—", color=TXT, sub=""):
        super().__init__(master, radius=14, padx=16, pady=11)
        b = self.body
        top = tk.Frame(b, bg=CARD)
        top.pack(fill="x")
        self.mark = tk.Canvas(top, width=8, height=8, bg=CARD, highlightthickness=0)
        self.mark.create_oval(1, 1, 7, 7, fill=color, outline="")
        self.mark.pack(side="left", padx=(0, 6))
        tk.Label(top, text=label, bg=CARD, fg=MUTED, font=(MONO, 7, "bold")).pack(side="left")
        self.v = tk.Label(b, text=value, bg=CARD, fg=color, font=(NUM_FONT, 20, "bold"), anchor="w")
        self.v.pack(fill="x", pady=(3, 0))
        self.s = tk.Label(b, text=sub or " ", bg=CARD, fg="#6a6a73", font=(FONT, 8), anchor="w")
        self.s.pack(fill="x")

    def put(self, value, color=None, sub=None):
        kw = {"text": value}
        if color:
            kw["fg"] = color
        if self.v.cget("text") != value or (color and self.v.cget("fg") != color):
            self.v.configure(**kw)
        if sub is not None and self.s.cget("text") != (sub or " "):
            self.s.configure(text=sub or " ")


def pill(master, text, command, kind="ghost", outer=CARD, size=9, padx=12, pady=5):
    if kind == "primary":
        return PillButton(master, text, command, font=(FONT, size, "bold"), padx=padx, pady=pady, radius=9,
                          outer=outer)
    if kind == "ok":
        return PillButton(master, text, command, bg=outer, hover="#12301c", fg=GREEN, outline="#1f5a30",
                          font=(FONT, size, "bold"), padx=padx, pady=pady, radius=9, outer=outer)
    return PillButton(master, text, command, bg=outer, hover=CARD2, fg=TXT, outline=LINE,
                      font=(FONT, size, "bold"), padx=padx, pady=pady, radius=9, outer=outer)


def setting_row(master, title, desc="", first=False, wrap=250):
    """Linha de ajuste: titulo + descricao a esquerda, controle (frame retornado) a direita."""
    if not first:
        tk.Frame(master, bg=BORDER, height=1).pack(fill="x", pady=(9, 0))
    r = tk.Frame(master, bg=CARD)
    r.pack(fill="x", pady=(9, 0))
    ctl = tk.Frame(r, bg=CARD)
    ctl.pack(side="right")
    txt = tk.Frame(r, bg=CARD)
    txt.pack(side="left", fill="x", expand=True)
    tk.Label(txt, text=title, bg=CARD, fg=TXT, font=(FONT, 10), anchor="w").pack(fill="x")
    if desc:
        tk.Label(txt, text=desc, bg=CARD, fg="#6a6a73", font=(FONT, 8), anchor="w", justify="left",
                 wraplength=wrap).pack(fill="x")
    return ctl


def mini_bar(frac, n=6):
    k = int(round(max(0.0, min(1.0, frac)) * n))
    return "▰" * k + "▱" * (n - k)


def make_icon(root):
    """Icone desenhado na hora (relogio vermelho), sem precisar de arquivo .ico."""
    n = 32
    img = tk.PhotoImage(width=n, height=n)
    rows = []
    for y in range(n):
        line = []
        for x in range(n):
            dx, dy = x - 15.5, y - 15.5
            r = math.hypot(dx, dy)
            col = BG
            if r <= 15.5:
                col = RED if r > 12 else BG
                if r <= 12:
                    if abs(dx) <= 1.2 and -9 <= dy <= 0:
                        col = TXT
                    elif abs(dy) <= 1.2 and 0 <= dx <= 7:
                        col = TXT
            line.append(col)
        rows.append("{" + " ".join(line) + "}")
    img.put(" ".join(rows))
    return img


# ------------------------------------------------------------------ overlay
class Overlay:
    W = 330

    def __init__(self, app):
        self.app = app
        self.win = w = tk.Toplevel(app.root)
        w.title("RADEON - overlay")
        w.overrideredirect(True)
        w.attributes("-topmost", True)
        w.attributes("-alpha", 0.95)
        w.configure(bg=RED)
        self._banner_job = None
        self._drag = None

        inner = tk.Frame(w, bg=BG, padx=10, pady=8)
        inner.pack(fill="both", expand=True, padx=1, pady=1)
        self.inner = inner
        iw = self.W - 22

        top = tk.Frame(inner, bg=BG)
        top.pack(fill="x")
        self.status = text_label(top, "○ FORA DO BLENDER", bg=BG, fg=MUTED, size=8, bold=True)
        self.status.pack(side="left")
        self.menu_btn = text_label(top, " ≡ ", bg=BG, fg=MUTED, size=11, bold=True, cursor="hand2")
        self.menu_btn.pack(side="right")
        self.menu_btn.bind("<Button-1>", self.popup_menu)

        self.cur_title = text_label(inner, "ATUAL", bg=BG, fg=RED, size=7, bold=True)
        self.cur_title.pack(anchor="w", pady=(4, 0))
        self.cur = text_label(inner, "—", bg=BG, size=10, bold=True, anchor="w", justify="left", wraplength=iw)
        self.cur.pack(fill="x")
        tr = tk.Frame(inner, bg=BG)
        tr.pack(fill="x")
        self.time = text_label(tr, "0m00s", bg=BG, size=17, bold=True)
        self.time.pack(side="left")
        self.est = text_label(tr, "", bg=BG, fg=MUTED, size=9)
        self.est.pack(side="left", padx=(6, 0), pady=(8, 0))
        self.bar_cur = Bar(inner, width=iw)
        self.bar_cur.pack(anchor="w", pady=(2, 6))

        dr = tk.Frame(inner, bg=BG)
        dr.pack(fill="x")
        text_label(dr, "HOJE", bg=BG, fg=RED, size=7, bold=True).pack(side="left", pady=(2, 0))
        self.today = text_label(dr, "0h00 / meta 0h00", bg=BG, size=9, bold=True)
        self.today.pack(side="left", padx=(6, 0))
        self.streak = text_label(dr, "", bg=BG, fg=GOLD, size=9, bold=True)
        self.streak.pack(side="right")
        self.bar_day = Bar(inner, width=iw)
        self.bar_day.pack(anchor="w", pady=(2, 6))

        self.next = text_label(inner, "PRÓXIMO: —", bg=BG, fg=MUTED, size=8, anchor="w", justify="left",
                               wraplength=iw)
        self.next.pack(fill="x")
        self.alert = text_label(inner, "", bg=RED_DARK, fg="white", size=8, bold=True, anchor="w", justify="left",
                                wraplength=iw, padx=6, pady=3)

        self.banner = tk.Frame(inner, bg=CARD2, padx=8, pady=6)
        self.banner_lbl = text_label(self.banner, "", bg=CARD2, size=9, bold=True, anchor="w", justify="left",
                                     wraplength=iw - 16)
        self.banner_lbl.pack(fill="x")
        self.banner_btns = tk.Frame(self.banner, bg=CARD2)
        self.banner_btns.pack(fill="x", pady=(6, 0))

        self.menu = tk.Menu(w, tearoff=0, bg=CARD, fg=TXT, activebackground=RED, activeforeground="white",
                            bd=0, font=(FONT, 9))
        self.menu.add_command(label="Abrir painel", command=app.show_main)
        self.menu.add_command(label=f"Concluir atual  ({HOTKEY_TXT})", command=lambda: app.concluir_atual("overlay"))
        self.menu.add_command(label="🏆 Ranking", command=app.open_ranking)
        self.menu.add_command(label="◉ Conversar com o RADEON", command=lambda: app.comp.abrir_conversa())
        self.menu.add_command(label="Instalar add-on no Blender", command=app.install_addon)
        self.menu.add_command(label="Esconder overlay", command=lambda: app.set_overlay_visible(False))
        self.menu.add_separator()
        self.menu.add_command(label="Sair do RADEON", command=app.quit)

        self._bind_drag(w)
        self.place()
        w.after(120, lambda: winapi.make_no_activate(w))

    # ---- posicao / arrastar
    def place(self):
        pos = self.app.cfg.get("overlay_pos")
        if not pos:
            l, t, r, b = winapi.work_area()
            pos = [r - self.W - 16, t + 12]
        self.win.geometry(f"+{int(pos[0])}+{int(pos[1])}")

    def _bind_drag(self, widget):
        if widget is self.menu_btn or isinstance(widget, (FlatButton, tk.Menu)):
            return
        widget.bind("<ButtonPress-1>", self._press, add="+")
        widget.bind("<B1-Motion>", self._move, add="+")
        widget.bind("<ButtonRelease-1>", self._release, add="+")
        widget.bind("<Double-Button-1>", lambda e: self.app.show_main(), add="+")
        widget.bind("<Button-3>", self.popup_menu, add="+")
        for ch in widget.winfo_children():
            self._bind_drag(ch)

    def _press(self, e):
        self._drag = (e.x_root - self.win.winfo_x(), e.y_root - self.win.winfo_y())

    def _move(self, e):
        if self._drag:
            self.win.geometry(f"+{e.x_root - self._drag[0]}+{e.y_root - self._drag[1]}")

    def _release(self, e):
        if self._drag:
            self._drag = None
            self.app.cfg["overlay_pos"] = [self.win.winfo_x(), self.win.winfo_y()]
            self.app.save_cfg()

    def popup_menu(self, e):
        try:
            self.menu.tk_popup(e.x_root, e.y_root)
        finally:
            self.menu.grab_release()

    def show(self, visible):
        if visible:
            self.win.deiconify()
            self.win.attributes("-topmost", True)
            self.win.after(120, lambda: winapi.make_no_activate(self.win))
        else:
            self.win.withdraw()

    # ---- aviso dentro do overlay
    def show_banner(self, text, buttons=(), timeout=15):
        if self._banner_job:
            self.win.after_cancel(self._banner_job)
            self._banner_job = None
        self.banner_lbl.configure(text=text)
        for ch in self.banner_btns.winfo_children():
            ch.destroy()
        for i, (label, fn, primary) in enumerate(buttons):
            def run(f=fn):
                self.hide_banner()
                f()
            b = FlatButton(self.banner_btns, label, run, bg=RED if primary else LINE,
                           hover=RED_HOVER if primary else "#3a3a40", font=(FONT, 9, "bold"), pady=3, padx=10)
            b.pack(side="left", padx=(0 if i == 0 else 6, 0))
        if buttons:
            self.banner_btns.pack(fill="x", pady=(6, 0))
        else:
            self.banner_btns.pack_forget()
        self.banner.pack(fill="x", pady=(8, 0))
        if timeout:
            self._banner_job = self.win.after(int(timeout * 1000), self.hide_banner)
        if not self.app.cfg.get("overlay_visivel", True):
            self.show(True)
            self._temp_shown = True

    def hide_banner(self):
        if self._banner_job:
            try:
                self.win.after_cancel(self._banner_job)
            except Exception:
                pass
            self._banner_job = None
        self.banner.pack_forget()
        if getattr(self, "_temp_shown", False):
            self._temp_shown = False
            if not self.app.cfg.get("overlay_visivel", True):
                self.show(False)

    # ---- atualizar
    def update(self, info):
        st = info["estado"]
        if st == "distraido":
            self.status.configure(text=f"📵 PROCRASTINANDO  ·  {info['onde']}  ·  {core.fmt_dur(info['proc_seg'])}",
                                  fg=ACCENT_TXT)
        elif st == "ativo":
            self.status.configure(text=f"● {info['verbo'].upper()}  ·  {info['app']}"
                                  + ("  ·  pelo arquivo" if info["pelo_arquivo"] else ""), fg=GREEN)
        elif st == "ocioso":
            self.status.configure(text="⏸ PAUSADO  ·  ócio", fg=ORANGE)
        elif st == "sem_comissao":
            self.status.configure(text=f"● {info['app']} aberto  ·  fila vazia", fg=MUTED)
        else:
            self.status.configure(text="○ FORA DO TRABALHO  ·  pausado", fg=MUTED)

        c = info["c"]
        self.cur_title.configure(text="TRABALHANDO EM" if st == "ativo" else "ATUAL")
        self.cur.configure(text=label_of(c, 60) if c else "Nenhuma comissão na fila — abra o painel e adicione")
        sec = info["c_sec"]
        est = float(c.get("horas_est") or 0) * 3600 if c else 0
        self.time.configure(text=core.fmt_hms(sec), fg=RED_HOVER if est and sec > est else TXT)
        if est:
            self.est.configure(text=f"/ {core.fmt_hm(est)} estimado  ({sec / est * 100:.0f}%)")
            self.bar_cur.set(sec / est, ORANGE if sec > est else RED)
        else:
            self.est.configure(text="sem estimativa" if c else "")
            self.bar_cur.set(0)

        meta, hoje = info["meta"], info["hoje"]
        if info["folga"] and meta <= 0:
            self.today.configure(text=f"{core.fmt_hm(hoje)}  ·  dia de folga")
            self.bar_day.set(0)
        elif meta > 0:
            ok = hoje >= meta
            self.today.configure(text=f"{core.fmt_hm(hoje)} / meta {core.fmt_hm(meta)}" + ("  ✔" if ok else ""),
                                 fg=GREEN if ok else TXT)
            self.bar_day.set(hoje / meta, GREEN if ok else RED)
        else:
            self.today.configure(text=f"{core.fmt_hm(hoje)}  ·  sem meta", fg=TXT)
            self.bar_day.set(0)
        self.streak.configure(text=f"🔥 {info['streak']} dia{'s' if info['streak'] != 1 else ''}"
                              if info["streak"] else "")

        n = info["next"]
        self.next.configure(text=f"PRÓXIMO: {label_of(n, 40)}  ·  {prazo_txt(n)}" if n else "PRÓXIMO: fila vazia")

        if info["alert"]:
            self.alert.configure(text=info["alert"])
            if not self.alert.winfo_ismapped():
                self.alert.pack(fill="x", pady=(6, 0), before=self.banner if self.banner.winfo_ismapped() else None)
        elif self.alert.winfo_ismapped():
            self.alert.pack_forget()


# ------------------------------------------------------------------ editar comissao
class EditDialog:
    def __init__(self, app, c=None):
        self.app, self.c = app, c
        self.win = w = tk.Toplevel(app.root)
        w.title("Editar comissão" if c else "Nova comissão")
        w.configure(bg=BG)
        w.resizable(False, False)
        w.transient(app.root)
        winapi.dark_titlebar(w)
        try:
            w.iconphoto(False, app.icon)
        except Exception:
            pass
        c = c or {}
        body = tk.Frame(w, bg=CARD, padx=16, pady=14)
        body.pack(fill="both", padx=12, pady=12)
        text_label(body, "EDITAR COMISSÃO" if self.c else "NOVA COMISSÃO", fg=RED, size=9, bold=True).grid(
            row=0, column=0, columnspan=2, sticky="w", pady=(0, 8))

        self.fields = {}
        horas_feitas = c.get("segundos", 0) / 3600
        spec = [
            ("cliente", "Cliente", c.get("cliente", ""), None),
            ("descricao", "Descrição", c.get("descricao", ""), None),
            ("tipo", "Tipo", c.get("tipo", "modelo"), None),
            ("valor", "Valor", (f"{float(c.get('valor') or 0):.0f}" if c.get("moeda") == "ROBUX" else
                                f"{float(c.get('valor') or 0):.2f}".replace(".", ",")) if c else "", None),
            ("moeda", "Moeda", core.MOEDA_TXT.get(c.get("moeda") or "BRL", "R$"),
             "conta no ranking de faturamento (US$ e Robux convertidos)"),
            ("prazo", "Prazo", core.fmt_date(c.get("prazo", "")), "dd/mm/aaaa, dd/mm ou +7 (daqui 7 dias)"),
            ("horas_est", "Horas estimadas", f"{float(c.get('horas_est') or 0):g}".replace(".", ",") if c else "",
             "ex.: 6  ·  4,5  ·  3h30"),
            ("apelido", "Apelido do arquivo", c.get("apelido", ""),
             "parte do nome do .blend — ex.: dragao → dragao_v3.blend"),
            ("horas_feitas", "Horas já feitas", f"{horas_feitas:.2f}".replace(".", ",") if c else "0",
             "ajuste manual (o timer soma sozinho)"),
        ]
        r = 1
        for key, label, value, hint in spec:
            text_label(body, label).grid(row=r, column=0, sticky="w", padx=(0, 12), pady=3)
            if key in ("tipo", "moeda"):
                opts = core.TIPOS if key == "tipo" else [core.MOEDA_TXT[m] for m in core.MOEDAS]
                var = tk.StringVar(value=value if value in opts else opts[0])
                om = tk.OptionMenu(body, var, *opts)
                om.configure(bg=CARD2, fg=TXT, activebackground=RED, activeforeground="white", relief="flat",
                             highlightthickness=0, bd=0, font=(FONT, 10), anchor="w", width=18)
                om["menu"].configure(bg=CARD2, fg=TXT, activebackground=RED, activeforeground="white", bd=0)
                om.grid(row=r, column=1, sticky="we", pady=3)
                self.fields[key] = var
            else:
                e = entry(body, value, width=34)
                e.grid(row=r, column=1, sticky="we", pady=3, ipady=3)
                self.fields[key] = e
            r += 1
            if hint:
                text_label(body, hint, fg=MUTED, size=8).grid(row=r, column=1, sticky="w")
                r += 1

        self.err = text_label(body, "", fg=RED_HOVER, size=9, bold=True)
        self.err.grid(row=r, column=0, columnspan=2, sticky="w", pady=(6, 0))
        btns = tk.Frame(body, bg=CARD)
        btns.grid(row=r + 1, column=0, columnspan=2, sticky="e", pady=(10, 0))
        ghost_button(btns, "Cancelar", w.destroy).pack(side="right")
        FlatButton(btns, "SALVAR", self.save, font=(FONT, 10, "bold"), pady=5).pack(side="right", padx=(0, 8))

        w.bind("<Return>", lambda e: self.save())
        w.bind("<Escape>", lambda e: w.destroy())
        w.update_idletasks()
        rx, ry = app.root.winfo_rootx(), app.root.winfo_rooty()
        w.geometry(f"+{rx + 80}+{ry + 60}")
        self.fields["cliente"].focus_set()
        w.grab_set()

    def save(self):
        f = self.fields
        try:
            data = {
                "cliente": f["cliente"].get().strip(),
                "descricao": f["descricao"].get().strip(),
                "tipo": f["tipo"].get(),
                "apelido": f["apelido"].get().strip(),
            }
            if not data["cliente"] and not data["descricao"]:
                raise ValueError("Coloque pelo menos o cliente ou a descrição.")
            data["moeda"] = {v: k for k, v in core.MOEDA_TXT.items()}.get(f["moeda"].get(), "BRL")
            try:
                txt = f["valor"].get().strip()
                data["valor"] = (float(re.sub(r"[.,\s]", "", txt) or 0) if data["moeda"] == "ROBUX"
                                 else core.parse_money(txt.replace("US$", "").replace("$", "")))
            except ValueError:
                raise ValueError("Valor inválido. Ex.: 350 ou 1.250,00 (Robux: 10000)")
            data["prazo"] = core.parse_date(f["prazo"].get())
            try:
                data["horas_est"] = core.parse_hours(f["horas_est"].get())
                feitas = core.parse_hours(f["horas_feitas"].get())
            except ValueError:
                raise ValueError("Horas inválidas. Ex.: 6, 4,5 ou 3h30")
        except ValueError as e:
            self.err.configure(text=str(e))
            return
        self.app.save_commission(self.c["id"] if self.c else None, data, feitas * 3600)
        self.win.destroy()


# ------------------------------------------------------------------ app
class App:
    def __init__(self, fg_fn=None, idle_fn=None, start_loops=True):
        self.fg_fn = fg_fn or winapi.foreground_info
        self.idle_fn = idle_fn or winapi.idle_seconds
        os.makedirs(DATA_DIR, exist_ok=True)
        self.cfg = core.load_cfg(CONFIG_FILE)
        self.store = core.Store(DATA_FILE)
        self.tracker = core.Tracker(self.store, self.cfg)
        self.vigia = core.Vigia(self.cfg)
        self.watcher = core.FolderWatcher()
        self.ui_q = queue.Queue()
        self.metas = None
        self.streak = 0
        self.last_save = time.monotonic()
        self.tab = None
        self._quitting = False
        self.sons = sons.Sons(os.path.join(DATA_DIR, "sons"), self.cfg)
        self._prev_estado = None
        self._meta_dia = None

        self.root = tk.Tk()
        self.icon = make_icon(self.root)
        self.root.iconphoto(True, self.icon)
        ico = os.path.join(BASE_DIR, "radeon.ico")
        if os.path.exists(ico):                            # icone de verdade na barra de titulo e de tarefas
            try:
                self.root.iconbitmap(default=ico)          # vale para as janelas que abrirem depois...
                self.root.iconbitmap(ico)                  # ...e esta poe na janela principal (sem ela: icone em branco)
            except tk.TclError:
                pass
        self.conta = rank_cliente.Conta(DATA_DIR)          # conta do ranking (conta.json)
        self.rank = rank_ui.Sincronizador(self)            # manda foco/entregas/faturamento pro servidor
        self.presenca = amigos_ui.Presenca(self)          # online/ausente + amigos (a cada 30 s)
        self.presenca.ouvintes.append(lambda: self.pintar_presenca())
        self.discord = None                                # Rich Presence (criado em iniciar_discord)
        self._discord_inicio = None
        self.projetos = core.Projetos(os.path.join(DATA_DIR, "projetos.json"))   # horas por projeto pessoal
        self._bst, self._bst_lido, self._proj_last = None, None, None
        self.rank_panel = None                             # aba Ranking (montada na 1a vez que abre)
        self.perfil_panel = None                           # aba Perfil (idem, mesma classe em modo "perfil")
        self.amigos_panel = None                           # aba Amigos (idem)
        self.servidor_dir = os.path.join(BASE_DIR, "..", "servidor")
        self.gate = None                                   # tela de login (cobre o app ate entrar)
        self.popups = popup.Popups(self, sys.modules[__name__])   # avisos no canto da tela
        self.data_dir = DATA_DIR
        self.voz = voz.Voz(DATA_DIR, ao_status=lambda m: self.ui_q.put(("log", m)))
        self.voz.servidor = self.voz_pelo_servidor        # voz realista (Fish) pelo servidor, para todo mundo
        self.comp = companheiro.Companheiro(self, self.voz, sys.modules[__name__])   # o "cerebro" que fala
        self._style()
        self.build_main()
        self.overlay = Overlay(self)
        if not self.cfg.get("overlay_visivel", True):
            self.overlay.show(False)
        try:
            os.makedirs(core.events_dir(self.cfg), exist_ok=True)
        except OSError:
            pass

        self.log("App aberto. O timer conta sozinho com o Blender em foco.")
        self.refresh_all()
        if not self.conta.logado:
            self.pedir_login()
        if start_loops:
            self.root.after(1200, self.check_addon_on_start)
            self.root.after(300, self.loop_tick)
            self.root.after(200, self.loop_anim)
            self.sons.pregerar()
            self.root.after(100, self.loop_keys)
            self.root.after(1500, self.loop_events)
            self.root.after(2500, self.loop_folder)
            self.rank.iniciar()
            self.presenca.iniciar()
            self.root.after(3000, self.iniciar_discord)
            self.root.after(4000, self.checar_voz_fixa)
            if self.conta.logado and self.gate is None:
                self.root.after(3500, self.ola_dono)
            self.root.after(5 * 60000, self.checar_atualizacao)

    # ---------------- atualizacao pelo GitHub (com o app aberto)
    def checar_atualizacao(self):
        cfg = atualizador.config(BASE_DIR)
        minutos = max(int(cfg.get("verificar_a_cada_min") or 30), 5)
        self.root.after(minutos * 60000, self.checar_atualizacao)
        if not cfg.get("repo"):
            return

        def ok(r):
            tem, sha = r
            if tem and sha != getattr(self, "_att_avisada", ""):
                self._att_avisada = sha
                self.popups.mostrar("Atualização do RADEON", "Saiu uma versão nova. Reinicia pra usar: seus dados "
                                    "ficam como estão.", "info",
                                    [("Depois", None, False), ("Reiniciar agora", self.reiniciar_para_atualizar, True)],
                                    60, tag="atualizacao")
        self.rank.asy.run(lambda: atualizador.verificar(BASE_DIR), ok, lambda e: None)

    def reiniciar_para_atualizar(self):
        """Fecha e abre de novo: a tela de carregamento baixa e aplica a versao nova."""
        import subprocess
        if getattr(sys, "frozen", False):
            cmd = [sys.executable, "--reiniciando"]
        else:
            exe = sys.executable
            w = os.path.join(os.path.dirname(exe), "pythonw.exe")
            cmd = [w if os.path.exists(w) else exe, os.path.join(BASE_DIR, "RADEON.pyw"), "--reiniciando"]
        subprocess.Popen(cmd, cwd=BASE_DIR, close_fds=True, creationflags=0x00000008 | 0x00000200)
        self.quit()

    # ---------------- n8n (automacoes)
    def n8n(self, evento, dados=None, on_done=None):
        """Manda um evento pro webhook do n8n (se configurado). Nunca trava o app."""
        url = self.cfg.get("n8n_url")
        if not core.valid_n8n(url):
            return False
        core.send_n8n_async(url, evento, dados or {}, self.cfg.get("n8n_segredo", ""), self.conta.usuario,
                            on_done or (lambda m: self.ui_q.put(("n8n", m))))
        return True

    def cj(self, c):
        return core.comissao_json(c, self.cfg.get("taxas_brl"))

    # ---------------- login do app
    def pedir_login(self, erro=""):
        """Mostra a tela de entrada do RADEON por cima de tudo (o timer fica parado ate entrar)."""
        if self.gate is None:
            self.gate = rank_ui.LoginGate(self, sys.modules[__name__])
            try:
                self.overlay.show(False)
            except Exception:
                pass
        self.gate.mostrar("entrar", erro)
        self.root.title("RADEON · entrar")

    def ola_dono(self, perfil=None):
        """Descobre o nome do dono (pra escolher a voz) e da as boas-vindas."""
        self.comp.definir_dono(perfil or {})
        if perfil:
            self.comp.boas_vindas()
            return
        api = self.conta.api()

        def ok(p):
            self.comp.definir_dono(p)
            self.comp.boas_vindas()
        self.rank.asy.run(api.eu, ok, lambda e: self.comp.boas_vindas())

    def entrou_no_app(self, perfil):
        if self.gate is not None:
            self.gate.fechar()
            self.gate = None
        self.root.title("RADEON")
        self.overlay.show(bool(self.cfg.get("overlay_visivel", True)))
        for k, pn in (("rank", self.rank_panel), ("perfil", self.perfil_panel)):
            if pn is not None:
                pn.perfil = perfil
                if self.tab == k:
                    pn.mostrar()
                else:
                    pn.tela = None
        self.log(f"Entrou como @{perfil.get('usuario', '')}.")
        self.root.after(900, lambda: self.ola_dono(perfil))
        self.rank.agora()
        self.refresh_all()

    def open_ranking(self, e=None):
        self.show_main()
        self.show_tab("rank")
        return "break"

    def _rank_wheel(self, e):
        if self.tab == "rank" and self.rank_panel is not None:
            self.rank_panel.rodinha(e)
        elif self.tab == "perfil" and self.perfil_panel is not None:
            self.perfil_panel.rodinha(e)
        elif self.tab == "amigos" and self.amigos_panel is not None:
            self.amigos_panel.rodinha(e)

    def abrir_amigos(self, e=None):
        self.show_main()
        self.show_tab("amigos")
        return "break"

    # ---------------- Discord Rich Presence ("Jogando RADEON")
    def discord_app_id(self):
        cid = str(self.cfg.get("discord_app_id") or "").strip()
        if not cid:
            cid = str(atualizador.config(BASE_DIR).get("discord_app_id") or "").strip()
        return cid if cid.isdigit() else ""

    def iniciar_discord(self):
        cid = self.discord_app_id()
        if self.discord is None and cid:
            serv = self.conta.servidor if self.conta.servidor.startswith("https://") else ""
            self._discord_log = []                   # a thread do Discord nao mexe no Tk: o log passa por aqui
            self.discord = discord_rpc.Presenca(cid, botao_url=(serv + "/") if serv else "",
                                                log=self._discord_log.append)
            self.discord.iniciar()
        if self.discord is not None:
            self.loop_discord()
        self.paint_discord_rpc()

    def loop_discord(self):
        if self._quitting or self.discord is None:
            return
        try:
            self.discord.atualizar(self.info_discord())
        except Exception:
            pass
        while getattr(self, "_discord_log", None):
            self.log(self._discord_log.pop(0))
        self.paint_discord_rpc()
        self.root.after(5000, self.loop_discord)

    def info_discord(self):
        """None = some do Discord (desligado, invisivel, sem conta)."""
        if not self.cfg.get("discord_presence", True) or self.cfg.get("presenca_modo") == "invisivel":
            return None
        t = self.tracker
        if self.vigia.distraido:
            if not self.cfg.get("discord_procrastinacao", True):
                return None
            estado = "distraido"
        elif self.presenca.app_3d_na_frente():
            estado = "trabalhando"
        else:
            estado = "parado"
        if estado == "trabalhando":
            self._discord_inicio = self._discord_inicio or time.time()
        elif estado != "distraido":
            self._discord_inicio = None
        st = self.blender_status() if estado == "trabalhando" and t.app_nome == "Blender" else None
        c = self.store.get(t.cid) if t.cid else None
        if c and c.get("status") != "fila":
            c = None
        if c:
            proj_seg = c.get("segundos", 0) + t.pending_for(c["id"])
        else:
            proj_seg = self.projetos.get(core.chave_projeto(st))
        mostrar = st is not None and self.cfg.get("discord_mostrar_projeto", True)
        return {"estado": estado, "app": t.app_nome, "verbo": t.verbo, "inicio": self._discord_inicio,
                "foco_hoje_seg": self.store.dia()["total"] + sum(t.pending.values()),
                "fila": len(self.store.fila()),
                "projeto": st["projeto"] if mostrar else "", "tris": st["tris"] if mostrar else None,
                "projeto_seg": int(proj_seg), "comissao": c is not None}

    def blender_status(self):
        """O que o add-on diz do .blend aberto (lido no maximo a cada 5 s). None = sem dado novo."""
        agora = time.monotonic()
        if self._bst_lido is None or agora - self._bst_lido >= 5:
            self._bst_lido = agora
            self._bst = core.ler_blender_status(BLENDER_STATUS)
        return self._bst

    def contar_projeto(self, agora_):
        """Soma o tempo do projeto pessoal aberto no Blender (sem comissao na fila, sem ocio, sem distracao)."""
        t = self.tracker
        dt_ = 0.0 if self._proj_last is None else max(0.0, min(agora_ - self._proj_last, core.Tracker.MAX_DT))
        self._proj_last = agora_
        if t.estado == "sem_comissao" and t.app_nome == "Blender" and not self.vigia.distraido:
            self.projetos.add(core.chave_projeto(self.blender_status()), dt_)
        self.projetos.save(forcar=False)

    def paint_discord_rpc(self):
        lb = getattr(self, "drpc_status", None)
        if lb is None:
            return
        if not self.discord_app_id():
            txt, cor = "falta o Application ID do app RADEON no Discord", ORANGE
        elif self.discord is None:
            txt, cor = "ligando…", MUTED
        else:
            st = self.discord.estado
            txt, cor = {"conectado": (f"conectado{' como ' + self.discord.usuario if self.discord.usuario else ''}"
                                      f" · aparece no seu perfil", GREEN),
                        "sem_discord": ("Discord fechado: liga sozinho quando você abrir", MUTED),
                        "erro": (self.discord.erro, ACCENT_TXT)}.get(st, ("conectando…", MUTED))
            if not self.cfg.get("discord_presence", True):
                txt, cor = "desligado", MUTED
        try:
            lb.configure(text="● " + txt, fg=cor)
        except tk.TclError:
            pass

    def pintar_presenca(self):
        """Bolinha de status no cabecalho (clique = escolher online/ausente/ocupado/invisivel)."""
        if not hasattr(self, "pres_lbl"):
            return
        st = self.presenca.status_atual()
        modo = self.cfg.get("presenca_modo", "auto")
        on = sum(1 for x in self.presenca.dados["amigos"] if x.get("status") != "offline")
        txt = "● " + amigos_ui.STATUS_TXT.get(st, st) + (f"  ·  {on} amigo{'s' if on != 1 else ''} on" if on else "")
        if not self.conta.logado:
            txt, st = "● offline", "offline"
        self.pres_lbl.configure(text=txt, fg=amigos_ui.STATUS_COR.get(st, MUTED))

    def menu_presenca(self, e=None):
        m = tk.Menu(self.root, tearoff=0, bg=CARD, fg=TXT, activebackground=RED, activeforeground="white", bd=0)
        atual = self.cfg.get("presenca_modo", "auto")
        for k in amigos_ui.MODOS:
            m.add_command(label=("✓ " if k == atual else "   ") + amigos_ui.MODO_TXT[k],
                          command=lambda k=k: self._set_presenca(k))
        m.add_separator()
        m.add_command(label="   Ver amigos", command=self.abrir_amigos)
        try:
            m.tk_popup(e.x_root if e else self.pres_lbl.winfo_rootx(), e.y_root if e else self.pres_lbl.winfo_rooty())
        finally:
            m.grab_release()

    def _set_presenca(self, k):
        self.cfg["presenca_modo"] = k
        self.save_cfg()
        self.presenca.agora()
        self.pintar_presenca()
        if self.amigos_panel is not None:
            self.amigos_panel.pintar_meu()

    # ---------------- estilo ttk
    def _style(self):
        s = ttk.Style(self.root)
        s.theme_use("clam")
        s.layout("Treeview", [("Treeview.treearea", {"sticky": "nswe"})])
        s.configure("Treeview", background=CARD, fieldbackground=CARD, foreground=TXT, rowheight=30,
                    bordercolor=CARD, borderwidth=0, font=(FONT, 9))
        s.configure("Treeview.Heading", background=CARD, foreground=MUTED, relief="flat", font=(MONO, 8, "bold"),
                    bordercolor=BORDER, lightcolor=CARD, darkcolor=BORDER, padding=(8, 6))
        s.map("Treeview.Heading", background=[("active", CARD2)], foreground=[("active", TXT)])
        s.map("Treeview", background=[("selected", mix(RED, CARD, 0.6))], foreground=[("selected", "white")])
        s.configure("Vertical.TScrollbar", background=CARD2, troughcolor=CARD, bordercolor=CARD,
                    arrowcolor=MUTED, lightcolor=CARD2, darkcolor=CARD2, gripcount=0)
        s.map("Vertical.TScrollbar", background=[("active", LINE)])
        s.configure("Tema.Horizontal.TScale", background=RED, troughcolor=CARD2, bordercolor=CARD, lightcolor=RED,
                    darkcolor=RED_DARK, sliderthickness=14, gripcount=0)
        s.map("Tema.Horizontal.TScale", background=[("active", RED_HOVER)])

    # ---------------- janela principal
    def build_main(self):
        root = self.root
        root.title("RADEON")
        root.configure(bg=BG)
        root.minsize(900, 800)
        pos = self.cfg.get("janela_pos")
        root.geometry(f"940x840+{pos[0]}+{pos[1]}" if pos else "940x840+120+30")
        root.protocol("WM_DELETE_WINDOW", self.on_close_main)
        winapi.dark_titlebar(root)

        self.banner = tk.Canvas(root, height=0, bg=BG, highlightthickness=0, bd=0)   # imagem do tema (opcional)
        self._banner_key = None
        self._banner_job = None
        head = tk.Frame(root, bg=BG, padx=18, pady=12)
        head.pack(fill="x")
        self.head = head
        root.bind("<Configure>", self._ao_redimensionar, add="+")
        logo = tk.Canvas(head, width=30, height=30, bg=BG, highlightthickness=0)
        logo.create_oval(3, 3, 27, 27, outline=TXT, width=2)          # globo de arame
        logo.create_oval(10, 3, 20, 27, outline=TXT, width=2)
        logo.create_line(3, 15, 27, 15, fill=RED, width=2)
        logo.pack(side="left", padx=(0, 10))
        tk.Label(head, text="RADE", bg=BG, fg=TXT, font=(NUM_FONT, 18, "bold"), padx=0, bd=0).pack(side="left")
        tk.Label(head, text="ON", bg=BG, fg=RED, font=(NUM_FONT, 18, "bold"), padx=0, bd=0).pack(side="left")
        tk.Label(head, text="COMISSÕES\n3D", bg=BG, fg="#5a5a63", font=(LABEL_FONT, 7), justify="left").pack(
            side="left", padx=(12, 0))
        PillButton(head, "Sair", self.quit, bg=CARD2, hover=LINE, fg=TXT, font=(FONT, 9, "bold"), padx=12, pady=5,
                   outer=BG).pack(side="right")
        PillButton(head, "◉ Conversar", lambda: self.comp.abrir_conversa(), font=(FONT, 9, "bold"), padx=12, pady=5,
                   outer=BG).pack(side="right", padx=(0, 8))
        self.dot = LiveBadge(head, outer=BG)
        self.dot.pack(side="right", padx=(0, 10))
        self.pres_lbl = tk.Label(head, text="", bg=BG, fg=MUTED, font=(FONT, 9, "bold"), cursor="hand2")
        self.pres_lbl.pack(side="right", padx=(0, 14))
        self.pres_lbl.bind("<Button-1>", self.menu_presenca)

        # categorias:  ✛ ──  01 TRABALHO   02 SOCIAL   03 CONTA  ──────── ✛
        cats = tk.Frame(root, bg=BG, padx=18)
        cats.pack(fill="x", pady=(2, 0))
        tk.Label(cats, text="✛", bg=BG, fg=CRUZ, font=(LABEL_FONT, 10)).pack(side="left")
        tk.Frame(cats, bg=LINE, height=1, width=26).pack(side="left", padx=(6, 12))
        self.cat_btns = {}
        for i, (cat, nome, _abas) in enumerate(CATEGORIAS):
            lbl = tk.Label(cats, text=f"{i + 1:02d}  {nome}", bg=BG, fg=MUTED, font=(LABEL_FONT, 11, "bold"),
                           cursor="hand2")
            lbl.pack(side="left", padx=(0, 22))
            lbl.bind("<Button-1>", lambda e, c=cat: self.show_tab(self._ultima_aba.get(c) or ABAS_DA[c][0]))
            lbl.bind("<Enter>", lambda e, l=lbl: l.configure(fg=TXT))
            lbl.bind("<Leave>", lambda e, c=cat, l=lbl: l.configure(fg=RED if self._cat == c else MUTED))
            self.cat_btns[cat] = lbl
        tk.Label(cats, text="✛", bg=BG, fg=CRUZ, font=(LABEL_FONT, 10)).pack(side="right")
        tk.Label(cats, text="CTRL+1…8", bg=BG, fg="#4a4a52", font=(LABEL_FONT, 8)).pack(side="right", padx=(10, 6))
        tk.Frame(cats, bg=LINE, height=1).pack(side="left", fill="x", expand=True)
        self._cat = None
        self._ultima_aba = {}

        tabs = tk.Frame(root, bg=BG, padx=18)
        tabs.pack(fill="x", pady=(10, 0))
        tk.Frame(root, bg=BORDER, height=1).pack(fill="x", padx=18, pady=(0, 12))
        self.tab_bar = tabs
        self.tab_btns = {}
        self.tab_frames = {}
        for key, label in ABAS:
            lbl = tk.Label(tabs, text=label.upper(), bg=BG, fg=MUTED, font=(LABEL_FONT, 10), cursor="hand2")
            lbl.bind("<Button-1>", lambda e, k=key: self.show_tab(k))
            lbl.bind("<Enter>", lambda e, l=lbl: l.configure(fg=TXT))
            lbl.bind("<Leave>", lambda e, k=key, l=lbl: l.configure(fg=TXT if self.tab == k else MUTED))
            self.tab_btns[key] = lbl
            self.tab_frames[key] = tk.Frame(root, bg=BG)
        self.tab_ind = tk.Frame(tabs, bg=RED, height=3)
        self._ind = None
        self._ind_target = None

        # barra de status (o que o app esta vendo agora)
        sb = tk.Frame(root, bg=SURFACE, padx=18, pady=5)
        sb.pack(side="bottom", fill="x")
        self.sb = {}
        for k in ("blender", "arquivo", "ocio", "addon", "rank"):
            if self.sb:
                tk.Label(sb, text="│", bg=SURFACE, fg="#2e2e35", font=(MONO, 8)).pack(side="left", padx=8)
            lbl = tk.Label(sb, text="", bg=SURFACE, fg=MUTED, font=(MONO, 8))
            lbl.pack(side="left")
            self.sb[k] = lbl
        self.sb["rank"].configure(cursor="hand2")
        self.sb["rank"].bind("<Button-1>", self.open_ranking)
        tk.Label(sb, text="Ctrl+N · Ctrl+Enter", bg=SURFACE, fg="#5a5a63",
                 font=(MONO, 8)).pack(side="right")

        root.bind("<Control-n>", lambda e: self.focus_quick_add())
        root.bind("<Control-N>", lambda e: self.focus_quick_add())
        root.bind("<Control-Return>", lambda e: self.concluir_atual("atalho"))
        root.bind("<Control-r>", self.open_ranking)
        root.bind("<Control-R>", self.open_ranking)
        for i, (k, _n) in enumerate(ABAS):
            root.bind(f"<Control-Key-{i + 1}>", lambda e, k=k: self.show_tab(k))
        root.bind("<MouseWheel>", self._rank_wheel, add="+")

        self.build_foco(self.tab_frames["foco"])
        self.build_fila(self.tab_frames["fila"])
        self.build_hoje(self.tab_frames["hoje"])
        self.build_hist(self.tab_frames["hist"])
        self.build_ajustes(self.tab_frames["ajustes"])
        self.show_tab("foco")
        root.after(50, self.aplicar_aparencia)

    # ---------------- aparencia: imagem no topo + janela translucida
    def _ao_redimensionar(self, e):
        if e.widget is not self.root or not self.cfg.get("fundo_imagem"):
            return
        if self._banner_job:
            self.root.after_cancel(self._banner_job)
        self._banner_job = self.root.after(180, self.desenhar_banner)

    def aplicar_aparencia(self):
        try:
            op = max(60, min(100, int(self.cfg.get("janela_opacidade", 100) or 100)))
            self.root.attributes("-alpha", op / 100)
        except (tk.TclError, ValueError, TypeError):
            pass
        self.desenhar_banner()

    def desenhar_banner(self):
        self._banner_job = None
        cv = self.banner
        path = self.cfg.get("fundo_imagem") or ""
        if not path or not os.path.exists(path) or not amigos_ui.tem_pillow():
            if cv.winfo_ismapped():
                cv.pack_forget()
            self._banner_key = None
            return
        w = max(self.root.winfo_width(), 400)
        h = 96
        inten = max(5, min(100, int(self.cfg.get("fundo_intensidade", 35) or 35)))
        try:
            chave = (path, w, inten, os.path.getmtime(path))
        except OSError:
            return
        if chave == self._banner_key and cv.winfo_ismapped():
            return
        try:
            from PIL import Image, ImageTk
            img = Image.open(path).convert("RGB")
            esc = max(w / img.width, h / img.height)
            img = img.resize((max(w, int(img.width * esc + 1)), max(h, int(img.height * esc + 1))), Image.LANCZOS)
            x0, y0 = (img.width - w) // 2, (img.height - h) // 2
            img = img.crop((x0, y0, x0 + w, y0 + h))
            fundo = Image.new("RGB", (w, h), BG)
            img = Image.blend(fundo, img, inten / 100)
            # some no fundo da janela embaixo (degrade)
            masc = Image.linear_gradient("L").resize((w, h)).point(lambda v: max(0, v - 90) * 255 // 165)
            img = Image.composite(fundo, img, masc)
            self._banner_img = ImageTk.PhotoImage(img, master=self.root)
        except Exception as e:
            self.log("não consegui abrir a imagem do tema:", e)
            return
        self._banner_key = chave
        cv.configure(height=h)
        cv.delete("all")
        cv.create_image(0, 0, image=self._banner_img, anchor="nw")
        if not cv.winfo_ismapped():
            cv.pack(fill="x", before=self.head)

    def show_tab(self, key):
        if self.tab and self.tab != key:
            self.sons.play("clique")
        if self.tab:
            self.tab_frames[self.tab].pack_forget()
            self.tab_btns[self.tab].configure(fg=MUTED, font=(LABEL_FONT, 10))
        cat = CATEGORIA_DE[key]
        if cat != self._cat:                    # trocou de categoria: mostra as abas dela
            self._cat = cat
            for c, l in self.cat_btns.items():
                l.configure(fg=RED if c == cat else MUTED)
            for l in self.tab_btns.values():
                l.pack_forget()
            for k in ABAS_DA[cat]:
                self.tab_btns[k].pack(side="left", padx=(0, 26), pady=(0, 9))
            self._ind = None
        self._ultima_aba[cat] = key
        self.tab = key
        self.tab_frames[key].pack(fill="both", expand=True)
        self.tab_btns[key].configure(fg=TXT, font=(LABEL_FONT, 10, "bold"))
        self.slide_tab_indicator()
        self.refresh_all()
        if key == "rank":
            if self.rank_panel is None:
                self.rank_panel = rank_ui.RankPanel(self, sys.modules[__name__], self.tab_frames["rank"])
            else:
                self.rank_panel.ao_mostrar()
        elif key == "perfil":
            if self.perfil_panel is None:
                self.perfil_panel = rank_ui.RankPanel(self, sys.modules[__name__], self.tab_frames["perfil"],
                                                      modo="perfil")
            else:
                self.perfil_panel.ao_mostrar()
        elif key == "amigos":
            if self.amigos_panel is None:
                self.amigos_panel = amigos_ui.AmigosPanel(self, sys.modules[__name__], self.tab_frames["amigos"])
            else:
                self.amigos_panel.ao_mostrar()

    def slide_tab_indicator(self):
        lbl = self.tab_btns[self.tab]
        lbl.update_idletasks()
        if lbl.winfo_width() <= 1:
            self.root.after(60, self.slide_tab_indicator)
            return
        self._ind_target = (float(lbl.winfo_x()), float(lbl.winfo_width()))
        if self._ind is None:
            self._ind = list(self._ind_target)
            self._place_ind()
        else:
            self._slide_step()

    def _place_ind(self):
        x, w = self._ind
        self.tab_ind.place(x=x, rely=1.0, y=-3, width=w, height=3)

    def _slide_step(self):
        tx, tw = self._ind_target
        x, w = self._ind
        x += (tx - x) * 0.35
        w += (tw - w) * 0.35
        if abs(tx - x) < 0.8 and abs(tw - w) < 0.8:
            x, w = tx, tw
        self._ind = [x, w]
        self._place_ind()
        if (x, w) != (tx, tw):
            self.root.after(15, self._slide_step)

    def focus_quick_add(self):
        if self.tab != "foco":
            self.show_tab("foco")
        self.show_main()
        self.qa.focus_set()
        return "break"

    def set_head_state(self, st):
        bg, fg = TINT.get(st, TINT["fora"])
        app_ = self.tracker.app_nome.upper()
        txt = {"ativo": f"AO VIVO · {self.tracker.verbo.upper()}", "ocioso": "PAUSADO · ÓCIO",
               "sem_comissao": f"{app_} · FILA VAZIA",
               "distraido": f"PROCRASTINANDO · {self.vigia.onde.upper()[:18]}"}.get(st, "FORA DO TRABALHO")
        self.dot.set(txt, fg, bg, pulse=st == "ativo")

    def refresh_statusbar(self, info):
        t = self.tracker
        st = info["estado"]
        foco = st in ("ativo", "ocioso", "sem_comissao")
        self.sb["blender"].configure(text=(f"● {info['app'].upper()} EM FOCO" if foco else
                                           f"📵 {info['onde']}" if st == "distraido" else "○ fora do trabalho"),
                                     fg=GREEN if st == "ativo" else (ORANGE if st == "ocioso" else
                                                                     ACCENT_TXT if st == "distraido" else MUTED))
        m = re.search(r"([^\\/\[\]*]+\.blend)", t.titulo or "") if foco else None
        arq = m.group(1).strip() if m else ("não salvo" if foco else "—")
        c = info["c"]
        alvo = f" → {(c.get('cliente') or label_of(c))[:16]}" if foco and c else ""
        if len(arq) > 26:
            arq = arq[:25] + "…"
        self.sb["arquivo"].configure(text=f"ARQUIVO {arq}{alvo}", fg=TXT if t.pelo_arquivo else MUTED)
        lim = int(float(self.cfg.get("ocio_seg", 120)))
        idle = int(getattr(self, "last_idle", 0))
        self.sb["ocio"].configure(text=f"ÓCIO {min(idle, 9999)}s/{lim}s",
                                  fg=ORANGE if idle >= lim * 0.6 else MUTED)
        vs = getattr(self, "addon_vs", None)
        self.sb["addon"].configure(text="ADD-ON ✔" if vs
                                   else "ADD-ON ✖ não instalado",
                                   fg=MUTED if vs else ACCENT_TXT)
        pos = self.conta.posicoes if self.conta.logado else {}
        partes = [f"#{pos[k]} {n}" for k, n in (("foco", "foco"), ("entregas", "entregas"), ("faturamento", "R$"))
                  if pos.get(k)]
        self.sb["rank"].configure(text=("RANK " + " · ".join(partes)) if partes else
                                  ("RANK sem posição" if self.conta.logado else "RANK › entrar"),
                                  fg=GOLD if partes else MUTED)

    def _tree(self, master, cols, height=10):
        fr = tk.Frame(master, bg=CARD)
        fr.pack(fill="both", expand=True)
        tv = ttk.Treeview(fr, columns=[c[0] for c in cols], show="headings", height=height, selectmode="browse")
        for key, label, width, anchor in cols:
            tv.heading(key, text=label, anchor=anchor)
            tv.column(key, width=width, minwidth=30, anchor=anchor, stretch=key in ("descricao", "nome"))
        sb = ttk.Scrollbar(fr, orient="vertical", command=tv.yview, style="Vertical.TScrollbar")
        tv.configure(yscrollcommand=sb.set)
        tv.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")
        tv.tag_configure("par", background="#18181b")
        tv.tag_configure("atrasado", foreground=ORANGE)
        tv.tag_configure("bom", foreground=GREEN)
        tv.tag_configure("atual", background=RED_BG, foreground=ACCENT_TXT, font=(FONT, 9, "bold"))
        return tv

    # ---- FOCO
    def build_foco(self, f):
        hero = RoundCard(f, padx=24, pady=16, radius=18, hud=True)
        hero.pack(fill="x", padx=18, pady=(0, 12))
        hb = hero.body

        top = tk.Frame(hb, bg=CARD)
        top.pack(fill="x")
        self.f_state = LiveBadge(top)
        self.f_state.pack(side="left")
        self.f_prazo = chip(top, "", size=9, padx=12, pady=5)
        self.f_prazo.pack(side="right")

        main = tk.Frame(hb, bg=CARD)
        main.pack(fill="x", pady=(10, 0))
        left = tk.Frame(main, bg=CARD)
        left.pack(side="left", fill="both", expand=True)
        right = tk.Frame(main, bg=CARD)
        right.pack(side="right", padx=(16, 0))

        idrow = tk.Frame(left, bg=CARD)
        idrow.pack(fill="x")
        self.f_avatar = Avatar(idrow, size=52)
        self.f_avatar.pack(side="left", padx=(0, 14))
        names = tk.Frame(idrow, bg=CARD)
        names.pack(side="left", fill="x", expand=True)
        self.f_cliente = tk.Label(names, text="—", bg=CARD, fg=TXT, font=(TITLE_FONT, 22), anchor="w")
        self.f_cliente.pack(fill="x")
        self.f_desc = tk.Label(names, text="", bg=CARD, fg=MUTED, font=(FONT, 10), anchor="w", justify="left",
                               wraplength=460)
        self.f_desc.pack(fill="x")

        self.f_kicker = tk.Label(left, text="✛  TEMPO NESTA COMISSÃO", bg=CARD, fg=ACCENT_TXT, font=(LABEL_FONT, 9, "bold"))
        self.f_kicker.pack(anchor="w", pady=(10, 0))
        self.f_clock = Clock(left, size=44)
        self.f_clock.pack(anchor="w", pady=(0, 4))
        self.f_bar = RoundBar(left, width=520, height=10)
        self.f_bar.pack(fill="x", pady=(0, 6))
        er = tk.Frame(left, bg=CARD)
        er.pack(fill="x")
        self.f_est = tk.Label(er, text="", bg=CARD, fg=MUTED, font=(MONO, 8))
        self.f_est.pack(side="left")
        self.f_left = tk.Label(er, text="", bg=CARD, fg=TXT, font=(FONT, 9, "bold"))
        self.f_left.pack(side="right")

        stats = tk.Frame(left, bg=CARD)
        stats.pack(fill="x", pady=(12, 0))
        self.f_stats = {}
        for i, (k, lab) in enumerate((("hoje", "HOJE NELA"), ("valor", "VALOR"), ("rph", "R$/HORA PREVISTO"))):
            box = tk.Frame(stats, bg=CARD)
            box.pack(side="left", padx=(0 if i == 0 else 26, 0))
            tk.Label(box, text=lab, bg=CARD, fg=MUTED, font=(MONO, 7, "bold")).pack(anchor="w")
            v = tk.Label(box, text="—", bg=CARD, fg=TXT, font=(NUM_FONT, 15, "bold"))
            v.pack(anchor="w")
            self.f_stats[k] = v

        btns = tk.Frame(left, bg=CARD)
        btns.pack(anchor="w", pady=(14, 0))
        self.f_done = PillButton(btns, "✔  ENTREGUEI", lambda: self.concluir_atual("botão"),
                                 font=(FONT, 13, "bold"), padx=28, pady=10, radius=12)
        self.f_done.pack(side="left")
        PillButton(btns, "Próximo  ▸", self.skip_current, bg=CARD, hover=CARD2, fg=TXT, outline=LINE,
                   font=(FONT, 10, "bold"), padx=16, pady=10, radius=12).pack(side="left", padx=(10, 0))
        PillButton(btns, "Editar", lambda: self.store.atual() and EditDialog(self, self.store.atual()),
                   bg=CARD, hover=CARD2, fg=TXT, outline=LINE, font=(FONT, 10, "bold"), padx=16, pady=10,
                   radius=12).pack(side="left", padx=(8, 0))

        self.f_ring = Ring(right, size=196)
        self.f_ring.pack()
        self.f_streak = chip(right, "", fg=GOLD, bg="#2a2208", size=9, padx=12, pady=5)
        self.f_streak.pack(pady=(6, 0))
        tk.Label(right, text="ÚLTIMOS 7 DIAS", bg=CARD, fg="#5a5a63", font=(MONO, 7, "bold")).pack(pady=(8, 0))
        self.f_spark = Sparkline(right, width=196, height=44)
        self.f_spark.pack()

        self.f_coach = RoundCard(f, bg=TINT["fora"][0], radius=12, padx=18, pady=10, border=None)
        self.f_coach.pack(fill="x", padx=18, pady=(0, 12))
        self._coach_kind = "fora"
        self.f_undo = PillButton(self.f_coach.body, "↶  Desfazer", self.undo_snack, bg="#1f4a2a", hover="#2a6338",
                                 fg="white", font=(FONT, 9, "bold"), padx=12, pady=3, radius=8,
                                 outer=TINT["fora"][0])
        self.f_msg = tk.Label(self.f_coach.body, text="", bg=TINT["fora"][0], fg=TXT, font=(FONT, 10, "bold"),
                              anchor="w")
        self.f_msg.pack(side="left", fill="x", expand=True)
        self.snack = None

        bottom = tk.Frame(f, bg=BG)
        bottom.pack(fill="both", expand=True, padx=18, pady=(0, 16))
        nc = RoundCard(bottom, radius=16, padx=18, pady=14, stretch=True)
        nc.pack(side="left", fill="both", expand=True, padx=(0, 12))
        hr = tk.Frame(nc.body, bg=CARD)
        hr.pack(fill="x")
        tk.Label(hr, text="Próximos na fila", bg=CARD, fg=TXT, font=(TITLE_FONT, 11)).pack(side="left")
        tk.Label(hr, text="clique para trabalhar nele", bg=CARD, fg=MUTED, font=(FONT, 8)).pack(side="right")
        self.f_next_box = tk.Frame(nc.body, bg=CARD)
        self.f_next_box.pack(fill="both", expand=True, pady=(10, 0))

        qc = RoundCard(bottom, radius=16, padx=18, pady=14, stretch=True)
        qc.configure(width=392)
        qc.pack(side="left", fill="y")
        qb = qc.body
        tk.Label(qb, text="Adicionar rápido", bg=CARD, fg=TXT, font=(TITLE_FONT, 11)).pack(anchor="w")
        tk.Label(qb, text="cliente · o que é · valor · prazo · horas — e Enter", bg=CARD, fg=MUTED,
                 font=(FONT, 8)).pack(anchor="w")
        ir = tk.Frame(qb, bg=CARD)
        ir.pack(fill="x", pady=(10, 0))
        self.qa_box = RoundCard(ir, bg=SURFACE, outer=CARD, radius=10, padx=12, pady=8, border=LINE)
        self.qa_box.pack(side="left", fill="x", expand=True)
        self.qa = tk.Entry(self.qa_box.body, bg=SURFACE, fg=TXT, insertbackground=TXT, relief="flat",
                           font=(FONT, 11), highlightthickness=0, bd=0)
        self.qa.pack(fill="x")
        PillButton(ir, "＋", self.quick_add, font=(FONT, 13, "bold"), padx=12, pady=6, radius=10).pack(
            side="left", padx=(8, 0))
        self.qa_chips = tk.Frame(qb, bg=CARD)
        self.qa_chips.pack(fill="x", pady=(10, 0))
        self.qa_hint = tk.Label(qb, text="", bg=CARD, fg=MUTED, font=(FONT, 9), anchor="w", justify="left",
                                wraplength=340)
        self.qa_hint.pack(fill="x", pady=(6, 0))
        self._qa_ph = False
        self.qa.bind("<FocusIn>", self._qa_focus_in)
        self.qa.bind("<FocusOut>", self._qa_focus_out)
        self.qa.bind("<KeyRelease>", lambda e: self.quick_preview())
        self.qa.bind("<Return>", lambda e: self.quick_add())
        self._qa_focus_out()
        self.quick_preview()

    # placeholder do campo rapido
    QA_PH = "Ana dragão 850 sexta 12h"

    def _qa_focus_in(self, e=None):
        self.qa_box.set_border(RED)
        if self._qa_ph:
            self.qa.delete(0, "end")
            self.qa.configure(fg=TXT)
            self._qa_ph = False

    def _qa_focus_out(self, e=None):
        self.qa_box.set_border(LINE)
        if not self.qa.get():
            self.qa.insert(0, self.QA_PH)
            self.qa.configure(fg="#5a5a63")
            self._qa_ph = True

    def qa_text(self):
        return "" if self._qa_ph else self.qa.get().strip()

    def _coach(self, msg, kind, undo=False):
        if kind != self._coach_kind:
            self._coach_kind = kind
            self.f_coach.set_fill(TINT[kind][0])
            self.f_undo.configure(bg=TINT[kind][0])
            self.f_undo.draw()
        self.f_msg.configure(text=msg, fg=TINT[kind][1] if kind != "ativo" else TXT)
        if undo and not self.f_undo.winfo_ismapped():
            self.f_undo.pack(side="right")
        elif not undo and self.f_undo.winfo_ismapped():
            self.f_undo.pack_forget()

    def undo_snack(self):
        if self.snack and self.snack.get("snap"):
            self.desfazer(self.snack["snap"])
        self.snack = None
        self.refresh_live()

    def animate(self, t):
        self.dot.animate(t)
        if self.tab == "hoje":
            self.bar_hoje.animate(t, self.tracker.estado == "ativo")
        if self.tab != "foco":
            return
        active = self.tracker.estado == "ativo"
        self.f_state.animate(t)
        self.f_ring.animate(t)
        self.f_bar.animate(t, active)
        self.f_clock.animate(t)

    def loop_anim(self):
        if self._quitting:
            return
        visible = False
        try:
            visible = self.root.state() == "normal"
            if visible:
                self.animate(time.monotonic())
        except Exception:
            pass
        self.root.after(40 if visible else 400, self.loop_anim)

    def refresh_foco(self, info=None):
        info = info or self.live_info()
        st, c = info["estado"], info["c"]
        bg, fg = TINT.get(st, TINT["fora"])
        self.f_state.set({"ativo": f"{info['verbo'].upper()} · {info['app'].upper()}"
                                   + (" · PELO ARQUIVO" if info["pelo_arquivo"] else ""),
                          "ocioso": "PAUSADO · ÓCIO",
                          "distraido": f"PROCRASTINANDO · {info['onde'].upper()[:16]}",
                          "sem_comissao": f"{info['app'].upper()} ABERTO"}.get(st, "PAUSADO · FORA DO TRABALHO"), fg, bg,
                         pulse=st == "ativo")
        if c:
            self.f_avatar.set(c.get("cliente") or c.get("descricao"))
            self.f_cliente.configure(text=c.get("cliente") or c.get("descricao") or "(sem nome)")
            sub = [x for x in (c.get("descricao") if c.get("cliente") else "", c.get("tipo")) if x]
            self.f_desc.configure(text="  ·  ".join(sub))
            pt = prazo_txt(c)
            hot = pt.startswith("ATRASADO") or pt in ("prazo HOJE", "prazo amanhã")
            warm = not hot and pt.startswith("prazo em") and int(pt.split()[2]) <= 3
            pbg, pfg = (TINT["alerta"] if hot else TINT["ocioso"] if warm else (CARD2, MUTED))
            self.f_prazo.set_text("📅  " + pt.upper())
            self.f_prazo.set_colors(pbg, pbg, pfg)

            sec = info["c_sec"]
            est = float(c.get("horas_est") or 0) * 3600
            over = est and sec > est
            self.f_clock.set(sec, ORANGE if over else (TXT if st == "ativo" else "#77777f"), st == "ativo")
            if est:
                self.f_est.configure(text=f"{sec / est * 100:.0f}% de {core.fmt_hm(est)} estimadas")
                self.f_left.configure(text=f"passou {core.fmt_dur(sec - est)}" if over
                                      else f"faltam {core.fmt_dur(est - sec)}", fg=ORANGE if over else TXT)
                self.f_bar.set(sec / est, ORANGE if over else RED)
            else:
                self.f_est.configure(text="sem estimativa de horas — clique em Editar")
                self.f_left.configure(text="")
                self.f_bar.set(0)
            hoje_nela = self.store.dia()["por"].get(c["id"], 0) + self.tracker.pending_for(c["id"])
            valor = float(c.get("valor") or 0)
            reais = core.em_reais(valor, c.get("moeda"), self.cfg.get("taxas_brl"))
            base_h = max(est, sec) / 3600
            self.f_stats["hoje"].configure(text=core.fmt_hm(hoje_nela))
            self.f_stats["valor"].configure(text=core.valor_c(c) if valor else "—")
            self.f_stats["rph"].configure(text=core.fmt_money(reais / base_h) if valor and base_h > 0.05 else "—")
            self.f_done.set_colors(RED, RED_HOVER, "white")
        else:
            self.f_avatar.set("✓")
            self.f_cliente.configure(text="Tudo entregue 🎉")
            self.f_desc.configure(text="Adicione a próxima comissão em  Adicionar rápido  aqui embaixo.")
            self.f_prazo.set_text(" ")
            self.f_prazo.set_colors(CARD, CARD)
            self.f_clock.set(0, "#3a3a40", False)
            self.f_est.configure(text="")
            self.f_left.configure(text="")
            self.f_bar.set(0)
            for v in self.f_stats.values():
                v.configure(text="—")
            self.f_done.set_colors(CARD2, CARD2, "#5a5a63")

        meta, hoje = info["meta"], info["hoje"]
        self.f_ring.draw(hoje, meta, info["folga"], st == "ativo")
        s = info["streak"]
        self.f_streak.set_text(f"🔥  {s} dia{'s' if s != 1 else ''} seguido{'s' if s != 1 else ''}" if s
                               else "🔥  bata a meta pra começar a sequência")

        hoje_d = core.today()
        dias7 = [hoje_d - dt.timedelta(days=6 - i) for i in range(7)]
        recs = [self.store.data["dias"].get(core.day_key(d), {}) for d in dias7]
        vals = [r_.get("total", 0) for r_ in recs]
        vals[-1] = hoje
        self.f_spark.set(vals, [r_.get("meta", 0) for r_ in recs[:-1]] + [meta],
                         [DIAS_SEMANA[d.weekday()][0] for d in dias7])

        if self.snack and time.monotonic() < self.snack["until"]:
            self._coach(self.snack["msg"], "ativo", undo=True)
        elif info["alert"]:
            self._coach(info["alert"].split("\n")[0], "alerta")
        elif not c:
            self._coach("✨  Fila vazia. Bom momento pra prospectar o próximo cliente.", "fora")
        elif st == "distraido":
            self._coach(f"📵  {core.fmt_dur(info['proc_seg'])} no {info['onde']}. Volta pro {info['app']} que o prazo "
                        "não espera!", "alerta")
        elif st == "ocioso":
            self._coach(f"⏸  Pausado por ócio — mexa no {info['app']} pra voltar a contar.", "ocioso")
        elif st != "ativo":
            self._coach("▶  Abra o Blender (ou Substance, ZBrush…) nessa comissão: o tempo conta sozinho.", "fora")
        elif meta and hoje >= meta:
            self._coach("🔥  Meta de hoje batida! O que vier agora é adiantamento.", "ativo")
        elif meta:
            self._coach(f"💪  Faltam {core.fmt_dur(meta - hoje)} pra bater a meta de hoje. Bora!", "ativo")
        else:
            self._coach("●  Contando. Coloque prazos nas comissões pra calcular a meta do dia.", "ativo")

    def refresh_proximos(self):
        box = self.f_next_box
        for ch in box.winfo_children():
            ch.destroy()
        atual = self.store.atual()
        prox = [c for c in self.store.fila() if not atual or c["id"] != atual["id"]]
        if not prox:
            tk.Label(box, text="Nenhum outro serviço na fila.", bg=CARD, fg=MUTED, font=(FONT, 9)).pack(anchor="w")
            return
        for c in prox[:3]:
            row_ = RoundCard(box, bg=CARD2, outer=CARD, radius=12, padx=12, pady=8, border=CARD2)
            row_.pack(fill="x", pady=(0, 6))
            rb = row_.body
            av = Avatar(rb, size=34, bg=CARD2)
            av.set(c.get("cliente") or c.get("descricao"))
            av.pack(side="left", padx=(0, 10))
            pt = prazo_txt(c)
            hot = pt.startswith("ATRASADO") or pt in ("prazo HOJE", "prazo amanhã")
            warm = not hot and pt.startswith("prazo em") and int(pt.split()[2]) <= 3
            pbg, pfg = (TINT["alerta"] if hot else TINT["ocioso"] if warm else ("#26262b", MUTED))
            chip(rb, pt.replace("prazo ", ""), fg=pfg, bg=pbg, outer=CARD2).pack(side="right")
            txt = tk.Frame(rb, bg=CARD2)
            txt.pack(side="left", fill="x", expand=True)
            tk.Label(txt, text=c.get("cliente") or c.get("descricao") or "—", bg=CARD2, fg=TXT,
                     font=(FONT, 10, "bold"), anchor="w").pack(fill="x")
            sub = [x for x in (c.get("descricao") if c.get("cliente") else "",
                               f"{float(c.get('horas_est') or 0):g}h" if c.get("horas_est") else "",
                               core.valor_c(c) if c.get("valor") else "") if x]
            tk.Label(txt, text="  ·  ".join(sub), bg=CARD2, fg=MUTED, font=(FONT, 8), anchor="w").pack(fill="x")
            for w in walk(row_):
                w.bind("<Button-1>", lambda e, cid=c["id"]: self.work_on(cid))
                w.bind("<Enter>", lambda e, r=row_: r.set_border(RED))
                w.bind("<Leave>", lambda e, r=row_: r.set_border(CARD2))
                try:
                    w.configure(cursor="hand2")
                except tk.TclError:
                    pass
        if len(prox) > 3:
            more = tk.Label(box, text=f"+ {len(prox) - 3} na fila  ›  ver tudo", bg=CARD, fg=ACCENT_TXT,
                            font=(FONT, 9, "bold"), cursor="hand2")
            more.pack(anchor="w", pady=(2, 0))
            more.bind("<Button-1>", lambda e: self.show_tab("fila"))

    def work_on(self, cid):
        self.store.set_atual(cid)
        self.store.save()
        self.log(f"Trabalhando agora em: {label_of(self.store.get(cid))}")
        self.refresh_all()

    def skip_current(self):
        a = self.store.atual()
        n = self.store.proximo(a) if a else None
        if n:
            self.work_on(n["id"])
        else:
            self.flash("Não tem outro serviço na fila.")

    def _qa_chips(self, items):
        for ch in self.qa_chips.winfo_children():
            ch.destroy()
        fnt = tkfont.Font(font=(FONT, 8, "bold"))
        line, used = None, 0
        for text, ok in items:
            w = fnt.measure(text) + 24
            if line is None or used + w > 340:
                line = tk.Frame(self.qa_chips, bg=CARD)
                line.pack(fill="x", pady=(0, 4))
                used = 0
            chip(line, text, fg=TXT if ok else MUTED, bg="#26262b" if ok else CARD2, size=8).pack(
                side="left", padx=(0, 6))
            used += w

    def quick_preview(self):
        t = self.qa_text()
        if not t:
            self._qa_chips([])
            self.qa_hint.configure(text="outros exemplos:\n   Bruno rig robô 400 +2 5h\n   Carla render garrafa 1.200,00 15/12 4h",
                                   fg=MUTED)
            return
        try:
            c = core.parse_quick(t)
        except ValueError as e:
            self._qa_chips([])
            self.qa_hint.configure(text=str(e), fg=ACCENT_TXT)
            return
        self._qa_chips([
            (f"👤 {c['cliente']}", True),
            (f"🧩 {c['descricao'] or '—'} · {c['tipo']}", bool(c["descricao"])),
            (f"💰 {core.valor_c(c)}" if c["valor"] else "💰 sem valor", bool(c["valor"])),
            (f"📅 {core.fmt_date(c['prazo'])[:5]} · {prazo_txt(c).replace('prazo ', '')}" if c["prazo"]
             else "📅 sem prazo", bool(c["prazo"])),
            (f"⏱ {c['horas_est']:g}h" if c["horas_est"] else "⏱ sem horas", bool(c["horas_est"])),
        ] + ([(f"📁 {c['apelido']}.blend", True)] if c["apelido"] else []))
        self.qa_hint.configure(text="Enter para adicionar", fg=MUTED)

    def quick_add(self):
        t = self.qa_text()
        if not t:
            self.qa.focus_set()
            return
        try:
            data = core.parse_quick(t)
        except ValueError as e:
            self.qa_hint.configure(text=str(e), fg=ACCENT_TXT)
            return
        c = self.store.add(**data)
        self.store.save()
        self.sons.play("adicionar")
        self.n8n("comissao_adicionada", {"comissao": self.cj(c), "origem": "adicionar rápido"})
        self.qa.delete(0, "end")
        self.log(f"Nova comissão: {label_of(c)}")
        self.refresh_all()
        self._qa_chips([])
        self.qa_hint.configure(text=f"✔ Adicionado: {label_of(c, 46)}  (#{len(self.store.fila())} na fila)",
                               fg=GREEN)

    # ---- FILA
    def build_fila(self, f):
        st = tk.Frame(f, bg=BG)
        st.pack(fill="x", padx=18, pady=(0, 12))
        self.ft = {}
        for i, (k, lab, col) in enumerate((("qtd", "NA FILA", RED), ("valor", "A RECEBER", GREEN),
                                           ("horas", "HORAS RESTANTES", ORANGE), ("prazo", "PRÓXIMO PRAZO", GOLD))):
            t = StatTile(st, lab, "—", TXT if k != "valor" else GREEN)
            t.mark.itemconfigure("all", fill=col)
            t.pack(side="left", fill="x", expand=True, padx=(0 if i == 0 else 10, 0))
            self.ft[k] = t

        pc, c = panel(f, "FILA DE SERVIÇOS", "★ = atual  ·  duplo clique edita", stretch=True)
        pc.pack(fill="both", expand=True, padx=18, pady=(0, 16))
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x", pady=(10, 10))
        pill(r, "+  Nova comissão", self.new_commission, "primary").pack(side="left")
        pill(r, "Editar", self.edit_selected).pack(side="left", padx=(8, 0))
        pill(r, "▲", lambda: self.move_selected(-1), padx=10).pack(side="left", padx=(8, 0))
        pill(r, "▼", lambda: self.move_selected(1), padx=10).pack(side="left", padx=(4, 0))
        pill(r, "★ Tornar atual", self.make_selected_current).pack(side="left", padx=(8, 0))
        pill(r, "Remover", self.remove_selected).pack(side="left", padx=(8, 0))
        pill(r, "✔  Entregar atual", lambda: self.concluir_atual("botão"), "ok").pack(side="right")
        self.fila_hint = tk.Label(c, text="", bg=CARD, fg="#6a6a73", font=(MONO, 8), anchor="w")
        self.fila_hint.pack(side="bottom", fill="x", pady=(8, 0))
        self.tv_fila = self._tree(c, [
            ("pos", "#", 32, "center"), ("cliente", "CLIENTE", 104, "w"), ("descricao", "DESCRIÇÃO", 150, "w"),
            ("tipo", "TIPO", 64, "w"), ("valor", "VALOR", 80, "e"), ("prazo", "PRAZO", 112, "w"),
            ("horas", "HORAS", 84, "e"), ("prog", "PROGRESSO", 90, "w"), ("apelido", ".BLEND", 92, "w")],
            height=12)
        self.tv_fila.bind("<Double-1>", lambda e: self.edit_selected())

    def selected_id(self, tv):
        sel = tv.selection()
        return sel[0] if sel else None

    def refresh_fila(self):
        tv = self.tv_fila
        sel = self.selected_id(tv)
        tv.delete(*tv.get_children())
        atual = self.store.atual()
        hoje = core.today()
        fila = self.store.fila()
        for i, c in enumerate(fila):
            tags = []
            if atual and c["id"] == atual["id"]:
                tags.append("atual")
            if prazo_txt(c, hoje).startswith("ATRASADO"):
                tags.append("atrasado")
            if i % 2 and "atual" not in tags:
                tags.append("par")
            tv.insert("", "end", iid=c["id"], tags=tags, values=self._fila_values(i, c, atual))
        if sel and tv.exists(sel):
            tv.selection_set(sel)
        atras = sum(1 for c in fila if prazo_txt(c, hoje).startswith("ATRASADO"))
        tot = sum(core.em_reais(c.get("valor"), c.get("moeda"), self.cfg.get("taxas_brl")) for c in fila)
        hrs = sum(max(0, float(c.get("horas_est") or 0) - c.get("segundos", 0) / 3600) for c in fila)
        com_prazo = []
        for c in fila:
            try:
                com_prazo.append((dt.date.fromisoformat(c.get("prazo") or ""), c))
            except ValueError:
                pass
        self.ft["qtd"].put(str(len(fila)), sub=(f"⚠ {atras} atrasada{'s' if atras > 1 else ''}" if atras
                                                 else ("tudo em dia" if fila else "nada na fila")))
        self.ft["qtd"].s.configure(fg=ORANGE if atras else "#6a6a73")
        self.ft["valor"].put(core.fmt_money(tot), sub=f"{len(fila)} serviço{'s' if len(fila) != 1 else ''}")
        self.ft["horas"].put(f"{hrs:.1f}h", sub=f"≈ {hrs / max(1.0, float(self.cfg.get('horas_max_dia') or 8)):.1f} "
                                                 f"dias no seu máximo" if hrs else "estimado")
        if com_prazo:
            d, c = min(com_prazo, key=lambda x: x[0])
            self.ft["prazo"].put(d.strftime("%d/%m"), ORANGE if d <= hoje else TXT,
                                 sub=f"{(c.get('cliente') or label_of(c))[:18]} · {prazo_txt(c, hoje).replace('prazo ', '')}")
        else:
            self.ft["prazo"].put("—", TXT, sub="sem prazos")
        if fila:
            self.fila_hint.configure(text=f"{len(fila)} na fila  ·  o timer liga sozinho com o Blender em foco  ·  "
                                          f"Ctrl+Enter entrega a atual")
        else:
            self.fila_hint.configure(text="Fila vazia. Clique em  + Nova comissão  (ou Ctrl+N na aba Foco).")

    def _fila_values(self, i, c, atual):
        sec = c.get("segundos", 0) + self.tracker.pending_for(c["id"])
        prazo = core.fmt_date(c.get("prazo", ""))
        est = float(c.get("horas_est") or 0)
        frac = sec / (est * 3600) if est else 0
        prog = f"{mini_bar(frac)} {min(frac, 9.99) * 100:.0f}%" if est else "—"
        return ("★" if atual and c["id"] == atual["id"] else i + 1, c.get("cliente", ""), c.get("descricao", ""),
                c.get("tipo", ""), core.valor_c(c),
                f"{prazo[:5]}  {prazo_txt(c).replace('prazo ', '')}" if prazo else "—",
                f"{core.fmt_hm(sec)} / {est:g}h" if est else core.fmt_hm(sec), prog, c.get("apelido", ""))

    def update_fila_times(self):
        atual = self.store.atual()
        for i, c in enumerate(self.store.fila()):
            if self.tv_fila.exists(c["id"]):
                self.tv_fila.item(c["id"], values=self._fila_values(i, c, atual))

    def new_commission(self):
        EditDialog(self)

    def edit_selected(self):
        cid = self.selected_id(self.tv_fila)
        if cid:
            EditDialog(self, self.store.get(cid))
        else:
            self.flash("Selecione uma comissão na lista.")

    def save_commission(self, cid, data, segundos):
        if cid:
            c = self.store.get(cid)
            pend = self.tracker.pending.pop(cid, 0)
            if abs(c.get("segundos", 0) + pend - segundos) < 36:   # nao mexeu nas horas feitas
                segundos = c.get("segundos", 0) + pend
            self.store.update(cid, segundos=segundos, **data)
            self.log(f"Editada: {label_of(c)}")
        else:
            c = self.store.add(segundos=segundos, **data)
            self.log(f"Nova comissão: {label_of(c)}")
            self.n8n("comissao_adicionada", {"comissao": self.cj(c), "origem": "nova comissão"})
        self.store.save()
        self.refresh_all()

    def move_selected(self, d):
        cid = self.selected_id(self.tv_fila)
        if cid and self.store.move(cid, d):
            self.store.save()
            self.refresh_all()

    def make_selected_current(self):
        cid = self.selected_id(self.tv_fila)
        if cid:
            self.store.set_atual(cid)
            self.store.save()
            self.log(f"Atual agora: {label_of(self.store.get(cid))}")
            self.refresh_all()

    def remove_selected(self):
        cid = self.selected_id(self.tv_fila)
        if not cid:
            return
        c = self.store.get(cid)
        if messagebox.askyesno("Remover", f"Remover da fila?\n\n{label_of(c, 80)}\n\n(as horas dela somem do "
                                          f"histórico)", parent=self.root):
            self.tracker.pending.pop(cid, None)
            self.store.remove(cid)
            self.store.save()
            self.log(f"Removida: {label_of(c)}")
            self.refresh_all()

    # ---- HOJE
    def build_hoje(self, f):
        st = tk.Frame(f, bg=BG)
        st.pack(fill="x", padx=18, pady=(0, 12))
        self.s_hoje = StatTile(st, "TRABALHADO HOJE", "0h00", TXT)
        self.s_meta = StatTile(st, "META DO DIA", "0h00", ACCENT_TXT)
        self.s_falta = StatTile(st, "FALTA", "0h00", TXT)
        self.s_seq = StatTile(st, "SEQUÊNCIA", "0 dias", GOLD)
        self.s_hoje.mark.itemconfigure("all", fill=GREEN)
        self.s_falta.mark.itemconfigure("all", fill=ORANGE)
        for i, t in enumerate((self.s_hoje, self.s_meta, self.s_falta, self.s_seq)):
            t.pack(side="left", fill="x", expand=True, padx=(0 if i == 0 else 10, 0))

        pc, c = panel(f, "PROGRESSO DO DIA")
        pc.pack(fill="x", padx=18, pady=(0, 12))
        br = tk.Frame(c, bg=CARD)
        br.pack(fill="x", pady=(10, 6))
        self.hoje_pct = tk.Label(br, text="0%", bg=CARD, fg=TXT, font=(NUM_FONT, 15, "bold"), width=5, anchor="e")
        self.hoje_pct.pack(side="right")
        self.bar_hoje = RoundBar(br, width=700, height=12)
        self.bar_hoje.pack(side="left", fill="x", expand=True, padx=(0, 12))
        self.hoje_msg = tk.Label(c, text="", bg=CARD, fg=TXT, font=(FONT, 9), anchor="w", justify="left",
                                 wraplength=840)
        self.hoje_msg.pack(fill="x")
        self.hoje_alert_box = tk.Frame(c, bg=TINT["alerta"][0], padx=12, pady=7)
        self.hoje_alert = tk.Label(self.hoje_alert_box, text="", bg=TINT["alerta"][0], fg=ACCENT_TXT,
                                   font=(FONT, 9, "bold"), anchor="w", justify="left", wraplength=820)
        self.hoje_alert.pack(fill="x")

        mid = tk.Frame(f, bg=BG)
        mid.pack(fill="both", expand=True, padx=18)
        lc, left = panel(mid, "PRAZOS", "ritmo = h por dia de trabalho", stretch=True)
        lc.pack(side="left", fill="both", expand=True, padx=(0, 12))
        tk.Frame(left, bg=CARD, height=8).pack()
        self.tv_prazos = self._tree(left, [
            ("nome", "COMISSÃO", 150, "w"), ("prazo", "PRAZO", 62, "w"), ("dias", "DIAS", 54, "e"),
            ("resto", "FALTA", 62, "e"), ("ritmo", "H/DIA", 54, "e")], height=5)
        self.CH_W, self.CH_H = 330, 182
        rc, right = panel(mid, "ÚLTIMOS 14 DIAS")
        rc.configure(width=self.CH_W + 36)
        rc.pack(side="left", fill="y")
        self.chart = tk.Canvas(right, width=self.CH_W, height=self.CH_H, bg=CARD, highlightthickness=0)
        self.chart.pack(pady=(8, 0))

        pc, c = panel(f, "ATIVIDADE", "o que o app fez hoje")
        pc.pack(fill="x", padx=18, pady=(12, 16))
        self.log_box = tk.Text(c, height=4, bg=SURFACE, fg="#c9c9cf", relief="flat", font=(MONO, 8),
                               highlightthickness=0, state="disabled", wrap="word", padx=10, pady=6)
        self.log_box.tag_configure("ts", foreground="#5a5a63")
        self.log_box.tag_configure("seta", foreground=ACCENT_TXT)
        self.log_box.pack(fill="x", pady=(8, 0))

    def refresh_hoje(self):
        m = self.metas or core.calc_metas(self.store, self.cfg)
        hoje = self.store.dia()["total"] + sum(self.tracker.pending.values())
        meta = m["meta"]
        ok = bool(meta and hoje >= meta)
        self.s_hoje.put(core.fmt_hm(hoje), GREEN if ok else TXT,
                        sub="contando agora" if self.tracker.estado == "ativo" else "no Blender, sem ócio")
        self.s_meta.put(core.fmt_hm(meta) if meta else ("folga" if m["folga"] else "—"),
                        sub=f"mínimo {float(self.cfg.get('meta_minima_h') or 0):g}h · máx "
                            f"{float(self.cfg.get('horas_max_dia') or 0):g}h")
        self.s_falta.put(("✔ 0h00" if ok else core.fmt_hm(max(0, meta - hoje))) if meta else "—",
                         GREEN if ok else TXT, sub="meta batida!" if ok else ("pra bater a meta" if meta else " "))
        self.s_seq.put(f"🔥 {self.streak} dia{'s' if self.streak != 1 else ''}",
                       sub="dias seguidos batendo a meta")
        frac = hoje / meta if meta else 0
        self.bar_hoje.set(frac, GREEN if ok else RED)
        self.hoje_pct.configure(text=f"{min(frac, 9.99) * 100:.0f}%" if meta else "—", fg=GREEN if ok else TXT)

        if m["folga"]:
            msg = "Hoje não é dia de trabalho (veja AJUSTES › dias de trabalho)."
            if m["necessario"]:
                msg += f"  Nos dias de trabalho você precisa de {core.fmt_hm(m['necessario'])} por dia."
        elif not m["linhas"]:
            msg = "Nenhuma comissão com prazo na fila — a meta usa só a meta mínima dos AJUSTES."
        else:
            msg = (f"Para cumprir todos os prazos você precisa de {core.fmt_hm(m['necessario'])} por dia de "
                   f"trabalho" + (f"  (o mais apertado: {label_of(m['critico'], 40)})." if m["critico"] else "."))
            if meta and hoje >= meta:
                msg += "  Meta de hoje batida! ✔"
        self.hoje_msg.configure(text=msg)
        alerts = []
        for c in m["atrasados"]:
            alerts.append(f"⚠ ATRASADA: {label_of(c, 50)} ({prazo_txt(c)})")
        if m["risco"]:
            alerts.append(f"⚠ Risco de atraso: precisa de {core.fmt_hm(m['necessario'])}/dia, acima do seu máximo "
                          f"de {float(self.cfg.get('horas_max_dia') or 0):g}h. Negocie prazo ou aumente o ritmo.")
        if m["sem_prazo"]:
            alerts.append(f"{len(m['sem_prazo'])} comissão(ões) sem prazo não entram no cálculo da meta.")
        self.hoje_alert.configure(text="\n".join(alerts))
        if alerts and not self.hoje_alert_box.winfo_ismapped():
            self.hoje_alert_box.pack(fill="x", pady=(8, 0))
        elif not alerts and self.hoje_alert_box.winfo_ismapped():
            self.hoje_alert_box.pack_forget()

        tv = self.tv_prazos
        tv.delete(*tv.get_children())
        for i, ln in enumerate(m["linhas"]):
            c = ln["c"]
            if c.get("status") != "fila":
                continue
            dias = ln["dias"]
            tags = ["atrasado"] if dias < 0 else []
            tv.insert("", "end", tags=tags, values=(
                label_of(c, 34), ln["prazo"].strftime("%d/%m"),
                "hoje" if dias == 0 else (f"{dias}d" if dias > 0 else f"{dias}d!"),
                core.fmt_hm(max(0, float(c.get("horas_est") or 0) * 3600 - c.get("segundos", 0))),
                f"{ln['ritmo'] / 3600:.1f}"))
        self.draw_chart()

    def draw_chart(self):
        cv = self.chart
        W, H = self.CH_W, self.CH_H
        pad_l, pad_b, pad_t = 26, 20, 22
        hoje = core.today()
        days = [hoje - dt.timedelta(days=13 - i) for i in range(14)]
        recs = [self.store.data["dias"].get(core.day_key(d), {}) for d in days]
        vals = [r.get("total", 0) for r in recs]
        vals[-1] += sum(self.tracker.pending.values())
        metas = [r.get("meta", 0) for r in recs]
        key = (tuple(int(v // 60) for v in vals), tuple(int(m // 60) for m in metas), hoje)
        if key == getattr(self, "_chart_key", None):
            return
        self._chart_key = key
        cv.delete("all")
        top_h = max(2, math.ceil(max([3600 * 2] + vals + metas) * 1.1 / 7200) * 2)   # topo em horas (par)
        top = top_h * 3600
        base = H - pad_b
        span = base - pad_t
        step = 2 if top_h <= 10 else 4
        for hh in range(0, top_h + 1, step):                     # grade a cada 2h
            y = base - span * hh * 3600 / top
            cv.create_line(pad_l, y, W, y, fill="#26262c" if hh else "#34343b", dash=() if hh == 0 else (2, 3))
            cv.create_text(pad_l - 5, y, text=f"{hh}h", anchor="e", fill="#5a5a63", font=(MONO, 7))
        bw = (W - pad_l) / 14
        for i, (d, v, mt) in enumerate(zip(days, vals, metas)):
            x0 = pad_l + i * bw + 4
            x1 = pad_l + (i + 1) * bw - 4
            h = span * v / top
            ok = mt > 0 and v >= mt
            is_today = d == hoje
            col = GREEN if ok else (RED if is_today else RED_APAGADO)
            if v > 0:
                y0 = base - max(h, 3)
                if is_today and not ok:
                    rounded_rect(cv, x0 - 2, y0 - 2, x1 + 2, base, 4, fill="", outline=mix(CARD, RED, 0.45))
                rounded_rect(cv, x0, y0, x1, base + 4, 4, fill=col, outline="")
                cv.create_rectangle(x0 - 1, base + 1, x1 + 1, base + 6, fill=CARD, width=0)
            if mt > 0:
                y = base - span * mt / top
                cv.create_line(x0 - 2, y, x1 + 2, y, fill=GOLD, width=2)
            cv.create_text((x0 + x1) / 2, H - 7, text="hj" if is_today else d.strftime("%d"),
                           fill=TXT if is_today else "#6a6a73", font=(MONO, 7, "bold" if is_today else "normal"))
        # legenda
        x = W
        for txt, colr in (("meta", GOLD), ("bateu", GREEN), ("hoje", RED)):
            cv.create_text(x, 6, text=txt, anchor="e", fill="#8a8a93", font=(MONO, 7))
            x -= tkfont.Font(font=(MONO, 7)).measure(txt) + 4
            if txt == "meta":
                cv.create_line(x - 8, 6, x, 6, fill=colr, width=2)
            else:
                cv.create_rectangle(x - 7, 3, x, 10, fill=colr, width=0)
            x -= 16

    # ---- HISTORICO
    def build_hist(self, f):
        st = tk.Frame(f, bg=BG)
        st.pack(fill="x", padx=18, pady=(0, 12))
        self.h_qtd = StatTile(st, "ENTREGUES", "0", TXT)
        self.h_horas = StatTile(st, "HORAS REAIS", "0h", TXT)
        self.h_valor = StatTile(st, "FATURADO", "R$ 0", GREEN)
        self.h_rph = StatTile(st, "R$ / HORA", "—", ACCENT_TXT)
        self.h_est = StatTile(st, "NA ESTIMATIVA", "—", TXT)
        self.h_qtd.mark.itemconfigure("all", fill=RED)
        self.h_horas.mark.itemconfigure("all", fill=ORANGE)
        self.h_est.mark.itemconfigure("all", fill=GOLD)
        for i, t in enumerate((self.h_qtd, self.h_horas, self.h_valor, self.h_rph, self.h_est)):
            t.pack(side="left", fill="x", expand=True, padx=(0 if i == 0 else 10, 0))
        self.h_rph.set_border(mix(CARD, RED, 0.5))

        pc, c = panel(f, "COMISSÕES ENTREGUES", "horas reais × estimadas", stretch=True)
        pc.pack(fill="both", expand=True, padx=18, pady=(0, 16))
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x", pady=(10, 10))
        pill(r, "↩  Voltar pra fila", self.reopen_selected).pack(side="left")
        pill(r, "Remover", self.remove_hist_selected).pack(side="left", padx=(8, 0))
        self.discord_btn = pill(r, "Enviar resumo ao Discord", self.send_summary)
        self.discord_btn.pack(side="right")
        self.hist_hint = tk.Label(c, text="", bg=CARD, fg="#6a6a73", font=(MONO, 8), anchor="w")
        self.hist_hint.pack(side="bottom", fill="x", pady=(8, 0))
        self.tv_hist = self._tree(c, [
            ("data", "ENTREGUE", 74, "w"), ("cliente", "CLIENTE", 100, "w"), ("descricao", "DESCRIÇÃO", 140, "w"),
            ("tipo", "TIPO", 62, "w"), ("est", "EST.", 48, "e"), ("real", "REAL", 54, "e"),
            ("dif", "DIFERENÇA", 82, "e"), ("valor", "VALOR", 82, "e"), ("rph", "R$/H", 70, "e"),
            ("origem", "COMO", 76, "w")], height=12)

    def refresh_hist(self):
        tv = self.tv_hist
        tv.delete(*tv.get_children())
        feitas = self.store.feitas()
        for i, c in enumerate(feitas):
            real = c.get("segundos", 0) / 3600
            est = float(c.get("horas_est") or 0)
            if est:
                p = (real - est) / est * 100
                dif = f"{'+' if p >= 0 else '−'}{abs(p):.0f}% {'▲' if p > 0 else '▼'}"
            else:
                dif = "—"
            reais = core.em_reais(c.get("valor"), c.get("moeda"), self.cfg.get("taxas_brl"))
            rph = core.fmt_money(reais / real) if real > 0.01 else "—"
            tags = ["atrasado"] if est and real > est * 1.15 else (["bom"] if est and real <= est else [])
            if i % 2:
                tags.append("par")
            tv.insert("", "end", iid=c["id"], tags=tags, values=(
                (c.get("concluido") or "")[:10] and dt.date.fromisoformat(c["concluido"][:10]).strftime("%d/%m/%y"),
                c.get("cliente", ""), c.get("descricao", ""), c.get("tipo", ""), f"{est:g}h",
                f"{real:.1f}h", dif, core.valor_c(c), rph, c.get("origem") or ""))
        s = core.resumo_historico(self.store, self.cfg.get("taxas_brl"))
        self.h_qtd.put(str(s["qtd"]), sub="comissões")
        self.h_horas.put(f"{s['horas']:.1f}h", sub="no Blender")
        self.h_valor.put(core.fmt_money(s["valor"]), sub="total")
        self.h_rph.put(core.fmt_money(s["rph"]) if s["rph"] else "—", sub="média real")
        de = s["dentro_est"]
        self.h_est.put(f"{de * 100:.0f}%" if de is not None else "—",
                       GREEN if de is not None and de >= 0.7 else (ORANGE if de is not None else TXT),
                       sub="das entregas")
        self.hist_hint.configure(
            text=(f"{len(feitas)} entregue{'s' if len(feitas) != 1 else ''}  ·  verde = dentro da estimativa  ·  "
                  f"laranja = passou 15%+" if feitas
                  else "Nada entregue ainda. Quando você entregar, aparece aqui com horas reais e R$/hora."))

    def reopen_selected(self):
        cid = self.selected_id(self.tv_hist)
        if cid:
            self.store.reabrir(cid)
            self.store.save()
            self.log(f"Voltou pra fila: {label_of(self.store.get(cid))}")
            self.refresh_all()

    def remove_hist_selected(self):
        cid = self.selected_id(self.tv_hist)
        if cid and messagebox.askyesno("Remover", "Apagar esta comissão do histórico?", parent=self.root):
            self.store.remove(cid)
            self.store.save()
            self.refresh_all()

    # ---- AJUSTES
    def build_ajustes(self, f):
        # area rolavel (a aba e mais alta que a janela em telas menores)
        cv = tk.Canvas(f, bg=BG, highlightthickness=0)
        self.aj_sb = ttk.Scrollbar(f, orient="vertical", command=cv.yview, style="Vertical.TScrollbar")
        cv.configure(yscrollcommand=self.aj_sb.set)
        cv.pack(side="left", fill="both", expand=True)
        inner = tk.Frame(cv, bg=BG)
        win = cv.create_window(0, 0, window=inner, anchor="nw")
        self.aj_cv = cv

        def upd(e=None):
            h = inner.winfo_reqheight()
            cv.configure(scrollregion=(0, 0, cv.winfo_width(), h))
            need = h > cv.winfo_height() + 2
            if need and not self.aj_sb.winfo_ismapped():
                self.aj_sb.pack(side="right", fill="y", before=cv)
            elif not need and self.aj_sb.winfo_ismapped():
                self.aj_sb.pack_forget()
                cv.yview_moveto(0)

        inner.bind("<Configure>", upd)
        cv.bind("<Configure>", lambda e: (cv.itemconfigure(win, width=e.width), upd()))
        self.root.bind("<MouseWheel>", self._aj_wheel, add="+")

        cols = tk.Frame(inner, bg=BG)
        cols.pack(fill="both", expand=True, padx=18, pady=(0, 16))
        left = tk.Frame(cols, bg=BG)
        left.pack(side="left", fill="both", expand=True, padx=(0, 6))
        right = tk.Frame(cols, bg=BG)
        right.pack(side="left", fill="both", expand=True, padx=(6, 0))
        cfg = self.cfg

        def sec(master, title, sub=""):
            pc, b = panel(master, title, sub)
            pc.pack(fill="x", pady=(0, 12))
            return b

        def unit(ctl, e, txt):
            e.pack(side="left", ipady=3)
            tk.Label(ctl, text=txt, bg=CARD, fg=MUTED, font=(FONT, 9)).pack(side="left", padx=(6, 0))

        # -- esquerda
        c = sec(left, "TIMER AUTOMÁTICO")
        ctl = setting_row(c, "Pausar depois de", "segundos sem mexer mouse/teclado", first=True)
        self.e_ocio = entry(ctl, int(cfg["ocio_seg"]), 5, justify="center")
        unit(ctl, self.e_ocio, "seg")
        ctl = setting_row(c, "Só contar no blender.exe", "abas do navegador com \"Blender\" no título não contam")
        Toggle(ctl, cfg["exigir_processo_blender"], lambda v: self.set_cfg("exigir_processo_blender", v)).pack()

        c = sec(left, "FOCO · PROCRASTINAÇÃO")
        ctl = setting_row(c, "Vigiar procrastinação", "bronca quando você sai do trabalho no meio da sessão",
                          first=True)
        Toggle(ctl, cfg.get("vigiar_procrastinacao", True),
               lambda v: self.set_cfg("vigiar_procrastinacao", v)).pack()
        ctl = setting_row(c, "Primeira bronca depois de", "fora do Blender/Substance/ZBrush…")
        self.e_proc = entry(ctl, f"{float(cfg.get('procrastinacao_min', 3)):g}", 5, justify="center")
        unit(ctl, self.e_proc, "min")

        def lista(title, desc, key, dica):
            setting_row(c, title, desc)
            e = entry(c, cfg.get(key, ""), 30)
            e.pack(fill="x", pady=(6, 0), ipady=3)
            tk.Label(c, text=dica, bg=CARD, fg="#6a6a73", font=(FONT, 8), wraplength=380,
                     justify="left").pack(anchor="w", pady=(3, 0))
            for ev in ("<FocusOut>", "<Return>"):
                e.bind(ev, lambda _e: self.save_numbers())
            return e

        self.e_liberados = lista("Apps liberados", "não contam como procrastinação", "apps_liberados",
                                 "Separe por vírgula: nome do programa ou do site (ex.: discord, spotify).")
        self.e_trab_extra = lista("Contar como trabalho", "além dos apps 3D que o RADEON já conhece",
                                  "apps_trabalho_extra", "Ex.: krita, unreal, gimp")
        for ev in ("<FocusOut>", "<Return>"):
            self.e_proc.bind(ev, lambda _e: self.save_numbers())

        c = sec(left, "METAS DIÁRIAS")
        ctl = setting_row(c, "Meta mínima", "por dia de trabalho", first=True)
        self.e_meta_min = entry(ctl, f"{float(cfg['meta_minima_h']):g}", 5, justify="center")
        unit(ctl, self.e_meta_min, "h")
        ctl = setting_row(c, "Máximo por dia", "acima disso o app avisa risco de atraso")
        self.e_max = entry(ctl, f"{float(cfg['horas_max_dia']):g}", 5, justify="center")
        unit(ctl, self.e_max, "h")
        setting_row(c, "Dias de trabalho", "a meta só vale nesses dias")
        dr = tk.Frame(c, bg=CARD)
        dr.pack(fill="x", pady=(8, 0))
        self.day_btns = []
        for i, nome in enumerate(DIAS_SEMANA):
            b = PillButton(dr, nome, lambda i=i: self.toggle_day(i), font=(FONT, 8, "bold"), padx=6, pady=4,
                           radius=8, width=46)
            b.pack(side="left", padx=(0, 5))
            self.day_btns.append(b)
        self.paint_days()
        tk.Label(c, text="Meta do dia = horas/dia pra cumprir todos os prazos da fila (ou a mínima, se for maior).",
                 bg=CARD, fg="#6a6a73", font=(FONT, 8), wraplength=380, justify="left").pack(anchor="w", pady=(8, 0))

        c = sec(left, "OVERLAY E AVISOS")
        ctl = setting_row(c, "Overlay no canto da tela", "sempre no topo; arraste para mover", first=True)
        self.tg_overlay = Toggle(ctl, cfg["overlay_visivel"], self.set_overlay_visible)
        self.tg_overlay.pack()
        ctl = setting_row(c, "Botão X só minimiza", "desligado = o X fecha o app de verdade")
        Toggle(ctl, cfg.get("x_minimiza", False), lambda v: self.set_cfg("x_minimiza", v)).pack()
        ctl = setting_row(c, "Pop-up de aviso", "no canto da tela: entregas, confirmações, ranking")
        Toggle(ctl, cfg["notificacao_windows"], lambda v: self.set_cfg("notificacao_windows", v)).pack()
        ctl = setting_row(c, "Sons", "entregar, meta, pausa, voltou…")
        Toggle(ctl, cfg.get("sons", True), lambda v: self.set_cfg("sons", v)).pack(side="right")
        self.vol_btn = pill(ctl, f"volume: {cfg.get('volume_sons', 'médio')}", self.cycle_volume, size=8, padx=10,
                            pady=4)
        self.vol_btn.pack(side="right", padx=(0, 10))
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x", pady=(12, 0))
        pill(r, "♪ Testar som", lambda: self.sons.play("entregue", force=True), size=8, padx=10).pack(side="left")
        pill(r, "Testar pop-up", self.test_toast, size=8, padx=10).pack(side="left", padx=(6, 0))
        pill(r, "Recentralizar overlay", self.reset_overlay_pos, size=8, padx=10).pack(side="left", padx=(6, 0))

        # -- direita
        c = sec(right, "CONCLUSÃO AUTOMÁTICA")

        def folder(title, desc, value, btn, cmd, first=False):
            setting_row(c, title, desc, first=first)
            r = tk.Frame(c, bg=CARD)
            r.pack(fill="x", pady=(6, 0))
            e = entry(r, value, 26)
            e.pack(side="left", fill="x", expand=True, ipady=3)
            pill(r, btn, cmd, size=8, padx=10).pack(side="left", padx=(8, 0))
            e.bind("<FocusOut>", lambda ev: self.save_numbers())
            e.bind("<Return>", lambda ev: self.save_numbers())
            return e

        self.e_eventos = folder("Pasta de eventos do add-on", "vazio = padrão", cfg["pasta_eventos"], "Abrir",
                                lambda: winapi.open_in_explorer(core.events_dir(self.cfg)), first=True)
        self.e_entregas = folder("Pasta de entregas", "arquivo novo aqui = comissão entregue", cfg["pasta_entregas"],
                                 "Escolher…", self.pick_delivery_dir)
        self.mode_btns = {}
        for key, label in (("ao_renderizar", "Render terminou"),
                           ("ao_exportar", "Exportou (FBX, glTF…)"),
                           ("ao_entregar_pasta", "Arquivo na pasta de entregas")):
            ctl = setting_row(c, label)
            b = PillButton(ctl, "", lambda k=key: self.cycle_mode(k), font=(FONT, 8, "bold"), padx=10, pady=4,
                           radius=8, width=124)
            b.pack()
            self.mode_btns[key] = b
        self.paint_modes()
        tk.Label(c, text="Clique para trocar: perguntar → concluir sozinho → ignorar. "
                         "\"Marcar como entregue\" no add-on sempre conclui.", bg=CARD, fg="#6a6a73", font=(FONT, 8),
                 wraplength=380, justify="left").pack(anchor="w", pady=(8, 0))

        c = sec(right, "DISCORD", "opcional")
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x", pady=(10, 0))
        self.e_wh = entry(r, cfg["webhook_url"], 20, show="•")
        self.e_wh.pack(side="left", fill="x", expand=True, ipady=3)
        pill(r, "Colar", self.paste_webhook, size=8, padx=10).pack(side="left", padx=(8, 0))
        pill(r, "SALVAR", self.save_webhook, "primary", size=8, padx=10).pack(side="left", padx=(6, 0))
        ctl = setting_row(c, "Mandar relatório ao entregar")
        Toggle(ctl, cfg["discord_ao_concluir"], lambda v: self.set_cfg("discord_ao_concluir", v)).pack()
        ctl = setting_row(c, "Status no perfil do Discord", "\"Jogando RADEON · Pintando no Substance\"")
        Toggle(ctl, cfg.get("discord_presence", True), lambda v: self.set_cfg("discord_presence", v)).pack()
        ctl = setting_row(c, "Mostrar quando procrastinar", "todo mundo vê \"Procrastinando 👀\" kk")
        Toggle(ctl, cfg.get("discord_procrastinacao", True),
               lambda v: self.set_cfg("discord_procrastinacao", v)).pack()
        ctl = setting_row(c, "Mostrar o nome do projeto", "nome do arquivo .blend e triângulos")
        Toggle(ctl, cfg.get("discord_mostrar_projeto", True),
               lambda v: self.set_cfg("discord_mostrar_projeto", v)).pack()
        self.drpc_status = tk.Label(c, text="", bg=CARD, fg=MUTED, font=(MONO, 8), anchor="w", justify="left",
                                    wraplength=380)
        self.drpc_status.pack(fill="x", pady=(6, 0))
        self.wh_status = tk.Label(c, text="", bg=CARD, fg=MUTED, font=(MONO, 8), anchor="w")
        self.wh_status.pack(fill="x", pady=(8, 0))
        self.paint_webhook_status()

        c = sec(right, "VOZ DO RADEON")
        vc = self.voz.cfg
        ctl = setting_row(c, "Falar comigo", "boas-vindas, entregas, elogios, perguntas…", first=True)
        Toggle(ctl, vc.get("ligada", True), lambda v: self.set_voz("ligada", v)).pack()
        ctl = setting_row(c, "Voz", "clique para escolher · automática = pelo nome da sua conta")
        self.voz_btn = pill(ctl, "", self.menu_vozes, size=8, padx=10, pady=4)
        self.voz_btn.pack()
        ctl = setting_row(c, "Quanto ela fala", "falas espontâneas")
        self.freq_btn = pill(ctl, "", self.cycle_voz_freq, size=8, padx=10, pady=4)
        self.freq_btn.pack()
        tk.Label(c, text="VOZ REALISTA (Fish Audio) já vem no RADEON: funciona com a sua conta, sem chave. "
                         "Sem internet ela usa a voz do Windows.", bg=CARD, fg=MUTED, font=(FONT, 8),
                 wraplength=380, justify="left", anchor="w").pack(fill="x", pady=(10, 0))
        tk.Label(c, text="IA NA CONVERSA (opcional · chave do Claude ou do Vercel AI Gateway)", bg=CARD, fg=MUTED,
                 font=(MONO, 7, "bold")).pack(anchor="w", pady=(12, 3))
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x")
        self.e_ia = entry(r, vc.get("ia_key", ""), 20, show="•")
        self.e_ia.pack(side="left", fill="x", expand=True, ipady=3)
        pill(r, "SALVAR", self.save_ia_key, "primary", size=8, padx=10).pack(side="left", padx=(8, 0))
        ctl = setting_row(c, "Usar IA na conversa", "sem IA ele responde com os seus dados (grátis)")
        self.tg_ia = Toggle(ctl, bool(vc.get("ia_ligada")), lambda v: self.set_voz("ia_ligada", v))
        self.tg_ia.pack()
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x", pady=(10, 0))
        pill(r, "▶ Testar voz", self.test_voz, size=8, padx=10).pack(side="left")
        pill(r, "◉ Conversar", lambda: self.comp.abrir_conversa(), size=8, padx=10).pack(side="left", padx=(6, 0))
        pill(r, "🔇 Calar", self.voz.calar, size=8, padx=10).pack(side="left", padx=(6, 0))
        self.voz_status = tk.Label(c, text="", bg=CARD, fg=MUTED, font=(MONO, 8), anchor="w", justify="left",
                                   wraplength=380)
        self.voz_status.pack(fill="x", pady=(8, 0))
        self.paint_voz()

        c = sec(right, "N8N · AUTOMAÇÕES", "opcional")
        tk.Label(c, text="Cole a URL do nó Webhook (POST) do n8n. O app manda: entregou, adicionou, meta batida, "
                         "subiu no ranking…", bg=CARD, fg="#6a6a73", font=(FONT, 8), wraplength=380,
                 justify="left").pack(anchor="w", pady=(8, 0))
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x", pady=(8, 0))
        self.e_n8n = entry(r, cfg.get("n8n_url", ""), 20, show="•")
        self.e_n8n.pack(side="left", fill="x", expand=True, ipady=3)
        pill(r, "Colar", self.paste_n8n, size=8, padx=10).pack(side="left", padx=(8, 0))
        pill(r, "SALVAR", self.save_n8n, "primary", size=8, padx=10).pack(side="left", padx=(6, 0))
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x", pady=(8, 0))
        pill(r, "Testar", self.test_n8n, size=8, padx=10).pack(side="left")
        pill(r, "Copiar segredo", self.copy_n8n_secret, size=8, padx=10).pack(side="left", padx=(6, 0))
        pill(r, "Guia do n8n", lambda: winapi.open_in_explorer(os.path.join(BASE_DIR, "..", "docs", "N8N.md")), size=8,
             padx=10).pack(side="left", padx=(6, 0))
        self.n8n_status = tk.Label(c, text="", bg=CARD, fg=MUTED, font=(MONO, 8), anchor="w", justify="left",
                                   wraplength=380)
        self.n8n_status.pack(fill="x", pady=(8, 0))
        tk.Label(c, text="n8n → fila: crie um token em Ranking › Editar perfil › Tokens de API e faça "
                         "POST /api/v1/eu/comissoes (veja o guia).", bg=CARD, fg="#6a6a73", font=(FONT, 8),
                 wraplength=380, justify="left").pack(anchor="w", pady=(6, 0))
        self.paint_n8n_status()

        c = sec(right, "APARÊNCIA")
        setting_row(c, "Cor de destaque", "botões, abas e barras · vale ao reabrir o app", first=True)
        cores = tk.Frame(c, bg=CARD)
        cores.pack(fill="x", pady=(8, 0))
        self.cor_canvases = []
        for cor in ("#ff4417", "#ff7a1a", "#e91e8c", "#7c4dff", "#2979ff", "#00b8d4", "#00c26e", "#ffcc33"):
            sw = tk.Canvas(cores, width=26, height=26, bg=CARD, highlightthickness=0, cursor="hand2")
            sw.pack(side="left", padx=(0, 6))
            sw.bind("<Button-1>", lambda e, cor=cor: self.set_tema_cor(cor))
            self.cor_canvases.append((sw, cor))
        pill(cores, "Outra…", self.escolher_tema_cor, size=8, padx=8, pady=3).pack(side="left", padx=(4, 0))
        self.tema_msg = tk.Label(c, text="", bg=CARD, fg=MUTED, font=(FONT, 8), anchor="w")
        self.tema_msg.pack(fill="x", pady=(6, 0))
        self.paint_tema()
        ctl = setting_row(c, "Imagem no topo", "PNG/JPG · aparece atrás do cabeçalho")
        pill(ctl, "Remover", self.remover_fundo, size=8, padx=8, pady=3).pack(side="right")
        pill(ctl, "Escolher…", self.escolher_fundo, size=8, padx=8, pady=3).pack(side="right", padx=(0, 6))

        def escala(titulo, desc, chave, ini, fim, ao_mudar):
            ctl = setting_row(c, titulo, desc)
            val = tk.Label(ctl, text="", bg=CARD, fg=MUTED, font=(MONO, 8), width=4, anchor="e")

            def mudou(v):
                v = int(float(v))
                val.configure(text=f"{v}%")
                ao_mudar(v)
            sc = ttk.Scale(ctl, from_=ini, to=fim, orient="horizontal", length=140, style="Tema.Horizontal.TScale",
                           command=mudou)
            sc.set(int(cfg.get(chave, fim) or fim))
            val.configure(text=f"{int(sc.get())}%")
            sc.pack(side="left")
            val.pack(side="left", padx=(6, 0))
            sc.bind("<ButtonRelease-1>", lambda e: self.save_cfg())
            return sc

        def mudar_inten(v):
            self.cfg["fundo_intensidade"] = v
            self.desenhar_banner()

        def mudar_opac(v):
            self.cfg["janela_opacidade"] = v
            self.aplicar_aparencia()
        escala("Força da imagem", "quanto a imagem aparece", "fundo_intensidade", 10, 100, mudar_inten)
        escala("Opacidade da janela", "menos = janela translúcida", "janela_opacidade", 60, 100, mudar_opac)

        c = sec(right, "ADD-ON DO BLENDER")
        r = tk.Frame(c, bg=CARD)
        r.pack(fill="x", pady=(10, 0))
        pill(r, "⚡ Instalar no Blender", self.install_addon, "primary", size=9).pack(side="left")
        pill(r, "Remover", self.uninstall_addon, size=8, padx=10).pack(side="left", padx=(8, 0))
        pill(r, "LEIA-ME", lambda: winapi.open_in_explorer(os.path.join(BASE_DIR, "..", "docs", "LEIA-ME.md")), size=8,
             padx=10).pack(side="right")
        self.addon_status = tk.Label(c, text="", bg=CARD, fg=MUTED, font=(FONT, 8), wraplength=380, justify="left",
                                     anchor="w")
        self.addon_status.pack(fill="x", pady=(8, 0))
        self.paint_addon_status()

    def paint_tema(self):
        atual = (self.cfg.get("tema_cor") or "#ff4417").lower()
        for sw, cor in self.cor_canvases:
            sw.delete("all")
            if cor == atual:
                sw.create_oval(1, 1, 25, 25, outline=TXT, width=2)
            sw.create_oval(5, 5, 21, 21, fill=cor, outline="")
        if atual != (TEMA or "#ff4417"):
            self.tema_msg.configure(text="Cor nova salva: reabra o RADEON para aplicar em tudo.", fg=GOLD)

    def set_tema_cor(self, cor):
        cor = cor.lower()
        self.cfg["tema_cor"] = "" if cor == "#ff4417" else cor
        self.save_cfg()
        self.paint_tema()
        # a borda da janela e a moldura do overlay mudam na hora; o resto ao reabrir
        winapi.definir_cor_borda(cor)
        winapi.pintar_borda(self.root, cor)
        try:
            self.overlay.win.configure(bg=cor)
        except (AttributeError, tk.TclError):
            pass

    def escolher_tema_cor(self):
        from tkinter import colorchooser
        r = colorchooser.askcolor(color=self.cfg.get("tema_cor") or RED, parent=self.root, title="Cor de destaque")
        if r and r[1]:
            self.set_tema_cor(r[1])

    def escolher_fundo(self):
        if not amigos_ui.tem_pillow():
            messagebox.showinfo("Imagem", "Falta o Pillow: python -m pip install pillow", parent=self.root)
            return
        p = filedialog.askopenfilename(parent=self.root, title="Imagem do topo",
                                       filetypes=[("Imagens", "*.png *.jpg *.jpeg *.webp *.bmp *.gif"),
                                                  ("Todos", "*.*")])
        if p:
            self.cfg["fundo_imagem"] = os.path.normpath(p)
            self.save_cfg()
            self.desenhar_banner()

    def remover_fundo(self):
        self.cfg["fundo_imagem"] = ""
        self.save_cfg()
        self.desenhar_banner()

    def _aj_wheel(self, e):
        if self.tab != "ajustes" or not self.aj_sb.winfo_ismapped():
            return
        self.aj_cv.yview_scroll(int(-e.delta / 120) * 3, "units")

    def paint_days(self):
        dias = set(self.cfg["dias_trabalho"])
        for i, b in enumerate(self.day_btns):
            if i in dias:
                b.outline = None
                b.set_colors(RED, RED_HOVER, "white")
            else:
                b.outline = LINE
                b.set_colors(CARD, CARD2, MUTED)

    def toggle_day(self, i):
        dias = set(self.cfg["dias_trabalho"])
        dias.symmetric_difference_update({i})
        self.cfg["dias_trabalho"] = sorted(dias)
        self.save_cfg()
        self.paint_days()
        self.refresh_all()

    def paint_modes(self):
        for k, b in self.mode_btns.items():
            m = self.cfg.get(k, "perguntar")
            t = MODO_TXT.get(m, m)
            if b.text != t:
                b.text = t
                b.draw()
            if m == "auto":
                b.outline = None
                b.set_colors(RED, RED_HOVER, "white")
            elif m == "perguntar":
                b.outline = None
                b.set_colors(CARD2, LINE, TXT)
            else:
                b.outline = LINE
                b.set_colors(CARD, CARD2, MUTED)

    def cycle_mode(self, k):
        cur = self.cfg.get(k, "perguntar")
        self.cfg[k] = core.MODOS[(core.MODOS.index(cur) + 1) % 3] if cur in core.MODOS else "perguntar"
        self.save_cfg()
        self.paint_modes()

    def save_numbers(self):
        def num(e, key, cast, lo, hi):
            try:
                v = cast(e.get().replace(",", "."))
                self.cfg[key] = max(lo, min(hi, v))
            except ValueError:
                pass
            e.delete(0, "end")
            e.insert(0, f"{self.cfg[key]:g}")
        num(self.e_ocio, "ocio_seg", int, 15, 3600)
        num(self.e_meta_min, "meta_minima_h", float, 0, 24)
        num(self.e_max, "horas_max_dia", float, 1, 24)
        if hasattr(self, "e_proc"):
            num(self.e_proc, "procrastinacao_min", float, 0.5, 120)
            self.cfg["apps_liberados"] = self.e_liberados.get().strip()
            self.cfg["apps_trabalho_extra"] = self.e_trab_extra.get().strip()
        self.cfg["pasta_eventos"] = self.e_eventos.get().strip()
        self.cfg["pasta_entregas"] = self.e_entregas.get().strip()
        try:
            os.makedirs(core.events_dir(self.cfg), exist_ok=True)
        except OSError:
            self.log("Não consegui criar a pasta de eventos.")
        self.save_cfg()
        self.refresh_all()

    def pick_delivery_dir(self):
        d = filedialog.askdirectory(parent=self.root, title="Pasta de entregas")
        if d:
            self.e_entregas.delete(0, "end")
            self.e_entregas.insert(0, os.path.normpath(d))
            self.save_numbers()
            self.log("Pasta de entregas definida. Arquivos novos lá concluem a comissão.")

    def paste_webhook(self):
        try:
            txt = self.root.clipboard_get().strip()
        except tk.TclError:
            txt = ""
        self.e_wh.delete(0, "end")
        self.e_wh.insert(0, txt)

    def save_webhook(self):
        url = self.e_wh.get().strip()
        if url and not core.valid_webhook(url):
            self.wh_status.configure(text="Esse não parece um link de webhook do Discord.", fg=RED_HOVER)
            return
        self.cfg["webhook_url"] = url
        self.save_cfg()
        self.paint_webhook_status()
        if url:
            core.send_webhook_async(url, "✅ RADEON conectado", [("Status", "webhook funcionando")],
                                    on_done=lambda m: self.ui_q.put(("wh", m)))

    # ---- voz
    VOZ_FREQ = ("pouco", "normal", "bastante")

    def set_voz(self, k, v):
        self.voz.cfg[k] = v
        self.voz.salvar()
        if k == "ligada" and not v:
            self.voz.calar()
        self.paint_voz()

    def menu_vozes(self):
        """Lista de vozes: automatica, ou uma voz escolhida pelo nome (cada uma soa diferente)."""
        if self.voz_fixa and self.voz.realista() and self.conta.logado:
            self.test_voz()                 # voz unica do RADEON: o botao so toca um exemplo
            return
        m = tk.Menu(self.root, tearoff=0, bg=CARD2, fg=TXT, activebackground=RED, activeforeground="white",
                    font=(FONT, 9))
        atual = self.voz.cfg.get("voz_id") or ""
        g = self.voz.cfg.get("genero_voz", "auto")
        for gen, rot in (("auto", "Automática (pelo nome)"), ("masculina", "Automática masculina"),
                         ("feminina", "Automática feminina")):
            m.add_command(label=("● " if not atual and g == gen else "   ") + rot,
                          command=lambda gen=gen: self.escolher_voz("", gen))
        for sig, rot in (("M", "Masculinas"), ("F", "Femininas")):
            m.add_separator()
            m.add_command(label=rot, state="disabled")
            for vid, nome in voz.VOZES[sig]:
                m.add_command(label=("● " if vid == atual else "   ") + nome,
                              command=lambda vid=vid: self.escolher_voz(vid, None))
        try:
            m.tk_popup(self.voz_btn.winfo_rootx(), self.voz_btn.winfo_rooty() + self.voz_btn.winfo_height())
        finally:
            m.grab_release()

    def escolher_voz(self, vid, genero):
        self.voz.cfg["voz_id"] = vid
        if genero:
            self.voz.cfg["genero_voz"] = genero
        self.voz.salvar()
        self.paint_voz()
        self.test_voz()

    voz_fixa = False          # o dono do servidor escolheu UMA voz para todo mundo (FISH_VOZ no Render)

    def checar_voz_fixa(self):
        """Pergunta ao servidor (em thread) se a voz e fixa; se for, o seletor de voz some dos Ajustes."""
        serv = self.conta.servidor

        def rodar():
            try:
                fixa = bool(rank_cliente.Api(serv)._req("GET", "/api/v1").get("voz_fixa"))
            except Exception:
                return
            self.ui_q.put(("voz_fixa", fixa))
        threading.Thread(target=rodar, daemon=True).start()

    def voz_pelo_servidor(self, texto, vid):
        """Chamado pela thread da voz: pede a fala ao servidor do RADEON (que tem a chave do Fish)."""
        if not self.conta.logado:
            raise voz.ErroVoz("entre na sua conta do RADEON para usar a voz realista")
        return self.conta.api().voz(texto, vid)

    def cycle_voz_freq(self):
        f = self.voz.cfg.get("frequencia", "normal")
        self.voz.cfg["frequencia"] = self.VOZ_FREQ[(self.VOZ_FREQ.index(f) + 1) % 3] if f in self.VOZ_FREQ else "normal"
        self.voz.salvar()
        self.paint_voz()

    def save_ia_key(self):
        k = self.e_ia.get().strip()
        if k and not k.startswith(("sk-ant-", "vck_")):
            self.paint_voz("isso não parece uma chave do Claude (sk-ant-…) nem do Vercel AI Gateway (vck_…)")
            return
        self.voz.cfg["ia_key"] = k
        self.voz.cfg["ia_ligada"] = bool(k)
        self.voz.salvar()
        self.tg_ia.set(bool(k))
        try:
            import anthropic  # noqa: F401
            self.paint_voz("IA ligada" if k else "IA desligada")
        except ImportError:
            if k:
                self.paint_voz("instalando o SDK do Claude (pip install anthropic)…")
                self.rank.asy.run(instalar_sdk_claude, lambda r: self.paint_voz(r), lambda e: self.paint_voz(
                    "não consegui instalar: rode  pip install anthropic"))

    def test_voz(self):
        n = self.comp.nome
        self.voz.calar()
        self.voz.falar(f"Oi{', ' + n if n else ''}! Essa é a minha voz. Bora trabalhar?", forcar=True)
        self.paint_voz("testando…")

    def paint_voz(self, extra=""):
        if not hasattr(self, "voz_status"):
            return
        vc = self.voz.cfg
        vid, nome_voz, g = self.voz.voz_atual()
        gtxt = {"auto": "automática", "masculina": "masculina", "feminina": "feminina"}.get(
            vc.get("genero_voz", "auto"), "automática")
        if self.voz_fixa and self.voz.realista() and self.conta.logado:
            self.voz_btn.set_text("Voz do RADEON ▶")
        else:
            self.voz_btn.set_text(f"{nome_voz} ▾" if vc.get("voz_id") else f"{gtxt} · {nome_voz} ▾")
        self.freq_btn.set_text(f"{vc.get('frequencia', 'normal')}")
        motor = "voz realista (Fish)" if self.voz.realista() and self.conta.logado else "voz do Windows"
        txt = f"{motor}  ·  {('IA ligada · Vercel AI Gateway' if companheiro.eh_gateway(vc.get('ia_key')) else 'IA ligada') if vc.get('ia_ligada') and vc.get('ia_key') else 'conversa offline'}"
        if self.voz.ultimo_erro:
            txt += f"  ·  último erro: {self.voz.ultimo_erro}"
        self.voz_status.configure(text=txt + (f"  ·  {extra}" if extra else ""), fg=MUTED)

    def paste_n8n(self):
        try:
            txt = self.root.clipboard_get().strip()
        except tk.TclError:
            txt = ""
        self.e_n8n.delete(0, "end")
        self.e_n8n.insert(0, txt)

    def save_n8n(self):
        url = self.e_n8n.get().strip()
        if url and not core.valid_n8n(url):
            self.n8n_status.configure(text="Isso não parece a URL de um Webhook do n8n (http:// ou https://).",
                                      fg=RED_HOVER)
            return
        self.cfg["n8n_url"] = url
        if url and not self.cfg.get("n8n_segredo"):
            import secrets
            self.cfg["n8n_segredo"] = "rdn_" + secrets.token_urlsafe(18)
        self.save_cfg()
        self.paint_n8n_status()
        if url:
            self.test_n8n()

    def test_n8n(self):
        a = self.store.atual()
        if not self.n8n("teste", {"mensagem": "RADEON conectado ao n8n", "atual": self.cj(a),
                                  "na_fila": len(self.store.fila()), "eventos": core.N8N_EVENTOS}):
            self.paint_n8n_status("salve a URL primeiro")
            return
        self.paint_n8n_status("enviando teste…")

    def copy_n8n_secret(self):
        seg = self.cfg.get("n8n_segredo")
        if not seg:
            self.paint_n8n_status("o segredo é criado quando você salva a URL")
            return
        self.root.clipboard_clear()
        self.root.clipboard_append(seg)
        self.paint_n8n_status("segredo copiado (cabeçalho X-RADEON-Segredo)")

    def paint_n8n_status(self, extra=""):
        if not hasattr(self, "n8n_status"):
            return
        url = self.cfg.get("n8n_url")
        ok = core.valid_n8n(url)
        base = "sem n8n"
        if ok:
            import urllib.parse
            host = urllib.parse.urlparse(url).hostname or ""
            base = f"n8n salvo ({host})"
            if url.startswith("http://") and host not in ("localhost", "127.0.0.1", "::1"):
                base += " · ⚠ sem HTTPS"
        self.n8n_status.configure(text=base + (f"  ·  {extra}" if extra else ""),
                                  fg=ACCENT_TXT if "erro" in extra or "não consegui" in extra else MUTED)

    def paint_webhook_status(self, extra=""):
        ok = core.valid_webhook(self.cfg.get("webhook_url"))
        self.wh_status.configure(text=("webhook salvo (fica só no config.json deste PC)" if ok else "sem webhook")
                                 + (f"  ·  {extra}" if extra else ""), fg=MUTED)

    def set_cfg(self, k, v):
        self.cfg[k] = v
        self.save_cfg()
        self.refresh_all()

    def set_overlay_visible(self, v):
        self.cfg["overlay_visivel"] = v
        self.save_cfg()
        self.overlay.show(v)
        self.tg_overlay.set(v)

    def reset_overlay_pos(self):
        self.cfg["overlay_pos"] = None
        self.save_cfg()
        self.overlay.place()
        self.set_overlay_visible(True)

    def test_toast(self):
        a, n = self.store.atual(), None
        n = self.store.proximo()
        self.popups.mostrar("Assim fica o seu aviso", f"Atual: {label_of(a)}  ·  Próximo: {label_of(n)}",
                            "info", [("Abrir o app", self.show_main, True), ("Fechar", None, False)], 10)
        self.overlay.show_banner("🔔 Teste de aviso no overlay", timeout=6)

    # ---------------- add-on do Blender
    def paint_addon_status(self):
        vs = instalador.versoes()
        inst = instalador.instalado_em()
        self.addon_vs = inst
        if not vs:
            txt = "Não achei o Blender neste PC (abra o Blender uma vez e tente de novo)."
        elif inst:
            txt = f"Instalado e ligando sozinho no Blender {', '.join(inst)}."
            falta = [v for v in vs if v not in inst]
            if falta:
                txt += f"  Falta: {', '.join(falta)} — clique em Instalar de novo."
        else:
            txt = f"Ainda não instalado. Clique em ⚡ Instalar (Blender {', '.join(vs)} encontrado)."
        self.addon_status.configure(text=txt)

    def install_addon(self):
        try:
            vs = instalador.instalar(ADDON_FILE)
        except OSError as e:
            self.flash(f"Erro instalando o add-on: {e}")
            return
        if not vs:
            self.flash("Não achei o Blender neste PC. Abra o Blender uma vez e tente de novo.")
            return
        aberto = instalador.blender_aberto()
        msg = (f"✔ Add-on instalado no Blender {', '.join(vs)}.\n"
               +("Feche e abra o Blender de novo: o add-on liga sozinho (tecla N › aba RADEON)."
                  if aberto else "Abra o Blender: o add-on já liga sozinho (tecla N › aba RADEON)."))
        self.log(msg.replace("\n", " "))
        self.overlay.show_banner(msg, timeout=15)
        self.paint_addon_status()

    def uninstall_addon(self):
        if not messagebox.askyesno("Remover do Blender", "Tirar o add-on do RADEON do Blender?",
                                   parent=self.root):
            return
        vs = instalador.remover()
        self.flash(f"Add-on removido ({', '.join(vs) or 'nada instalado'}). Feche e abra o Blender."
                   if vs else "O add-on não estava instalado.")
        self.paint_addon_status()

    def check_addon_on_start(self):
        try:
            old = instalador.desatualizado(ADDON_FILE)
            if old:      # app foi atualizado: atualiza o add-on tambem
                instalador.instalar(ADDON_FILE)
                self.log(f"Add-on atualizado no Blender {', '.join(old)}.")
            elif instalador.versoes() and not instalador.instalado_em():
                self.overlay.show_banner("O add-on do Blender ainda não está instalado.\n"
                                         "Ele avisa o app quando o render termina ou você exporta.",
                                         [("⚡ Instalar agora", self.install_addon, True),
                                          ("Depois", lambda: None, False)], 60)
        except Exception as e:
            self.log("erro checando o add-on:", e)
        self.paint_addon_status()

    def cycle_volume(self):
        ops = list(sons.VOLUMES)
        cur = self.cfg.get("volume_sons", "médio")
        self.cfg["volume_sons"] = ops[(ops.index(cur) + 1) % len(ops)] if cur in ops else "médio"
        self.vol_btn.set_text(f"volume: {self.cfg['volume_sons']}")
        self.save_cfg()
        self.sons.play("adicionar", force=True)

    def save_cfg(self):
        try:
            core.save_cfg(CONFIG_FILE, self.cfg)
        except OSError as e:
            self.log("Erro salvando config:", e)

    # ---------------- concluir
    def concluir_atual(self, origem="manual"):
        a = self.store.atual()
        if not a:
            self.flash("Fila vazia — nada para concluir.")
            return
        self.concluir(a["id"], origem)

    def concluir(self, cid, origem):
        self.tracker.commit()
        c = self.store.get(cid)
        snap = self.store.concluir(cid, origem)
        if not snap:
            return
        self.store.save()
        nxt = self.store.atual()
        real, est = c.get("segundos", 0), float(c.get("horas_est") or 0) * 3600
        resumo = f"{core.fmt_dur(real)} de trabalho" + (f" (estimado {core.fmt_dur(est)})" if est else "")
        prox = f"Próximo: {label_of(nxt, 40)} — {prazo_txt(nxt)}" if nxt else "Fila vazia — nenhum serviço pendente 🎉"
        self.log(f"✔ Entregue ({origem}): {label_of(c)} · {resumo}")
        self.popups.fechar(f"ask:{cid}", animar=False)
        if self.cfg.get("notificacao_windows", True):
            self.popups.mostrar(f"{label_of(c, 50)} — entregue", f"{resumo}\n{prox}", "ok",
                                [("Desfazer", lambda: (self.overlay.hide_banner(), self.desfazer(snap)), False),
                                 ("OK", self.overlay.hide_banner, True)], 12, tag="entrega")
        self.snack = {"msg": f"✔  Entregue: {label_of(c, 34)}  ·  {prox}", "until": time.monotonic() + 15,
                      "snap": snap}
        try:
            origin = (self.f_done.winfo_rootx() + self.f_done.winfo_width() / 2, self.f_done.winfo_rooty())
        except Exception:
            origin = None
        self.sons.play("entregue")
        if self.tab == "foco":
            confetti(self.root, origin)
        self.overlay.show_banner(f"✔ ENTREGUE: {label_of(c, 50)}\n{resumo}\n{prox}",
                                 [("Desfazer", lambda: self.desfazer(snap), False), ("OK", lambda: None, True)], 25)
        url = self.cfg.get("webhook_url")
        if self.cfg.get("discord_ao_concluir") and core.valid_webhook(url):
            hrs = real / 3600
            fields = [("Cliente", c.get("cliente") or "—"), ("Serviço", c.get("descricao") or c.get("tipo") or "—"),
                      ("Horas", f"{hrs:.1f}h" + (f" / {est / 3600:g}h est." if est else "")),
                      ("Valor", core.valor_c(c)),
                      ("R$/hora", core.fmt_money(core.em_reais(c.get("valor"), c.get("moeda"),
                                                               self.cfg.get("taxas_brl")) / hrs) if hrs > 0.01 else "—"),
                      ("Próximo", label_of(nxt, 60) if nxt else "fila vazia")]
            core.send_webhook_async(url, "✔ Comissão entregue", fields, on_done=lambda m: self.ui_q.put(("wh", m)))
        self.comp.ao_entregar(self.store.get(cid) or c, nxt)
        self.n8n("comissao_entregue", {"comissao": self.cj(self.store.get(cid) or c), "origem": origem,
                                        "proxima": self.cj(nxt), "na_fila": len(self.store.fila())})
        self.refresh_all()
        self.rank.agora()           # atualiza o ranking na hora

    def desfazer(self, snap):
        if self.store.desfazer(snap):
            self.store.save()
            self.log(f"Desfeito: {label_of(self.store.get(snap['cid']))} voltou pra fila.")
            self.n8n("comissao_desfeita", {"comissao": self.cj(self.store.get(snap["cid"]))})
            self.refresh_all()
            self.rank.agora()

    def ask_concluir(self, c, motivo):
        self.sons.play("aviso")
        self.n8n("entrega_detectada", {"comissao": self.cj(c), "motivo": motivo})
        self.overlay.show_banner(f"{motivo}\nConcluir “{label_of(c, 46)}”?",
                                 [("✔ Concluir", lambda: self.concluir(c["id"], motivo.split(" (")[0].lower()), True),
                                  ("Agora não", lambda: None, False)], 120)
        if self.cfg.get("notificacao_windows", True):
            self.popups.mostrar(f"Foi a entrega de “{label_of(c, 46)}”?", motivo, "pergunta",
                                [("Agora não", self.overlay.hide_banner, False),
                                 ("✔ Concluir", lambda: (self.overlay.hide_banner(),
                                                         self.concluir(c["id"], motivo.split(" (")[0].lower())), True)],
                                60, tag=f"ask:{c['id']}")

    def send_summary(self):
        url = self.cfg.get("webhook_url")
        if not core.valid_webhook(url):
            self.flash("Configure o webhook do Discord em AJUSTES.")
            return
        m = self.metas or core.calc_metas(self.store, self.cfg)
        hoje = self.store.dia()["total"]
        s = core.resumo_historico(self.store, self.cfg.get("taxas_brl"))
        fields = [("Hoje", f"{core.fmt_hm(hoje)} / meta {core.fmt_hm(m['meta'])}"),
                  ("Sequência", f"{self.streak} dias"), ("Na fila", str(len(self.store.fila()))),
                  ("Atual", label_of(self.store.atual(), 60)), ("Entregues", str(s["qtd"])),
                  ("R$/hora médio", core.fmt_money(s["rph"]) if s["rph"] else "—")]
        core.send_webhook_async(url, "📊 Resumo — RADEON", fields, on_done=lambda m: self.ui_q.put(("wh", m)))

    # ---------------- eventos externos
    def handle_event(self, ev):
        tipo = ev.get("tipo", "")
        arq = ev.get("arquivo") or ""
        nome = ev.get("nome_blend") or os.path.basename(arq) or "arquivo sem nome"
        if tipo == "teste":
            self.log(f"Add-on conectado (Blender {ev.get('blender', '?')}, {nome}).")
            self.overlay.show_banner(f"✔ Add-on do Blender conectado\n{nome}", timeout=8)
            return
        fila = self.store.fila()
        c = core.match_commission(arq or nome, fila) or self.store.atual()
        if not c:
            self.log(f"Evento '{tipo}' de {nome}, mas a fila está vazia.")
            return
        if tipo == "entregue":
            self.concluir(c["id"], "add-on")
            return
        if tipo == "render":
            modo, motivo = self.cfg.get("ao_renderizar"), f"Render terminado ({nome})"
        elif tipo == "export":
            fmt = ev.get("formato") or "export"
            modo, motivo = self.cfg.get("ao_exportar"), f"Exportado {fmt} ({nome})"
        else:
            self.log(f"Evento desconhecido: {tipo}")
            return
        self.log(f"{motivo} → {label_of(c)} [{MODO_TXT.get(modo, modo)}]")
        if modo == "auto":
            self.concluir(c["id"], tipo)
        elif modo == "perguntar":
            self.ask_concluir(c, motivo)

    def handle_delivery(self, path):
        nome = os.path.basename(path)
        rel = os.path.relpath(path, self.cfg.get("pasta_entregas") or os.path.dirname(path))
        c = core.match_commission(rel, self.store.fila()) or self.store.atual()
        if not c:
            self.log(f"Arquivo novo em entregas ({nome}), mas a fila está vazia.")
            return
        modo = self.cfg.get("ao_entregar_pasta", "auto")
        motivo = f"Arquivo na pasta de entregas ({nome})"
        self.log(f"{motivo} → {label_of(c)} [{MODO_TXT.get(modo, modo)}]")
        if modo == "auto":
            self.concluir(c["id"], "pasta de entregas")
        elif modo == "perguntar":
            self.ask_concluir(c, motivo)

    # ---------------- loops
    def loop_tick(self):
        try:
            if self.gate is None:                          # sem conta: nao conta tempo
                self.tick()
                self.comp.tick()
        except Exception:
            self.log("erro no timer:", traceback.format_exc(limit=2).strip().splitlines()[-1])
        if not self._quitting:
            self.root.after(1000, self.loop_tick)

    def tick(self, now=None):
        title, exe = self.fg_fn()
        idle = self.idle_fn()
        self.last_idle = idle
        agora_ = time.monotonic() if now is None else now
        self.tracker.tick(agora_, title, exe, idle)
        antes = self.vigia.last
        ev = self.vigia.tick(agora_, self.tracker.classe, idle, bool(self.store.atual()))
        self.contar_projeto(agora_)
        if self.vigia.distraido and antes is not None:
            r_ = self.store.dia(create=True)
            r_["procrastinacao"] = r_.get("procrastinacao", 0) + min(5.0, agora_ - antes)
            self.store.dirty = True
        if ev and ev[0] == "procrastinando":
            self.log(f"📵 Procrastinando: {ev[1]} há {core.fmt_dur(ev[2])}")
            self.comp.ao_procrastinar(ev[1], ev[2], ev[3])
            self.n8n("procrastinando", {"onde": ev[1], "minutos": round(ev[2] / 60, 1), "aviso": ev[3]})
        elif ev and ev[0] == "voltou":
            self.comp.ao_voltar(ev[1], ev[2], self.tracker.app_nome)
        fase = self.tracker.fase if self.tracker.estado == "ativo" else ""
        if fase and fase != getattr(self, "_fase_antes", "") and self.tracker.cid:
            self.comp.ao_mudar_fase(self.tracker.classe, self.store.get(self.tracker.cid))
        if fase:
            self._fase_antes = fase
        self.metas = core.calc_metas(self.store, self.cfg)
        rec = self.store.dia(create=True)
        if abs(rec.get("meta", 0) - self.metas["meta"]) > 1:
            rec["meta"] = self.metas["meta"]
            self.store.dirty = True
        self.streak = core.sequencia(self.store, self.cfg)
        est = self.tracker.estado
        if self._prev_estado == "ocioso" and est == "ativo":
            self.sons.play("voltou")
        elif self._prev_estado == "ativo" and est == "ocioso":
            self.sons.play("pausa")
        self._prev_estado = est
        hoje_k = core.day_key()
        bateu = self.metas["meta"] > 0 and rec["total"] + sum(self.tracker.pending.values()) >= self.metas["meta"]
        if self._meta_dia is None:
            self._meta_dia = hoje_k if bateu else ""      # ja tinha batido quando abriu: sem som
        elif bateu and self._meta_dia != hoje_k:
            self._meta_dia = hoje_k
            self.sons.play("meta")
            self.log("🔥 Meta do dia batida!")
            self.comp.ao_meta()
            self.n8n("meta_batida", {"dia": hoje_k, "meta_horas": round(self.metas["meta"] / 3600, 2),
                                     "feito_horas": round((rec["total"] + sum(self.tracker.pending.values())) / 3600, 2),
                                     "sequencia_dias": self.streak})
            self.overlay.show_banner("🔥 META DO DIA BATIDA!\nO que vier agora é adiantamento.", timeout=10)
        while not self.ui_q.empty():
            kind, msg = self.ui_q.get_nowait()
            if kind == "wh":
                self.paint_webhook_status("Discord: " + msg)
                self.log("Discord:", msg)
            elif kind == "n8n":
                self.paint_n8n_status(msg)
                self.log("n8n:", msg)
            elif kind == "voz_fixa":
                self.voz_fixa = msg
                self.paint_voz()
            else:
                self.log(msg)
        if self.store.dirty and time.monotonic() - self.last_save > 30:
            self.store.save()
            self.last_save = time.monotonic()
        self.refresh_live()

    def loop_keys(self):
        if winapi.combo_pressed_edge("concluir", HOTKEY):
            self.concluir_atual("atalho")
        if not self._quitting:
            self.root.after(80, self.loop_keys)

    def loop_events(self):
        if os.path.exists(SINAL_MOSTRAR):                  # outra abertura (ou o Blender) pediu a janela
            try:
                os.remove(SINAL_MOSTRAR)
            except OSError:
                pass
            if self.gate is None:
                self.show_main()
            else:
                self.root.deiconify()
                self.root.lift()
            try:
                self.root.attributes("-topmost", True)
                self.root.after(600, lambda: self.root.attributes("-topmost", False))
            except tk.TclError:
                pass
        try:
            for ev in core.read_events(core.events_dir(self.cfg)):
                self.handle_event(ev)
        except Exception as e:
            self.log("erro lendo eventos:", e)
        if not self._quitting:
            self.root.after(2000, self.loop_events)

    def loop_folder(self):
        try:
            for p in self.watcher.scan(self.cfg.get("pasta_entregas")):
                self.handle_delivery(p)
        except Exception as e:
            self.log("erro na pasta de entregas:", e)
        if not self._quitting:
            self.root.after(4000, self.loop_folder)

    # ---------------- atualizar tela
    def live_info(self):
        t = self.tracker
        c = self.store.get(t.cid) if t.estado == "ativo" else None
        if c and c.get("status") != "fila":
            c = None
        c = c or self.store.atual()
        m = self.metas or core.calc_metas(self.store, self.cfg)
        alerts = []
        if m["atrasados"]:
            alerts.append(f"⚠ {len(m['atrasados'])} atrasada{'s' if len(m['atrasados']) > 1 else ''}: "
                          f"{label_of(m['atrasados'][0], 30)}")
        if m["risco"]:
            alerts.append(f"⚠ risco de atraso: precisa {core.fmt_hm(m['necessario'])}/dia")
        return {
            "estado": "distraido" if self.vigia.distraido else t.estado, "pelo_arquivo": t.pelo_arquivo, "c": c,
            "app": t.app_nome, "verbo": t.verbo, "onde": self.vigia.onde, "proc_seg": self.vigia.seg,
            "c_sec": (c.get("segundos", 0) + t.pending_for(c["id"])) if c else 0,
            "hoje": self.store.dia()["total"] + sum(t.pending.values()),
            "meta": m["meta"], "folga": m["folga"], "streak": self.streak,
            "next": self.store.proximo(c) if c else None,
            "alert": "\n".join(alerts),
        }

    def refresh_live(self):
        info = self.live_info()
        self.overlay.update(info)
        st = info["estado"]
        self.set_head_state(st)
        self.refresh_statusbar(info)
        if self.tab == "foco":
            self.refresh_foco(info)
        elif self.tab == "hoje":
            self.refresh_hoje()
        elif self.tab == "fila":
            self.update_fila_times()

    def refresh_all(self):
        if not hasattr(self, "overlay"):
            return
        self.metas = core.calc_metas(self.store, self.cfg)
        self.streak = core.sequencia(self.store, self.cfg)
        self.refresh_fila()
        self.refresh_hist()
        self.refresh_proximos()
        if self.tab == "hoje":
            self.refresh_hoje()
        self.refresh_live()

    def log(self, *parts):
        msg = " ".join(str(p) for p in parts)
        box = self.log_box
        box.configure(state="normal")
        box.insert("end", time.strftime("%H:%M:%S") + " ", "ts", "▸ ", "seta", msg + "\n")
        if int(box.index("end-1c").split(".")[0]) > 300:
            box.delete("1.0", "50.0")
        box.see("end")
        box.configure(state="disabled")

    def flash(self, msg):
        self.log(msg)
        self.overlay.show_banner(msg, timeout=5)

    # ---------------- janela
    def show_main(self):
        self.root.deiconify()
        self.root.lift()
        self.root.focus_force()

    def on_close_main(self):
        self.save_window_pos()
        if self.cfg.get("x_minimiza"):
            self.root.iconify()     # opcao em Ajustes: o X so minimiza e o overlay continua
        else:
            self.quit()

    def save_window_pos(self):
        if self.root.state() == "normal":
            self.cfg["janela_pos"] = [self.root.winfo_x(), self.root.winfo_y()]
            self.save_cfg()

    def quit(self):
        if self._quitting:
            return
        self._quitting = True
        try:
            self.tracker.commit()
            self.store.save()
            self.projetos.save()
            self.save_window_pos()
            self.voz.calar()
            self.presenca.ficar_offline()
            if self.discord:
                self.discord.parar()
        except Exception:
            pass
        finally:
            try:
                self.root.destroy()
            except tk.TclError:
                pass

    def run(self):
        self.root.mainloop()
        os._exit(0)             # garante que fecha mesmo com alguma thread (voz, rede) ainda rodando


SINAL_MOSTRAR = os.path.join(os.path.dirname(core.default_events_dir()), "mostrar.sinal")
APP_INFO = os.path.join(os.path.dirname(core.default_events_dir()), "radeon_app.json")
BLENDER_STATUS = os.path.join(os.path.dirname(core.default_events_dir()), "blender_status.json")   # do add-on


def pedir_para_mostrar():
    try:
        os.makedirs(os.path.dirname(SINAL_MOSTRAR), exist_ok=True)
        with open(SINAL_MOSTRAR, "w", encoding="utf-8") as f:
            f.write(str(time.time()))
    except OSError:
        pass


def registrar_como_abrir():
    """Grava como abrir o RADEON (o add-on do Blender le isso para abrir o app junto)."""
    if getattr(sys, "frozen", False):
        cmd = [sys.executable]
    else:
        exe = sys.executable
        w = os.path.join(os.path.dirname(exe), "pythonw.exe")
        cmd = [w if os.path.exists(w) else exe, os.path.join(BASE_DIR, "RADEON.pyw")]
    try:
        os.makedirs(os.path.dirname(APP_INFO), exist_ok=True)
        core.atomic_write_json(APP_INFO, {"cmd": cmd, "pasta": BASE_DIR, "mutex": "Local\\Comissoes3D_single_instance"})
    except OSError:
        pass


def main():
    winapi.set_dpi_aware()
    winapi.set_app_id()
    if winapi.already_running("Comissoes3D"):
        pedir_para_mostrar()    # ja aberto: so traz a janela pra frente
        return
    registrar_como_abrir()
    try:
        App().run()
    except Exception:
        err = traceback.format_exc()
        with open(ERROR_LOG, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S") + "\n" + err + "\n")
        try:
            messagebox.showerror("RADEON - erro", err[-1500:])
        except Exception:
            pass


if __name__ == "__main__":
    main()
