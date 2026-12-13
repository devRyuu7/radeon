"""Desenha a imagem do ranking (PNG) com o mesmo visual da tela Ranking do app (carvao, linhas finas,
cruzinhas, caixa alta, vermelho; podio com estrela, avatar na cor da pessoa, emblema do elo).

Precisa do Pillow (importado so aqui dentro, quando o bot do Discord esta ligado). Fontes: Bahnschrift/Segoe
(Windows) ou DejaVu/Liberation (Linux) se existirem; senao a fonte embutida do Pillow (>= 10.1, escalavel).

    png = renderizar(dados)      # dados: veja montar_dados() em bot.py
"""
import io
import math
import os
import unicodedata

# medidas em "px de layout"; desenha em K (supersample) e entrega em SAIDA (nitido em tela retina)
LARGURA = 1000
K = 2.5
SAIDA = 1.25
M = 36                  # margem lateral
TOPO_LISTA = 172
LINHA_H = 52
LINHA_GAP = 6
VAZIO_H = 120
RODAPE_H = 72

BG = "#0c0c0e"
CARD = "#18181a"
CARD2 = "#202023"
LINHA = "#34343a"
BORDA = "#2a2a2f"
TXT = "#dcdcdc"
MUDO = "#8c8c92"
APAGADO = "#5a5a62"
SUB = "#6e6e75"
CRUZ = "#6e6e75"
ACC = "#ff7a1a"
ACC_CLARO = "#ffa860"
ACC_FUNDO = "#2a170c"          # laranja do Vertex a 12% sobre o fundo
MEDALHA = {1: "#ffcc33", 2: "#c9d1dc", 3: "#d08a4a"}
CORES = ["#ff1f3d", "#ff7a1a", "#c2185b", "#7c4dff", "#00a88f", "#2979ff", "#b8860b"]

ELOS = [("Ferro", "#7d8591", "#c3c9d1"), ("Bronze", "#b0683a", "#f0a874"), ("Prata", "#9fb1c4", "#eef4fb"),
        ("Ouro", "#e2a822", "#ffe38a"), ("Platina", "#21b5a8", "#9ff5e9"), ("Diamante", "#a86bff", "#e3ccff"),
        ("Lendário", "#2fd16a", "#b8ffcf"), ("Mítico", "#ff3b55", "#ffb3bf"), ("RADEON", "#ff6a1a", "#ffe2a8")]
RR_DIV = 100
TOPO_ELO = len(ELOS) - 1
RR_TOPO = TOPO_ELO * 3 * RR_DIV

ABAS = (("competitivo", "Competitivo"), ("foco", "Foco"), ("faturamento", "Faturamento"))
PERIODOS = (("mes", "Este mês"), ("anterior", "Mês passado"), ("total", "Geral"))


