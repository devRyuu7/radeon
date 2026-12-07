"""Visual do perfil no RADEON.

- GIF animado de verdade (foto de perfil e capa): todos os quadros, com o tempo certo de cada um.
  Com Pillow os quadros saem ja montados (GIF otimizado nao "quebra"); sem Pillow o tkinter abre os quadros
  e a gente monta um em cima do outro.
- Cartao do perfil com a CAPA no fundo (o "quadrado" do topo do perfil) e as cores da pessoa (cor do perfil).
- Transicao ao abrir um perfil: um degrade desce de cima para baixo trocando a cor do tema pela cor da pessoa.
"""

import base64
import io
import math
import tkinter as tk

MAX_QUADROS = 120          # GIF muito longo: pula quadros (mantem o tempo total)
TRANSICAO_MS = 1100


def tem_pillow():
    try:
        import PIL.Image  # noqa: F401
        import PIL.ImageTk  # noqa: F401
        return True
    except Exception:
        return False


def mix(c1, c2, a):
    a = max(0.0, min(1.0, a))
    p = [int(c1[i:i + 2], 16) for i in (1, 3, 5)]
    q = [int(c2[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{int(round(x + (y - x) * a)):02x}" for x, y in zip(p, q))


def cor_valida(c, padrao):
    c = (c or "").strip().lower()
    return c if len(c) == 7 and c[0] == "#" and all(ch in "0123456789abcdef" for ch in c[1:]) else padrao


def atrasos_gif(dados):
    """Tempo (ms) de cada quadro do GIF, lido dos blocos 'Graphic Control Extension'."""
    out, i = [], 0
    while True:
        i = dados.find(b"\x21\xf9\x04", i)
        if i < 0:
            return out
        d = int.from_bytes(dados[i + 4:i + 6], "little") * 10
        out.append(d if d >= 20 else 100)          # 0/10 ms: navegadores usam 100 ms
        i += 8


# ------------------------------------------------------------------ quadros com Pillow (pode rodar numa thread)
def quadros_pil(dados, w, h, modo="cobrir", circulo=False, raio=0, sombra=False, max_quadros=MAX_QUADROS):
    """-> [(PIL.Image RGBA, ms)]. modo: 'cobrir' (corta o excesso) ou 'caber'."""
    from PIL import Image, ImageChops, ImageDraw, ImageOps
    im = Image.open(io.BytesIO(dados))
    n = max(1, getattr(im, "n_frames", 1))
    passo = max(1, math.ceil(n / max_quadros))
    mascara = None
    if circulo or raio:
        m = Image.new("L", (w * 3, h * 3), 0)
        d = ImageDraw.Draw(m)
        if circulo:
            d.ellipse((0, 0, w * 3 - 1, h * 3 - 1), fill=255)
        else:
            d.rounded_rectangle((0, 0, w * 3 - 1, h * 3 - 1), radius=raio * 3, fill=255)
        mascara = m.resize((w, h), Image.LANCZOS)
    camada = None
    if sombra:                       # escurece para o texto ler bem em cima da capa
        g = Image.linear_gradient("L").rotate(90, expand=True).resize((w, h))   # 255 na esquerda -> 0 na direita
        alfa = g.point(lambda v: int(45 + v * 0.40))          # ~55% escuro atras do texto, ~18% na direita
        baixo = Image.linear_gradient("L").resize((w, h)).point(lambda v: int(v * 0.18))
        camada = Image.new("RGBA", (w, h), (8, 8, 10, 0))
        camada.putalpha(ImageChops.add(alfa, baixo))
    out = []
    for i in range(0, n, passo):
        try:
            im.seek(i)
        except EOFError:
            break
        fr = im.convert("RGBA")
        ms = int(im.info.get("duration") or 100) * passo if n > 1 else 0
        if modo == "cobrir":
            fr = ImageOps.fit(fr, (w, h), Image.LANCZOS)
        else:
            fr.thumbnail((w, h), Image.LANCZOS)
        if camada is not None:
            fr = Image.alpha_composite(fr, camada)
        if mascara is not None and fr.size == (w, h):
            fr.putalpha(ImageChops.multiply(fr.getchannel("A"), mascara))
        out.append((fr, max(20, ms) if n > 1 else 0))
    return out


def para_tk(quadros, master):
    from PIL import ImageTk
    return [(ImageTk.PhotoImage(fr, master=master), ms) for fr, ms in quadros]


# ------------------------------------------------------------------ quadros so com tkinter (thread principal)
def _escalar_tk(img, w, h, cobrir):
    iw, ih = img.width(), img.height()
    if cobrir:
        f = max(1, min(iw // max(1, w), ih // max(1, h)))
    else:
        f = max(1, math.ceil(max(iw / max(1, w), ih / max(1, h))))
    if f > 1:
        img = img.subsample(f, f)
    elif img.width() * 2 <= w and img.height() * 2 <= h:
        z = max(1, min(w // img.width(), h // img.height()))
        img = img.zoom(z, z)
    if cobrir and (img.width() > w or img.height() > h):
        cw, ch = min(w, img.width()), min(h, img.height())
        x0, y0 = (img.width() - cw) // 2, (img.height() - ch) // 2
        novo = tk.PhotoImage(width=cw, height=ch)
        novo.tk.call(novo, "copy", img, "-from", x0, y0, x0 + cw, y0 + ch)
        img = novo
    return img


def quadros_tk(dados, master, w, h, cobrir=False, max_quadros=MAX_QUADROS):
    """-> [(PhotoImage, ms)] usando so o tkinter (PNG ou GIF)."""
    b64 = base64.b64encode(dados).decode("ascii")
    eh_gif = dados[:3] == b"GIF"
    atrasos = atrasos_gif(dados) if eh_gif else []
    brutos = []
    for i in range(max_quadros if len(atrasos) > 1 else 1):
        try:
            if len(atrasos) > 1:
                fr = tk.PhotoImage(master=master, data=b64, format=f"gif -index {i}")
            else:
                fr = tk.PhotoImage(master=master, data=b64)
        except tk.TclError:
            break
        if brutos:                   # monta em cima do quadro anterior (GIF otimizado so guarda o que mudou)
            ant = brutos[-1]
            novo = tk.PhotoImage(master=master, width=ant.width(), height=ant.height())
            novo.tk.call(novo, "copy", ant)
            novo.tk.call(novo, "copy", fr)
            fr = novo
        brutos.append(fr)
    out = []
    for i, fr in enumerate(brutos):
        ms = atrasos[i] if i < len(atrasos) and len(brutos) > 1 else 0
        out.append((_escalar_tk(fr, w, h, cobrir), ms))
    return out


# ------------------------------------------------------------------ animacao num item do canvas
class Animador:
    """Troca os quadros de um item de imagem do canvas no tempo certo. Para sozinho quando o canvas some."""

    def __init__(self, cv, item, quadros):
        self.cv, self.item, self.q, self.i, self.job = cv, item, quadros, 0, None
        self.vivo = True
        cv.bind("<Destroy>", lambda e: self.parar() if e.widget is cv else None, add="+")
        if len(quadros) > 1:
            self.job = cv.after(max(20, quadros[0][1]), self._passo)

    def _passo(self):
        self.job = None
        if not self.vivo:
            return
        try:
            self.i = (self.i + 1) % len(self.q)
            self.cv.itemconfigure(self.item, image=self.q[self.i][0])
            self.job = self.cv.after(max(20, self.q[self.i][1]), self._passo)
        except tk.TclError:
            self.vivo = False

    def parar(self):
        self.vivo = False
        if self.job:
            try:
                self.cv.after_cancel(self.job)
            except tk.TclError:
                pass
            self.job = None


def animar_no_canvas(cv, item, quadros, chave="_anim"):
    """Mostra quadros[0] no item e anima o resto. chave: um animador por papel (avatar, capa...)."""
    antigo = getattr(cv, chave, None)
    if antigo:
        antigo.parar()
    cv.itemconfigure(item, image=quadros[0][0])
    setattr(cv, chave, Animador(cv, item, quadros))
    setattr(cv, chave + "_refs", quadros)          # o tkinter apaga imagens sem referencia


# ------------------------------------------------------------------ cartao do topo do perfil
class CartaoPerfil(tk.Canvas):
    """Cartao do topo do perfil desenhado num canvas so: capa no fundo, foto redonda, nome, @, bio e chips.

    cor: cor do perfil da pessoa (ou do tema). cor_de: cor de onde a transicao comeca (tema atual).
    """

    ALT = 176
    LADO = 112

    def __init__(self, master, ui, p, cor, cor_de=None, chips=(), titulo_extra=None, animar=True):
        super().__init__(master, height=self.ALT, bg=ui.BG, highlightthickness=0, bd=0)
        self.ui, self.p, self.cor = ui, p, cor
        self.cor_de = cor_de or cor
        self.chips = list(chips)               # [(texto, fg, bg)]
        self.titulo_extra = titulo_extra       # (texto, fg, bg) ao lado do nome (ex.: VOCE)
        self.capa_quadros = None               # [(PhotoImage, ms)] ja no tamanho do cartao
        self.capa_tam = None
        self.avatar_quadros = None
        self.pillow = tem_pillow()
        self._t0 = None
        self._prog = 0.0 if animar else 1.0
        self._job = None
        self._larg = 0
        self.ao_mudar_largura = None           # callback(w) para refazer a capa
        self.bind("<Configure>", self._conf)
        self.bind("<Destroy>", lambda e: self._parar() if e.widget is self else None, add="+")

    # ---- cores do fundo (degrade da cor da pessoa no topo -> cartao embaixo)
    def _fundo(self, cor, f):
        U = self.ui
        return mix(mix(cor, U.CARD, 0.72), U.CARD, min(1.0, f * 1.15))

    def _conf(self, e):
        if abs(e.width - self._larg) < 2:
            return
        self._larg = e.width
        self.desenhar()
        if self.ao_mudar_largura:
            self.ao_mudar_largura(e.width)

    def tamanho_capa(self):
        return max(100, self._larg - 2), self.ALT - 2

    # ---- entradas assincronas
    def por_capa(self, quadros):
        self.capa_quadros = quadros
        self.capa_tam = self.tamanho_capa()
        self.desenhar()

    def por_avatar(self, quadros):
        self.avatar_quadros = quadros
        self.desenhar()

    # ---- desenho
    def desenhar(self):
        U = self.ui
        w, h = self._larg or self.winfo_width(), self.ALT
        if w < 50:
            return
        self.delete("all")
        r = 18
        tem_capa = bool(self.capa_quadros)
        # base: forma arredondada (some atras da capa / das faixas)
        U.rounded_rect(self, 1, 1, w - 2, h - 2, r, fill=U.CARD, outline="", tags="base")
        if tem_capa:
            it = self.create_image(1, 1, anchor="nw", tags="capa")
            animar_no_canvas(self, it, self.capa_quadros, "_anim_capa")
        # faixas do degrade (fundo sem capa / cortina da transicao com capa)
        self._faixas = []
        passo = 4
        for y in range(1, h - 1, passo):
            yc = min(h - 2, y + passo) - 1
            meio = (y + yc) / 2
            dy = r - meio if meio < r else (meio - (h - 2 - r) if meio > h - 2 - r else 0)
            ins = r - math.sqrt(max(0.0, r * r - dy * dy)) if dy > 0 else 0
            it = self.create_rectangle(1 + ins, y, w - 2 - ins, min(h - 2, y + passo), width=0, tags="faixa")
            self._faixas.append((it, (meio - 1) / max(1, h - 3)))
        # moldura e cantoneiras (HUD) na cor da pessoa
        self._borda = U.rounded_rect(self, 1, 1, w - 2, h - 2, r, fill="", outline=U.BORDER, width=1, tags="moldura")
        k, L = 7, 18
        self._hud = []
        for (x, y, dx, dy2) in ((k, k, 1, 1), (w - k - 1, k, -1, 1), (k, h - k - 1, 1, -1),
                                (w - k - 1, h - k - 1, -1, -1)):
            self._hud.append(self.create_line(x, y + dy2 * L, x, y, x + dx * L, y, width=2, tags="hud"))
        # foto redonda
        cx, cy, R = 22 + self.LADO / 2, h / 2, self.LADO / 2
        self._desenhar_avatar(cx, cy, R)
        # textos
        x0 = 22 + self.LADO + 22
        larg_txt = max(120, w - x0 - 24)
        nome = self.p.get("nome") or self.p.get("usuario") or "?"
        sombra = "#000000"
        y = 30
        fn = (U.TITLE_FONT, 20)
        self._txt(x0, y, nome, U.TXT, fn, sombra)
        if self.titulo_extra:
            fx = x0 + self._larg_txt(nome, fn) + 12
            self._chip(fx, y - 9, *self.titulo_extra, size=7)
        y += 30
        self._txt(x0, y, self.p.get("_linha2", ""), U.MUTED if not tem_capa else "#c9c9d1", (U.FONT, 11), sombra)
        y += 24
        bio = self.p.get("bio") or ""
        if bio:
            it = self._txt(x0, y, bio, U.TXT, (U.FONT, 10), sombra, largura=larg_txt)
            bb = self.bbox(it)
            y = (bb[3] if bb else y + 16) + 8
        else:
            y += 4
        cx_ = x0
        for txt, fg, bg in self.chips:
            cx_ += self._chip(cx_, y, txt, fg, bg) + 6
        self._pintar_cores()
        if self._prog < 1.0 and self._job is None:
            self._t0 = None
            self._job = self.after(16, self._quadro_transicao)

    def _larg_txt(self, txt, font):
        import tkinter.font as tkfont
        return tkfont.Font(font=font).measure(txt)

    def _txt(self, x, y, txt, fg, font, sombra, largura=None):
        kw = {"anchor": "w", "font": font}
        if largura:
            kw.update(width=largura, anchor="nw")
            y -= 8
        if self.capa_quadros:
            self.create_text(x + 1, y + 1, text=txt, fill=sombra, tags="txt", **kw)
        return self.create_text(x, y, text=txt, fill=fg, tags="txt", **kw)

    def _chip(self, x, y, txt, fg, bg, size=8):
        U = self.ui
        import tkinter.font as tkfont
        f = tkfont.Font(font=(U.FONT, size, "bold"))
        tw, th = f.measure(txt), f.metrics("linespace")
        cw, ch = tw + 18, th + 6
        U.rounded_rect(self, x, y, x + cw, y + ch, 7, fill=bg, outline="", tags="chip")
        self.create_text(x + cw / 2, y + ch / 2, text=txt, fill=fg, font=(U.FONT, size, "bold"), tags="chip")
        return cw

    def _desenhar_avatar(self, cx, cy, R):
        U = self.ui
        nome = (self.p.get("nome") or "?").strip() or "?"
        if self.avatar_quadros and self.pillow:
            self.create_oval(cx - R - 3, cy - R - 3, cx + R + 3, cy + R + 3, fill=U.CARD, outline="", tags="anel")
            it = self.create_image(cx, cy, tags="avatar")
            animar_no_canvas(self, it, self.avatar_quadros, "_anim_avatar")
        elif self.avatar_quadros:
            # sem Pillow: a foto e quadrada; um disco escuro em volta esconde os cantos
            Rp = R * 1.08
            ra = Rp / 1.45
            self.create_oval(cx - Rp, cy - Rp, cx + Rp, cy + Rp, fill=U.CARD2, outline="", tags="anel")
            it = self.create_image(cx, cy, tags="avatar")
            animar_no_canvas(self, it, self.avatar_quadros, "_anim_avatar")
            k = Rp - ra
            self.create_oval(cx - ra - k / 2, cy - ra - k / 2, cx + ra + k / 2, cy + ra + k / 2, outline=U.CARD2,
                             width=k + 2, tags="anel")
            R = ra
        else:
            col = U.AVATAR_COLORS[sum(map(ord, nome)) % len(U.AVATAR_COLORS)]
            self.create_oval(cx - R, cy - R, cx + R, cy + R, fill=col, outline="", tags="anel")
            self.create_text(cx, cy, text=nome[0].upper(), fill="white", font=(U.TITLE_FONT, int(R * 0.72)),
                             tags="anel")
        self.create_oval(cx - R - 1, cy - R - 1, cx + R + 1, cy + R + 1, outline=self.cor, width=2, tags="aro")

    # ---- transicao: o degrade desce de cima para baixo trocando cor_de -> cor
    def _pintar_cores(self):
        p = self._prog
        borda = 0.38                                    # altura da "onda" do degrade
        frente = p * (1 + borda)
        for it, f in self._faixas:
            t = max(0.0, min(1.0, (frente - f) / borda))
            velho, novo = self._fundo(self.cor_de, f), self._fundo(self.cor, f)
            c = mix(velho, novo, t)
            brilho = (1 - abs(2 * t - 1)) * 0.55          # faixa clara na frente da onda
            if brilho > 0:
                c = mix(c, self.cor, brilho * 0.6)
            if self.capa_quadros and t >= 1.0:
                self.itemconfigure(it, state="hidden")
            else:
                self.itemconfigure(it, fill=c, state="normal")
        cor_hud = mix(self.cor_de, self.cor, max(0.0, min(1.0, frente - 0.05)))
        for it in self._hud:
            self.itemconfigure(it, fill=cor_hud)
        self.itemconfigure("aro", outline=cor_hud)
        self.itemconfigure(self._borda, outline=mix(self.ui.BORDER, cor_hud, 0.35))

    def _quadro_transicao(self):
        import time
        self._job = None
        try:
            if not self.winfo_exists():
                return
        except tk.TclError:
            return
        agora = time.perf_counter()
        if self._t0 is None:
            self._t0 = agora - self._prog * TRANSICAO_MS / 1000
        lin = min(1.0, (agora - self._t0) * 1000 / TRANSICAO_MS)
        self._prog = lin * lin * (3 - 2 * lin)           # suave no comeco e no fim
        try:
            self._pintar_cores()
        except tk.TclError:
            return
        if lin < 1.0:
            self._job = self.after(16, self._quadro_transicao)

    def _parar(self):
        if self._job:
            try:
                self.after_cancel(self._job)
            except tk.TclError:
                pass
            self._job = None
