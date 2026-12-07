"""Janela do RANKING do Comissoes 3D.

- Entrar / criar conta no servidor do ranking
- Ranking do mes (ou geral): tempo de foco no Blender, comissoes entregues, faturamento (R$, US$ ou Robux)
- Perfil: foto, nome, bio, cor, Roblox (mostra o rosto do avatar), webhook do Discord, tokens de API
- Sincronizador: manda as estatisticas do app a cada 5 min e quando voce entrega

Os widgets (RoundCard, PillButton...) vem do app.py, passado como 'ui' (sem import circular).
"""

import datetime as dt
import queue
import threading
import time
import webbrowser
import tkinter as tk
from tkinter import filedialog, messagebox, simpledialog

import core
import perfil_visual as PV
import rank_cliente as rc

MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
         "novembro", "dezembro"]
MEDALHA = {1: "#ffcc33", 2: "#c9d1dc", 3: "#d08a4a"}
METRICA_TXT = {"foco": "⏱ Foco", "entregas": "✔ Entregas", "faturamento": "💰 Faturamento"}


def mes_de(d):
    return d.strftime("%Y-%m")


def nome_periodo(p):
    if p == "total":
        return "GERAL"
    try:
        return f"{MESES[int(p[5:]) - 1].upper()} {p[:4]}"
    except (ValueError, IndexError):
        return p


def fmt_metrica(por, valor, moeda="BRL"):
    if por == "foco":
        return core.fmt_hm(valor)
    if por == "entregas":
        return str(int(valor))
    return core.fmt_valor(valor, moeda)


def fmt_curto(v, moeda):
    """R$ 2,4 mil · US$ 150 · 20 mil Robux (pra caber nos cartoes)."""
    v = float(v or 0)
    n = f"{v / 1000:.1f} mil".replace(".0 mil", " mil").replace(".", ",") if v >= 1000 else f"{v:.0f}"
    return {"BRL": f"R$ {n}", "USD": f"US$ {n}", "ROBUX": f"{n} Robux"}.get(moeda, n)


def soma_brl(fat, taxas=None):
    return sum(core.em_reais(v, m, taxas) for m, v in (fat or {}).items() if m in core.MOEDAS)


def em_brl(fat, taxas=None):
    """Tudo convertido pra reais (o numero grande dos cartoes)."""
    if not any((fat or {}).values()):
        return "—"
    v = soma_brl(fat, taxas)
    return "R$ " + f"{v:,.0f}".replace(",", ".") if v < 100000 else fmt_curto(v, "BRL")


def fat_sub(fat):
    f = fat or {}
    if not any(f.values()):
        return "nada ainda"
    so_real = all(m == "BRL" for m, v in f.items() if v)
    return "tudo em reais" if so_real else "≈ convertido · " + fat_txt(f, curto=True)


def fat_txt(fat, curto=False):
    f = fmt_curto if curto else core.fmt_valor
    partes = [f(fat.get(m, 0), m) for m in core.MOEDAS if fat.get(m)]
    return "  ·  ".join(partes) or "sem faturamento"


class _Async:
    """Roda chamadas de rede em thread e devolve o resultado na thread da interface."""

    def __init__(self, widget):
        self.widget, self.q = widget, queue.Queue()
        self._poll()

    def run(self, fn, ok=None, erro=None):
        def go():
            try:
                self.q.put((ok, fn()))
            except Exception as e:      # noqa: BLE001 - qualquer erro vira mensagem na tela
                self.q.put((erro, e))
        threading.Thread(target=go, daemon=True).start()

    def _poll(self):
        try:
            while True:
                cb, val = self.q.get_nowait()
                if cb:
                    try:
                        cb(val)
                    except tk.TclError:
                        pass        # a tela mudou enquanto esperava a resposta
        except queue.Empty:
            pass
        try:
            self.widget.after(60, self._poll)
        except tk.TclError:
            pass


def msg_erro(e):
    return e.msg if isinstance(e, rc.ErroApi) else f"Erro: {e}"


# ------------------------------------------------------------------ sincronizacao com o servidor
class Sincronizador:
    """Manda as estatisticas do mes pro servidor (a cada 5 min, ao entregar e no botao 'Enviar agora')."""

    INTERVALO_MS = 5 * 60 * 1000

    def __init__(self, app):
        self.app = app
        self.asy = _Async(app.root)
        self.ocupado = False
        self.erro = ""
        self.ouvintes = []          # funcoes chamadas depois de cada envio (a janela do ranking se atualiza)

    def iniciar(self, atraso_ms=8000):
        self.app.root.after(atraso_ms, self._loop)
        self.app.root.after(atraso_ms + 3000, self._loop_entrada)

    # ---- comissoes que o n8n (ou outra integracao) mandou pro servidor
    ENTRADA_MS = 20 * 1000

    def _loop_entrada(self):
        try:
            self.buscar_entrada()
        finally:
            self.app.root.after(self.ENTRADA_MS, self._loop_entrada)

    def buscar_entrada(self):
        conta = self.app.conta
        if not conta.logado or getattr(self, "_buscando", False) or self.app.gate is not None:
            return
        self._buscando = True
        api = conta.api()

        def ok(itens):
            self._buscando = False
            if itens:
                self._receber(itens, api)

        def erro(e):
            self._buscando = False
        self.asy.run(api.entrada, ok, erro)

    def _receber(self, itens, api):
        app, store = self.app, self.app.store
        vistos = store.data.setdefault("entrada_ids", [])
        novos = []
        for it in itens:
            chave = f"{app.conta.servidor}#{it.get('id')}"
            if chave in vistos:
                continue
            vistos.append(chave)
            try:
                campos = core.comissao_de_entrada(it.get("dados") or {})
            except (ValueError, TypeError) as e:
                app.log(f"n8n mandou uma comissão que não entendi ({e}).")
                continue
            c = store.add(fonte="n8n", **campos)
            novos.append(c)
            app.log(f"Nova comissão via n8n: {app_label(c)}")
            app.n8n("comissao_adicionada", {"comissao": app.cj(c), "origem": "n8n"})
        del vistos[:-300]
        store.dirty = True
        store.save()
        ids = [it.get("id") for it in itens if isinstance(it.get("id"), int)]
        self.asy.run(lambda: api.confirmar_entrada(ids), lambda r: None, lambda e: None)
        if not novos:
            return
        app.sons.play("adicionar")
        app.refresh_all()
        if app.cfg.get("notificacao_windows", True):
            if len(novos) == 1:
                c = novos[0]
                titulo = f"Nova comissão: {app_label(c)}"
                texto = "  ·  ".join(x for x in (core.valor_c(c) if c.get("valor") else "",
                                                 ("prazo " + core.fmt_date(c["prazo"])) if c.get("prazo") else "",
                                                 f"{c['horas_est']:g}h" if c.get("horas_est") else "") if x)
            else:
                titulo, texto = f"{len(novos)} comissões novas na fila", ", ".join(app_label(c) for c in novos[:4])
            texto = (texto + "\n" if texto else "") + "chegou pelo n8n"
            app.popups.mostrar(titulo, texto, "info",
                               [("Ver fila", lambda: (app.show_main(), app.show_tab("fila")), True)], 12, tag="n8n")

    def _loop(self):
        self.agora()
        self.app.root.after(self.INTERVALO_MS, self._loop)

    def agora(self, done=None):
        conta = self.app.conta
        if not conta.logado or self.ocupado:
            if done:
                done(None, rc.ErroApi(0, "Entre na sua conta primeiro." if not conta.logado else "Já enviando…"))
            return
        self.ocupado = True
        meses = core.stats_mensais(self.app.store)          # le os dados aqui, na thread da interface
        dias = core.stats_diarios(self.app.store)
        pasta = self.app.servidor_dir
        serv, tok = conta.servidor, conta.token

        def ok(res):
            self.ocupado = False
            self.erro = ""
            conta.ultimo_envio = dt.datetime.now().isoformat(timespec="seconds")
            conta.posicoes = res.get("posicoes") or {}
            conta.salvar()
            taxas = res.get("taxas_brl")
            if isinstance(taxas, dict) and taxas != self.app.cfg.get("taxas_brl"):
                self.app.cfg["taxas_brl"] = {k: float(v) for k, v in taxas.items() if k in core.MOEDAS}
                self.app.save_cfg()
            subiu = res.get("subiu") or {}
            if subiu and hasattr(self.app, "overlay"):
                partes = [f"#{v['agora']} em {METRICA_TXT[k].split(' ', 1)[1].lower()}" for k, v in subiu.items()
                          if k in METRICA_TXT]
                self.app.overlay.show_banner("🏆 Você subiu no ranking: " + ", ".join(partes), timeout=10)
                if hasattr(self.app, "popups") and self.app.cfg.get("notificacao_windows", True):
                    self.app.popups.mostrar("Você subiu no ranking!", ", ".join(partes).capitalize(), "rank",
                                            [("Ver ranking", self.app.open_ranking, True)], 10, tag="rank")
                self.app.sons.play("meta")
                if hasattr(self.app, "comp"):
                    self.app.comp.ao_subir(subiu)
                if hasattr(self.app, "n8n"):
                    self.app.n8n("subiu_ranking", {"periodo": conta.posicoes.get("periodo"), "subiu": subiu,
                                                   "posicoes": conta.posicoes})
            self.app.refresh_live()            # posicao no rodape do painel
            for f in list(self.ouvintes):
                f(res, None)
            if done:
                done(res, None)

        def erro(e):
            self.ocupado = False
            self.erro = msg_erro(e)
            if isinstance(e, rc.ErroApi) and e.status == 401:      # token expirou / conta apagada
                conta.saiu()
                self.app.pedir_login("Sua sessão expirou. Entre de novo.")
            for f in list(self.ouvintes):
                f(None, e)
            if done:
                done(None, e)

        self.asy.run(lambda: (rc.garantir_servidor(serv, pasta), rc.sincronizar(serv, tok, meses, dias))[1], ok, erro)


def app_label(c):
    cli, d = (c.get("cliente") or "").strip(), (c.get("descricao") or "").strip()
    return (f"{cli} – {d}" if cli and d else cli or d or "comissão")[:60]


# ------------------------------------------------------------------ mapa de foco (estilo GitHub)
HEAT = ["#1f1f24", "#4a0f18", "#7d1424", "#c0182c", "#ff3b52"]       # nada -> muito foco (tema vermelho)


def heat(ui, cor=None):
    """Escala do mapa de foco na cor do tema ou na cor do perfil (vermelho padrao = HEAT)."""
    cor = (cor or getattr(ui, "RED", "#ff4417") or "#ff4417").lower()
    if cor == "#ff4417":
        return HEAT
    return ["#1f1f24"] + [ui.mix("#1f1f24", cor, a) for a in (0.3, 0.55, 0.85)] + [ui.mix(cor, "#ffffff", 0.3)]