# ------------------------------------------------------------------ regras iguais as do app (elos.js / util.js)
def elo_de(rr):
    rr = max(0, int(rr or 0))
    if rr >= RR_TOPO:
        nome, cor, clara = ELOS[TOPO_ELO]
        return {"indice": TOPO_ELO, "nome": nome, "cor": cor, "clara": clara, "div": None}
    i = rr // (3 * RR_DIV)
    nome, cor, clara = ELOS[i]
    return {"indice": i, "nome": nome, "cor": cor, "clara": clara, "div": (rr % (3 * RR_DIV)) // RR_DIV + 1}


def nome_elo(e):
    return f"{e['nome']} {e['div']}" if e["div"] else e["nome"]


def cor_de(txt):
    h = 0
    for ch in str(txt or "?"):
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return CORES[h % len(CORES)]


def _milhar(n):
    return f"{int(n):,}".replace(",", ".")


def fmt_hm(seg):
    seg = max(0, int(seg or 0))
    return f"{seg // 3600}h{(seg % 3600) // 60:02d}"


def fmt_valor(v, moeda="BRL"):
    v = float(v or 0)
    if moeda == "ROBUX":
        return f"{_milhar(round(v))} Robux"
    inteiro, dec = f"{v:.2f}".split(".")
    s = f"{_milhar(int(inteiro))},{dec}"
    return ("US$ " if moeda == "USD" else "R$ ") + s


def fmt_rank(x, aba, moeda="BRL"):
    if aba == "foco":
        return fmt_hm(x.get("valor"))
    if aba == "competitivo":
        return f"{_milhar(x.get('valor') or 0)} RR"
    return fmt_valor(x.get("valor"), moeda)


def ordinal(n):
    return f"{n}º"


def altura(n_linhas):
    """Altura (px de layout) da imagem com n linhas."""
    lista = VAZIO_H if n_linhas <= 0 else n_linhas * LINHA_H + (n_linhas - 1) * LINHA_GAP
    return TOPO_LISTA + lista + RODAPE_H


def tamanho_esperado(n_linhas):
    return round(LARGURA * SAIDA), round(altura(n_linhas) * SAIDA)


# ------------------------------------------------------------------ fontes
_FONTES = {}
_CANDIDATAS = {
    True: [("bahnschrift.ttf", "Bold"), ("segoeuib.ttf", None), ("DejaVuSans-Bold.ttf", None),
           ("LiberationSans-Bold.ttf", None), ("Arial Bold.ttf", None), ("arialbd.ttf", None)],
    False: [("segoeui.ttf", None), ("bahnschrift.ttf", "Regular"), ("DejaVuSans.ttf", None),
            ("LiberationSans-Regular.ttf", None), ("arial.ttf", None)],
}
_PASTAS = [os.path.join(os.environ.get("WINDIR") or "C:\\Windows", "Fonts"), "/usr/share/fonts/truetype/dejavu",
           "/usr/share/fonts/truetype/liberation", "/usr/share/fonts/dejavu", "/usr/share/fonts/TTF",
           "/usr/share/fonts/truetype", "/Library/Fonts", "/System/Library/Fonts/Supplemental"]


def _fonte(tam_px, negrito):
    """(fonte, engrossar): engrossar > 0 quando a fonte nao tem negrito (usa contorno da mesma cor)."""
    from PIL import ImageFont
    chave = (round(tam_px), negrito)
    if chave in _FONTES:
        return _FONTES[chave]
    escolhida = None
    for arquivo, variacao in _CANDIDATAS[negrito]:
        for pasta in _PASTAS:
            caminho = os.path.join(pasta, arquivo)
            if not os.path.isfile(caminho):
                continue
            try:
                f = ImageFont.truetype(caminho, chave[0])
                if variacao:
                    try:
                        f.set_variation_by_name(variacao)
                    except Exception:
                        pass
                escolhida = (f, 0)
                break
            except Exception:
                continue
        if escolhida:
            break
    if not escolhida:
        try:
            escolhida = (ImageFont.load_default(size=chave[0]), max(1, round(chave[0] / 28)) if negrito else 0)
        except TypeError:            # Pillow antigo: fonte bitmap fixa (feia, mas funciona)
            escolhida = (ImageFont.load_default(), 0)
        try:
            escolhida[0].radeon_so_ascii = True      # a fonte embutida nao tem acentos: "Lendário" -> "Lendario"
        except AttributeError:
            pass
    _FONTES[chave] = escolhida
    return escolhida


def _p_fonte(txt, f):
    if not getattr(f, "radeon_so_ascii", False):
        return txt
    out = []
    for c in str(txt).replace("…", "..."):
        if c == "·" or ord(c) < 128:
            out.append(c)
        else:
            out.append(unicodedata.normalize("NFKD", c).encode("ascii", "ignore").decode() or "?")
    return "".join(out)


# ------------------------------------------------------------------ desenho em escala
def _rgb(cor, alfa=255):
    cor = cor.lstrip("#")
    return (int(cor[0:2], 16), int(cor[2:4], 16), int(cor[4:6], 16), alfa)


def _mistura(a, b, t):
    ra, rb = _rgb(a), _rgb(b)
    return "#" + "".join(f"{round(ra[i] + (rb[i] - ra[i]) * t):02x}" for i in range(3))


class Tela:
    def __init__(self, largura, altura_):
        from PIL import Image, ImageDraw
        self.Image = Image
        self.img = Image.new("RGBA", (round(largura * K), round(altura_ * K)), _rgb(BG))
        self.d = ImageDraw.Draw(self.img)

    @staticmethod
    def k(v):
        return round(v * K)

    def ret(self, x0, y0, x1, y1, cor=None, contorno=None, larg=1):
        self.d.rectangle([self.k(x0), self.k(y0), self.k(x1) - 1, self.k(y1) - 1], fill=_rgb(cor) if cor else None,
                         outline=_rgb(contorno) if contorno else None, width=max(1, round(larg * K)) if contorno else 0)

    def tracejado(self, x0, y0, x1, y1, cor, passo=6):
        x = x0
        while x < x1:
            self.ret(x, y0, min(x + passo / 2, x1), y0 + 1, cor)
            self.ret(x, y1 - 1, min(x + passo / 2, x1), y1, cor)
            x += passo
        y = y0
        while y < y1:
            self.ret(x0, y, x0 + 1, min(y + passo / 2, y1), cor)
            self.ret(x1 - 1, y, x1, min(y + passo / 2, y1), cor)
            y += passo

    def cruz(self, x, y, tam=5, cor=CRUZ):
        self.ret(x - tam, y - 0.5, x + tam, y + 0.5, cor)
        self.ret(x - 0.5, y - tam, x + 0.5, y + tam, cor)

    def largura(self, txt, tam, negrito=False, espaco=0.0):
        f, eng = _fonte(tam * K, negrito)
        txt = _p_fonte(txt, f)
        if not espaco:
            return f.getlength(txt) / K + (eng * 2 / K if txt else 0)
        return sum(f.getlength(c) / K + espaco for c in txt) - (espaco if txt else 0)

    def texto(self, x, y, txt, tam, cor=TXT, negrito=False, espaco=0.0, ancora="ls", alfa=255):
        """ancora como no Pillow: l/m/r + s (base) / m (meio). Com espaco>0, desenha letra por letra."""
        f, eng = _fonte(tam * K, negrito)
        txt = _p_fonte(txt, f)
        if ancora[0] != "l":
            w = self.largura(txt, tam, negrito, espaco)
            x -= w if ancora[0] == "r" else w / 2
        kw = {"fill": _rgb(cor, alfa)}
        if eng:
            kw.update(stroke_width=eng, stroke_fill=_rgb(cor, alfa))
        a = "l" + ancora[1]
        if not espaco:
            self.d.text((self.k(x), self.k(y)), txt, font=f, anchor=a, **kw)
            return
        px = x
        for c in txt:
            self.d.text((self.k(px), self.k(y)), c, font=f, anchor=a, **kw)
            px += f.getlength(c) / K + espaco

    def cortar(self, txt, tam, negrito, larg_max):
        if self.largura(txt, tam, negrito) <= larg_max:
            return txt
        while txt and self.largura(txt + "…", tam, negrito) > larg_max:
            txt = txt[:-1]
        return txt + "…"

    def circulo(self, cx, cy, r, cor=None, contorno=None, larg=1, alfa=255):
        self.d.ellipse([self.k(cx - r), self.k(cy - r), self.k(cx + r), self.k(cy + r)],
                       fill=_rgb(cor, alfa) if cor else None,
                       outline=_rgb(contorno, alfa) if contorno else None, width=max(1, round(larg * K)))

    def camada(self):
        return self.Image.new("RGBA", self.img.size, (0, 0, 0, 0))

    def juntar(self, camada):
        self.img.alpha_composite(camada)
        from PIL import ImageDraw
        self.d = ImageDraw.Draw(self.img)

    def colar(self, im, x, y):
        self.img.alpha_composite(im, (self.k(x), self.k(y)))

    def png(self):
        from PIL import Image
        final = self.img.resize((round(self.img.width * SAIDA / K), round(self.img.height * SAIDA / K)),
                                Image.LANCZOS).convert("RGB")
        buf = io.BytesIO()
        final.save(buf, "PNG", optimize=True)
        return buf.getvalue()


ESTRELA = [(12, 2), (15, 8.5), (22, 9.3), (16.8, 14.1), (18.2, 21.1), (12, 17.6), (5.8, 21.1), (7.2, 14.1),
           (2, 9.3), (9, 8.5)]


def _estrela(tela, cx, cy, tam, cor):
    from PIL import ImageDraw, ImageFilter
    pts = [(tela.k(cx + (px - 12) * tam / 24), tela.k(cy + (py - 12) * tam / 24)) for px, py in ESTRELA]
    brilho = tela.camada()
    ImageDraw.Draw(brilho).polygon(pts, fill=_rgb(cor, 150))
    tela.juntar(brilho.filter(ImageFilter.GaussianBlur(4 * K)))
    tela.d.polygon(pts, fill=_rgb(cor))


# ------------------------------------------------------------------ emblemas dos elos (mesmos desenhos do app)
def _bezier(p0, p1, p2, p3, n=10):
    out = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        out.append((u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
                    u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1]))
    return out


