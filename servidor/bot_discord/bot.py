"""Bot do ranking no Discord: botoes (Competitivo / Foco / Faturamento + periodo), comando /ranking,
mensagem fixa atualizada sozinha num canal e anuncios de quem subiu no ranking.

Fluxo de um clique (interacao tipo 3):
  1. o Discord manda POST /api/v1/discord/interacoes assinado (Ed25519) -> conferimos a assinatura;
  2. o texto (embed) de todas as abas fica pronto em memoria (o ciclo de 2 min renova): respondemos NA HORA
     com tipo 7 (UPDATE_MESSAGE) ja com o texto novo, sem tocar no banco;
  3. se o texto ainda nao estava pronto, respondemos tipo 6 e editamos a mensagem logo depois
     (PATCH /webhooks/{app}/{token}/messages/@original). Sem imagem: nada de anexo acumulando.
  Assim a resposta sai bem dentro dos 3 s que o Discord da, mesmo com o banco lento.
"""
import datetime as dt
import hashlib
import json
import queue
import re
import threading
import time

from bot_discord import assinatura
from bot_discord.config import Config
from bot_discord.rest import ErroDiscord, Rest
from nucleo.erros import ApiErro
from nucleo.utilitarios import mes_atual, nome_mes

ABAS = {"competitivo": ("Competitivo", "🏆"), "foco": ("Foco", "⏱️"), "faturamento": ("Faturamento", "💰")}
ORDEM_ABAS = ("competitivo", "foco", "faturamento")
PERIODOS = {"mes": "Este mês", "anterior": "Mês passado", "total": "Geral"}
LINHAS = 10                  # top 10 na imagem
TOP_AVISO = 10               # so anuncia quem esta no top 10
MAX_AVISOS = 5               # por ciclo (o resto vira "e mais N")
ESPERA_AVISO = 3600          # a mesma pessoa na mesma aba: no maximo 1 anuncio por hora
CACHE_SEG = 45
CACHE_TXT_SEG = 150          # o ciclo (2 min) renova antes de vencer
ARQUIVO = "ranking.png"
BRT = dt.timezone(dt.timedelta(hours=-3))       # Brasilia (sem horario de verao desde 2019)
FLAG_EFEMERA = 64
COR_EMBED = 0xFF7A1A          # laranja do Vertex na barrinha do embed


# ------------------------------------------------------------------ funcoes puras (testaveis sem Discord)
def periodo_de(rel, hoje=None):
    """'mes' | 'anterior' | 'total' -> 'AAAA-MM' ou 'total'."""
    if rel == "total":
        return "total"
    if rel == "anterior":
        d = hoje or dt.date.today()
        a, m = (d.year, d.month - 1) if d.month > 1 else (d.year - 1, 12)
        return f"{a:04d}-{m:02d}"
    return hoje.strftime("%Y-%m") if hoje else mes_atual()


def nome_periodo(periodo):
    return "geral" if periodo == "total" else nome_mes(periodo)


def ler_custom_id(cid):
    """'rank:<aba>:<periodo>[:x]' -> (aba, periodo) validados, ou None."""
    partes = str(cid or "").split(":")
    if len(partes) < 3 or partes[0] != "rank" or partes[1] not in ABAS or partes[2] not in PERIODOS:
        return None
    return partes[1], partes[2]


def componentes(aba, per):
    """Duas fileiras de botoes: abas (a ativa em vermelho) e periodo (+ atualizar). custom_ids unicos."""
    abas = [{"type": 2, "style": 4 if a == aba else 2, "label": ABAS[a][0], "emoji": {"name": ABAS[a][1]},
             "custom_id": f"rank:{a}:{per}:a"} for a in ORDEM_ABAS]
    pers = [{"type": 2, "style": 4 if (p == per and aba != "competitivo") else 2, "label": rot,
             "custom_id": f"rank:{aba}:{p}:p", "disabled": aba == "competitivo"} for p, rot in PERIODOS.items()]
    pers.append({"type": 2, "style": 2, "label": "Atualizar", "emoji": {"name": "🔄"},
                 "custom_id": f"rank:{aba}:{per}:r"})
    return [{"type": 1, "components": abas}, {"type": 1, "components": pers}]