DIAS_CURTOS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]
MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]


def nivel(seg):
    h = (seg or 0) / 3600
    return 0 if h <= 0 else 1 if h < 1 else 2 if h < 2.5 else 3 if h < 4.5 else 4


def sequencias(dias, hoje=None):
    """(sequencia atual, maior sequencia) de dias seguidos com foco no Blender."""
    hoje = hoje or dt.date.today()
    tem = {d for d, s in dias.items() if s and s > 0}
    atual, d = 0, hoje if hoje.isoformat() in tem else hoje - dt.timedelta(days=1)
    while d.isoformat() in tem:
        atual += 1
        d -= dt.timedelta(days=1)
    maior = run = 0
    prev = None
    for k in sorted(tem):
        x = dt.date.fromisoformat(k)
        run = run + 1 if prev and (x - prev).days == 1 else 1
        maior, prev = max(maior, run), x
    return atual, maior


class Heatmap(tk.Canvas):
    """Um quadradinho por dia do ultimo ano (colunas = semanas, de domingo a sabado), cor = horas de foco."""
    CEL, GAP, ESQ, TOPO = 12, 3, 34, 18

    def __init__(self, master, ui, bg, on_hover=None, cor=None):
        self.ui, self.on_hover = ui, on_hover
        self.cores = heat(ui, cor)
        self.destaque = self.cores[-1] if cor else ui.ACCENT_TXT
        w = self.ESQ + 53 * (self.CEL + self.GAP)
        h = self.TOPO + 7 * (self.CEL + self.GAP)
        super().__init__(master, width=w, height=h, bg=bg, highlightthickness=0)

    def set(self, dias, hoje=None):
        U = self.ui
        hoje = hoje or dt.date.today()
        self.delete("all")
        p = self.CEL + self.GAP
        inicio = hoje - dt.timedelta(days=(hoje.weekday() + 1) % 7) - dt.timedelta(weeks=52)   # um domingo
        for row, txt in ((1, "seg"), (3, "qua"), (5, "sex")):
            self.create_text(self.ESQ - 8, self.TOPO + row * p + self.CEL / 2, text=txt, anchor="e",
                             fill="#6a6a73", font=(U.FONT, 8))
        ult_mes = None
        for col in range(53):
            dom = inicio + dt.timedelta(days=col * 7)
            if dom.month != ult_mes and (dom.day <= 7 or col == 0) and col < 51:
                self.create_text(self.ESQ + col * p, 7, text=MESES_CURTOS[dom.month - 1], anchor="w",
                                 fill=U.MUTED, font=(U.FONT, 8))
                ult_mes = dom.month
            elif col == 0:
                ult_mes = dom.month
            for row in range(7):
                d = dom + dt.timedelta(days=row)
                if d > hoje:
                    continue
                seg = dias.get(d.isoformat(), 0)
                x, y = self.ESQ + col * p, self.TOPO + row * p
                cor = self.cores[nivel(seg)]
                item = U.rounded_rect(self, x, y, x + self.CEL, y + self.CEL, 3, fill=cor,
                                      outline=self.destaque if d == hoje else cor, width=1)
                self.tag_bind(item, "<Enter>", lambda e, d=d, seg=seg, i=item: self._hover(d, seg, i))
                self.tag_bind(item, "<Leave>", lambda e, d=d, seg=seg, i=item: self._sair(d, seg, i, hoje))

    def _hover(self, d, seg, item):
        self.itemconfigure(item, outline="white")
        if self.on_hover:
            txt = (f"{core.fmt_hm(seg)} de foco" if seg >= 60 else ("menos de 1 min" if seg else "sem foco")) + \
                  f" · {DIAS_CURTOS[d.weekday()]}, {d.day} de {MESES[d.month - 1]} de {d.year}"
            self.on_hover(txt)

    def _sair(self, d, seg, item, hoje):
        self.itemconfigure(item, outline=self.destaque if d == hoje else self.cores[nivel(seg)])
        if self.on_hover:
            self.on_hover(None)