def _espelho(pts):
    return [(100 - x, y) for x, y in pts]


_EMB = {}


def emblema(indice, div, tam_px):
    """RGBA tam_px x tam_px do emblema do elo (viewBox 0 -2 100 104 como no app)."""
    from PIL import Image, ImageDraw, ImageFilter
    chave = (indice, div, tam_px)
    if chave in _EMB:
        return _EMB[chave]
    nome, cor, clara = ELOS[indice]
    escuro = _mistura(cor, "#14090a", 0.55)
    brilho = _mistura("#ffffff", clara, 0.4)
    S = 8                                # supersample do emblema
    lado = tam_px * S
    esc = lado / 104

    def P(pts):
        return [(x * esc, (y + 2) * esc) for x, y in pts]

    corpo = Image.new("RGBA", (lado, lado), (0, 0, 0, 0))
    grad = Image.new("RGBA", (1, 256))
    for i in range(256):
        t = i / 255
        c = _mistura(clara, cor, min(1, t / 0.55)) if t < 0.55 else cor
        grad.putpixel((0, i), _rgb(c, 255 if t < 0.55 else round(255 - 64 * (t - 0.55) / 0.45)))
    grad = grad.resize((lado, lado))
    d = ImageDraw.Draw(corpo)

    def cheio(pts, contorno=3.0):
        m = Image.new("L", (lado, lado), 0)
        ImageDraw.Draw(m).polygon(P(pts), fill=255)
        corpo.paste(grad, (0, 0), m)
        if contorno:
            q = P(pts)
            d.line(q + [q[0]], fill=_rgb(escuro), width=max(1, round(contorno * esc)), joint="curve")

    def linha(pts, larg=2.0, c=None, fechar=False):
        q = P(pts)
        d.line(q + ([q[0]] if fechar else []), fill=_rgb(c or brilho), width=max(1, round(larg * esc)), joint="curve")

    def bola(cx, cy, r, c, alfa=255, contorno=None, larg=2.0):
        d.ellipse([(cx - r) * esc, (cy + 2 - r) * esc, (cx + r) * esc, (cy + 2 + r) * esc],
                  fill=_rgb(c, alfa) if c else None, outline=_rgb(contorno) if contorno else None,
                  width=max(1, round(larg * esc)) if contorno else 0)

    escudo = lambda y0, x0, x1, base: [(50, y0), (x1, y0 + 10), (x1, y0 + 36), (x1 - 4, y0 + 52),  # noqa: E731
                                        (x1 - 14, y0 + 66), (50, base), (x0 + 14, base - 10), (x0 + 4, y0 + 54),
                                        (x0, y0 + 36), (x0, y0 + 10)]
    if indice == 0:
        cheio([(50, 12), (82, 30), (82, 70), (50, 88), (18, 70), (18, 30)])
        linha([(50, 24), (72, 36), (72, 64), (50, 76), (28, 64), (28, 36)], 2, fechar=True)
        for x, y in [(50, 18), (77, 33), (77, 67), (50, 82), (23, 67), (23, 33)]:
            bola(x, y, 2.2, brilho)
    elif indice == 1:
        cheio(escudo(10, 20, 80, 88))
        linha([(33, 44), (50, 56), (67, 44)], 6)
    elif indice == 2:
        cheio([(20, 30), (6, 22), (12, 48), (22, 54)], 2)
        cheio(_espelho([(20, 30), (6, 22), (12, 48), (22, 54)]), 2)
        cheio(escudo(10, 22, 78, 87))
        linha([(35, 40), (50, 50), (65, 40)], 5)
        linha([(35, 52), (50, 62), (65, 52)], 5)
    elif indice == 3:
        cheio([(26, 26), (32, 8), (41, 18), (50, 4), (59, 18), (68, 8), (74, 26)], 2.5)
        cheio(escudo(22, 20, 80, 90))
        m = Image.new("L", (lado, lado), 0)
        ImageDraw.Draw(m).polygon(P([(50, 34), (56, 46), (69, 48), (60, 57), (62, 70), (50, 64), (38, 70),
                                     (40, 57), (31, 48), (44, 46)]), fill=255)
        corpo.paste(Image.new("RGBA", (lado, lado), _rgb(brilho)), (0, 0), m)
    elif indice == 4:
        cheio([(14, 50), (30, 34), (30, 66)], 2)
        cheio([(86, 50), (70, 34), (70, 66)], 2)
        cheio([(50, 6), (80, 50), (50, 94), (20, 50)])
        linha([(50, 20), (70, 50), (50, 80), (30, 50)], 2.5, fechar=True)
        linha([(38, 46), (50, 56), (62, 46)], 4)
        linha([(38, 36), (50, 46), (62, 36)], 4)
    elif indice == 5:
        cheio([(28, 18), (72, 18), (90, 40), (50, 90), (10, 40)])
        linha([(10, 40), (90, 40)], 2)
        linha([(28, 18), (40, 40), (50, 18), (60, 40), (72, 18)], 2)
        linha([(40, 40), (50, 90), (60, 40)], 2)
        bola(50, 30, 3.2, "#ffffff", 230)
    elif indice == 6:
        for lado_ in (1, -1):
            ramo = _bezier((30, 84), (14, 74), (8, 56), (12, 36))
            ramo = ramo if lado_ == 1 else _espelho(ramo)
            linha(ramo, 4, c=cor)
            for x, y in [(13, 44), (15, 58), (21, 70)]:
                x = x if lado_ == 1 else 100 - x
                bola(x, y, 5, clara, 255, escuro, 1.2)
        cheio([(50, 12), (74, 30), (66, 72), (50, 86), (34, 72), (26, 30)])
        linha([(50, 12), (50, 86)], 2)
        linha([(26, 30), (50, 44), (74, 30)], 2)
        linha([(34, 72), (50, 44), (66, 72)], 2)
        bola(50, 44, 6, "#ffffff", 220)
    elif indice == 7:
        asa = [(42, 50), (30, 30), (14, 26), (2, 30), (10, 34), (16, 44), (10, 44), (4, 50), (12, 50), (18, 52),
               (22, 58), (18, 60), (16, 66), (26, 62), (34, 60), (42, 60)]
        cheio(asa, 2)
        cheio(_espelho(asa), 2)
        cheio([(38, 22), (32, 6), (44, 18)], 2)
        cheio(_espelho([(38, 22), (32, 6), (44, 18)]), 2)
        cheio([(50, 14), (68, 30), (68, 56), (50, 88), (32, 56), (32, 30)])
        linha([(50, 22), (62, 34), (62, 52), (50, 74), (38, 52), (38, 34)], 2, fechar=True)
        bola(50, 42, 5.5, "#ffffff", 230)
    else:
        for i in range(16):
            a = i * math.pi / 8
            r1, r2 = 30, (44 if i % 2 else 49)
            pt = lambda r, dlt: (50 + r * math.cos(a + dlt), 50 + r * math.sin(a + dlt))  # noqa: E731
            cheio([pt(r1, -0.12), pt(r2, 0), pt(r1, 0.12)], 0)
        bola(50, 50, 30, escuro, 255, cor, 3)
        bola(50, 50, 20, None, 255, brilho, 3)
        d.ellipse([(50 - 9) * esc, (52 - 20) * esc, (50 + 9) * esc, (52 + 20) * esc], outline=_rgb(brilho),
                  width=round(3 * esc))
        linha([(30, 50), (70, 50)], 3)
    # brilho em volta (drop-shadow do app) + barrinhas da divisao
    sombra = Image.new("RGBA", (lado, lado), (0, 0, 0, 0))
    sombra.paste(Image.new("RGBA", (lado, lado), _rgb(cor, 140)), (0, 0), corpo.getchannel("A"))
    sombra = sombra.filter(ImageFilter.GaussianBlur((5 if indice >= 5 else 2.5) * esc))
    final = Image.alpha_composite(sombra, corpo)
    if div:
        dd = ImageDraw.Draw(final)
        for i in range(3):
            on = i < div
            x = 37 + i * 9.5
            dd.rounded_rectangle([x * esc, 96 * esc, (x + 7) * esc, 101 * esc], radius=esc,
                                 fill=_rgb(clara) if on else (255, 255, 255, 40))
    final = final.resize((tam_px, tam_px), Image.LANCZOS)
    _EMB[chave] = final
    return final