def texto_seguro(txt, limite=40):
    """Nome vindo do usuario -> sem markdown/links/quebras (e sem @everyone: allowed_mentions tambem bloqueia)."""
    s = re.sub(r"[\r\n\t]+", " ", str(txt or "")).strip()[:limite]
    s = re.sub(r"([\\*_~`|>#\[\]()<:@-])", r"\\\1", s)
    return s or "?"


def detectar_subidas(antes, depois, top=TOP_AVISO):
    """Quem melhorou de posicao entre dois retratos do ranking.

    antes/depois = {aba: {"periodo": "AAAA-MM"|"total", "pos": {usuario: posicao}}}
    So conta aba com o mesmo periodo nos dois retratos (virada de mes nao vira anuncio) e posicao final <= top.
    Devolve [{"aba", "usuario", "de" (None = entrou agora), "para"}] do melhor para o pior lugar.
    """
    out = []
    for aba, d in (depois or {}).items():
        a = (antes or {}).get(aba)
        if not a or a.get("periodo") != d.get("periodo"):
            continue
        pa = a.get("pos") or {}
        for usuario, p in (d.get("pos") or {}).items():
            if p > top:
                continue
            ant = pa.get(usuario)
            if ant is None or p < ant:
                out.append({"aba": aba, "usuario": usuario, "de": ant, "para": p})
    ordem = {a: i for i, a in enumerate(ORDEM_ABAS)}
    out.sort(key=lambda x: (x["para"], ordem.get(x["aba"], 9), x["usuario"]))
    return out


def frase_subida(s, nome):
    aba = ABAS.get(s["aba"], (s["aba"], ""))[0]
    quem = f"**{texto_seguro(nome)}**"
    if s["para"] == 1:
        return f"👑 {quem} assumiu o **1º lugar** no **{aba}**!" + (f" (era {s['de']}º)" if s["de"] else "")
    if s["de"] is None:
        return f"📈 {quem} entrou no ranking de **{aba}** em **{s['para']}º**"
    return f"📈 {quem} subiu para **{s['para']}º** no **{aba}** (era {s['de']}º)"


MEDALHAS = {1: "🥇", 2: "🥈", 3: "🥉"}
BARRA = 12


def barra(valor, maximo, n=BARRA):
    """'▰▰▰▱▱▱' proporcional ao primeiro colocado (sempre pelo menos 1 cheio se tiver valor)."""
    v, m = max(0.0, float(valor or 0)), max(0.0, float(maximo or 0))
    cheio = 0 if m <= 0 or v <= 0 else max(1, min(n, round(n * v / m)))
    return "▰" * cheio + "▱" * (n - cheio)


def detalhe(x, aba):
    """Linha de baixo de cada pessoa: elo + partidas (competitivo) ou entregas (foco/faturamento)."""
    from bot_discord import imagem as fmt
    if aba == "competitivo":
        p = int(x.get("partidas") or 0)
        return f"{fmt.nome_elo(fmt.elo_de(x.get('valor')))} · {p} partida{'s' if p != 1 else ''}"
    e = int(x.get("entregas") or 0)
    txt = f"{e} entrega{'s' if e != 1 else ''}"
    if aba == "faturamento" and x.get("foco_seg"):
        txt += f" · {fmt.fmt_hm(x.get('foco_seg'))} de foco"
    return txt