# ------------------------------------------------------------------ aba RANKING do painel principal
class RankPanel:
    """Aba Ranking (modo "ranking": lista do mes e perfil dos outros) ou aba Meu perfil (modo "perfil":
    o seu perfil, editar perfil, e-mail e seguranca, sair da conta)."""

    def __init__(self, app, ui, frame, modo="ranking"):
        self.app, self.ui = app, ui
        self.modo = modo
        self.conta = app.conta
        self.root = app.root                 # dono dos dialogos e das imagens
        self.body = frame
        self.asy = _Async(frame)
        self.fotos = {}             # (url, tamanho) -> PhotoImage
        self.baixando = {}          # url -> [callbacks]
        self.periodo = mes_de(dt.date.today())
        self.por, self.moeda = "foco", "BRL"
        self.perfil = None
        self.tela = None            # "login" | "ranking" | "perfil"
        self.scroll = None          # canvas que a rodinha do mouse rola
        self._carregado = 0.0
        app.rank.ouvintes.append(self._depois_envio)
        self.mostrar()

    # ---- util
    def ao_mostrar(self):
        """Chamado quando a aba aparece: confere login e atualiza (no maximo a cada 20 s)."""
        if not self.conta.logado and self.tela != "login":
            self.tela_login()
        elif self.conta.logado and self.tela in ("login", None):
            self.mostrar()
        elif self.tela == "ranking" and time.monotonic() - self._carregado > 20:
            self.carregar_eu()
            self.carregar_ranking()

    def rodinha(self, e):
        cv = self.scroll
        try:
            if cv is not None and cv.winfo_exists():
                bb = cv.bbox("all")
                if bb and bb[3] > cv.winfo_height():
                    cv.yview_scroll(int(-e.delta / 120) * 3, "units")
        except tk.TclError:
            pass

    def limpar(self):
        self.scroll = None
        for ch in self.body.winfo_children():
            ch.destroy()

    def mostrar(self):
        if self.conta.logado:
            if self.modo == "perfil":
                self.tela_usuario()
            else:
                self.tela_ranking()
        else:
            self.tela_login()

    def api(self):
        return self.conta.api()

    def kicker(self, master, text, bg=None):
        return self.ui.kicker(master, text, bg=bg or self.ui.CARD)

    def pill(self, master, text, cmd, kind="ghost", outer=None, size=9, padx=12, pady=5, width=None):
        U = self.ui
        outer = outer or U.CARD
        if kind == "primary":
            return U.PillButton(master, text, cmd, font=(U.FONT, size, "bold"), padx=padx, pady=pady, radius=9,
                                outer=outer, width=width)
        if kind == "danger":
            return U.PillButton(master, text, cmd, bg=outer, hover=U.RED_BG, fg=U.ACCENT_TXT, outline=U.RED_APAGADO,
                                font=(U.FONT, size, "bold"), padx=padx, pady=pady, radius=9, outer=outer, width=width)
        return U.PillButton(master, text, cmd, bg=outer, hover=U.CARD2, fg=U.TXT, outline=U.LINE,
                            font=(U.FONT, size, "bold"), padx=padx, pady=pady, radius=9, outer=outer, width=width)

    def campo(self, master, rotulo, valor="", show=None, width=34):
        U = self.ui
        tk.Label(master, text=rotulo, bg=U.CARD, fg=U.MUTED, font=(U.MONO, 7, "bold")).pack(anchor="w",
                                                                                          pady=(10, 3))
        e = U.entry(master, valor, width, show=show)
        e.pack(fill="x", ipady=5)
        return e

    # ---- fotos de perfil (redondas)
    def avatar(self, cv, url, nome, cor, size, bg):
        """Desenha as iniciais e troca pela foto quando ela chegar."""
        U = self.ui
        if getattr(cv, "_anim_avatar", None):
            cv._anim_avatar.parar()
        cv.delete("all")
        n = (nome or "?").strip() or "?"
        col = U.AVATAR_COLORS[sum(map(ord, n)) % len(U.AVATAR_COLORS)]
        cv.create_oval(2, 2, size - 2, size - 2, fill=col, outline="")
        cv.create_text(size / 2, size / 2, text=n[0].upper(), fill="white", font=(U.TITLE_FONT, int(size * 0.36)))
        self._anel(cv, size, bg, cor)
        if not url:
            return
        chave = (url, size)
        if chave in self.fotos:
            self._por_foto(cv, self.fotos[chave], size, bg, cor)
            return

        def chegou(dados):
            img = self._foto(dados, size)
            if img is not None:
                self.fotos[chave] = img
                try:
                    if cv.winfo_exists():
                        self._por_foto(cv, img, size, bg, cor)
                except tk.TclError:
                    pass
        if url in self.baixando:
            self.baixando[url].append(chegou)
            return
        self.baixando[url] = [chegou]
        api = self.api()

        def ok(dados):
            for f in self.baixando.pop(url, []):
                if dados:
                    f(dados)
        self.asy.run(lambda: api.imagem(url), ok, lambda e: self.baixando.pop(url, None))

    def _foto(self, dados, size):
        """Quadros [(PhotoImage, ms)] da foto (GIF animado anima). None se nao abrir."""
        try:
            if PV.tem_pillow():
                q = PV.para_tk(PV.quadros_pil(dados, size, size, "cobrir"), self.root)
            else:
                q = PV.quadros_tk(dados, self.root, size, size, cobrir=True)
            return q or None
        except Exception:
            return None

    def _por_foto(self, cv, quadros, size, bg, cor):
        cv.delete("all")
        it = cv.create_image(size / 2, size / 2)
        PV.animar_no_canvas(cv, it, quadros, "_anim_avatar")
        self._anel(cv, size, bg, cor)

    def _carregar_cartao(self, card, p):
        """Baixa a foto e a capa do perfil e poe no cartao (GIF anima). A capa e refeita se a janela mudar."""
        api = self.api()
        pillow = PV.tem_pillow()
        lado = PV.CartaoPerfil.LADO

        if p.get("avatar"):
            def foto_ok(dados):
                if not dados or not card.winfo_exists():
                    return
                try:
                    q = (PV.para_tk(PV.quadros_pil(dados, lado, lado, "cobrir", circulo=True), self.root) if pillow
                         else PV.quadros_tk(dados, self.root, int(lado / 1.45), int(lado / 1.45), cobrir=True))
                except Exception:
                    q = None
                if q:
                    card.por_avatar(q)
            self.asy.run(lambda: api.imagem(p["avatar"]), foto_ok)

        if not p.get("capa"):
            return
        estado = {"dados": None, "job": None, "feito": None}

        def montar():
            estado["job"] = None
            dados = estado["dados"]
            if not dados or not card.winfo_exists():
                return
            w, h = card.tamanho_capa()
            if w < 200 or estado["feito"] == (w, h):
                return
            estado["feito"] = (w, h)
            if pillow:          # redimensiona numa thread (GIF grande nao trava a tela)
                self.asy.run(lambda: PV.quadros_pil(dados, w, h, "cobrir", raio=17, sombra=True, max_quadros=48),
                             lambda fr: card.winfo_exists() and fr and card.por_capa(PV.para_tk(fr, self.root)))
            else:
                q = PV.quadros_tk(dados, self.root, w, h, cobrir=True, max_quadros=48)
                if q:
                    card.por_capa(q)

        def mudou_largura(_w):
            if estado["dados"] and not estado["job"]:
                estado["job"] = card.after(250, montar)
        card.ao_mudar_largura = mudou_largura

        def capa_ok(dados):
            estado["dados"] = dados
            if card.winfo_exists():
                card.after(10, montar)
        self.asy.run(lambda: api.imagem(p["capa"]), capa_ok)

    def _anel(self, cv, size, bg, cor):
        k = size * 0.32                     # mascara: cobre os cantos e deixa a foto redonda
        cv.create_oval(-k / 2 + 1, -k / 2 + 1, size + k / 2 - 1, size + k / 2 - 1, outline=bg, width=k)
        cv.create_oval(2, 2, size - 2, size - 2, outline=cor or self.ui.RED, width=2)

    # ================================================================ LOGIN (agora e o login do app inteiro)
    def tela_login(self, modo="entrar", erro=""):
        self.limpar()
        self.tela = "login"
        self.app.pedir_login(erro)

    # ================================================================ RANKING
    def tela_ranking(self):
        U = self.ui
        self.limpar()
        self.tela = "ranking"
        top = U.RoundCard(self.body, padx=22, pady=14, radius=18, hud=True)
        top.pack(fill="x", padx=18, pady=(0, 12))
        tb = top.body
        r1 = tk.Frame(tb, bg=U.CARD)
        r1.pack(fill="x")
        self.me_av = tk.Canvas(r1, width=64, height=64, bg=U.CARD, highlightthickness=0)
        self.me_av.pack(side="left", padx=(0, 14))
        nm = tk.Frame(r1, bg=U.CARD)
        nm.pack(side="left", fill="x", expand=True)
        self.me_nome = tk.Label(nm, text=self.conta.usuario, bg=U.CARD, fg=U.TXT, font=(U.TITLE_FONT, 17),
                                anchor="w")
        self.me_nome.pack(fill="x")
        self.me_sub = tk.Label(nm, text="@" + self.conta.usuario, bg=U.CARD, fg=U.MUTED, font=(U.FONT, 9),
                               anchor="w")
        self.me_sub.pack(fill="x")
        bt = tk.Frame(r1, bg=U.CARD)
        bt.pack(side="right")
        self.pill(bt, "Meu perfil  →", lambda: self.app.show_tab("perfil")).pack(side="left")

        r2 = tk.Frame(tb, bg=U.CARD)
        r2.pack(fill="x", pady=(14, 0))
        self.me_pos = {}
        for i, k in enumerate(("foco", "entregas", "faturamento")):
            box = U.RoundCard(r2, bg=U.SURFACE, outer=U.CARD, radius=12, padx=14, pady=10, border=U.BORDER)
            box.pack(side="left", fill="x", expand=True, padx=(0 if i == 0 else 10, 0))
            tk.Label(box.body, text=METRICA_TXT[k].upper() + " · ESTE MÊS", bg=U.SURFACE, fg=U.MUTED,
                     font=(U.MONO, 7, "bold")).pack(anchor="w")
            row = tk.Frame(box.body, bg=U.SURFACE)
            row.pack(fill="x")
            pos = tk.Label(row, text="—", bg=U.SURFACE, fg=U.TXT, font=(U.NUM_FONT, 20, "bold"))
            pos.pack(side="left")
            val = tk.Label(row, text="", bg=U.SURFACE, fg=U.MUTED, font=(U.FONT, 9))
            val.pack(side="left", padx=(10, 0), pady=(8, 0))
            self.me_pos[k] = (pos, val)

        # filtros
        fl = tk.Frame(self.body, bg=U.BG)
        fl.pack(fill="x", padx=18)
        hoje = dt.date.today()
        passado = mes_de(hoje.replace(day=1) - dt.timedelta(days=1))
        self.seg_per = self._segmento(fl, [(mes_de(hoje), "Este mês"), (passado, "Mês passado"), ("total", "Geral")],
                                      "periodo")
        tk.Frame(fl, bg=U.LINE, width=1, height=22).pack(side="left", padx=10)
        self.seg_met = self._segmento(fl, [(k, METRICA_TXT[k]) for k in ("foco", "entregas", "faturamento")], "por")
        self.seg_moe_box = tk.Frame(fl, bg=U.BG)
        self.seg_moe_box.pack(side="left", padx=(10, 0))
        self.seg_moe = self._segmento(self.seg_moe_box, [("BRL", "R$"), ("USD", "US$"), ("ROBUX", "Robux")], "moeda")
        self._pintar_segmentos()

        # rodape
        ft = tk.Frame(self.body, bg=U.BG)
        ft.pack(side="bottom", fill="x", padx=18, pady=(0, 14))
        self.f_envio = tk.Label(ft, text="", bg=U.BG, fg=U.MUTED, font=(U.MONO, 8))
        self.f_envio.pack(side="left")
        self.pill(ft, "Abrir página do ranking", lambda: webbrowser.open(self.conta.servidor + "/"),
                  outer=U.BG).pack(side="right")
        self.pill(ft, "⟳ Enviar meus dados agora", self.enviar_agora, outer=U.BG).pack(side="right", padx=(0, 8))
        # lista
        lp = U.RoundCard(self.body, radius=16, padx=16, pady=14, stretch=True)
        lp.pack(fill="both", expand=True, padx=18, pady=(12, 10))
        hd = tk.Frame(lp.body, bg=U.CARD)
        hd.pack(fill="x")
        self.l_tit = self.kicker(hd, "RANKING")
        self.l_tit.pack(side="left")
        self.l_info = tk.Label(hd, text="", bg=U.CARD, fg="#6a6a73", font=(U.FONT, 8))
        self.l_info.pack(side="right")
        holder = tk.Frame(lp.body, bg=U.CARD)
        holder.pack(fill="both", expand=True, pady=(10, 0))
        self.lc = tk.Canvas(holder, bg=U.CARD, highlightthickness=0)
        self.lc.pack(side="left", fill="both", expand=True)
        self.lf = tk.Frame(self.lc, bg=U.CARD)
        self._lw = self.lc.create_window(0, 0, window=self.lf, anchor="nw")
        self.lc.bind("<Configure>", lambda e: self.lc.itemconfigure(self._lw, width=e.width))
        self.lf.bind("<Configure>", lambda e: self.lc.configure(scrollregion=self.lc.bbox("all")))
        self.scroll = self.lc

        self._pintar_envio()
        self.carregar_eu()
        self.carregar_ranking()

    def _segmento(self, master, itens, chave):
        btns = {}
        for v, txt in itens:
            b = self.pill(master, txt, lambda v=v: self._escolher(chave, v), outer=self.ui.BG, padx=11, pady=5)
            b.pack(side="left", padx=(0, 6))
            btns[v] = b
        return btns

    def _escolher(self, chave, v):
        setattr(self, chave, v)
        self.app.sons.play("clique")
        self._pintar_segmentos()
        self.carregar_ranking()

    def _pintar_segmentos(self):
        U = self.ui
        for seg, atual in ((self.seg_per, self.periodo), (self.seg_met, self.por), (self.seg_moe, self.moeda)):
            for v, b in seg.items():
                if v == atual:
                    b.outline = U.RED
                    b.set_colors(U.RED, U.RED_HOVER, "white")
                else:
                    b.outline = U.LINE
                    b.set_colors(U.BG, U.CARD2, U.MUTED)
        if self.por == "faturamento":
            self.seg_moe_box.pack(side="left", padx=(10, 0))
        else:
            self.seg_moe_box.pack_forget()

    def _pintar_envio(self):
        U = self.ui
        if self.app.rank.erro:
            self.f_envio.configure(text="✖ " + self.app.rank.erro[:70], fg=U.ACCENT_TXT)
        elif self.conta.ultimo_envio:
            self.f_envio.configure(text=f"✔ dados enviados às {self.conta.ultimo_envio[11:16]} "
                                        f"({self.conta.ultimo_envio[8:10]}/{self.conta.ultimo_envio[5:7]})",
                                   fg=U.MUTED)
        else:
            self.f_envio.configure(text="dados ainda não enviados", fg=U.MUTED)

    def enviar_agora(self):
        self.f_envio.configure(text="enviando…", fg=self.ui.MUTED)
        self.app.rank.agora()

    def _depois_envio(self, res, e):
        try:
            if not self.body.winfo_exists():
                return
            if e is not None and isinstance(e, rc.ErroApi) and e.status == 401:
                self.tela_login(erro="Sua sessão expirou. Entre de novo.")
                return
            if hasattr(self, "f_envio") and self.f_envio.winfo_exists():
                self._pintar_envio()
                if res:
                    self.carregar_eu()
                    self.carregar_ranking()
        except tk.TclError:
            pass

    def carregar_eu(self):
        api, user = self.api(), self.conta.usuario

        def fn():
            # os dois pedidos ao mesmo tempo (antes um esperava o outro)
            pub = {}
            t = threading.Thread(target=lambda: pub.update(api.perfil(user)), daemon=True)
            t.start()
            eu = api.eu()
            t.join(60)
            if pub.get("usuario") != eu["usuario"]:
                pub = api.perfil(eu["usuario"])
            eu["mes"] = pub.get("mes") or {}
            return eu

        def ok(eu):
            self.perfil = eu
            self._pintar_eu()

        def erro(e):
            if isinstance(e, rc.ErroApi) and e.status == 401:
                self.conta.saiu()
                self.tela_login(erro="Sua sessão expirou. Entre de novo.")
        self.asy.run(fn, ok, erro)

    def _pintar_eu(self):
        U, p = self.ui, self.perfil
        if not p or not hasattr(self, "me_nome") or not self.me_nome.winfo_exists():
            return
        self.me_nome.configure(text=p["nome"])
        sub = "@" + p["usuario"]
        if p.get("roblox"):
            sub += f"   ·   Roblox: {p['roblox']['usuario']}"
        if p.get("bio"):
            sub += f"   ·   {p['bio'][:50]}"
        self.me_sub.configure(text=sub)
        self.avatar(self.me_av, p.get("avatar"), p["nome"], p.get("cor"), 64, U.CARD)
        pos = p.get("posicoes") or {}
        mes = p.get("mes") or {}
        vals = {"foco": core.fmt_hm(mes.get("foco_seg", 0)) + " de foco",
                "entregas": f"{mes.get('entregas', 0)} entregue{'s' if mes.get('entregas', 0) != 1 else ''}",
                "faturamento": fat_txt(mes.get("faturamento") or {}, curto=True)}
        for k, (lp, lv) in self.me_pos.items():
            n = pos.get(k)
            lp.configure(text=f"#{n}" if n else "—", fg=MEDALHA.get(n, U.TXT) if n else U.MUTED)
            lv.configure(text=vals[k][:40])

    def carregar_ranking(self):
        if self.tela != "ranking" or not self.lf.winfo_exists():
            return
        self._carregado = time.monotonic()
        api = self.api()
        per, por, moeda = self.periodo, self.por, self.moeda
        self.l_tit.configure(text=f"✛  RANKING · {nome_periodo(per)} · {METRICA_TXT[por].split(' ', 1)[1].upper()}")
        self.l_info.configure(text="carregando…")

        def ok(r):
            if self.tela == "ranking" and (per, por, moeda) == (self.periodo, self.por, self.moeda):
                self._pintar_lista(r)

        def erro(e):
            if self.tela != "ranking":
                return
            self.l_info.configure(text="")
            self._vazio(msg_erro(e), U_fg=self.ui.ACCENT_TXT)
        self.asy.run(lambda: api.ranking(per, por, moeda, 100), ok, erro)

    def _vazio(self, texto, U_fg=None):
        U = self.ui
        for ch in self.lf.winfo_children():
            ch.destroy()
        tk.Label(self.lf, text=texto, bg=U.CARD, fg=U_fg or U.MUTED, font=(U.FONT, 10), wraplength=600,
                 justify="center").pack(pady=40)

    def _pintar_lista(self, r):
        U = self.ui
        if not self.lf.winfo_exists():
            return
        n = r.get("participantes", 0)
        self.l_info.configure(text=f"{n} participante{'s' if n != 1 else ''}")
        for ch in self.lf.winfo_children():
            ch.destroy()
        self.lc.yview_moveto(0)
        itens = r.get("itens") or []
        if not itens:
            self._vazio("Ninguém pontuou aqui ainda.\nFoque no Blender e entregue comissões para aparecer! 🔥")
            return
        eu = (self.conta.usuario or "").lower()
        mostrou = False
        for it in itens:
            mine = it["usuario"].lower() == eu
            mostrou |= mine
            self._linha(it, mine, r["por"], r["moeda"])
        if r.get("eu") and not mostrou:
            tk.Label(self.lf, text="⋯", bg=U.CARD, fg=U.MUTED, font=(U.FONT, 12)).pack()
            self._linha(r["eu"], True, r["por"], r["moeda"])

    def _linha(self, it, mine, por, moeda):
        U = self.ui
        pos = it["pos"]
        med = MEDALHA.get(pos)
        borda = U.RED if mine else (U.mix(U.CARD2, med, 0.35) if med else U.CARD2)
        rc_ = U.RoundCard(self.lf, bg=U.CARD2, outer=U.CARD, radius=12, padx=14, pady=9, border=borda)
        rc_.pack(fill="x", pady=(0, 7))
        self.root.after_idle(lambda: self._clicavel(rc_, lambda: self.tela_usuario(it["usuario"]), borda))
        b = rc_.body
        tk.Label(b, text=f"#{pos}", bg=U.CARD2, fg=med or (U.TXT if mine else U.MUTED), width=4,
                 font=(U.NUM_FONT, 16, "bold")).pack(side="left")
        av = tk.Canvas(b, width=46, height=46, bg=U.CARD2, highlightthickness=0)
        av.pack(side="left", padx=(2, 12))
        self.avatar(av, it.get("avatar"), it["nome"], it.get("cor"), 46, U.CARD2)
        right = tk.Frame(b, bg=U.CARD2)
        right.pack(side="right")
        tk.Label(right, text=fmt_metrica(por, it["valor"], moeda), bg=U.CARD2,
                 fg=U.GREEN if por == "faturamento" else U.TXT, font=(U.NUM_FONT, 16, "bold"),
                 anchor="e").pack(anchor="e")
        cap = {"foco": "de foco no Blender", "entregas": "comissões entregues",
               "faturamento": fat_txt(it.get("faturamento") or {})}[por]
        tk.Label(right, text=cap, bg=U.CARD2, fg="#6a6a73", font=(U.FONT, 8), anchor="e").pack(anchor="e")
        mid = tk.Frame(b, bg=U.CARD2)
        mid.pack(side="left", fill="x", expand=True)
        nm = tk.Frame(mid, bg=U.CARD2)
        nm.pack(fill="x")
        tk.Label(nm, text=it["nome"], bg=U.CARD2, fg=U.TXT, font=(U.FONT, 11, "bold"), anchor="w").pack(side="left")
        if mine:
            U.chip(nm, "VOCÊ", fg="white", bg=U.RED, outer=U.CARD2, size=7, padx=6, pady=1).pack(side="left",
                                                                                                padx=(8, 0))
        sub = "@" + it["usuario"]
        if it.get("roblox"):
            sub += "  ·  Roblox: " + it["roblox"]
        sub += f"  ·  {core.fmt_hm(it.get('foco_seg', 0))} foco  ·  {it.get('entregas', 0)} entregas"
        tk.Label(mid, text=sub, bg=U.CARD2, fg=U.MUTED, font=(U.FONT, 8), anchor="w").pack(fill="x")

    def sair_conta(self):
        if not messagebox.askyesno("Sair da conta", "Sair da sua conta do RADEON neste PC? Você vai precisar entrar de novo para usar o app.", parent=self.root):
            return
        api = self.api()
        self.asy.run(api.sair)          # apaga o token no servidor (se der erro, tanto faz)
        self.conta.saiu()
        self.perfil = None
        self.tela_login()

    def _clicavel(self, card, acao, borda):
        try:
            if not card.winfo_exists():
                return
            for w in self.ui.walk(card):
                w.bind("<Button-1>", lambda e: acao())
                w.bind("<Enter>", lambda e: card.set_border(self.ui.mix(borda, "#ffffff", 0.25)))
                w.bind("<Leave>", lambda e: card.set_border(borda))
                try:
                    w.configure(cursor="hand2")
                except tk.TclError:
                    pass
        except tk.TclError:
            pass

    # ================================================================ PERFIL (estilo GitHub)
    def tela_usuario(self, usuario=None):
        U = self.ui
        usuario = usuario or self.conta.usuario
        meu = usuario.lower() == (self.conta.usuario or "").lower()
        if meu and self.modo != "perfil":          # o seu perfil mora na aba CONTA > Meu perfil
            self.app.show_tab("perfil")
            pp = getattr(self.app, "perfil_panel", None)
            if pp is not None and pp.tela != "usuario":
                pp.tela_usuario()
            return
        self.limpar()
        self.tela = "usuario"
        hd = tk.Frame(self.body, bg=U.BG)
        hd.pack(fill="x", padx=18, pady=(0, 10))
        if self.modo == "perfil" and not meu:
            self.pill(hd, "←  Voltar ao meu perfil", lambda: self.tela_usuario(), outer=U.BG).pack(side="left")
        elif not meu:
            self.pill(hd, "←  Voltar ao ranking", self.tela_ranking, outer=U.BG).pack(side="left")
        if meu:
            tk.Label(hd, text="MEU PERFIL", bg=U.BG, fg=U.TXT, font=(U.TITLE_FONT, 15)).pack(side="left")
            self.pill(hd, "Sair da conta", self.sair_conta, kind="danger", outer=U.BG).pack(side="right")
            self.pill(hd, "✎  Editar perfil", self.tela_perfil, kind="primary", outer=U.BG).pack(side="right",
                                                                                              padx=(0, 8))
        holder = tk.Frame(self.body, bg=U.BG)
        holder.pack(fill="both", expand=True, padx=18, pady=(0, 12))
        carregando = tk.Label(holder, text="carregando perfil…", bg=U.BG, fg=U.MUTED, font=(U.FONT, 10))
        carregando.pack(pady=40)
        api = self.api()

        def ok(p):
            if self.tela == "usuario" and holder.winfo_exists():
                carregando.destroy()
                self._pintar_usuario(holder, p, meu)
        self.asy.run(lambda: api.perfil(usuario),
                     ok, lambda e: carregando.configure(text=msg_erro(e), fg=U.ACCENT_TXT))

    def _pintar_usuario(self, holder, p, meu):
        U = self.ui
        # ---- cabecalho: capa no fundo, foto, nome, @, bio, Roblox, desde, posicoes (tudo na cor da pessoa)
        cor = PV.cor_valida(p.get("cor"), U.RED)
        st = p.get("status")
        arroba = "@" + p["usuario"]
        if st:
            import amigos_ui
            arroba += "   ●  " + amigos_ui.STATUS_TXT.get(st, st)
        chips = []
        if p.get("roblox"):
            chips.append((f"🎮 Roblox: {p['roblox']['usuario']}", U.TXT, U.CARD2))
        try:
            desde = dt.date.fromisoformat(p.get("desde", "")).strftime("%d/%m/%Y")
            chips.append((f"📅 desde {desde}", U.MUTED, U.CARD2))
        except ValueError:
            pass
        pos = p.get("posicoes") or {}
        for k, nome in (("foco", "foco"), ("entregas", "entregas"), ("faturamento", "faturamento")):
            n = pos.get(k)
            if n:
                mc = MEDALHA.get(n, U.TXT)
                chips.append((f"#{n} em {nome}", mc, U.mix(U.CARD, mc, 0.12)))
        dados_cartao = dict(p, _linha2=arroba)
        top = PV.CartaoPerfil(holder, U, dados_cartao, cor, cor_de=U.RED, chips=chips,
                              titulo_extra=("VOCÊ", "white", cor) if meu else None)
        top.pack(fill="x")
        self._carregar_cartao(top, p)

        # ---- mapa de foco do ultimo ano
        dias = p.get("dias") or {}
        total = sum(dias.values())
        ndias = sum(1 for v in dias.values() if v > 0)
        atual, maior = sequencias(dias)
        hc = U.RoundCard(holder, padx=20, pady=16, radius=16)
        hc.pack(fill="x", pady=(12, 0))
        hb = hc.body
        h1 = tk.Frame(hb, bg=U.CARD)
        h1.pack(fill="x")
        tk.Label(h1, text=f"{core.fmt_hm(total)} de foco no Blender no último ano", bg=U.CARD, fg=U.TXT,
                 font=(U.TITLE_FONT, 13)).pack(side="left")
        tk.Label(h1, text=f"{ndias} dia{'s' if ndias != 1 else ''} com foco", bg=U.CARD, fg=U.MUTED,
                 font=(U.FONT, 9)).pack(side="right")
        tk.Label(hb, text=f"🔥 sequência atual: {atual} dia{'s' if atual != 1 else ''}   ·   "
                          f"maior sequência: {maior} dia{'s' if maior != 1 else ''}",
                 bg=U.CARD, fg=U.GOLD if atual else U.MUTED, font=(U.FONT, 9), anchor="w").pack(fill="x",
                                                                                               pady=(2, 10))
        rodape = tk.Frame(hb, bg=U.CARD)
        dica = tk.Label(rodape, text="passe o mouse nos quadradinhos", bg=U.CARD, fg="#6a6a73", font=(U.FONT, 8))

        def hover(txt):
            dica.configure(text=txt or "passe o mouse nos quadradinhos", fg=U.TXT if txt else "#6a6a73")
        hm = Heatmap(hb, U, U.CARD, on_hover=hover, cor=cor)
        hm.pack(anchor="w")
        hm.set(dias)
        rodape.pack(fill="x", pady=(8, 0))
        dica.pack(side="left")
        leg = tk.Frame(rodape, bg=U.CARD)
        leg.pack(side="right")
        tk.Label(leg, text="Menos", bg=U.CARD, fg=U.MUTED, font=(U.FONT, 8)).pack(side="left", padx=(0, 4))
        for c_ in heat(U, cor):
            q = tk.Canvas(leg, width=13, height=13, bg=U.CARD, highlightthickness=0)
            U.rounded_rect(q, 0, 0, 12, 12, 3, fill=c_, outline=c_)
            q.pack(side="left", padx=1)
        tk.Label(leg, text="Mais", bg=U.CARD, fg=U.MUTED, font=(U.FONT, 8)).pack(side="left", padx=(4, 0))

        # ---- numeros: este mes e total
        mes, tot = p.get("mes") or {}, p.get("total") or {}
        st = tk.Frame(holder, bg=U.BG)
        st.pack(fill="x", pady=(12, 0))
        tiles = [("FOCO ESTE MÊS", core.fmt_hm(mes.get("foco_seg", 0)), U.TXT,
                  f"total: {core.fmt_hm(tot.get('foco_seg', 0))}"),
                 ("ENTREGAS ESTE MÊS", str(mes.get("entregas", 0)), U.TXT, f"total: {tot.get('entregas', 0)}"),
                 ("FATURADO ESTE MÊS", em_brl(mes.get("faturamento")), U.GREEN, fat_sub(mes.get("faturamento"))),
                 ("FATURADO NO TOTAL", em_brl(tot.get("faturamento")), U.GREEN, fat_sub(tot.get("faturamento")))]
        for i, (lab, val, cor, sub) in enumerate(tiles):
            t = U.StatTile(st, lab, val, cor, sub[:30])
            t.pack(side="left", fill="x", expand=True, padx=(0 if i == 0 else 10, 0))

    # ================================================================ EDITAR PERFIL
    def tela_perfil(self):
        U = self.ui
        self.limpar()
        self.tela = "perfil"
        p = self.perfil or {"usuario": self.conta.usuario, "nome": self.conta.usuario, "bio": "", "cor": U.RED,
                            "avatar": None, "roblox": None, "discord_webhook_configurado": False,
                            "avisar_discord": True}
        hd = tk.Frame(self.body, bg=U.BG)
        hd.pack(fill="x", padx=18, pady=(0, 10))
        self.pill(hd, "←  Voltar ao perfil", lambda: self.tela_usuario(), outer=U.BG).pack(side="left")
        tk.Label(hd, text="EDITAR PERFIL", bg=U.BG, fg=U.TXT, font=(U.TITLE_FONT, 15)).pack(side="left", padx=(14, 0))

        # area rolavel
        holder = tk.Frame(self.body, bg=U.BG)
        holder.pack(fill="both", expand=True, padx=(18, 8), pady=(0, 14))
        cv = tk.Canvas(holder, bg=U.BG, highlightthickness=0)
        cv.pack(side="left", fill="both", expand=True)
        inner = tk.Frame(cv, bg=U.BG)
        wid = cv.create_window(0, 0, window=inner, anchor="nw")
        cv.bind("<Configure>", lambda e: cv.itemconfigure(wid, width=e.width - 10))
        inner.bind("<Configure>", lambda e: cv.configure(scrollregion=(0, 0, cv.winfo_width(),
                                                                       inner.winfo_reqheight())))
        cv.yview_moveto(0)
        self.scroll = cv

        def secao(titulo, sub=""):
            c = U.RoundCard(inner, radius=16, padx=20, pady=16)
            c.pack(fill="x", pady=(0, 12))
            h = tk.Frame(c.body, bg=U.CARD)
            h.pack(fill="x")
            self.kicker(h, titulo).pack(side="left")
            if sub:
                tk.Label(h, text=sub, bg=U.CARD, fg="#6a6a73", font=(U.FONT, 8)).pack(side="right")
            return c.body

        def status(master):
            lb = tk.Label(master, text="", bg=U.CARD, fg=U.MUTED, font=(U.FONT, 9), anchor="w", justify="left",
                          wraplength=640)
            lb.pack(fill="x", pady=(8, 0))
            return lb

        def ok_msg(lb, txt):
            lb.configure(text="✔ " + txt, fg=U.GREEN)

        def erro_msg(lb):
            return lambda e: lb.configure(text="✖ " + msg_erro(e), fg=U.ACCENT_TXT)

        def atualizou(lb, txt):
            def f(perfil):
                mes, pos = (self.perfil or {}).get("mes"), (self.perfil or {}).get("posicoes")
                self.perfil = dict(perfil, mes=mes, posicoes=pos)
                ok_msg(lb, txt)
                pintar_foto()
            return f

        # ---- foto, nome, bio, cor
        b = secao("FOTO E NOME", "foto: PNG ou GIF (animado vale) até 1 MB")
        row = tk.Frame(b, bg=U.CARD)
        row.pack(fill="x", pady=(12, 0))
        fc = tk.Canvas(row, width=104, height=104, bg=U.CARD, highlightthickness=0)
        fc.pack(side="left", padx=(0, 18))

        def pintar_foto():
            pp = self.perfil or p
            self.avatar(fc, pp.get("avatar"), pp.get("nome"), pp.get("cor"), 104, U.CARD)
        pintar_foto()
        col = tk.Frame(row, bg=U.CARD)
        col.pack(side="left", fill="x", expand=True)
        e_nome = self.campo(col, "NOME DE EXIBIÇÃO", p.get("nome", ""))
        e_bio = self.campo(col, "BIO (aparece no seu perfil)", p.get("bio", ""))
        fb = tk.Frame(b, bg=U.CARD)
        fb.pack(fill="x", pady=(10, 0))
        lb_foto = None

        def escolher_foto():
            path = filedialog.askopenfilename(parent=self.root, title="Foto de perfil",
                                              filetypes=[("Imagens PNG ou GIF", "*.png *.gif")])
            if not path:
                return
            try:
                with open(path, "rb") as f:
                    dados = f.read(1024 * 1024 + 1)
            except OSError as ex:
                lb_foto.configure(text=f"✖ Não consegui abrir: {ex}", fg=U.ACCENT_TXT)
                return
            if len(dados) > 1024 * 1024:
                lb_foto.configure(text="✖ Foto grande demais (máx. 1 MB). Diminua e tente de novo.",
                                  fg=U.ACCENT_TXT)
                return
            lb_foto.configure(text="enviando foto…", fg=U.MUTED)
            api = self.api()
            self.asy.run(lambda: api.enviar_foto(dados), atualizou(lb_foto, "Foto atualizada."), erro_msg(lb_foto))

        def remover_foto():
            api = self.api()
            self.asy.run(api.remover_foto, atualizou(lb_foto, "Foto removida (se tiver Roblox, usamos o avatar)."),
                         erro_msg(lb_foto))
        self.pill(fb, "Escolher foto…", escolher_foto).pack(side="left")
        self.pill(fb, "Remover foto", remover_foto).pack(side="left", padx=(8, 0))
        tk.Label(fb, text="COR", bg=U.CARD, fg=U.MUTED, font=(U.MONO, 7, "bold")).pack(side="left", padx=(18, 6))
        self._cor = p.get("cor") or U.RED
        sw = {}

        def pintar_cores():
            for c_, w in sw.items():
                w.delete("all")
                w.create_oval(3, 3, 21, 21, fill=c_, outline="white" if c_ == self._cor else c_, width=2)

        for c_ in U.AVATAR_COLORS:
            w = tk.Canvas(fb, width=24, height=24, bg=U.CARD, highlightthickness=0, cursor="hand2")
            w.pack(side="left", padx=1)
            w.bind("<Button-1>", lambda e, c_=c_: (setattr(self, "_cor", c_), pintar_cores()))
            sw[c_.lower()] = w
        self._cor = self._cor.lower()
        pintar_cores()
        lb_foto = status(b)

        def salvar_basico():
            api = self.api()
            dados = {"nome": e_nome.get().strip(), "bio": e_bio.get().strip(), "cor": self._cor}
            lb_foto.configure(text="salvando…", fg=U.MUTED)
            self.asy.run(lambda: api.atualizar(**dados), atualizou(lb_foto, "Perfil salvo."), erro_msg(lb_foto))
        self.pill(b, "Salvar nome, bio e cor", salvar_basico, kind="primary").pack(anchor="w", pady=(10, 0))

        # ---- capa (fundo do cartao do perfil)
        b = secao("CAPA DO PERFIL", "PNG ou GIF (animado vale) até 2 MB")
        tk.Label(b, text="Aparece no fundo do quadro do topo do seu perfil, para todo mundo que abrir. "
                         "A cor escolhida acima pinta o resto do perfil. Formato bom: bem largo (ex.: 1500 x 300).",
                 bg=U.CARD, fg=U.MUTED, font=(U.FONT, 9), wraplength=640, justify="left", anchor="w").pack(
            fill="x", pady=(8, 0))
        cb = tk.Frame(b, bg=U.CARD)
        cb.pack(fill="x", pady=(10, 0))
        lb_capa = None

        def capa_txt():
            return "Você tem uma capa." if (self.perfil or p).get("capa") else "Sem capa (o topo usa a sua cor)."

        def escolher_capa():
            path = filedialog.askopenfilename(parent=self.root, title="Capa do perfil",
                                              filetypes=[("Imagens PNG ou GIF", "*.png *.gif")])
            if not path:
                return
            try:
                with open(path, "rb") as f:
                    dados = f.read(2 * 1024 * 1024 + 1)
            except OSError as ex:
                lb_capa.configure(text=f"✖ Não consegui abrir: {ex}", fg=U.ACCENT_TXT)
                return
            if len(dados) > 2 * 1024 * 1024:
                lb_capa.configure(text="✖ Capa grande demais (máx. 2 MB). Diminua e tente de novo.", fg=U.ACCENT_TXT)
                return
            lb_capa.configure(text="enviando capa…", fg=U.MUTED)
            api = self.api()
            self.asy.run(lambda: api.enviar_capa(dados), atualizou(lb_capa, "Capa atualizada. Veja no seu perfil."),
                         erro_msg(lb_capa))

        def remover_capa():
            api = self.api()
            self.asy.run(api.remover_capa, atualizou(lb_capa, "Capa removida."), erro_msg(lb_capa))
        self.pill(cb, "Escolher capa…", escolher_capa).pack(side="left")
        self.pill(cb, "Remover capa", remover_capa).pack(side="left", padx=(8, 0))
        lb_capa = status(b)
        lb_capa.configure(text=capa_txt())

        # ---- Roblox
        b = secao("ROBLOX", "aparece o rosto do seu avatar")
        rr = tk.Frame(b, bg=U.CARD)
        rr.pack(fill="x")
        e_rbx = self.campo(rr, "SEU USUÁRIO DO ROBLOX", (p.get("roblox") or {}).get("usuario", ""))
        rb = tk.Frame(b, bg=U.CARD)
        rb.pack(fill="x", pady=(10, 0))
        lb_rbx = None

        def salvar_rbx(nome=None):
            nome = e_rbx.get().strip() if nome is None else nome
            lb_rbx.configure(text="procurando no Roblox…" if nome else "removendo…", fg=U.MUTED)
            api = self.api()

            def ok(perfil):
                atualizou(lb_rbx, "")(perfil)
                r = perfil.get("roblox")
                lb_rbx.configure(text=(f"✔ Ligado ao Roblox: {r['usuario']} ({r['nome']}). "
                                       "Sem foto própria, o ranking mostra seu avatar.") if r else "✔ Roblox removido.",
                                 fg=U.GREEN)
            self.asy.run(lambda: api.atualizar(roblox=nome), ok, erro_msg(lb_rbx))
        self.pill(rb, "Buscar e salvar", salvar_rbx, kind="primary").pack(side="left")
        self.pill(rb, "Remover", lambda: salvar_rbx("")).pack(side="left", padx=(8, 0))
        lb_rbx = status(b)
        if p.get("roblox"):
            lb_rbx.configure(text=f"Ligado a {p['roblox']['usuario']} ({p['roblox']['nome']}).")
        e_rbx.bind("<Return>", lambda e: salvar_rbx())

        # ---- Discord
        b = secao("DISCORD", "o link fica só no servidor e nunca aparece de novo")
        e_wh = self.campo(b, "LINK DO WEBHOOK (Discord › canal › Integrações › Webhooks › Copiar URL)", show="•")
        db = tk.Frame(b, bg=U.CARD)
        db.pack(fill="x", pady=(10, 0))
        lb_wh = None

        def salvar_wh(url=None):
            url = e_wh.get().strip() if url is None else url
            if url and not core.valid_webhook(url):
                lb_wh.configure(text="✖ Isso não parece um link de webhook do Discord.", fg=U.ACCENT_TXT)
                return
            api = self.api()

            def ok(perfil):
                e_wh.delete(0, "end")
                atualizou(lb_wh, "Webhook salvo." if url else "Webhook removido.")(perfil)
            self.asy.run(lambda: api.atualizar(discord_webhook=url), ok, erro_msg(lb_wh))

        def colar():
            try:
                e_wh.delete(0, "end")
                e_wh.insert(0, self.root.clipboard_get().strip())
            except tk.TclError:
                pass

        def testar():
            lb_wh.configure(text="mandando teste…", fg=U.MUTED)
            api = self.api()
            self.asy.run(api.testar_discord, lambda r: ok_msg(lb_wh, "Mensagem de teste enviada no Discord."),
                         erro_msg(lb_wh))
        self.pill(db, "Colar", colar).pack(side="left")
        self.pill(db, "Salvar", salvar_wh, kind="primary").pack(side="left", padx=(8, 0))
        if core.valid_webhook(self.app.cfg.get("webhook_url")):
            self.pill(db, "Usar o mesmo do app", lambda: salvar_wh(self.app.cfg["webhook_url"])).pack(
                side="left", padx=(8, 0))
        self.pill(db, "Testar", testar).pack(side="left", padx=(8, 0))
        self.pill(db, "Remover", lambda: salvar_wh("")).pack(side="left", padx=(8, 0))
        tr = tk.Frame(b, bg=U.CARD)
        tr.pack(fill="x", pady=(12, 0))
        tk.Label(tr, text="Avisar no Discord quando eu subir no ranking", bg=U.CARD, fg=U.TXT,
                 font=(U.FONT, 10)).pack(side="left")

        def avisar(v):
            api = self.api()
            self.asy.run(lambda: api.atualizar(avisar_discord=v),
                         atualizou(lb_wh, "Avisos ligados." if v else "Avisos desligados."), erro_msg(lb_wh))
        U.Toggle(tr, p.get("avisar_discord", True), avisar).pack(side="right")
        lb_wh = status(b)
        lb_wh.configure(text="✔ Webhook configurado." if p.get("discord_webhook_configurado") else "Sem webhook.")

        # ---- API
        b = secao("API PARA INTEGRAR", "bots, sites, planilhas")
        tk.Label(b, text="Crie um token para outro programa ler seu perfil e mandar estatísticas:\n"
                         "cabeçalho  Authorization: Bearer <token>   ·   documentação em servidor\\API.md",
                 bg=U.CARD, fg=U.MUTED, font=(U.FONT, 9), justify="left", anchor="w").pack(fill="x", pady=(8, 0))
        self.tok_box = tk.Frame(b, bg=U.CARD)
        self.tok_box.pack(fill="x", pady=(8, 0))
        tb = tk.Frame(b, bg=U.CARD)
        tb.pack(fill="x", pady=(6, 0))
        lb_tok = None

        def listar():
            api = self.api()

            def ok(toks):
                if not self.tok_box.winfo_exists():
                    return
                for ch in self.tok_box.winfo_children():
                    ch.destroy()
                if not toks:
                    tk.Label(self.tok_box, text="Nenhum token criado.", bg=U.CARD, fg="#6a6a73",
                             font=(U.FONT, 9)).pack(anchor="w")
                for t in toks:
                    r_ = tk.Frame(self.tok_box, bg=U.CARD)
                    r_.pack(fill="x", pady=2)
                    tk.Label(r_, text=f"🔑 {t['nome']}", bg=U.CARD, fg=U.TXT, font=(U.FONT, 9, "bold")).pack(
                        side="left")
                    uso = f"usado {t['usado'][:16].replace('T', ' ')}" if t.get("usado") else "nunca usado"
                    tk.Label(r_, text=f"  criado {t['criado'][:10]} · {uso}", bg=U.CARD, fg=U.MUTED,
                             font=(U.MONO, 8)).pack(side="left")
                    self.pill(r_, "apagar", lambda tid=t["id"]: apagar(tid), kind="danger", size=8, padx=8,
                              pady=2).pack(side="right")
            self.asy.run(api.tokens, ok, erro_msg(lb_tok))

        def apagar(tid):
            if messagebox.askyesno("Apagar token", "Apagar este token? O que usa ele para de funcionar.",
                                   parent=self.root):
                api = self.api()
                self.asy.run(lambda: api.apagar_token(tid), lambda r: listar(), erro_msg(lb_tok))

        def criar():
            nome = simpledialog.askstring("Novo token", "Nome do token (ex.: bot do Discord):", parent=self.root)
            if not nome:
                return
            api = self.api()
            self.asy.run(lambda: api.criar_token(nome.strip()), lambda r: (self._mostrar_token(r), listar()),
                         erro_msg(lb_tok))
        self.pill(tb, "+ Criar token", criar, kind="primary").pack(side="left")
        lb_tok = status(b)
        listar()

        # ---- e-mail e seguranca
        b = secao("E-MAIL E SEGURANÇA", "recuperar a senha · verificação em 2 etapas")
        lb_mail_info = tk.Label(b, text="", bg=U.CARD, fg=U.TXT, font=(U.FONT, 10), anchor="w", justify="left",
                                wraplength=640)
        lb_mail_info.pack(fill="x", pady=(8, 0))
        mb = tk.Frame(b, bg=U.CARD)
        mb.pack(fill="x", pady=(10, 0))
        lb_mail = None
        tg_box = tk.Frame(b, bg=U.CARD)
        tg_box.pack(fill="x", pady=(10, 0))

        def pintar_email():
            for w in mb.winfo_children() + tg_box.winfo_children():
                w.destroy()
            pf = self.perfil or p
            email, ok_ = pf.get("email") or "", pf.get("email_verificado")
            if not email:
                lb_mail_info.configure(text="Sua conta ainda não tem e-mail. Sem ele não dá para recuperar a senha.",
                                       fg=U.ACCENT_TXT)
            else:
                lb_mail_info.configure(text=f"{email}  ·  " + ("✔ confirmado" if ok_ else "⚠ não confirmado"),
                                       fg=U.GREEN if ok_ else U.ACCENT_TXT)
            self.pill(mb, "Trocar e-mail" if email else "Colocar e-mail", trocar_email,
                      kind="ghost" if email else "primary").pack(side="left")
            if email and not ok_:
                self.pill(mb, "Confirmar com o código", confirmar).pack(side="left", padx=(8, 0))
                self.pill(mb, "Mandar código de novo", reenviar).pack(side="left", padx=(8, 0))
            if ok_:
                tk.Label(tg_box, text="Verificação em 2 etapas (código no e-mail ao entrar)", bg=U.CARD, fg=U.TXT,
                         font=(U.FONT, 10)).pack(side="left")
                U.Toggle(tg_box, bool(pf.get("dois_fatores")), mudar_2fa).pack(side="right")

        def guardar(**campos):
            self.perfil = dict(self.perfil or p, **campos)
            pintar_email()

        def trocar_email():
            novo = simpledialog.askstring("E-mail da conta", "Seu e-mail:", parent=self.root,
                                          initialvalue=(self.perfil or p).get("email") or "")
            if not novo or not novo.strip():
                return
            api = self.api()

            def ok(r):
                guardar(email=r.get("email") or novo.strip().lower(), email_verificado=bool(r.get("email_verificado")))
                if r.get("email_verificado"):
                    ok_msg(lb_mail, "E-mail confirmado.")
                else:
                    ok_msg(lb_mail, "Mandamos um código para o e-mail novo.")
                    confirmar()
            lb_mail.configure(text="Mandando o código…", fg=U.MUTED)
            self.asy.run(lambda: api.definir_email(novo.strip()), ok, erro_msg(lb_mail))

        def confirmar():
            cod = simpledialog.askstring("Confirmar e-mail", "Código de 6 dígitos que chegou no e-mail:",
                                         parent=self.root)
            if not cod:
                return
            api = self.api()

            def ok(r):
                guardar(email_verificado=True, dois_fatores=bool(r.get("dois_fatores")))
                ok_msg(lb_mail, "E-mail confirmado. A verificação em 2 etapas está ligada.")
            self.asy.run(lambda: api.verificar_email(cod.strip()), ok, erro_msg(lb_mail))

        def reenviar():
            api = self.api()
            self.asy.run(api.reenviar_email, lambda r: ok_msg(lb_mail, "Mandamos um código novo."), erro_msg(lb_mail))

        def mudar_2fa(v):
            senha = ""
            if not v:
                senha = simpledialog.askstring("Desligar verificação em 2 etapas", "Digite sua senha para desligar:",
                                               show="•", parent=self.root)
                if not senha:
                    pintar_email()
                    return
            api = self.api()

            def falhou(e):
                erro_msg(lb_mail)(e)
                pintar_email()
            self.asy.run(lambda: api.seguranca(v, senha),
                         lambda r: (guardar(dois_fatores=bool(r.get("dois_fatores"))),
                                    ok_msg(lb_mail, "Verificação em 2 etapas " + ("ligada." if v else "desligada."))),
                         falhou)
        lb_mail = status(b)
        pintar_email()

        # ---- conta
        b = secao("CONTA", "@" + p["usuario"])
        cb = tk.Frame(b, bg=U.CARD)
        cb.pack(fill="x", pady=(10, 0))
        lb_conta = None

        def trocar_senha():
            atual = simpledialog.askstring("Trocar senha", "Senha atual:", show="•", parent=self.root)
            if not atual:
                return
            nova = simpledialog.askstring("Trocar senha", "Senha nova (mín. 6):", show="•", parent=self.root)
            if not nova:
                return
            if nova != simpledialog.askstring("Trocar senha", "Repita a senha nova:", show="•", parent=self.root):
                lb_conta.configure(text="✖ As senhas não são iguais.", fg=U.ACCENT_TXT)
                return
            api = self.api()
            self.asy.run(lambda: api.trocar_senha(atual, nova),
                         lambda r: ok_msg(lb_conta, "Senha trocada. Outros aparelhos foram desconectados."),
                         erro_msg(lb_conta))

        def excluir():
            if not messagebox.askyesno("Excluir conta", "Excluir sua conta do ranking?\n\nSeu perfil, foto e "
                                       "posições somem do servidor e não dá para desfazer.\n(As comissões do app "
                                       "continuam no seu PC.)", icon="warning", parent=self.root):
                return
            senha = simpledialog.askstring("Excluir conta", "Digite sua senha para confirmar:", show="•",
                                           parent=self.root)
            if not senha:
                return
            api = self.api()

            def ok(r):
                self.conta.saiu()
                self.perfil = None
                self.tela_login(erro="Conta excluída.")
            self.asy.run(lambda: api.excluir_conta(senha), ok, erro_msg(lb_conta))
        self.pill(cb, "Trocar senha", trocar_senha).pack(side="left")
        self.pill(cb, "Sair da conta", self.sair_conta).pack(side="left", padx=(8, 0))
        self.pill(cb, "Excluir conta", excluir, kind="danger").pack(side="right")
        lb_conta = status(b)
        self.root.after(50, lambda: cv.winfo_exists() and cv.yview_moveto(0))

    def _mostrar_token(self, r):
        U = self.ui
        d = tk.Toplevel(self.root)
        d.title("Token criado")
        d.configure(bg=U.BG)
        d.transient(self.root)
        d.resizable(False, False)
        try:
            U.winapi.dark_titlebar(d)
        except Exception:
            pass
        c = U.RoundCard(d, padx=22, pady=18, radius=16, hud=True, outer=U.BG)
        c.configure(width=560)
        c.pack(padx=16, pady=16)
        tk.Label(c.body, text=f"🔑 Token \"{r['nome']}\"", bg=U.CARD, fg=U.TXT, font=(U.TITLE_FONT, 13)).pack(
            anchor="w")
        tk.Label(c.body, text="Copie agora: ele não aparece de novo. Trate como senha (não poste em lugar público).",
                 bg=U.CARD, fg=U.ORANGE, font=(U.FONT, 9), wraplength=500, justify="left").pack(anchor="w",
                                                                                               pady=(4, 10))
        e = U.entry(c.body, r["token"], 60)
        e.configure(state="readonly", readonlybackground=U.SURFACE)
        e.pack(fill="x", ipady=5)
        bb = tk.Frame(c.body, bg=U.CARD)
        bb.pack(fill="x", pady=(12, 0))

        def copiar():
            d.clipboard_clear()
            d.clipboard_append(r["token"])
            cp.set_text("✔ Copiado")
        cp = self.pill(bb, "Copiar", copiar, kind="primary")
        cp.pack(side="left")
        self.pill(bb, "Fechar", d.destroy).pack(side="right")
        d.grab_set()


