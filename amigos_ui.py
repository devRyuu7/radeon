"""AMIGOS e PRESENCA do RADEON.

- Presenca: a cada 30 s o app manda pro servidor "estou online / ausente / ocupado" e o que esta fazendo
  ("pintando no Substance Painter"). Na mesma resposta vem a lista de amigos com o status deles.
- Tela AO VIVO (opcional, desligada por padrao): SO da janela do app de trabalho que esta na frente (Blender,
  Substance, ZBrush...). Nunca do navegador, WhatsApp etc. Nada sai do PC enquanto ninguem assiste: o app fica
  esperando no servidor; quando um amigo abre a tela, manda ~4 quadros por segundo (JPEG) ate ele fechar.
  So amigos veem, e o servidor guarda so o ultimo quadro na memoria.
- AmigosPanel: a aba "Amigos" (adicionar pelo nome de usuario, pedidos, lista ao vivo, ver tela, perfil).

Os widgets vem do app.py, passado como 'ui' (mesmo esquema do rank_ui).
"""

import ctypes
import io
import json
import queue
import threading
import time
import tkinter as tk
from tkinter import messagebox

import core
import rank_cliente as rc
from rank_ui import _Async, msg_erro

MODOS = ("auto", "online", "ausente", "ocupado", "invisivel")
MODO_TXT = {"auto": "Automático", "online": "Online", "ausente": "Ausente", "ocupado": "Ocupado",
            "invisivel": "Invisível"}
STATUS_TXT = {"online": "Online", "ausente": "Ausente", "ocupado": "Ocupado", "offline": "Offline",
              "invisivel": "Invisível"}
STATUS_COR = {"online": "#3ddc84", "ausente": "#ffb020", "ocupado": "#ff4d5e", "offline": "#5a5a63",
              "invisivel": "#5a5a63"}
AUSENTE_APOS = 5 * 60          # segundos sem mexer = ausente (no modo automatico)


def tem_pillow():
    try:
        import PIL.ImageGrab  # noqa: F401
        return True
    except Exception:
        return False


MAX_TELA = 380 * 1024          # o servidor aceita ate 400 KB


def _png_rgb(w, h, linhas):
    """PNG RGB 8 bits a partir das linhas (bytes RGB), so com a biblioteca padrao."""
    import struct
    import zlib

    def bloco(tipo, dados):
        return (struct.pack(">I", len(dados)) + tipo + dados
                + struct.pack(">I", zlib.crc32(tipo + dados) & 0xFFFFFFFF))
    cru = b"".join(b"\x00" + ln for ln in linhas)
    return (b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + bloco(b"IDAT", zlib.compress(cru, 9)) + bloco(b"IEND", b""))


def _retangulo_da_frente():
    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    if not hwnd or user32.IsIconic(hwnd):
        return None

    class RECT(ctypes.Structure):
        _fields_ = [("l", ctypes.c_long), ("t", ctypes.c_long), ("r", ctypes.c_long), ("b", ctypes.c_long)]
    r = RECT()
    ok = ctypes.windll.dwmapi.DwmGetWindowAttribute(ctypes.c_void_p(hwnd), 9, ctypes.byref(r),
                                                    ctypes.sizeof(r)) == 0          # sem a sombra da janela
    if not ok and not user32.GetWindowRect(ctypes.c_void_p(hwnd), ctypes.byref(r)):
        return None
    if r.r - r.l < 200 or r.b - r.t < 150:
        return None
    return r.l, r.t, r.r, r.b


def _capturar_gdi(l, t, r, b):
    """Pixels BGRA da area da tela (o app 3D esta na frente), direto pelo Windows. -> (w, h, bytes)."""
    w, h = r - l, b - t
    u = ctypes.WinDLL("user32")
    g = ctypes.WinDLL("gdi32")
    vp = ctypes.c_void_p
    u.GetDC.restype = vp
    u.GetDC.argtypes = [vp]
    u.ReleaseDC.argtypes = [vp, vp]
    g.CreateCompatibleDC.restype = vp
    g.CreateCompatibleDC.argtypes = [vp]
    g.CreateCompatibleBitmap.restype = vp
    g.CreateCompatibleBitmap.argtypes = [vp, ctypes.c_int, ctypes.c_int]
    g.SelectObject.restype = vp
    g.SelectObject.argtypes = [vp, vp]
    g.BitBlt.argtypes = [vp, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, vp, ctypes.c_int,
                         ctypes.c_int, ctypes.c_uint32]
    g.GetDIBits.argtypes = [vp, vp, ctypes.c_uint, ctypes.c_uint, vp, vp, ctypes.c_uint]
    g.DeleteObject.argtypes = [vp]
    g.DeleteDC.argtypes = [vp]

    class BIH(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint32), ("w", ctypes.c_int32), ("h", ctypes.c_int32),
                    ("planes", ctypes.c_uint16), ("bits", ctypes.c_uint16), ("comp", ctypes.c_uint32),
                    ("img", ctypes.c_uint32), ("xp", ctypes.c_int32), ("yp", ctypes.c_int32),
                    ("used", ctypes.c_uint32), ("imp", ctypes.c_uint32)]
    tela = u.GetDC(None)
    mdc = g.CreateCompatibleDC(tela)
    bmp = g.CreateCompatibleBitmap(tela, w, h)
    velho = g.SelectObject(mdc, bmp)
    try:
        g.BitBlt(mdc, 0, 0, w, h, tela, l, t, 0x00CC0020 | 0x40000000)        # SRCCOPY | CAPTUREBLT
        bi = BIH(ctypes.sizeof(BIH), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)          # -h = de cima pra baixo
        buf = ctypes.create_string_buffer(w * h * 4)
        g.GetDIBits(mdc, bmp, 0, h, buf, ctypes.byref(bi), 0)
        return w, h, buf.raw
    finally:
        g.SelectObject(mdc, velho)
        g.DeleteObject(bmp)
        g.DeleteDC(mdc)
        u.ReleaseDC(None, tela)