def embed_ranking(d, quando_iso=None):
    """Embed do ranking (texto, sem imagem): top 10 com medalha, valor, elo/entregas e barrinha."""
    from bot_discord import imagem as fmt
    aba = d["aba"]
    nome, emoji = ABAS[aba]
    itens = d["itens"]
    maximo = max([float(x.get("valor") or 0) for x in itens] or [0])
    linhas = []
    for x in itens:
        pos = int(x.get("pos") or 0)
        marca = MEDALHAS.get(pos, f"`{pos:>2}º`")
        linhas.append(f"{marca} **{texto_seguro(x.get('nome') or x.get('usuario'))}** · "
                      f"**{fmt.fmt_rank(x, aba, d.get('moeda') or 'BRL')}**\n"
                      f"{'　' if pos <= 3 else '　 '}{barra(x.get('valor'), maximo)} "
                      f"{texto_seguro(detalhe(x, aba), 60)}")
    if not linhas:
        linhas = ["Ninguém no ranking ainda. Abra o Vertex e comece a trabalhar! 🚀"]
    per = "geral" if aba == "competitivo" else ("este mês" if d.get("periodo_rel") == "mes" else d.get("periodo_nome"))
    n = int(d.get("participantes") or 0)
    e = {"color": COR_EMBED, "title": f"{emoji} RANKING · {nome.upper()}",
         "description": "\n".join(linhas)[:4000],
         "footer": {"text": f"Vertex · {per} · {n} pessoa{'s' if n != 1 else ''} no ranking · atualiza sozinho"}}
    if quando_iso:
        e["timestamp"] = quando_iso
    return e


