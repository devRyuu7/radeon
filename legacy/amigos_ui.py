"""AMIGOS e PRESENCA do RADEON.

- Presenca: a cada 30 s o app manda pro servidor "estou online / ausente / ocupado" e o que esta fazendo
  ("pintando no Substance Painter"). Na mesma resposta vem a lista de amigos com o status deles.
- Tela ao vivo (opcional, desligada por padrao) pelo Crystal (crystal.lat): cada conta tem uma sala privada que
  so os amigos recebem. O video vai direto do navegador de quem mostra para o de quem assiste (WebRTC), entao
  nao passa nada pelo servidor do RADEON. Ao abrir o Blender, o RADEON abre a sua sala no navegador; la voce
  escolhe a janela do Blender (so ela aparece; fechou o Blender, a transmissao acaba sozinha).
- AmigosPanel: a aba "Amigos" (adicionar pelo nome de usuario, pedidos, lista ao vivo, ver tela, perfil).

Os widgets vem do app.py, passado como 'ui' (mesmo esquema do rank_ui).
"""

import ctypes
import json
import webbrowser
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
        import PIL.ImageGrab  # noqa: F401  (so confere se o Pillow existe)
        return True
    except Exception:
        return False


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


def _pid_da_frente():
    u = ctypes.windll.user32
    pid = ctypes.c_ulong(0)
    u.GetWindowThreadProcessId(u.GetForegroundWindow(), ctypes.byref(pid))
    return pid.value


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
        self.minha_sala = ""         # link da minha sala no Crystal (vem do servidor)
        self._pid_blender = None     # Blender para o qual ja abri a transmissao (abre 1 vez por Blender aberto)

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

    def blender_na_frente(self):
        return self.app_3d_na_frente() and (self.app.tracker.app_nome or "") == "Blender"

    def compartilhando(self):
        """Transmissao ligada e o Blender na frente (os amigos veem o botao "Ver tela" em destaque)."""
        return bool(self.cfg.get("compartilhar_tela") and self.status_atual() != "invisivel"
                    and self.blender_na_frente())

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
        self.app.root.after(atraso_ms + 2000, self._conferir_tela)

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

    # ---- tela ao vivo (Crystal)
    def _conferir_tela(self):
        """Blender acabou de ir pra frente (e e um Blender novo): abre a minha sala para transmitir."""
        try:
            if self.app.conta.logado and self.compartilhando():
                pid = _pid_da_frente()
                if pid and pid != self._pid_blender:
                    self._pid_blender = pid
                    self.abrir_minha_sala(aviso=True)
        except Exception:
            pass
        try:
            self.app.root.after(1000, self._conferir_tela)
        except tk.TclError:
            pass

    def abrir_minha_sala(self, aviso=False):
        def abrir(sala):
            if not sala:
                return
            self.minha_sala = sala
            webbrowser.open(sala)
            if aviso and hasattr(self.app, "popups"):
                self.app.popups.mostrar("Transmissão aberta no navegador",
                                        "Clique em compartilhar tela e escolha a janela do Blender. "
                                        "Só ela aparece para os amigos; fechou o Blender, a transmissão acaba.",
                                        "info", (), 12, tag="tela")
        if self.minha_sala:
            return abrir(self.minha_sala)
        api = self.app.conta.api()
        self.asy.run(lambda: api.eu().get("sala"), abrir, lambda e: None)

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
        ctl = U.setting_row(b, "Transmitir minha tela", "só amigos · abre sozinho com o Blender", wrap=190)
        self.tg_tela = U.Toggle(ctl, self.app.cfg.get("compartilhar_tela", False), self._set_tela)
        self.tg_tela.pack()
        ctl = U.setting_row(b, "Avisar quando amigo entrar", "pop-up no canto da tela", wrap=190)
        U.Toggle(ctl, self.app.cfg.get("avisar_amigo_online", True),
                 lambda v: self._cfg("avisar_amigo_online", v)).pack()
        tk.Label(b, text="A transmissão é pelo Crystal, numa sala privada só sua: o vídeo vai direto do seu "
                         "navegador para o dos amigos. Ao abrir o Blender a sala abre sozinha; lá, compartilhe "
                         "a janela do Blender (só ela aparece). Fechou o Blender, a transmissão acaba.",
                 bg=U.CARD, fg="#6a6a73", font=(U.FONT, 8), wraplength=250, justify="left").pack(anchor="w",
                                                                                                pady=(8, 0))
        self._ghost(b, "📡 Abrir minha transmissão", lambda: self.pres.abrir_minha_sala()).pack(anchor="w",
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
        if v:
            self.pres._pid_blender = None          # abre a sala da proxima vez que o Blender for pra frente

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
        tk.Label(self.lista, text="✛  " + txt, bg=U.BG, fg=U.ACCENT_TXT, font=(U.MONO, 8, "bold"),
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
        if x.get("tela"):        # transmitindo com o Blender na frente: botao em destaque
            U.PillButton(bts, "👁 Ver tela", lambda: self.ver_tela(x), font=(U.FONT, 8, "bold"), padx=10, pady=4,
                         radius=9, outer=U.CARD).pack(side="left", padx=(0, 6))
        elif x.get("sala") and st != "offline":    # online: da pra entrar na sala e esperar ele comecar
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

    # ---- ver a tela de um amigo (abre a sala dele no Crystal, no navegador)
    def ver_tela(self, x):
        if x.get("sala"):
            webbrowser.open(x["sala"])