# ------------------------------------------------------------------ tela de entrada do app
class LoginGate:
    """Cobre a janela toda ate a pessoa entrar (ou criar conta) no RADEON."""

    pill = RankPanel.pill
    campo = RankPanel.campo

    def __init__(self, app, ui):
        self.app, self.ui, self.conta, self.root = app, ui, app.conta, app.root
        self.frame = tk.Frame(app.root, bg=ui.BG)
        self.frame.place(x=0, y=0, relwidth=1, relheight=1)
        self.frame.lift()
        self.asy = _Async(self.frame)

    def fechar(self):
        try:
            self.frame.destroy()
        except tk.TclError:
            pass

    def mostrar(self, modo="entrar", erro=""):
        U = self.ui
        for ch in self.frame.winfo_children():
            ch.destroy()
        self.frame.lift()
        wrap = tk.Frame(self.frame, bg=U.BG)
        wrap.place(relx=0.5, rely=0.48, anchor="center")

        marca = tk.Frame(wrap, bg=U.BG)
        marca.pack()
        logo = tk.Canvas(marca, width=46, height=46, bg=U.BG, highlightthickness=0)
        logo.create_oval(3, 3, 43, 43, outline=U.RED, width=4)
        logo.create_line(23, 23, 23, 11, fill=U.TXT, width=3, capstyle="round")
        logo.create_line(23, 23, 32, 23, fill=U.TXT, width=3, capstyle="round")
        logo.pack(side="left", padx=(0, 12))
        tk.Label(marca, text="RADE", bg=U.BG, fg=U.TXT, font=(U.NUM_FONT, 34, "bold"), bd=0, padx=0).pack(side="left")
        tk.Label(marca, text="ON", bg=U.BG, fg=U.RED, font=(U.NUM_FONT, 34, "bold"), bd=0, padx=0).pack(side="left")
        tk.Label(wrap, text="✛  FOCO NO BLENDER · COMISSÕES · RANKING", bg=U.BG, fg=U.ACCENT_TXT,
                 font=(U.MONO, 8, "bold")).pack(pady=(2, 18))

        card = U.RoundCard(wrap, padx=30, pady=24, radius=18, hud=True, outer=U.BG)
        card.configure(width=440)
        card.pack()
        b = card.body
        tk.Label(b, text="Entrar na sua conta" if modo == "entrar" else "Criar sua conta", bg=U.CARD, fg=U.TXT,
                 font=(U.TITLE_FONT, 16), anchor="w").pack(fill="x")
        tk.Label(b, text=("Sua conta guarda seu perfil e sua posição no ranking de foco, entregas e faturamento."
                          if modo == "entrar" else
                          "Leva 10 segundos. Seu nome aparece no ranking; o resto fica no seu PC."),
                 bg=U.CARD, fg=U.MUTED, font=(U.FONT, 9), wraplength=370, justify="left", anchor="w").pack(
            fill="x", pady=(4, 12))
        seg = tk.Frame(b, bg=U.CARD)
        seg.pack(fill="x")
        for m, txt in (("entrar", "Entrar"), ("criar", "Criar conta")):
            self.pill(seg, txt, lambda m=m: self.mostrar(m), kind="primary" if m == modo else "ghost",
                      padx=18, pady=6).pack(side="left", padx=(0, 8))

        e_user = self.campo(b, "USUÁRIO", self.conta.usuario if modo == "entrar" else "")
        e_nome = self.campo(b, "NOME QUE APARECE NO RANKING") if modo == "criar" else None
        e_email = self.campo(b, "E-MAIL  (para confirmar a conta e recuperar a senha)") if modo == "criar" else None
        e_senha = self.campo(b, "SENHA" + ("  (mín. 6)" if modo == "criar" else ""), show="•")
        e_senha2 = self.campo(b, "REPITA A SENHA", show="•") if modo == "criar" else None
        lbl = tk.Label(b, text=erro, bg=U.CARD, fg=U.ACCENT_TXT, font=(U.FONT, 9, "bold"), wraplength=370,
                       justify="left")
        lbl.pack(anchor="w", pady=(10, 0))
        pasta = self.app.servidor_dir

        def enviar(e=None):
            u, s_ = e_user.get().strip(), e_senha.get()
            if not u or not s_:
                lbl.configure(text="Preencha usuário e senha.", fg=U.ACCENT_TXT)
                return
            if modo == "criar" and s_ != e_senha2.get():
                lbl.configure(text="As senhas não são iguais.", fg=U.ACCENT_TXT)
                return
            email = e_email.get().strip() if e_email else ""
            if modo == "criar" and ("@" not in email or "." not in email.split("@")[-1]):
                lbl.configure(text="Coloque um e-mail válido (é por ele que você recupera a senha).",
                              fg=U.ACCENT_TXT)
                return
            if getattr(lbl, "_ocupado", False):
                return
            lbl._ocupado = True
            lbl.configure(text="Conectando…", fg=U.MUTED)
            serv = self.conta.servidor
            api = rc.Api(serv)
            nome = e_nome.get().strip() if e_nome else ""

            def fn():
                rc.garantir_servidor(serv, pasta)
                return api.registrar(u, s_, nome, email) if modo == "criar" else api.entrar(u, s_)

            def ok(res):
                if res.get("dois_fatores"):              # verificacao em 2 etapas: codigo no e-mail
                    self.mostrar_codigo_login(u, s_, res)
                    return
                self.conta.entrou(res["perfil"]["usuario"], res["token"])
                if res.get("verificar_email") or res.get("aviso"):
                    self.mostrar_verificar_email(res)
                    return
                self.app.entrou_no_app(res["perfil"])

            def falhou(ex):
                lbl._ocupado = False
                lbl.configure(text=msg_erro(ex), fg=U.ACCENT_TXT)
            self.asy.run(fn, ok, falhou)
        self.enviar = enviar

        self.pill(b, "Entrar" if modo == "entrar" else "Criar minha conta", enviar, kind="primary", size=11,
                  pady=9, width=380).pack(pady=(12, 0))
        if modo == "entrar":
            esq = tk.Label(b, text="Esqueci minha senha", bg=U.CARD, fg=U.ACCENT_TXT, font=(U.FONT, 9, "bold"),
                           cursor="hand2")
            esq.pack(pady=(10, 0))
            esq.bind("<Button-1>", lambda e: self.mostrar_recuperar(e_user.get().strip()))
        for e in (e_user, e_nome, e_email, e_senha, e_senha2):
            if e is not None:
                e.bind("<Return>", enviar)

        def focar():
            try:
                (e_user if not e_user.get() else e_senha).focus_set()
            except tk.TclError:
                pass
        self.root.after(80, focar)

        sv = tk.Frame(wrap, bg=U.BG)
        sv.pack(fill="x", pady=(14, 0))
        local = rc.servidor_local(self.conta.servidor)
        tk.Label(sv, text=("servidor deste PC" if local else "servidor") + "  ·  " + self.conta.servidor,
                 bg=U.BG, fg="#5a5a63", font=(U.MONO, 8)).pack(side="left")
        trocar = tk.Label(sv, text="trocar", bg=U.BG, fg=U.ACCENT_TXT, font=(U.FONT, 8, "bold"), cursor="hand2")
        trocar.pack(side="right")
        if not local and not self.conta.servidor.startswith("https://"):
            tk.Label(wrap, text="⚠ Servidor sem HTTPS: a senha viaja sem proteção. Use https:// na internet.",
                     bg=U.BG, fg=U.ORANGE, font=(U.FONT, 8)).pack(anchor="w", pady=(4, 0))

        def mudar(e=None):
            novo = simpledialog.askstring("Servidor do RADEON", "Endereço do servidor (ex.: https://meu-radeon."
                                          "onrender.com ou http://127.0.0.1:8765):", initialvalue=self.conta.servidor,
                                          parent=self.root)
            if novo is None:
                return
            novo = novo.strip().rstrip("/")
            if not rc.servidor_valido(novo):
                messagebox.showerror("Servidor", "Endereço inválido. Comece com http:// ou https://",
                                     parent=self.root)
                return
            self.conta.servidor = novo
            self.conta.servidor_escolhido = True
            self.conta.salvar()
            self.mostrar(modo)
        trocar.bind("<Button-1>", mudar)

    # ---- telas extras: codigo do e-mail, confirmar e-mail, esqueci a senha
    def _cartao(self, titulo, texto):
        """Limpa a tela e devolve (corpo do cartao, label de mensagem)."""
        U = self.ui
        for ch in self.frame.winfo_children():
            ch.destroy()
        self.frame.lift()
        wrap = tk.Frame(self.frame, bg=U.BG)
        wrap.place(relx=0.5, rely=0.46, anchor="center")
        marca = tk.Frame(wrap, bg=U.BG)
        marca.pack(pady=(0, 16))
        tk.Label(marca, text="RADE", bg=U.BG, fg=U.TXT, font=(U.NUM_FONT, 26, "bold"), bd=0, padx=0).pack(side="left")
        tk.Label(marca, text="ON", bg=U.BG, fg=U.RED, font=(U.NUM_FONT, 26, "bold"), bd=0, padx=0).pack(side="left")
        card = U.RoundCard(wrap, padx=30, pady=24, radius=18, hud=True, outer=U.BG)
        card.configure(width=440)
        card.pack()
        b = card.body
        tk.Label(b, text=titulo, bg=U.CARD, fg=U.TXT, font=(U.TITLE_FONT, 16), anchor="w").pack(fill="x")
        tk.Label(b, text=texto, bg=U.CARD, fg=U.MUTED, font=(U.FONT, 9), wraplength=370, justify="left",
                 anchor="w").pack(fill="x", pady=(4, 4))
        lbl = tk.Label(b, text="", bg=U.CARD, fg=U.ACCENT_TXT, font=(U.FONT, 9, "bold"), wraplength=370,
                       justify="left")
        return b, lbl

    def _rodar(self, lbl, fn, ok, carregando="Conferindo…"):
        if getattr(lbl, "_ocupado", False):
            return
        lbl._ocupado = True
        lbl.configure(text=carregando, fg=self.ui.MUTED)

        def deu(r):
            lbl._ocupado = False
            ok(r)

        def falhou(ex):
            lbl._ocupado = False
            lbl.configure(text=msg_erro(ex), fg=self.ui.ACCENT_TXT)
        self.asy.run(fn, deu, falhou)

    def _link(self, master, txt, cmd):
        U = self.ui
        lk = tk.Label(master, text=txt, bg=U.CARD, fg=U.ACCENT_TXT, font=(U.FONT, 9, "bold"), cursor="hand2")
        lk.bind("<Button-1>", lambda e: cmd())
        return lk

    def mostrar_codigo_login(self, usuario, senha, res):
        U = self.ui
        b, lbl = self._cartao("Verificação em 2 etapas",
                              f"Mandamos um código de 6 dígitos para {res.get('email') or 'o seu e-mail'}. "
                              "Ele vale por 10 minutos.")
        e_cod = self.campo(b, "CÓDIGO")
        lbl.pack(anchor="w", pady=(10, 0))
        api = rc.Api(self.conta.servidor)
        estado = {"desafio": res.get("desafio")}

        def entrar(e=None):
            cod = e_cod.get().strip()

            def ok(r):
                self.conta.entrou(r["perfil"]["usuario"], r["token"])
                self.app.entrou_no_app(r["perfil"])
            self._rodar(lbl, lambda: api.entrar_codigo(estado["desafio"], cod), ok)

        def de_novo():
            def ok(r):
                estado["desafio"] = r.get("desafio") or estado["desafio"]
                lbl.configure(text="Mandamos um código novo.", fg=U.GREEN)
            self._rodar(lbl, lambda: api.entrar(usuario, senha), ok, "Mandando…")
        self.pill(b, "Entrar", entrar, kind="primary", size=11, pady=9, width=380).pack(pady=(12, 0))
        lk = tk.Frame(b, bg=U.CARD)
        lk.pack(fill="x", pady=(10, 0))
        self._link(lk, "Mandar o código de novo", de_novo).pack(side="left")
        self._link(lk, "Voltar", lambda: self.mostrar("entrar")).pack(side="right")
        e_cod.bind("<Return>", entrar)
        self.root.after(80, lambda: e_cod.winfo_exists() and e_cod.focus_set())

    def mostrar_verificar_email(self, res):
        """Logo depois de criar a conta: confirma o e-mail com o codigo (ou deixa para depois)."""
        U = self.ui
        perfil = res["perfil"]
        b, lbl = self._cartao("Confirme seu e-mail",
                              f"Mandamos um código para {perfil.get('email') or 'o seu e-mail'}. Confirmando, "
                              "você consegue recuperar a senha e a conta ganha verificação em 2 etapas.")
        e_cod = self.campo(b, "CÓDIGO")
        lbl.pack(anchor="w", pady=(10, 0))
        if res.get("aviso"):
            lbl.configure(text=res["aviso"], fg=U.ACCENT_TXT)
        api = rc.Api(self.conta.servidor, self.conta.token)

        def confirmar(e=None):
            cod = e_cod.get().strip()

            def ok(r):
                perfil.update(email_verificado=True, dois_fatores=bool(r.get("dois_fatores")))
                self.app.entrou_no_app(perfil)
            self._rodar(lbl, lambda: api.verificar_email(cod), ok)

        def de_novo():
            self._rodar(lbl, api.reenviar_email, lambda r: lbl.configure(text="Mandamos um código novo.",
                                                                       fg=U.GREEN), "Mandando…")
        self.pill(b, "Confirmar e-mail", confirmar, kind="primary", size=11, pady=9, width=380).pack(pady=(12, 0))
        lk = tk.Frame(b, bg=U.CARD)
        lk.pack(fill="x", pady=(10, 0))
        self._link(lk, "Mandar o código de novo", de_novo).pack(side="left")
        self._link(lk, "Fazer depois", lambda: self.app.entrou_no_app(perfil)).pack(side="right")
        e_cod.bind("<Return>", confirmar)
        self.root.after(80, lambda: e_cod.winfo_exists() and e_cod.focus_set())

    def mostrar_recuperar(self, login=""):
        U = self.ui
        b, lbl = self._cartao("Recuperar a senha",
                              "Digite seu usuário ou e-mail. Se a conta tiver e-mail confirmado, chega um código "
                              "para você criar uma senha nova.")
        e_login = self.campo(b, "USUÁRIO OU E-MAIL", login)
        passo2 = tk.Frame(b, bg=U.CARD)
        lbl.pack(anchor="w", pady=(10, 0))
        campos = {}
        api = rc.Api(self.conta.servidor)

        def pedir(e=None):
            lg = e_login.get().strip()
            if not lg:
                lbl.configure(text="Digite seu usuário ou e-mail.", fg=U.ACCENT_TXT)
                return

            def ok(r):
                lbl.configure(text=(f"Código mandado para {r['email']}." if r.get("email") else r.get("msg", "")),
                              fg=U.GREEN)
                if not campos:
                    passo2.pack(fill="x", before=lbl)
                    campos["cod"] = self.campo(passo2, "CÓDIGO DO E-MAIL")
                    campos["nova"] = self.campo(passo2, "SENHA NOVA  (mín. 6)", show="•")
                    campos["nova2"] = self.campo(passo2, "REPITA A SENHA NOVA", show="•")
                    bt.set_text("Trocar a senha e entrar")
                    campos["cod"].focus_set()
            self._rodar(lbl, lambda: api.esqueci_senha(lg), ok, "Mandando…")

        def trocar(e=None):
            if not campos:
                return pedir()
            nova = campos["nova"].get()
            if nova != campos["nova2"].get():
                lbl.configure(text="As senhas não são iguais.", fg=U.ACCENT_TXT)
                return
            lg, cod = e_login.get().strip(), campos["cod"].get().strip()

            def ok(r):
                self.conta.entrou(r["perfil"]["usuario"], r["token"])
                self.app.entrou_no_app(r["perfil"])
            self._rodar(lbl, lambda: api.redefinir_senha(lg, cod, nova), ok)
        bt = self.pill(b, "Mandar código", trocar, kind="primary", size=11, pady=9, width=380)
        bt.pack(pady=(12, 0))
        lk = tk.Frame(b, bg=U.CARD)
        lk.pack(fill="x", pady=(10, 0))
        self._link(lk, "Mandar o código de novo", pedir).pack(side="left")
        self._link(lk, "Voltar", lambda: self.mostrar("entrar")).pack(side="right")
        e_login.bind("<Return>", trocar)
        self.root.after(80, lambda: e_login.winfo_exists() and e_login.focus_set())