# ------------------------------------------------------------------ o bot
class BotDiscord:
    def __init__(self, servico, cfg=None, rest=None, log=print, sincrono=False, relogio=time.time):
        self.servico = servico
        self.cfg = cfg or Config.do_ambiente()
        self.rest = rest or Rest(self.cfg.token)
        self.log = log
        self.sincrono = sincrono          # testes: faz o trabalho de fundo na hora
        self.relogio = relogio
        self._cache = {}
        self._cache_lock = threading.Lock()
        self._cliques = {}
        self._fotos_cache, self._fotos_em = {}, 0.0
        self._fila = queue.Queue(maxsize=200)
        self._trabalhador = None
        self._parar = threading.Event()
        self._painel = None
        self.atraso_inicial = 25.0

    @property
    def interacoes_ligadas(self):
        return self.cfg.interacoes

    @property
    def painel_ligado(self):
        return self.cfg.painel

    # ---------------- estado guardado no banco (id da mensagem fixa, ultimo retrato, anuncios recentes)
    def _ler(self, chave, padrao=None):
        try:
            r = self.servico._q("SELECT valor FROM discord_estado WHERE chave=?", (chave,), um=True)
            return json.loads(r["valor"]) if r else padrao
        except Exception:
            return padrao

    def _gravar(self, chave, valor):
        self.servico._q("INSERT INTO discord_estado(chave, valor, em) VALUES(?,?,?) ON CONFLICT(chave) DO UPDATE "
                        "SET valor=excluded.valor, em=excluded.em",
                        (chave, json.dumps(valor, ensure_ascii=False), dt.datetime.now().isoformat(timespec="seconds")))

    # ---------------- dados + imagem
    def _fotos(self, usuarios):
        """Fotos dos usuarios (bytes ou None), guardadas em memoria por 10 min: buscar no Turso e lento."""
        if not usuarios:
            return {}
        agora = self.relogio()
        if agora - self._fotos_em > 600:
            self._fotos_cache, self._fotos_em = {}, agora
        faltam = [u for u in usuarios if str(u).lower() not in self._fotos_cache]
        if faltam:
            novas = self._fotos_banco(faltam)
            for u in faltam:
                self._fotos_cache[str(u).lower()] = novas.get(str(u).lower())
        return {str(u).lower(): self._fotos_cache.get(str(u).lower()) for u in usuarios}

    def _fotos_banco(self, usuarios):
        try:
            marcas = ",".join("?" * len(usuarios))
            rows = self.servico._q(f"SELECT usuario, foto, roblox_img FROM usuarios WHERE usuario IN ({marcas})",
                                   tuple(usuarios))
            return {str(r["usuario"]).lower(): (bytes(r["foto"]) if r["foto"] is not None else
                                                bytes(r["roblox_img"]) if r["roblox_img"] is not None else None)
                    for r in rows}
        except Exception:
            return {}

    def montar_dados(self, aba, per, limite=LINHAS, fotos=True):
        if aba == "competitivo":
            r = self.servico.ranking(None, "competitivo", "BRL", 200)
            periodo = "total"
        else:
            periodo = periodo_de(per)
            r = self.servico.ranking(periodo, aba, "BRL", 200)
        itens = [dict(x) for x in r["itens"][:limite]]
        if fotos:
            fts = self._fotos([x["usuario"] for x in itens])
            for x in itens:
                x["foto"] = fts.get(str(x["usuario"]).lower())
        agora = dt.datetime.fromtimestamp(self.relogio(), BRT)
        return {"aba": aba, "periodo_rel": per, "periodo": periodo,
                "periodo_nome": "total" if aba == "competitivo" else nome_periodo(periodo),
                "participantes": r["participantes"], "moeda": "BRL", "itens": itens,
                "atualizado": agora.strftime("%d/%m às %H:%M"), "_todos": r["itens"]}

    @staticmethod
    def _assinatura_dados(d):
        base = [(x.get("pos"), x.get("usuario"), x.get("nome"), x.get("cor"), x.get("valor"), x.get("partidas"),
                 x.get("entregas"), x.get("foco_seg"), hashlib.sha1(x.get("foto") or b"").hexdigest())
                for x in d["itens"]]
        return hashlib.sha256(json.dumps([d["aba"], d["periodo"], d["participantes"], base],
                                         default=str).encode()).hexdigest()

    def imagem(self, aba, per):
        """(png, assinatura_dos_dados). Cache curto: varios cliques seguidos nao redesenham."""
        from bot_discord import imagem as desenho
        chave = (aba, per, periodo_de(per))
        with self._cache_lock:
            c = self._cache.get(chave)
            if c and self.relogio() - c[0] < CACHE_SEG:
                return c[1], c[2]
        d = self.montar_dados(aba, per)
        png = desenho.renderizar(d)
        assin = self._assinatura_dados(d)
        with self._cache_lock:
            self._cache[chave] = (self.relogio(), png, assin)
        return png, assin

    def conteudo(self, aba, per, carregando=False):
        nome, emoji = ABAS[aba]
        if carregando:
            return f"{emoji} **Vertex · Ranking {nome}** · ⏳ carregando…"
        quando = int(self.relogio())
        extra = "" if aba == "competitivo" else f" · {PERIODOS[per].lower()}"
        return f"{emoji} **Vertex · Ranking {nome}**{extra} · atualizado <t:{quando}:R>"

    def texto(self, aba, per, usar_cache=True):
        """(embed, assinatura). Cache em memoria: o clique responde na hora com o texto ja pronto."""
        chave = ("txt", aba, per, periodo_de(per))
        with self._cache_lock:
            c = self._cache.get(chave)
            if usar_cache and c and self.relogio() - c[0] < CACHE_TXT_SEG:
                return c[1], c[2]
        d = self.montar_dados(aba, per, fotos=False)
        assin = self._assinatura_dados(d)
        quando = dt.datetime.fromtimestamp(self.relogio(), dt.timezone.utc).isoformat()
        emb = embed_ranking(d, quando)
        with self._cache_lock:
            self._cache[chave] = (self.relogio(), emb, assin)
        return emb, assin

    def texto_pronto(self, aba, per):
        """O embed se ja estiver em cache (sem tocar no banco), senao None."""
        with self._cache_lock:
            c = self._cache.get(("txt", aba, per, periodo_de(per)))
        return c[1] if c and self.relogio() - c[0] < CACHE_TXT_SEG else None

    def aquecer(self):
        """Deixa o texto de todas as abas/periodos pronto (o ciclo chama): clique = resposta na hora."""
        for aba in ORDEM_ABAS:
            for per in (("total",) if aba == "competitivo" else tuple(PERIODOS)):
                try:
                    self.texto(aba, per, usar_cache=False)
                except Exception as e:
                    self.log(f"[discord] texto {aba}/{per}: {type(e).__name__}: {e}")

    @staticmethod
    def payload_texto(aba, per, emb):
        # content vazio e attachments [] apagam a imagem/texto das versoes antigas da mensagem
        return {"content": "", "embeds": [emb], "components": componentes(aba, per), "attachments": [],
                "allowed_mentions": {"parse": []}}

    def mensagem(self, aba, per, usar_cache=True):
        """(payload, arquivos) da mensagem do ranking: texto (embed) + botoes, sem imagem."""
        emb, _ = self.texto(aba, per, usar_cache)
        return self.payload_texto(aba, per, emb), []

    # ---------------- interacoes (HTTP)
    def tratar_http(self, corpo, assinatura_hex, timestamp):
        if not self.interacoes_ligadas:
            raise ApiErro(503, "Bot do Discord desligado neste servidor.")
        if not assinatura.verificar(self.cfg.chave_publica, assinatura_hex, timestamp, corpo):
            raise ApiErro(401, "Assinatura inválida.")
        try:                                   # assinatura velha (gravada e reenviada depois) nao vale
            if abs(time.time() - int(timestamp)) > 300:
                raise ApiErro(401, "Assinatura vencida.")
        except ValueError:
            raise ApiErro(401, "Assinatura inválida.")
        try:
            it = json.loads(corpo.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise ApiErro(400, "JSON inválido.")
        if not isinstance(it, dict):
            raise ApiErro(400, "JSON inválido.")
        tipo = it.get("type")
        if tipo == 1:                                  # PING (o Discord testa a URL assim)
            return {"type": 1}
        if tipo == 3:
            return self._clique(it)
        if tipo == 2:
            return self._comando(it)
        return {"type": 4, "data": {"content": "Não entendi esse pedido.", "flags": FLAG_EFEMERA}}

    def _quem(self, it):
        u = (it.get("member") or {}).get("user") or it.get("user") or {}
        return str(u.get("id") or "?")

    def _clique(self, it):
        if (it.get("data") or {}).get("custom_id") == "verif:gerar":
            return self._verificacao(it)
        lido = ler_custom_id((it.get("data") or {}).get("custom_id"))
        if not lido:
            return {"type": 4, "data": {"content": "Esse botão é antigo; use /ranking de novo.", "flags": FLAG_EFEMERA}}
        aba, per = lido
        quem, agora = self._quem(it), self.relogio()
        if agora - self._cliques.get(quem, 0) < 1.0:   # clique duplo/spam: so confirma, nao refaz
            return {"type": 6}
        self._cliques[quem] = agora
        if len(self._cliques) > 2000:
            self._cliques = {k: v for k, v in self._cliques.items() if agora - v < 60}
        msg_id = str((it.get("message") or {}).get("id") or "")
        recarregar = str((it.get("data") or {}).get("custom_id") or "").endswith(":r")
        # o Discord so espera 3 s: nada de banco aqui (o Turso pode estar ocupado)
        pronto = None if recarregar else self.texto_pronto(aba, per)
        self._agendar(lambda: self._depois_do_clique(it, aba, per, msg_id, recarregar, editar=pronto is None))
        if pronto is not None:                         # texto ja pronto: a mensagem troca na hora, uma edicao so
            return {"type": 7, "data": self.payload_texto(aba, per, pronto)}
        return {"type": 6}                             # confirma; a mensagem e editada assim que o texto ficar pronto

    def _depois_do_clique(self, it, aba, per, msg_id, recarregar, editar=True):
        if recarregar:
            with self._cache_lock:
                self._cache.pop(("txt", aba, per, periodo_de(per)), None)
        try:
            painel = self._ler("painel") or {}
            if msg_id and msg_id == painel.get("msg"):     # mexeram na mensagem fixa: lembra a aba escolhida
                painel.update(aba=aba, per=per, hash="")
                self._gravar("painel", painel)
        except Exception as e:
            self.log(f"[discord] painel: {e}")
        if editar:
            self._editar_original(it, aba, per)

    def _comando(self, it):
        d = it.get("data") or {}
        if d.get("name") != "ranking":
            return {"type": 4, "data": {"content": "Comando desconhecido.", "flags": FLAG_EFEMERA}}
        opcoes = {o.get("name"): o.get("value") for o in d.get("options") or [] if isinstance(o, dict)}
        aba = opcoes.get("aba") if opcoes.get("aba") in ABAS else "competitivo"
        per = opcoes.get("periodo") if opcoes.get("periodo") in PERIODOS else "mes"
        self._agendar(lambda: self._editar_original(it, aba, per))
        return {"type": 5}                             # "Vertex esta pensando..." e a mensagem chega em seguida

    def _verificacao(self, it):
        """Botao do canal de verificacao: codigo unico que so a pessoa ve (resposta efemera)."""
        if not it.get("guild_id"):
            return {"type": 4, "data": {"content": "Use o botão no canal de verificação do servidor.", "flags": FLAG_EFEMERA}}
        u = (it.get("member") or {}).get("user") or it.get("user") or {}
        did = str(u.get("id") or "")
        nome = str(u.get("global_name") or u.get("username") or "")
        if u.get("username") and u.get("global_name") and u["username"] != u["global_name"]:
            nome = f"{u['global_name']} (@{u['username']})"
        def fazer():
            try:
                texto = self.servico.gerar_codigo_discord(did, nome)
            except Exception as e:  # noqa: BLE001 - a pessoa nunca fica no "pensando..." pra sempre
                self.log(f"[discord] verificacao: {type(e).__name__}")
                texto = "Deu um erro aqui. Tente de novo em um minuto."
            self._responder_original(it, texto)
        self._agendar(fazer)
        return {"type": 5, "data": {"flags": FLAG_EFEMERA}}          # "pensando..." so pra pessoa; o codigo vem logo

    def _responder_original(self, it, texto):
        app = str(it.get("application_id") or self.cfg.app_id)
        token = str(it.get("token") or "")
        if not re.fullmatch(r"\d{5,25}", app) or not re.fullmatch(r"[A-Za-z0-9._\-]{10,500}", token):
            return
        self.rest.pedir("PATCH", f"/webhooks/{app}/{token}/messages/@original", {"content": texto}, com_token=False)

    def _editar_original(self, it, aba, per):
        app = str(it.get("application_id") or self.cfg.app_id)
        token = str(it.get("token") or "")
        if not re.fullmatch(r"\d{5,25}", app) or not re.fullmatch(r"[A-Za-z0-9._\-]{10,500}", token):
            return
        payload, arquivos = self.mensagem(aba, per)
        self.rest.pedir("PATCH", f"/webhooks/{app}/{token}/messages/@original", payload, arquivos, com_token=False)

    def _agendar(self, fn):
        if self.sincrono:
            try:
                fn()
            except Exception as e:
                self.log(f"[discord] falhou: {e}")
            return
        if not self._trabalhador or not self._trabalhador.is_alive():
            self._trabalhador = threading.Thread(target=self._trabalhar, name="discord-fila", daemon=True)
            self._trabalhador.start()
        try:
            self._fila.put_nowait(fn)
        except queue.Full:
            self.log("[discord] fila cheia; clique ignorado")

    def _trabalhar(self):
        while True:
            fn = self._fila.get()
            try:
                fn()
            except Exception as e:      # nunca derruba a fila
                self.log(f"[discord] falhou: {e}")

    # ---------------- mensagem fixa + anuncios (ciclo periodico)
    def retrato(self):
        """{aba: {"periodo", "pos": {usuario: pos}, "nomes": {usuario: nome}}} do mes atual (+ competitivo)."""
        out = {}
        for aba in ORDEM_ABAS:
            periodo = "total" if aba == "competitivo" else mes_atual()
            r = self.servico.ranking(None if aba == "competitivo" else periodo, aba, "BRL", 200)
            out[aba] = {"periodo": periodo, "pos": {x["usuario"]: x["pos"] for x in r["itens"]},
                        "nomes": {x["usuario"]: x["nome"] for x in r["itens"]}}
        return out

    def ciclo(self):
        if not self.painel_ligado:
            return
        self.atualizar_painel()
        if not self._usa_webhook:
            self.aquecer()
        self.anunciar()

    # ---------------- modo webhook (sem bot): 1 mensagem com as 3 imagens, sem botoes
    @property
    def _usa_webhook(self):
        return self.cfg.webhook and not (self.cfg.token and self.cfg.canal)

    def _wh(self, resto=""):
        return f"/webhooks/{self.cfg.webhook_id}/{self.cfg.webhook_token}{resto}"

    def mensagem_webhook(self):
        """(payload, arquivos, assinatura): Competitivo (geral) + Foco e Faturamento do mes, numa mensagem so."""
        # cada imagem dentro de um embed proprio: 3 imagens soltas viram mosaico e o Discord corta as pontas
        arquivos, assins, anexos, embeds = [], ["embeds-v2"], [], []
        for i, aba in enumerate(ORDEM_ABAS):
            per = "total" if aba == "competitivo" else "mes"
            png, assin = self.imagem(aba, per)
            nome = f"ranking_{aba}.png"
            arquivos.append((nome, png, "image/png"))
            anexos.append({"id": i, "filename": nome})
            assins.append(assin)
            nome_aba, emoji = ABAS[aba]
            embeds.append({"color": COR_EMBED, "title": f"{emoji} {nome_aba}" + ("" if aba == "competitivo" else " · este mês"),
                           "image": {"url": f"attachment://{nome}"}})
        quando = int(self.relogio())
        payload = {"content": f"🏆 **Vertex · Ranking** · atualizado <t:{quando}:R>",
                   "username": "Vertex", "embeds": embeds, "attachments": anexos, "allowed_mentions": {"parse": []}}
        return payload, arquivos, hashlib.sha256("|".join(assins).encode()).hexdigest()

    def atualizar_painel_webhook(self, forcar=False):
        estado = self._ler("painel_webhook") or {}
        if estado.get("wh") != self.cfg.webhook_id:
            estado = {"wh": self.cfg.webhook_id}
        with self._cache_lock:
            self._cache.clear()
        payload, arquivos, assin = self.mensagem_webhook()
        velho = self.relogio() - float(estado.get("em") or 0) > 3 * 3600
        if estado.get("msg") and estado.get("hash") == assin and not forcar and not velho:
            return False
        if estado.get("msg"):
            try:
                self.rest.pedir("PATCH", self._wh(f"/messages/{estado['msg']}"), payload, arquivos, com_token=False)
            except ErroDiscord as e:
                if e.status not in (404, 403):
                    raise
                estado.pop("msg", None)                 # apagaram a mensagem: posta outra
        if not estado.get("msg"):
            r = self.rest.pedir("POST", self._wh("?wait=true"), payload, arquivos, com_token=False)
            estado["msg"] = str((r or {}).get("id") or "")
        estado.update(hash=assin, em=self.relogio())
        self._gravar("painel_webhook", estado)
        return True

    def _postar(self, payload):
        if self._usa_webhook:
            self.rest.pedir("POST", self._wh(), {**payload, "username": "Vertex"}, com_token=False)
        else:
            self.rest.pedir("POST", f"/channels/{self.cfg.canal}/messages", payload)

    def atualizar_painel(self, forcar=False):
        if self._usa_webhook:
            return self.atualizar_painel_webhook(forcar)
        estado = self._ler("painel") or {}
        if estado.get("canal") != self.cfg.canal:
            estado = {"canal": self.cfg.canal}
        aba = estado.get("aba") if estado.get("aba") in ABAS else "competitivo"
        per = estado.get("per") if estado.get("per") in PERIODOS else "mes"
        emb, assin = self.texto(aba, per, usar_cache=False)
        payload, arquivos = self.payload_texto(aba, per, emb), []
        velho = self.relogio() - float(estado.get("em") or 0) > 3 * 3600
        canal = self.cfg.canal
        if estado.get("msg") and estado.get("hash") == assin and not forcar and not velho:
            try:                                        # nada mudou: so confere se a mensagem ainda existe
                self.rest.pedir("GET", f"/channels/{canal}/messages/{estado['msg']}")
                return False
            except ErroDiscord as e:
                if e.status != 404:
                    raise
                estado.pop("msg", None)                 # apagaram a mensagem: posta outra
        if estado.get("msg"):
            try:
                self.rest.pedir("PATCH", f"/channels/{canal}/messages/{estado['msg']}", payload, arquivos)
            except ErroDiscord as e:
                if e.status == 403:                     # sem permissao para editar: NAO posta outra (viraria spam)
                    raise ErroDiscord(403, "sem permissão para editar a mensagem do ranking; dê ao bot "
                                           "'Ver canal' e 'Ler histórico de mensagens' nesse canal")
                if e.status != 404:
                    raise
                estado.pop("msg", None)                 # apagaram a mensagem: posta outra
        if not estado.get("msg"):
            r = self.rest.pedir("POST", f"/channels/{canal}/messages", payload, arquivos)
            estado["msg"] = str((r or {}).get("id") or "")
        estado.update(aba=aba, per=per, hash=assin, em=self.relogio())
        self._gravar("painel", estado)
        return True

    def anunciar(self):
        depois = self.retrato()
        antes = self._ler("retrato")
        self._gravar("retrato", {a: {"periodo": d["periodo"], "pos": d["pos"]} for a, d in depois.items()})
        if not antes or not self.cfg.avisos:
            return []                                   # primeira vez: so guarda (sem chuva de anuncios)
        agora = self.relogio()
        recentes = {k: v for k, v in (self._ler("avisos") or {}).items() if agora - v < 86400}
        subidas = [s for s in detectar_subidas(antes, depois)
                   if agora - recentes.get(f"{s['aba']}:{s['usuario']}", 0) >= ESPERA_AVISO]
        if not subidas:
            return []
        linhas = [frase_subida(s, depois[s["aba"]]["nomes"].get(s["usuario"], s["usuario"]))
                  for s in subidas[:MAX_AVISOS]]
        if len(subidas) > MAX_AVISOS:
            linhas.append(f"…e mais {len(subidas) - MAX_AVISOS} subida{'s' if len(subidas) - MAX_AVISOS > 1 else ''}.")
        self._postar({"content": "\n".join(linhas), "allowed_mentions": {"parse": []}})
        for s in subidas[:MAX_AVISOS]:
            recentes[f"{s['aba']}:{s['usuario']}"] = agora
        self._gravar("avisos", recentes)
        return subidas[:MAX_AVISOS]

    def iniciar_painel(self):
        if self._painel or not self.painel_ligado:
            return
        self._painel = threading.Thread(target=self._laco, name="discord-painel", daemon=True)
        self._painel.start()

    def parar(self):
        self._parar.set()

    def _laco(self):
        if self._parar.wait(self.atraso_inicial):
            return
        while True:
            try:
                self.ciclo()
            except ErroDiscord as e:
                self.log(f"[discord] painel: {e}")
            except Exception as e:      # nunca derruba o servidor
                self.log(f"[discord] painel: erro {type(e).__name__}: {e}")
            if self._parar.wait(self.cfg.intervalo_min * 60):
                return