_CORTE = bytes(v & 0xF8 for v in range(256))     # menos tons = PNG bem menor (nao da pra ver a diferenca)


def _png_reduzido(w, h, bgra, lado):
    """Diminui (pulando pixels) e vira PNG, sem Pillow."""
    f = max(1, -(-max(w, h) // lado))
    nw, nh = len(range(0, w, f)), len(range(0, h, f))
    linhas = []
    passo = 4 * f
    for y in range(0, h, f):
        ln = bgra[y * w * 4:(y + 1) * w * 4]
        rgb = bytearray(nw * 3)
        rgb[0::3], rgb[1::3], rgb[2::3] = ln[2::passo], ln[1::passo], ln[0::passo]
        linhas.append(bytes(rgb).translate(_CORTE))
    return _png_rgb(nw, nh, linhas)


def capturar_janela_da_frente(lado=720):
    """PNG pequeno SO da janela que esta na frente (quem chama garante que e um app 3D). Funciona com ou sem
    Pillow (no RADEON instalado antigo nao tem). PNG porque o tkinter mostra PNG sem biblioteca nenhuma."""
    ret = _retangulo_da_frente()
    if not ret:
        return None
    if tem_pillow():
        from PIL import ImageGrab
        img = ImageGrab.grab(bbox=ret, all_screens=True).convert("RGB")
        for l_ in (lado, 560, 420):
            im = img.copy()
            im.thumbnail((l_, l_))
            buf = io.BytesIO()
            im.quantize(colors=256, method=2).save(buf, "PNG", optimize=True)
            if buf.tell() <= MAX_TELA:
                return buf.getvalue()
        return None
    w, h, bgra = _capturar_gdi(*ret)
    for l_ in (lado, 560, 420, 320):
        png = _png_reduzido(w, h, bgra, l_)
        if len(png) <= MAX_TELA:
            return png
    return None


QUADRO_LADO = 1280             # tela ao vivo: lado maior do quadro
QUADRO_QUALIDADE = 60
QUADRO_MIN_S = 0.25            # no maximo ~4 quadros por segundo
QUADRO_REPETE_S = 2.0          # tela parada: reenvia a cada 2 s so pra saber se ainda tem alguem vendo


def capturar_quadro(hwnd_ok=None):
    """JPEG da janela da frente para a tela ao vivo. hwnd_ok: so captura se a janela da frente ainda e essa
    (se a pessoa trocou pro navegador entre uma conferida e outra, nao manda nada)."""
    if hwnd_ok is not None and ctypes.windll.user32.GetForegroundWindow() != hwnd_ok:
        return None
    ret = _retangulo_da_frente()
    if not ret:
        return None
    if not tem_pillow():
        return capturar_janela_da_frente(560)      # sem Pillow: PNG menor (mais lento)
    from PIL import Image, ImageGrab
    img = ImageGrab.grab(bbox=ret, all_screens=True)
    if max(img.size) > QUADRO_LADO:
        f = QUADRO_LADO / max(img.size)
        img = img.resize((max(1, int(img.width * f)), max(1, int(img.height * f))), Image.BILINEAR)
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "JPEG", quality=QUADRO_QUALIDADE)
    dados = buf.getvalue()
    return dados if len(dados) <= MAX_TELA else None


def descrever_atividade(a, status):
    """'Pintando no Substance Painter' / 'Procrastinando 👀' / 'Parado'..."""
    if status == "offline":
        return ""
    a = a or {}
    est = a.get("estado")
    if est == "distraido":
        txt = "Procrastinando"
    elif est == "trabalhando" and a.get("app"):
        verbo = (a.get("verbo") or "trabalhando").strip()
        txt = f"{verbo[:1].upper()}{verbo[1:]} no {a['app']}"
    elif est == "parado":
        txt = "Com o RADEON aberto"
    else:
        txt = ""
    foco = a.get("foco_hoje_seg")
    if foco:
        txt += ("  ·  " if txt else "") + f"{core.fmt_hm(foco)} de foco hoje"
    return txt


def ha_quanto(seg):
    if seg is None:
        return "nunca entrou"
    if seg < 120:
        return "agora há pouco"
    if seg < 3600:
        return f"visto há {seg // 60} min"
    if seg < 86400:
        return f"visto há {seg // 3600} h"
    return f"visto há {seg // 86400} dia{'s' if seg >= 172800 else ''}"


# ------------------------------------------------------------------ presenca (roda sempre, com ou sem a aba aberta)
class Presenca:
    INTERVALO_MS = 30 * 1000

    def __init__(self, app):
        self.app = app
        self.asy = _Async(app.root)
        self.dados = {"amigos": [], "recebidos": [], "enviados": []}
        self.carregado = False
        self.erro = ""
        self.ocupado = False
        self.ouvintes = []           # chamados depois de cada atualizacao (aba Amigos, cabecalho)
        self._online = None          # usuarios online na ultima vez (para avisar quem entrou)
        self._pedidos = None         # pedidos recebidos na ultima vez
        self._pode_tela = False      # conferido na thread da interface 4x por segundo (a thread da tela so le)
        self._hwnd_tela = None

    # ---- estado local
    @property
    def cfg(self):
        return self.app.cfg

    def status_atual(self):
        modo = self.cfg.get("presenca_modo", "auto")
        if modo in ("online", "ausente", "ocupado", "invisivel"):
            return modo
        try:
            idle = self.app.idle_fn()
        except Exception:
            idle = 0
        return "ausente" if idle > AUSENTE_APOS else "online"

    def app_3d_na_frente(self):
        """Blender/Substance/ZBrush... na frente: conta como trabalhando (com ou sem comissao, mesmo parado
        olhando o render). O timer da comissao e outra historia: ele so conta com comissao na fila."""
        t = self.app.tracker
        return (t.classe or {}).get("tipo") == "trabalho" and t.estado != "fora"

    def compartilhando(self):
        return bool(self.cfg.get("compartilhar_tela") and self.status_atual() != "invisivel"
                    and self.app_3d_na_frente())

    def atividade(self):
        a = {"tela": self.compartilhando()}
        if not self.cfg.get("mostrar_atividade", True):
            return a
        t = self.app.tracker
        if getattr(self.app, "vigia", None) is not None and self.app.vigia.distraido:
            a["estado"] = "distraido"
        elif self.app_3d_na_frente():
            a.update(estado="trabalhando", app=t.app_nome or "", verbo=t.verbo or "", fase=t.fase or "")
        else:
            a["estado"] = "parado"
        try:
            a["foco_hoje_seg"] = int(self.app.store.dia()["total"] + sum(t.pending.values()))
        except Exception:
            pass
        return a

    # ---- laco
    def iniciar(self, atraso_ms=1200):
        self.app.root.after(atraso_ms, self._loop)
        self.app.root.after(atraso_ms, self._conferir_tela)
        threading.Thread(target=self._tela_ao_vivo, daemon=True, name="tela-ao-vivo").start()

    def _loop(self):
        self.agora()
        self.app.root.after(self.INTERVALO_MS, self._loop)

    def agora(self, done=None):
        conta = self.app.conta
        if not conta.logado or self.ocupado:
            if done:
                done()
            return
        self.ocupado = True
        api, st, ativ = conta.api(), self.status_atual(), self.atividade()

        def ok(d):
            self.ocupado = False
            self.erro = ""
            self.carregado = True
            self._avisos(d)
            self.dados = {k: d.get(k) or [] for k in ("amigos", "recebidos", "enviados")}
            self._avisar_ouvintes()
            if done:
                done()

        def erro(e):
            self.ocupado = False
            self.erro = msg_erro(e)
            self._avisar_ouvintes()
            if done:
                done()
        self.asy.run(lambda: api.presenca(st, ativ), ok, erro)

    def _avisar_ouvintes(self):
        for f in list(self.ouvintes):
            try:
                f()
            except tk.TclError:
                pass

    def _avisos(self, d):
        """Pop-up quando chega pedido de amizade ou quando um amigo fica online (nao na primeira carga)."""
        app = self.app
        recebidos = {x["usuario"]: x for x in d.get("recebidos") or []}
        online = {x["usuario"]: x for x in d.get("amigos") or [] if x.get("status") != "offline"}
        pode = hasattr(app, "popups") and self.cfg.get("notificacao_windows", True)
        if self._pedidos is not None and pode:
            for u in recebidos.keys() - self._pedidos:
                x = recebidos[u]
                app.popups.mostrar("Pedido de amizade", f"{x['nome']} (@{u}) quer ser seu amigo no RADEON.",
                                   "info", [("Ver", lambda: app.abrir_amigos(), True)], 15, tag="amigos")
        if self._online is not None and pode and self.cfg.get("avisar_amigo_online", True):
            novos = [online[u] for u in online.keys() - self._online]
            if novos:
                x = novos[0]
                ativ = descrever_atividade(x.get("atividade"), x["status"])
                titulo = f"{x['nome']} ficou online" if len(novos) == 1 else f"{len(novos)} amigos ficaram online"
                app.popups.mostrar(titulo, ativ or "Bora trabalhar junto!", "info",
                                   [("Ver amigos", lambda: app.abrir_amigos(), True)], 8, tag="amigos")
        self._pedidos, self._online = set(recebidos), set(online)

    # ---- tela ao vivo
    def _conferir_tela(self):
        try:
            pode = bool(self.app.conta.logado and self.compartilhando())
            self._hwnd_tela = ctypes.windll.user32.GetForegroundWindow() if pode else None
            self._pode_tela = pode
        except Exception:
            self._pode_tela = False
        try:
            self.app.root.after(250, self._conferir_tela)
        except tk.TclError:
            pass

    def _tela_ao_vivo(self):
        """Thread: espera no servidor alguem abrir a tela; enquanto tiver alguem vendo, manda quadros."""
        while True:
            if not self._pode_tela:
                time.sleep(1)
                continue
            api = self.app.conta.api()
            try:
                vendo = api.pedido_tela(20)
            except Exception:
                time.sleep(5)
                continue
            ultimo, ultimo_envio = None, 0.0
            while vendo and self._pode_tela:
                t0 = time.monotonic()
                try:
                    q = capturar_quadro(self._hwnd_tela)
                except Exception:
                    q = None
                if q and (q != ultimo or t0 - ultimo_envio >= QUADRO_REPETE_S):
                    try:
                        vendo = bool(api.enviar_tela(q).get("ao_vivo"))
                    except Exception:
                        break
                    ultimo, ultimo_envio = q, t0
                elif not q and t0 - ultimo_envio >= QUADRO_REPETE_S:
                    try:
                        vendo = api.pedido_tela(0)      # janela fora da frente: so confere se ainda tem alguem
                    except Exception:
                        break
                    ultimo_envio = t0
                time.sleep(max(0.0, QUADRO_MIN_S - (time.monotonic() - t0)))

    def ficar_offline(self):
        """Ao fechar o app (rapido: no maximo ~3 s)."""
        conta = self.app.conta
        if conta.logado:
            try:
                conta.api().ficar_offline(timeout=3)
            except Exception:
                pass


# ------------------------------------------------------------------ aba Amigos
class AmigosPanel:
    def __init__(self, app, ui, frame):
        self.app, self.ui = app, ui
        self.pres = app.presenca
        self.body = frame
        self.asy = _Async(frame)
        self._assinatura = None
        self.janelas_tela = {}
        self.montar()
        self.pres.ouvintes.append(self._atualizou)
        self.pres.agora()

    def api(self):
        return self.app.conta.api()

    def ao_mostrar(self):
        self._assinatura = None
        self.montar_lista()
        self.pres.agora()

    # ---- estrutura
    def montar(self):
        U = self.ui
        for ch in self.body.winfo_children():
            ch.destroy()
        cv = tk.Canvas(self.body, bg=U.BG, highlightthickness=0)
        sb = U.ttk.Scrollbar(self.body, orient="vertical", command=cv.yview, style="Vertical.TScrollbar")
        cv.configure(yscrollcommand=sb.set)
        cv.pack(side="left", fill="both", expand=True)
        inner = tk.Frame(cv, bg=U.BG)
        win = cv.create_window(0, 0, window=inner, anchor="nw")
        self.cv, self.sb = cv, sb

        def upd(e=None):
            h = inner.winfo_reqheight()
            cv.configure(scrollregion=(0, 0, cv.winfo_width(), h))
            precisa = h > cv.winfo_height() + 2
            if precisa and not sb.winfo_ismapped():
                sb.pack(side="right", fill="y", before=cv)
            elif not precisa and sb.winfo_ismapped():
                sb.pack_forget()
                cv.yview_moveto(0)
        inner.bind("<Configure>", upd)
        cv.bind("<Configure>", lambda e: (cv.itemconfigure(win, width=e.width), upd()))

        cols = tk.Frame(inner, bg=U.BG)
        cols.pack(fill="both", expand=True, padx=18, pady=(0, 16))
        esq = tk.Frame(cols, bg=U.BG, width=330)
        esq.pack(side="left", fill="y", padx=(0, 12))
        dir_ = tk.Frame(cols, bg=U.BG)
        dir_.pack(side="left", fill="both", expand=True)

        # -- meu status
        pc, b = U.panel(esq, "MEU STATUS", "o que seus amigos veem")
        pc.pack(fill="x", pady=(0, 12))
        self.meu_lbl = tk.Label(b, text="", bg=U.CARD, fg=U.TXT, font=(U.FONT, 10, "bold"), anchor="w")
        self.meu_lbl.pack(fill="x", pady=(8, 6))
        grade = tk.Frame(b, bg=U.CARD)
        grade.pack(fill="x")
        self.modo_btns = {}
        for i, m in enumerate(MODOS):
            bt = U.PillButton(grade, MODO_TXT[m], lambda m=m: self.set_modo(m), font=(U.FONT, 8, "bold"), padx=8,
                              pady=4, radius=8, width=80)
            bt.grid(row=i // 3, column=i % 3, padx=(0, 5), pady=(0, 5), sticky="w")
            self.modo_btns[m] = bt
        tk.Label(b, text="Automático: online quando você está no PC, ausente depois de 5 min parado.",
                 bg=U.CARD, fg="#6a6a73", font=(U.FONT, 8), wraplength=250, justify="left").pack(anchor="w",
                                                                                                pady=(2, 0))
        ctl = U.setting_row(b, "Mostrar o que estou fazendo", "ex.: \"Pintando no Substance\"", wrap=190)
        U.Toggle(ctl, self.app.cfg.get("mostrar_atividade", True),
                 lambda v: self._cfg("mostrar_atividade", v)).pack()
        ctl = U.setting_row(b, "Compartilhar a tela ao vivo", "só amigos · só a janela do app 3D", wrap=190)
        self.tg_tela = U.Toggle(ctl, self.app.cfg.get("compartilhar_tela", False), self._set_tela)
        self.tg_tela.pack()
        ctl = U.setting_row(b, "Avisar quando amigo entrar", "pop-up no canto da tela", wrap=190)
        U.Toggle(ctl, self.app.cfg.get("avisar_amigo_online", True),
                 lambda v: self._cfg("avisar_amigo_online", v)).pack()
        tk.Label(b, text="Quando um amigo abre a sua tela, ele vê ao vivo a janela do Blender/Substance/ZBrush "
                         "(só enquanto ela está na frente). Ninguém vendo = nada sai do seu PC. "
                         "Navegador, WhatsApp e o resto nunca são enviados.",
                 bg=U.CARD, fg="#6a6a73", font=(U.FONT, 8), wraplength=250, justify="left").pack(anchor="w",
                                                                                                pady=(8, 0))

        # -- adicionar
        pc, b = U.panel(esq, "ADICIONAR AMIGO")
        pc.pack(fill="x", pady=(0, 12))
        r = tk.Frame(b, bg=U.CARD)
        r.pack(fill="x", pady=(10, 0))
        self.e_add = U.entry(r, "", 18)
        self.e_add.pack(side="left", fill="x", expand=True, ipady=4)
        self.e_add.bind("<Return>", lambda e: self.adicionar())
        U.PillButton(r, "Adicionar", self.adicionar, font=(U.FONT, 9, "bold"), padx=10, pady=4, radius=9,
                     outer=U.CARD).pack(side="left", padx=(8, 0))
        self.add_msg = tk.Label(b, text="Digite o nome de usuário (o @ do ranking).", bg=U.CARD, fg=U.MUTED,
                                font=(U.FONT, 8), anchor="w", wraplength=250, justify="left")
        self.add_msg.pack(fill="x", pady=(6, 0))
        self.serv_lbl = tk.Label(esq, text="", bg=U.BG, fg="#5a5a63", font=(U.FONT, 8), anchor="w",
                                 wraplength=290, justify="left")
        self.serv_lbl.pack(fill="x")

        # -- lista
        self.lista = tk.Frame(dir_, bg=U.BG)
        self.lista.pack(fill="both", expand=True)
        self.pintar_meu()
        self.montar_lista()

    def rodinha(self, e):
        try:
            if self.sb.winfo_ismapped():
                self.cv.yview_scroll(int(-e.delta / 120) * 3, "units")
        except tk.TclError:
            pass

    # ---- meu status
    def _cfg(self, k, v):
        self.app.cfg[k] = v
        self.app.save_cfg()
        self.pres.agora()
        self.pintar_meu()

    def _set_tela(self, v):
        self._cfg("compartilhar_tela", v)
        if not v and self.app.conta.logado:
            api = self.api()
            self.asy.run(api.apagar_tela)

    def set_modo(self, m):
        self._cfg("presenca_modo", m)
        if hasattr(self.app, "pintar_presenca"):
            self.app.pintar_presenca()

    def pintar_meu(self):
        U = self.ui
        modo = self.app.cfg.get("presenca_modo", "auto")
        st = self.pres.status_atual()
        txt = f"●  {STATUS_TXT.get(st, st)}" + ("  (automático)" if modo == "auto" else "")
        self.meu_lbl.configure(text=txt, fg=STATUS_COR.get(st, U.TXT))
        for m, b in self.modo_btns.items():
            if m == modo:
                b.outline = None
                b.set_colors(U.RED, U.RED_HOVER, "white")
            else:
                b.outline = U.LINE
                b.set_colors(U.CARD, U.CARD2, U.MUTED)
        serv = self.app.conta.servidor
        if rc.servidor_local(serv):
            self.serv_lbl.configure(text="Você está no servidor deste PC: só aparece quem usa o mesmo servidor. "
                                         "Com o ranking online (DEPLOY.md) todo mundo se encontra.")
        else:
            self.serv_lbl.configure(text="servidor · " + serv)

    # ---- acoes
    def adicionar(self):
        U = self.ui
        nome = self.e_add.get().strip().lstrip("@")
        if not nome:
            self.add_msg.configure(text="Digite o nome de usuário da pessoa.", fg=U.ACCENT_TXT)
            return
        if not self.app.conta.logado:
            self.add_msg.configure(text="Entre na sua conta primeiro.", fg=U.ACCENT_TXT)
            return
        self.add_msg.configure(text="enviando…", fg=U.MUTED)
        api = self.api()

        def ok(d):
            self.add_msg.configure(text=d.get("msg") or "Pronto!", fg=U.GREEN)
            self.e_add.delete(0, "end")
            self.pres.agora()
        self.asy.run(lambda: api.adicionar_amigo(nome), ok,
                     lambda e: self.add_msg.configure(text=msg_erro(e), fg=U.ACCENT_TXT))

    def _acao(self, fn, msg_ok=""):
        def ok(_):
            if msg_ok:
                self.add_msg.configure(text=msg_ok, fg=self.ui.GREEN)
            self.pres.agora()
        self.asy.run(fn, ok, lambda e: self.add_msg.configure(text=msg_erro(e), fg=self.ui.ACCENT_TXT))

    def aceitar(self, u):
        api = self.api()
        self._acao(lambda: api.aceitar_amigo(u), f"Agora você e {u} são amigos!")

    def remover(self, x, pergunta=None):
        if pergunta and not messagebox.askyesno("Amigos", pergunta, parent=self.app.root):
            return
        api = self.api()
        self._acao(lambda: api.remover_amigo(x["usuario"]))

    def ver_perfil(self, u):
        self.app.open_ranking()
        rp = getattr(self.app, "rank_panel", None)
        if rp is not None:
            rp.tela_usuario(u)

    # ---- lista
    def _atualizou(self):
        try:
            if not self.body.winfo_exists():
                return
        except tk.TclError:
            return
        self.pintar_meu()
        if self.app.tab == "amigos":
            self.montar_lista()

    def montar_lista(self):
        U = self.ui
        d = self.pres.dados
        assin = json.dumps([d, self.pres.erro, self.pres.carregado, self.app.conta.logado], sort_keys=True,
                           default=str)
        if assin == self._assinatura:
            return
        self._assinatura = assin
        for ch in self.lista.winfo_children():
            ch.destroy()
        if not self.app.conta.logado:
            self._aviso("Entre na sua conta do RADEON para ver e adicionar amigos.")
            return
        if self.pres.erro and not self.pres.carregado:
            self._aviso(self.pres.erro)
            return
        if not self.pres.carregado:
            self._aviso("carregando amigos…")
            return
        if d["recebidos"]:
            self._titulo(f"PEDIDOS DE AMIZADE · {len(d['recebidos'])}")
            for x in d["recebidos"]:
                self._linha_pedido(x, recebido=True)
        amigos = d["amigos"]
        on = sum(1 for x in amigos if x["status"] != "offline")
        self._titulo(f"AMIGOS · {on} online de {len(amigos)}")
        if not amigos:
            self._aviso("Você ainda não tem amigos no RADEON. Adicione pelo nome de usuário ao lado. 👈")
        for x in amigos:
            self._linha_amigo(x)
        if d["enviados"]:
            self._titulo("ESPERANDO ACEITAR")
            for x in d["enviados"]:
                self._linha_pedido(x, recebido=False)
        if self.pres.erro:
            tk.Label(self.lista, text="⚠ " + self.pres.erro, bg=U.BG, fg=U.ORANGE, font=(U.FONT, 8), anchor="w",
                     wraplength=480, justify="left").pack(fill="x", pady=(8, 0))

    def _aviso(self, txt):
        U = self.ui
        c = U.RoundCard(self.lista, padx=20, pady=22, radius=16)
        c.pack(fill="x")
        tk.Label(c.body, text=txt, bg=U.CARD, fg=U.MUTED, font=(U.FONT, 10), wraplength=440,
                 justify="left").pack(anchor="w")

    def _titulo(self, txt):
        U = self.ui
        tk.Label(self.lista, text="▸ " + txt, bg=U.BG, fg=U.ACCENT_TXT, font=(U.MONO, 8, "bold"),
                 anchor="w").pack(fill="x", pady=(4, 6))

    def _avatar(self, master, x, size, bg, status=None):
        cv = tk.Canvas(master, width=size, height=size, bg=bg, highlightthickness=0)
        rp = getattr(self.app, "rank_panel", None)
        if rp is None:
            # o painel do ranking guarda o cache das fotos; cria escondido se ainda nao existe
            from rank_ui import RankPanel
            rp = RankPanel.__new__(RankPanel)
            rp.app, rp.ui, rp.conta, rp.root = self.app, self.ui, self.app.conta, self.app.root
            rp.asy, rp.fotos, rp.baixando = self.asy, {}, {}
            self.app._fotos_amigos = rp
            rp = self.app._fotos_amigos
        rp.avatar(cv, x.get("avatar"), x.get("nome") or x["usuario"], x.get("cor"), size, bg)
        if status:
            r = size * 0.15
            cx, cy = size - r - 1, size - r - 1
            cv.create_oval(cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2, fill=bg, outline="")
            cv.create_oval(cx - r, cy - r, cx + r, cy + r, fill=STATUS_COR.get(status, "#5a5a63"), outline="")
        return cv

    def _linha_amigo(self, x):
        U = self.ui
        st = x["status"]
        c = U.RoundCard(self.lista, padx=14, pady=10, radius=14)
        c.pack(fill="x", pady=(0, 8))
        b = c.body
        self._avatar(b, x, 46, U.CARD, st).pack(side="left", padx=(0, 12))
        info = tk.Frame(b, bg=U.CARD)
        info.pack(side="left", fill="x", expand=True)
        l1 = tk.Frame(info, bg=U.CARD)
        l1.pack(fill="x")
        tk.Label(l1, text=x["nome"], bg=U.CARD, fg=U.TXT if st != "offline" else U.MUTED,
                 font=(U.TITLE_FONT, 11)).pack(side="left")
        tk.Label(l1, text="@" + x["usuario"], bg=U.CARD, fg="#5a5a63", font=(U.FONT, 9)).pack(side="left",
                                                                                            padx=(6, 0))
        ativ = descrever_atividade(x.get("atividade"), st)
        linha2 = STATUS_TXT.get(st, st) + ("  ·  " + ativ if ativ else "")
        if st == "offline":
            linha2 = "Offline  ·  " + ha_quanto(x.get("visto_ha_seg"))
        cor2 = U.ACCENT_TXT if (x.get("atividade") or {}).get("estado") == "distraido" else (
            STATUS_COR.get(st) if st != "offline" else "#5a5a63")
        tk.Label(info, text=linha2, bg=U.CARD, fg=cor2, font=(U.FONT, 9), anchor="w").pack(fill="x")
        bts = tk.Frame(b, bg=U.CARD)
        bts.pack(side="right")
        if x.get("tela"):        # ja esta compartilhando: botao em destaque
            U.PillButton(bts, "👁 Ver tela", lambda: self.ver_tela(x), font=(U.FONT, 8, "bold"), padx=10, pady=4,
                         radius=9, outer=U.CARD).pack(side="left", padx=(0, 6))
        else:                    # sempre da pra abrir: a janela espera o amigo comecar a mandar
            self._ghost(bts, "👁 Ver tela", lambda: self.ver_tela(x)).pack(side="left", padx=(0, 6))
        self._ghost(bts, "Perfil", lambda: self.ver_perfil(x["usuario"])).pack(side="left", padx=(0, 6))
        self._ghost(bts, "✕", lambda: self.remover(x, f"Desfazer a amizade com {x['nome']}?")).pack(side="left")

    def _linha_pedido(self, x, recebido):
        U = self.ui
        c = U.RoundCard(self.lista, padx=14, pady=10, radius=14)
        c.pack(fill="x", pady=(0, 8))
        b = c.body
        self._avatar(b, x, 38, U.CARD).pack(side="left", padx=(0, 12))
        info = tk.Frame(b, bg=U.CARD)
        info.pack(side="left", fill="x", expand=True)
        tk.Label(info, text=x["nome"], bg=U.CARD, fg=U.TXT, font=(U.TITLE_FONT, 10), anchor="w").pack(fill="x")
        tk.Label(info, text="@" + x["usuario"] + ("  ·  quer ser seu amigo" if recebido else "  ·  aguardando"),
                 bg=U.CARD, fg=U.MUTED, font=(U.FONT, 8), anchor="w").pack(fill="x")
        bts = tk.Frame(b, bg=U.CARD)
        bts.pack(side="right")
        if recebido:
            U.PillButton(bts, "Aceitar", lambda: self.aceitar(x["usuario"]), font=(U.FONT, 8, "bold"), padx=10,
                         pady=4, radius=9, outer=U.CARD).pack(side="left", padx=(0, 6))
            self._ghost(bts, "Recusar", lambda: self.remover(x)).pack(side="left")
        else:
            self._ghost(bts, "Cancelar", lambda: self.remover(x)).pack(side="left")

    def _ghost(self, master, txt, cmd):
        U = self.ui
        return U.PillButton(master, txt, cmd, bg=U.CARD, hover=U.CARD2, fg=U.TXT, outline=U.LINE,
                            font=(U.FONT, 8, "bold"), padx=10, pady=4, radius=9, outer=U.CARD)

    # ---- ver a tela de um amigo
    def ver_tela(self, x):
        u = x["usuario"]
        j = self.janelas_tela.get(u)
        if j is not None and j.winfo_exists():
            j.lift()
            return
        JanelaTela(self, x)


def foto_para_tk(dados, w, h, master):
    """PhotoImage que cabe em w x h. Com Pillow: qualquer formato; sem Pillow: PNG/GIF (o tkinter abre sozinho)."""
    if tem_pillow():
        try:
            from PIL import Image, ImageTk
            img = Image.open(io.BytesIO(dados))
            img.thumbnail((w, h))
            return ImageTk.PhotoImage(img, master=master)
        except Exception:
            pass
    if dados[:8] != b"\x89PNG\r\n\x1a\n" and dados[:4] != b"GIF8":
        return None
    import base64
    try:
        img = tk.PhotoImage(master=master, data=base64.b64encode(dados).decode("ascii"))
    except tk.TclError:
        return None
    f = max(1, -(-img.width() // w), -(-img.height() // h))
    return img.subsample(f, f) if f > 1 else img


class JanelaTela(tk.Toplevel):
    """Tela AO VIVO do amigo: uma thread pede o proximo quadro (o servidor responde assim que ele chega)."""

    def __init__(self, panel, x):
        U = panel.ui
        super().__init__(panel.app.root, bg=U.BG)
        self.panel, self.x, self.U = panel, x, U
        panel.janelas_tela[x["usuario"]] = self
        self.title(f"Tela de {x['nome']} · RADEON")
        self.geometry("960x600")
        try:
            U.winapi.dark_titlebar(self)
        except Exception:
            pass
        topo = tk.Frame(self, bg=U.BG)
        topo.pack(fill="x", padx=12, pady=(8, 4))
        self.vivo = tk.Label(topo, text="● conectando", bg=U.BG, fg=U.MUTED, font=(U.FONT, 9, "bold"))
        self.vivo.pack(side="left")
        self.topo = tk.Label(topo, text="", bg=U.BG, fg=U.TXT, font=(U.FONT, 9), anchor="w", justify="left",
                             wraplength=780)
        self.topo.pack(side="left", padx=(10, 0), fill="x", expand=True)
        self.img_lbl = tk.Label(self, bg="#000000")
        self.img_lbl.pack(fill="both", expand=True, padx=12, pady=(0, 12))
        self._foto = None
        self._tam = (928, 540)
        self._fila = queue.Queue(maxsize=2)
        self._aberta = True
        self._quadros = []           # horarios dos ultimos quadros (para mostrar o fps)
        self._job = None
        self.img_lbl.bind("<Configure>", self._mudou, add="+")
        self.protocol("WM_DELETE_WINDOW", self.fechar)
        threading.Thread(target=self._receber, args=(panel.api(), x["usuario"]), daemon=True,
                         name="ver-tela").start()
        self._mostrar()

    def _mudou(self, _e=None):
        self._tam = (max(self.img_lbl.winfo_width(), 320), max(self.img_lbl.winfo_height(), 200))

    def fechar(self):
        self._aberta = False
        if self._job:
            self.after_cancel(self._job)
        self.destroy()

    def _receber(self, api, u):
        """Thread: busca quadros e ja deixa a imagem no tamanho da janela (o pesado fica fora da interface)."""
        seq, falhas = 0, 0
        while self._aberta:
            try:
                r = api.quadro_amigo(u, seq, espera=12)
                falhas = 0
            except rc.ErroApi as e:
                if e.status == 404:          # ainda nao esta compartilhando: continua esperando
                    self._por(("parado", None))
                    time.sleep(3)
                    continue
                self._por(("erro", msg_erro(e)))
                falhas += 1
                time.sleep(min(10, 2 * falhas) if e.status == 0 else 15)
                continue
            if r is None:
                self._por(("espera", None))
                continue
            seq, dados = r
            self._por(("quadro", self._preparar(dados)))

    def _preparar(self, dados):
        if not tem_pillow():
            return dados                         # a interface abre o PNG sozinha
        try:
            from PIL import Image
            img = Image.open(io.BytesIO(dados))
            img.draft("RGB", self._tam)          # JPEG: ja decodifica menor (bem mais rapido)
            img = img.convert("RGB")
            w, h = self._tam
            f = min(w / img.width, h / img.height)
            if abs(f - 1) > 0.02:
                img = img.resize((max(1, int(img.width * f)), max(1, int(img.height * f))), Image.BILINEAR)
            return img
        except Exception:
            return dados

    def _por(self, item):
        try:
            self._fila.put_nowait(item)
        except queue.Full:                       # interface atrasada: joga fora o mais velho
            try:
                self._fila.get_nowait()
                self._fila.put_nowait(item)
            except (queue.Empty, queue.Full):
                pass

    def _mostrar(self):
        if not self._aberta:
            return
        try:
            while True:
                tipo, v = self._fila.get_nowait()
                if tipo == "quadro":
                    self._pintar(v)
                elif tipo == "erro":
                    self.vivo.configure(text="● sem sinal", fg=self.U.MUTED)
                    self.topo.configure(text=v, fg=self.U.ACCENT_TXT)
                elif tipo == "parado":
                    self._quadros = []
                    self.vivo.configure(text="● esperando", fg=self.U.MUTED)
                    self.topo.configure(text=f"{self.x['nome']} ainda não está mostrando a tela. Ela aparece aqui "
                                             "sozinha assim que ele estiver no Blender/Substance/ZBrush com "
                                             "\"Compartilhar a tela ao vivo\" ligado.", fg=self.U.MUTED)
                elif tipo == "espera" and not self._quadros:
                    self.vivo.configure(text="● esperando", fg=self.U.MUTED)
                    self.topo.configure(text="A tela aparece assim que o app do seu amigo mandar o primeiro quadro.",
                                        fg=self.U.MUTED)
        except queue.Empty:
            pass
        except tk.TclError:
            return
        self._job = self.after(30, self._mostrar)

    def _pintar(self, v):
        if isinstance(v, (bytes, bytearray)):
            foto = foto_para_tk(bytes(v), *self._tam, self)
        else:
            from PIL import ImageTk
            foto = ImageTk.PhotoImage(v, master=self)
        if foto is None:
            self.topo.configure(text="Não consegui abrir a imagem.", fg=self.U.ACCENT_TXT)
            return
        self._foto = foto
        self.img_lbl.configure(image=foto)
        agora = time.monotonic()
        self._quadros = [t for t in self._quadros if agora - t < 3] + [agora]
        n = len(self._quadros)
        fps = (n - 1) / max(0.5, agora - self._quadros[0]) if n > 1 else 0
        amigo = next((a for a in self.panel.pres.dados["amigos"] if a["usuario"] == self.x["usuario"]), self.x)
        ativ = descrever_atividade(amigo.get("atividade"), amigo.get("status", "online"))
        self.vivo.configure(text="● AO VIVO", fg=self.U.RED)
        self.topo.configure(text=f"{amigo['nome']}  ·  {ativ or 'compartilhando'}"
                                 + (f"  ·  {fps:.0f} fps" if fps >= 1 else ""), fg=self.U.TXT)