def _avatar(tela, cx, cy, r, item):
    cor = item.get("cor") or cor_de(item.get("usuario") or item.get("nome"))
    if not (isinstance(cor, str) and len(cor) == 7 and cor.startswith("#")):
        cor = cor_de(item.get("usuario"))
    tela.circulo(cx, cy, r + 3, contorno=cor, larg=1, alfa=90)
    foto = item.get("foto")
    if foto:
        try:
            from PIL import Image, ImageDraw, ImageOps
            im = Image.open(io.BytesIO(foto))
            im.seek(0)
            if im.size[0] * im.size[1] > 2048 * 2048:      # GIF "1x1" que vira 9000x9000: nao desenha
                raise ValueError("foto grande demais")
            lado = tela.k(2 * r)
            im = ImageOps.fit(im.convert("RGBA"), (lado, lado), Image.LANCZOS)
            m = Image.new("L", (lado, lado), 0)
            ImageDraw.Draw(m).ellipse([0, 0, lado - 1, lado - 1], fill=255)
            im.putalpha(m)
            tela.circulo(cx, cy, r, cor)
            tela.colar(im, cx - r, cy - r)
            return
        except Exception:
            pass
    tela.circulo(cx, cy, r, cor)
    inicial = (str(item.get("nome") or item.get("usuario") or "?").strip() or "?")[0].upper()
    tela.texto(cx, cy + 0.5, inicial, r * 0.85, "#ffffff", True, ancora="mm")


def _segm(tela, x, y, itens, ativo, h=30, tam=10.5):
    """Botoes colados (como .segm do app). Devolve a largura total."""
    x0 = x
    for chave, rot in itens:
        w = tela.largura(rot.upper(), tam, True, 1.2) + 28
        on = chave == ativo
        tela.ret(x, y, x + w, y + h, ACC_FUNDO if on else None, ACC if on else LINHA)
        tela.texto(x + w / 2, y + h / 2 + 0.5, rot.upper(), tam, ACC_CLARO if on else MUDO, True, 1.2, "mm")
        x += w - 1
    return x - x0


def renderizar(dados):
    """PNG (bytes) do ranking. dados = {aba, periodo_rel, periodo_nome, participantes, moeda, atualizado, itens}."""
    aba = dados.get("aba") or "competitivo"
    itens = list(dados.get("itens") or [])
    moeda = dados.get("moeda") or "BRL"
    H = altura(len(itens))
    t = Tela(LARGURA, H)
    W = LARGURA
    # cruzinhas nos cantos (cartao .hud)
    t.cruz(12, 12)
    t.cruz(W - 12, H - 12)
    # cabecalho: kicker vermelho + titulo grande em caixa alta
    t.cruz(M + 4, 36, 4, ACC)
    t.texto(M + 14, 40, "VERTEX · SOCIAL", 10.5, ACC, True, 3)
    nome_aba = dict(ABAS).get(aba, aba)
    t.texto(M, 82, "RANKING", 34, TXT, True, 1)
    xt = M + t.largura("RANKING", 34, True, 1) + 12
    t.texto(xt, 82, "·", 34, APAGADO, True)
    t.texto(xt + t.largura("·", 34, True) + 12, 82, nome_aba.upper(), 34, ACC, True, 1)
    n = int(dados.get("participantes") or 0)
    info = " · ".join(x for x in (f"{n} pessoa{'' if n == 1 else 's'}", dados.get("periodo_nome")) if x).upper()
    t.texto(W - M, 80, info, 10.5, MUDO, True, 1.5, "rs")
    t.ret(M, 100, W - M, 101, BORDA)
    t.ret(M, 99, M + 44, 102, ACC)
    # abas (Competitivo / Foco / Faturamento) e periodo
    _segm(t, M, 118, ABAS, aba)
    if aba == "competitivo":
        t.texto(W - M, 138, "RANK COMPETITIVO · TOTAL", 10.5, APAGADO, True, 1.5, "rs")
    else:
        larg = sum(t.largura(r.upper(), 10.5, True, 1.2) + 27 for _, r in PERIODOS) + 1
        _segm(t, W - M - larg, 118, PERIODOS, dados.get("periodo_rel") or "mes")
    # linhas
    y = TOPO_LISTA
    if not itens:
        t.tracejado(M, y, W - M, y + VAZIO_H, LINHA)
        t.texto(W / 2, y + 52, "Ninguém pontuou ainda" if aba != "competitivo" else "Ninguém ranqueado ainda",
                19, TXT, True, ancora="ms")
        t.texto(W / 2, y + 76, "Os números sobem sozinhos pelo app do Vertex.", 13, MUDO, ancora="ms")
    topo = max([x.get("valor") or 0 for x in itens] + [1])
    larg_val = 210
    for x in itens:
        pos = int(x.get("pos") or 0)
        med = MEDALHA.get(pos)
        x0, x1, y0, y1 = M, W - M, y, y + LINHA_H
        cy = (y0 + y1) / 2
        t.ret(x0, y0, x1, y1, CARD, BORDA)
        t.ret(x0, y0, x0 + 3, y1, med or LINHA)
        cx = x0 + 3 + 16 + 27
        if med:
            _estrela(t, cx, cy, 40, med)
            t.texto(cx, cy + 2, str(pos), 14, "#111111", True, ancora="mm")
        else:
            t.texto(cx, cy + 1, str(pos), 21, TXT, True, ancora="mm")
        xa = cx + 27 + 14
        sub_cor = None
        if aba == "competitivo":
            e = elo_de(x.get("valor"))
            t.colar(emblema(e["indice"], e["div"], t.k(40)), xa, cy - 20)
            xa += 40 + 12
            p = int(x.get("partidas") or 0)
            sub_cor = (nome_elo(e), e["clara"], f" · {p} partida{'' if p == 1 else 's'}")
        elif aba == "foco":
            ent = int(x.get("entregas") or 0)
            sub = f"{ent} entrega{'' if ent == 1 else 's'}"
        else:
            sub = f"{fmt_hm(x.get('foco_seg'))} de foco"
        _avatar(t, xa + 18, cy, 18, x)
        xn = xa + 36 + 16
        larg_nome = (x1 - 16 - larg_val - 20) - xn
        t.texto(xn, cy - 3, t.cortar(str(x.get("nome") or x.get("usuario") or "?"), 15, True, larg_nome), 15, TXT, True)
        arroba = "@" + str(x.get("usuario") or "")
        if sub_cor:
            t.texto(xn, cy + 15, arroba + " · ", 12, SUB)
            xs = xn + t.largura(arroba + " · ", 12)
            t.texto(xs, cy + 15, sub_cor[0], 12, sub_cor[1])
            xs += t.largura(sub_cor[0], 12)
            t.texto(xs, cy + 15, t.cortar(sub_cor[2], 12, False, max(10, xn + larg_nome - xs)), 12, SUB)
        else:
            t.texto(xn, cy + 15, t.cortar(f"{arroba} · {sub}", 12, False, larg_nome), 12, SUB)
        # valor + barrinha proporcional ao 1o lugar
        xv = x1 - 16
        t.texto(xv, cy + 2, fmt_rank(x, aba, moeda), 18, TXT, True, ancora="rs")
        t.ret(xv - larg_val, cy + 9, xv, cy + 12, CARD2)
        k = max(0.02, min(1.0, (x.get("valor") or 0) / topo))
        t.ret(xv - larg_val, cy + 9, xv - larg_val + larg_val * k, cy + 12, med or MUDO)
        y = y1 + LINHA_GAP
    # rodape
    yr = H - RODAPE_H + 22
    t.ret(M, yr, W - M, yr + 1, BORDA)
    t.texto(M, yr + 26, "VERTEX · RANKING", 10.5, MUDO, True, 2)
    quando = dados.get("atualizado") or ""
    t.texto(W - M, yr + 26, (f"ATUALIZADO {quando}" if quando else "").upper(), 10.5, APAGADO, True, 1.5, "rs")
    return t.png()
