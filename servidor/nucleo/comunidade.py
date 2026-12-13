import base64
import os
import re
import secrets
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from html import unescape

from nucleo import links
from nucleo.constantes import ADMIN_USUARIO
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora, tamanho_real

# GIF so de onde o GIPHY/Tenor servem (nada de link qualquer: evita rastreador e conteudo de fora)
RE_GIF = re.compile(r"^https://(media\d*\.giphy\.com|i\.giphy\.com|media\d*\.tenor\.com)/[^\s\"'<>]{1,300}$")
SALAS_FIXAS = (
    {"id": "geral", "nome": "Geral 3D", "descricao": "O chat principal: modelagem, render, Roblox, tudo de 3D.", "fixa": True},
    {"id": "anuncios", "nome": "Anúncios", "descricao": "Novidades do Blender, do Roblox e do Vertex, postadas pelo bot.", "fixa": True,
     "so_leitura": True},
)
QUEM = ("todos", "amigos", "convidados")
RE_MENCAO = re.compile(r"(?<![\w@])@([A-Za-z0-9_.]{3,20})")
MAX_MSGS_SALA = 500
# figurinhas: o desenho mora no app (renderer/figurinhas/<id>.svg); aqui so o nome
RE_FIG = re.compile(r"^[a-z0-9_-]{1,30}$")
# imagem colada no chat: o app ja manda reduzida (max 1280 px); aqui so confere tipo e tamanho
MAX_IMG = 900 * 1024
MAX_IMGS_HORA = 30
# figurinha da galera: a pessoa importa a imagem (o app manda ja em 256 px) e todo mundo pode usar
RE_FIG_U = re.compile(r"^u:[0-9a-f]{24}$")
MAX_FIG = 320 * 1024
MAX_FIGS_PESSOA = 30
TIPOS_IMG = ((b"\x89PNG\r\n\x1a\n", "image/png"), (b"\xff\xd8\xff", "image/jpeg"), (b"GIF87a", "image/gif"), (b"GIF89a", "image/gif"))


def _tipo_img(dados):
    for magica, mime in TIPOS_IMG:
        if dados.startswith(magica):
            return mime
    if dados[:4] == b"RIFF" and dados[8:12] == b"WEBP":
        return "image/webp"
    return None


def _texto_limpo(s, n):
    s = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", str(s or "")).strip()
    return s[:n]


class ComunidadeMixin:
    """Aba Comunidade: chat geral, anuncios (bot de noticias) e salas que a galera cria e controla."""

    # o "bot" de anuncios: le os feeds publicos dessas fontes e reposta no canal (cache de 20 min)
    FONTES_NOTICIAS = (
        ("Blender", "https://www.blender.org/feed/"),
        ("Blender Dev", "https://code.blender.org/feed/"),
        ("Roblox", "https://devforum.roblox.com/c/updates/announcements/36.rss"),
    )

    # ---------------------------------------------------------------- salas
    def _sala(self, sala_id):
        if sala_id in ("geral", "anuncios"):
            return {"id": sala_id, "fixa": True}
        m = re.fullmatch(r"s(\d{1,9})", str(sala_id or ""))
        r = self._q("SELECT * FROM com_salas WHERE id=?", (int(m.group(1)),), um=True) if m else None
        if not r:
            raise ApiErro(404, "Essa sala não existe mais.")
        return r

    def _sao_amigos(self, a, b):
        return bool(self._q("SELECT 1 FROM amizades WHERE estado='aceita' AND ((de_id=? AND para_id=?) OR (de_id=? AND para_id=?))",
                            (a, b, b, a), um=True))

    def _pode_ver(self, sala, u):
        if isinstance(sala, dict) and sala.get("fixa"):
            return True
        if sala["dono_id"] == u["id"] or self._eh_dono_vertex(u):
            return True
        if sala["oculta"]:
            return False
        if sala["quem"] == "amigos":
            return self._sao_amigos(sala["dono_id"], u["id"])
        if sala["quem"] == "convidados":
            return str(u["usuario"]).lower() in {x for x in sala["convidados"].split(",") if x}
        return True

    @staticmethod
    def _eh_dono_vertex(u):
        return str(u["usuario"]).strip().lower() == ADMIN_USUARIO

    def _sala_json(self, r, u):
        dono = self._q("SELECT usuario FROM usuarios WHERE id=?", (r["dono_id"],), um=True)
        meu = r["dono_id"] == u["id"]
        d = {"id": f"s{r['id']}", "nome": r["nome"], "descricao": r["descricao"], "quem": r["quem"],
             "oculta": bool(r["oculta"]), "dono": dono["usuario"] if dono else "?", "minha": meu, "criado": r["criado"][:10]}
        if meu:
            d["convidados"] = [x for x in r["convidados"].split(",") if x]
        return d

    def comunidade(self, u):
        salas = [dict(x) for x in SALAS_FIXAS]
        for r in self._q("SELECT * FROM com_salas ORDER BY id"):
            if self._pode_ver(r, u):
                salas.append(self._sala_json(r, u))
        lidas = {x["sala"]: x["ult_id"] for x in self._q("SELECT sala, ult_id FROM com_lidas WHERE usuario_id=?", (u["id"],))}
        ult = {x["sala"]: x["m"] for x in self._q("SELECT sala, MAX(id) m FROM com_msgs WHERE usuario_id<>? GROUP BY sala", (u["id"],))}
        menc = {x["sala"]: x["n"] for x in self._q("SELECT sala, COUNT(*) n FROM com_mencoes WHERE usuario_id=? AND lida=0 GROUP BY sala", (u["id"],))}
        for s in salas:
            s["nao_lida"] = (ult.get(s["id"]) or 0) > (lidas.get(s["id"]) or 0)
            s["mencoes"] = menc.get(s["id"], 0)
        self.noticias()          # ja comeca a buscar as noticias em segundo plano
        return {"salas": salas, "admin": self._eh_dono_vertex(u), "gifs": bool(os.environ.get("GIPHY_KEY")),
                "fechada": self.comunidade_fechada()}

    def _ler_config_sala(self, body, sala=None):
        campos = {}
        if sala is None or "nome" in body:
            nome = _texto_limpo(body.get("nome"), 40)
            if len(nome) < 2:
                raise ApiErro(400, "Dê um nome para a sala (2 a 40 letras).")
            campos["nome"] = nome
        if "descricao" in body:
            campos["descricao"] = _texto_limpo(body.get("descricao"), 140)
        if "quem" in body:
            if body["quem"] not in QUEM:
                raise ApiErro(400, "Quem vê: todos, amigos ou convidados.")
            campos["quem"] = body["quem"]
        if "convidados" in body:
            lst = body["convidados"] if isinstance(body["convidados"], list) else str(body["convidados"] or "").split(",")
            nomes = []
            for x in lst[:100]:
                x = str(x or "").strip().lstrip("@").lower()
                if not x:
                    continue
                if not self._usuario_por_nome(x):
                    raise ApiErro(404, f"Não achei @{x}.")
                nomes.append(x)
            campos["convidados"] = ",".join(dict.fromkeys(nomes))
        if "oculta" in body:
            campos["oculta"] = 1 if body["oculta"] else 0
        return campos

    def _checar_aberta(self, u):
        """Com a Comunidade fechada, ninguem (alem do dono) publica nada: mensagem, sala ou figurinha."""
        fechada = self.comunidade_fechada()
        if fechada and not self._eh_dono_vertex(u):
            raise ApiErro(423, "A Comunidade está fechada agora." + (f" Motivo: {fechada['motivo']}" if fechada["motivo"] else ""))

    def criar_sala(self, u, body):
        self._checar_aberta(u)
        if (self._q("SELECT COUNT(*) n FROM com_salas WHERE dono_id=?", (u["id"],), um=True)["n"] or 0) >= 10:
            raise ApiErro(400, "Você já tem 10 salas. Apague uma para criar outra.")
        c = {"descricao": "", "quem": "todos", "convidados": "", "oculta": 0, **self._ler_config_sala(body)}
        r = self._q("INSERT INTO com_salas(dono_id, nome, descricao, quem, convidados, oculta, criado) VALUES(?,?,?,?,?,?,?) RETURNING id",
                    (u["id"], c["nome"], c["descricao"], c["quem"], c["convidados"], c["oculta"], agora()), um=True)
        return self._sala_json(self._sala(f"s{r['id']}"), u)

    def _minha_sala(self, u, sala_id):
        s = self._sala(sala_id)
        if isinstance(s, dict) and s.get("fixa"):
            raise ApiErro(403, "Essa sala é do Vertex.")
        if s["dono_id"] != u["id"] and not self._eh_dono_vertex(u):
            raise ApiErro(403, "Só quem criou a sala pode mudar ela.")
        return s

    def mudar_sala(self, u, sala_id, body):
        self._checar_aberta(u)
        s = self._minha_sala(u, sala_id)
        c = self._ler_config_sala(body, s)
        if c:
            self._q(f"UPDATE com_salas SET {', '.join(k + '=?' for k in c)} WHERE id=?", (*c.values(), s["id"]))
        return self._sala_json(self._sala(sala_id), u)

    def apagar_sala(self, u, sala_id):
        s = self._minha_sala(u, sala_id)
        self._q("DELETE FROM com_msgs WHERE sala=?", (f"s{s['id']}",))
        self._q("DELETE FROM com_salas WHERE id=?", (s["id"],))
        self._limpar_imgs()
        return {"ok": True}

    # ---------------------------------------------------------------- mensagens
    def _msg_json(self, r, u):
        autor = {"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"], "id": r["usuario_id"]}
        return {"id": r["id"], "usuario": r["usuario"], "nome": autor["nome"], "cor": r["cor"],
                "avatar": self.avatar_url(r), "verificado": self.verificado(autor), "dono": self._eh_dono_vertex(r),
                "texto": r["texto"], "em": r["em"], **self._anexo_json(r["gif"]),
                "pode_apagar": r["usuario_id"] == u["id"] or self._eh_dono_vertex(u)}

    @staticmethod
    def _anexo_json(g):
        g = g or ""
        if g.startswith("fig:u:"):
            return {"gif": None, "figurinha_url": f"/api/v1/comunidade/figs/{g[6:]}"}
        if g.startswith("fig:"):
            return {"gif": None, "figurinha": g[4:]}
        if g.startswith("img:"):
            return {"gif": None, "imagem": f"/api/v1/comunidade/imgs/{g[4:]}"}
        return {"gif": g or None}

    # ---------------------------------------------------------------- figurinhas da galera
    def _fig_json(self, r, u):
        return {"id": f"u:{r['id']}", "nome": r["nome"], "url": f"/api/v1/comunidade/figs/{r['id']}",
                "dono": r["usuario"], "minha": r["usuario_id"] == u["id"]}

    def figurinhas(self, u):
        sql = ("SELECT f.id, f.nome, f.usuario_id, x.usuario FROM com_figs f JOIN usuarios x ON x.id=f.usuario_id "
               "WHERE {} ORDER BY f.em DESC LIMIT {}")
        minhas = self._q(sql.format("f.usuario_id=?", MAX_FIGS_PESSOA), (u["id"],))
        galera = self._q(sql.format("f.usuario_id<>?", 120), (u["id"],))
        return {"minhas": [self._fig_json(r, u) for r in minhas], "comunidade": [self._fig_json(r, u) for r in galera],
                "limite": MAX_FIGS_PESSOA}

    def criar_figurinha(self, u, body):
        self._checar_aberta(u)
        img = body.get("imagem")
        if not isinstance(img, str) or len(img) > MAX_FIG * 4 // 3 + 8:
            raise ApiErro(413, "Figurinha grande demais (até 320 KB).")
        try:
            dados = base64.b64decode(img, validate=True)
        except ValueError:
            raise ApiErro(400, "Imagem inválida.")
        mime = _tipo_img(dados)
        if not mime or len(dados) > MAX_FIG:
            raise ApiErro(400, "Figurinha tem que ser PNG, JPG, GIF ou WEBP de até 320 KB.")
        lados = tamanho_real(dados)
        if lados is None or max(lados) > 1024:          # todo mundo ve as figurinhas: nada de imagem gigante
            raise ApiErro(400, "Figurinha com no máximo 1024x1024 pixels.")
        n = self._q("SELECT COUNT(*) n FROM com_figs WHERE usuario_id=?", (u["id"],), um=True)
        if n and n["n"] >= MAX_FIGS_PESSOA:
            raise ApiErro(400, f"Você já tem {MAX_FIGS_PESSOA} figurinhas. Apague alguma pra importar outra.")
        nome = _texto_limpo(body.get("nome"), 30) or "figurinha"
        fid = secrets.token_hex(12)
        self._q("INSERT INTO com_figs(id, usuario_id, nome, dados, mime, em) VALUES(?,?,?,?,?,?)",
                (fid, u["id"], nome, dados, mime, time.time()))
        return {"ok": True, "id": f"u:{fid}", "url": f"/api/v1/comunidade/figs/{fid}"}

    def apagar_figurinha(self, u, fid):
        r = self._q("SELECT usuario_id FROM com_figs WHERE id=?", (fid,), um=True)
        if not r:
            raise ApiErro(404, "Essa figurinha não existe mais.")
        if r["usuario_id"] != u["id"] and not self._eh_dono_vertex(u):
            raise ApiErro(403, "Só quem importou apaga a figurinha.")
        self._q("DELETE FROM com_figs WHERE id=?", (fid,))
        return {"ok": True}

    def imagem_figurinha(self, fid):
        r = self._q("SELECT dados, mime FROM com_figs WHERE id=?", (fid,), um=True)
        if not r:
            raise ApiErro(404, "Essa figurinha não existe mais.")
        return bytes(r["dados"]), r["mime"]

    def imagem_chat(self, img_id):
        r = self._q("SELECT dados, mime FROM com_imgs WHERE id=?", (img_id,), um=True)
        if not r:
            raise ApiErro(404, "Essa imagem não existe mais.")
        return bytes(r["dados"]), r["mime"]

    def mensagens(self, u, sala_id, depois=0):
        s = self._sala(sala_id)
        if not self._pode_ver(s, u):
            raise ApiErro(403, "Você não tem acesso a essa sala.")
        try:
            depois = max(0, int(depois or 0))
        except ValueError:
            depois = 0
        rows = self._q(
            "SELECT m.id, m.usuario_id, m.texto, m.gif, m.em, x.usuario, x.nome, x.cor, x.foto IS NOT NULL tem_foto, x.foto_ver, x.roblox_id "
            "FROM com_msgs m JOIN usuarios x ON x.id=m.usuario_id WHERE m.sala=? AND m.id>? ORDER BY m.id DESC LIMIT 80",
            (sala_id, depois))
        d = {"sala": sala_id, "msgs": [self._msg_json(r, u) for r in reversed(rows)]}
        if rows:
            self._q("INSERT INTO com_lidas(usuario_id, sala, ult_id) VALUES(?,?,?) ON CONFLICT(usuario_id, sala) "
                    "DO UPDATE SET ult_id=MAX(ult_id, excluded.ult_id)", (u["id"], sala_id, rows[0]["id"]))
        self._q("UPDATE com_mencoes SET lida=1 WHERE usuario_id=? AND sala=? AND lida=0", (u["id"], sala_id))
        if sala_id == "anuncios":
            d["noticias"] = self.noticias()
        return d

    def enviar_msg(self, u, sala_id, body):
        s = self._sala(sala_id)
        if not self._pode_ver(s, u):
            raise ApiErro(403, "Você não tem acesso a essa sala.")
        fechada = self.comunidade_fechada()
        if fechada and not self._eh_dono_vertex(u):
            raise ApiErro(423, "A Comunidade está fechada agora." + (f" Motivo: {fechada['motivo']}" if fechada["motivo"] else ""))
        if sala_id == "anuncios":          # so leitura pra todo mundo: quem posta e o bot de noticias
            raise ApiErro(403, "Os anúncios são só pra ler: quem posta é o bot.")
        texto = _texto_limpo(body.get("texto"), 500)
        gif = str(body.get("gif") or "").strip() or None
        if gif and not RE_GIF.match(gif):
            raise ApiErro(400, "Esse GIF não é do GIPHY/Tenor.")
        fig = str(body.get("figurinha") or "").strip().lower() or None
        if fig:
            if RE_FIG_U.match(fig):
                if not self._q("SELECT 1 FROM com_figs WHERE id=?", (fig[2:],), um=True):
                    raise ApiErro(404, "Essa figurinha foi apagada.")
            elif not RE_FIG.match(fig):
                raise ApiErro(400, "Figurinha inválida.")
            gif = "fig:" + fig
        img = body.get("imagem")
        img_dados = img_mime = None
        if img:
            if not isinstance(img, str) or len(img) > MAX_IMG * 4 // 3 + 8:
                raise ApiErro(413, "Imagem grande demais.")
            try:
                img_dados = base64.b64decode(img, validate=True)
            except ValueError:
                raise ApiErro(400, "Imagem inválida.")
            img_mime = _tipo_img(img_dados)
            if not img_mime or len(img_dados) > MAX_IMG:
                raise ApiErro(400, "Só dá pra mandar imagem PNG, JPG, GIF ou WEBP de até 900 KB.")
            lados = tamanho_real(img_dados)
            if lados is None or max(lados) > 4096 or lados[0] * lados[1] > 12_000_000:
                raise ApiErro(400, "Imagem grande demais (até 4096 pixels de lado).")
            n = self._q("SELECT COUNT(*) n FROM com_imgs WHERE usuario_id=? AND em>?", (u["id"], time.time() - 3600), um=True)
            if n and n["n"] >= MAX_IMGS_HORA:
                raise ApiErro(429, "Muitas imagens em pouco tempo. Espera um pouco.")
        if not texto and not gif and not img_dados:
            raise ApiErro(400, "Mensagem vazia.")
        if "arquivo" in body or "anexo" in body:
            raise ApiErro(400, "Aqui não dá para mandar arquivo.")
        ult = getattr(self, "_com_ultima", None)
        if ult is None:
            ult = self._com_ultima = {}
        t = time.time()
        if t - ult.get(u["id"], 0) < 0.8:
            raise ApiErro(429, "Calma: uma mensagem por vez.")
        self._anti_spam(u, sala_id, texto, t)
        if texto:
            try:
                links.conferir(texto, u["id"])
            except ValueError as e:
                raise ApiErro(400, str(e))
        ult[u["id"]] = t
        if img_dados:
            # conta tambem na memoria: apagar a mensagem apaga a imagem e zerava a contagem do banco
            if not self._limite(f"com_img:{u['id']}", MAX_IMGS_HORA, 3600):
                raise ApiErro(429, "Muitas imagens em pouco tempo. Espera um pouco.")
            img_id = secrets.token_hex(12)
            self._q("INSERT INTO com_imgs(id, usuario_id, dados, mime, em) VALUES(?,?,?,?,?)", (img_id, u["id"], img_dados, img_mime, t))
            gif = "img:" + img_id
        r = self._q("INSERT INTO com_msgs(sala, usuario_id, texto, gif, em) VALUES(?,?,?,?,?) RETURNING id",
                    (sala_id, u["id"], texto, gif, t), um=True)
        marcados = []
        for nome in dict.fromkeys(x.lower() for x in RE_MENCAO.findall(texto)):
            alvo = self._usuario_por_nome(nome)
            if not alvo or alvo["id"] == u["id"] or len(marcados) >= 10:
                continue
            if sala_id != "geral" and sala_id != "anuncios" and not self._pode_ver(s, alvo):
                continue
            self._q("INSERT OR IGNORE INTO com_mencoes(usuario_id, msg_id, sala, de_id, em) VALUES(?,?,?,?,?)",
                    (alvo["id"], r["id"], sala_id, u["id"], t))
            marcados.append(alvo["usuario"])
        if r["id"] % 50 == 0:     # guarda so as ultimas 500 de cada sala
            self._q("DELETE FROM com_msgs WHERE sala=? AND id <= (SELECT id FROM com_msgs WHERE sala=? ORDER BY id DESC LIMIT 1 OFFSET ?)",
                    (sala_id, sala_id, MAX_MSGS_SALA))
            self._limpar_imgs()
        return {"ok": True, "id": r["id"], "marcados": marcados}

    def _limpar_imgs(self):
        """Imagem que ficou sem mensagem (apagada ou que saiu das ultimas 500) some do banco."""
        self._q("DELETE FROM com_imgs WHERE id NOT IN (SELECT substr(gif, 5) FROM com_msgs WHERE gif LIKE 'img:%')")

    def _anti_spam(self, u, sala_id, texto, t):
        """Mais de 6 mensagens em 20 s, ou a mesma mensagem 3x em 2 min: segura a pessoa um pouco."""
        reg = getattr(self, "_com_spam", None)
        if reg is None:
            reg = self._com_spam = {}
        r = reg.setdefault(u["id"], {"ts": [], "txt": [], "ate": 0})
        if t < r["ate"]:
            raise ApiErro(429, f"Muitas mensagens seguidas. Espera {int(r['ate'] - t) + 1} s.")
        r["ts"] = [x for x in r["ts"] if t - x < 20] + [t]
        chave = (sala_id, texto.strip().lower()) if texto else None
        r["txt"] = [x for x in r["txt"] if t - x[0] < 120]
        if chave and sum(1 for x in r["txt"] if x[1] == chave) >= 2:
            r["ate"] = t + 30
            raise ApiErro(429, "Mensagem repetida. Sem spam: espera 30 s.")
        if chave:
            r["txt"].append((t, chave))
        if len(r["ts"]) > 6:
            r["ate"] = t + 30
            raise ApiErro(429, "Muitas mensagens seguidas. Espera 30 s.")
        if len(reg) > 5000:                       # tira so quem ja esfriou (nao zera o castigo de todo mundo)
            for k in [k for k, v in reg.items() if v["ate"] < t and not any(t - x < 60 for x in v["ts"])]:
                del reg[k]

    def apagar_msg(self, u, msg_id):
        r = self._q("SELECT m.usuario_id, m.sala, s.dono_id FROM com_msgs m LEFT JOIN com_salas s ON 's' || s.id = m.sala WHERE m.id=?",
                    (int(msg_id),), um=True)
        if not r:
            raise ApiErro(404, "Mensagem não existe mais.")
        if r["usuario_id"] != u["id"] and r["dono_id"] != u["id"] and not self._eh_dono_vertex(u):
            raise ApiErro(403, "Você só apaga as suas mensagens (ou as da sua sala).")
        self._q("DELETE FROM com_msgs WHERE id=?", (int(msg_id),))
        self._limpar_imgs()
        return {"ok": True}

    def avisos_comunidade(self, u, depois=0):
        """Pro app (a cada ~30 s): mencoes nao vistas (com o texto, pra notificacao) e se tem sala com coisa nova."""
        try:
            depois = float(depois or 0)
        except ValueError:
            depois = 0
        rows = self._q("SELECT m.msg_id, m.sala, m.em, x.usuario de, c.texto FROM com_mencoes m JOIN usuarios x ON x.id=m.de_id "
                       "LEFT JOIN com_msgs c ON c.id=m.msg_id WHERE m.usuario_id=? AND m.lida=0 ORDER BY m.msg_id DESC LIMIT 20", (u["id"],))
        nomes = {s["id"]: s["nome"] for s in SALAS_FIXAS}
        mencoes = []
        for r in rows:
            try:                                   # perdeu o acesso a sala (tirado/oculta/amizade): nao ve mais o texto
                s = self._sala(r["sala"])
            except ApiErro:
                continue
            if not self._pode_ver(s, u):
                continue
            if r["sala"] not in nomes:
                nomes[r["sala"]] = s["nome"]
            mencoes.append({"id": r["msg_id"], "sala": r["sala"], "sala_nome": nomes[r["sala"]], "de": r["de"],
                            "texto": (r["texto"] or "GIF")[:140], "em": r["em"], "nova": r["em"] > depois})
        return {"mencoes": mencoes, "total": len(mencoes)}

    # ---------------------------------------------------------------- GIFs (GIPHY, com a chave so no servidor)
    def buscar_gifs(self, q, u=None):
        chave = os.environ.get("GIPHY_KEY")
        if not chave:
            return {"ligado": False, "gifs": []}
        q = _texto_limpo(q, 50)
        # cache por busca (a chave do GIPHY tem cota: uma pessoa so com script nao acaba com ela pra todo mundo)
        cache = self.__dict__.setdefault("_gifs_cache", {})
        ck = q.lower()
        c = cache.get(ck)
        if c and time.time() - c[0] < 1200:
            return c[1]
        if u is not None and not self._limite(f"gifs:{u['id']}", 40, 3600):
            raise ApiErro(429, "Muitas buscas de GIF agora. Tenta de novo daqui a pouco.")
        base = "https://api.giphy.com/v1/gifs/" + ("search" if q else "trending")
        url = base + "?" + urllib.parse.urlencode({"api_key": chave, "q": q, "limit": 24, "rating": "pg-13", "lang": "pt"})
        try:
            import json
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Vertex"}), timeout=6) as r:
                dados = json.loads(r.read().decode("utf-8"))
        except Exception:
            raise ApiErro(502, "O GIPHY não respondeu. Tenta de novo.")
        gifs = []
        for g in dados.get("data", []):
            im = g.get("images") or {}
            peq = (im.get("fixed_width") or {}).get("url") or ""
            grande = (im.get("downsized") or im.get("original") or {}).get("url") or peq
            peq, grande = peq.split("?")[0], grande.split("?")[0]
            if RE_GIF.match(peq) and RE_GIF.match(grande):
                gifs.append({"mini": peq, "url": grande, "titulo": str(g.get("title") or "")[:80]})
        res = {"ligado": True, "gifs": gifs}
        if len(cache) > 2000:
            cache.clear()
        cache[ck] = (time.time(), res)
        return res

    # ---------------------------------------------------------------- noticias (o bot dos anuncios)
    def noticias(self):
        """Devolve o cache na hora; se tiver velho (20 min), busca de novo em segundo plano."""
        c = getattr(self, "_noticias", None)
        if c is None:
            c = self._noticias = {"em": 0, "itens": [], "buscando": False}
        if time.time() - c["em"] > 1200 and not c["buscando"] and self.FONTES_NOTICIAS:
            c["buscando"] = True
            threading.Thread(target=self._buscar_noticias, daemon=True).start()
        return c["itens"]

    def _buscar_noticias(self):
        c = self._noticias
        itens = []
        try:
            for fonte, url in self.FONTES_NOTICIAS:
                try:
                    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Vertex/2 (noticias)"}), timeout=8) as r:
                        raiz = ET.fromstring(r.read(2_000_000))
                except Exception:
                    continue
                for it in raiz.iter("item"):
                    titulo = unescape((it.findtext("title") or "").strip())
                    link = (it.findtext("link") or "").strip()
                    if not titulo or not link.startswith("https://"):
                        continue
                    resumo = re.sub(r"<[^>]+>", " ", unescape(it.findtext("description") or "")[:4000])
                    resumo = re.sub(r"\s+", " ", resumo).strip()[:220]
                    itens.append({"fonte": fonte, "titulo": titulo[:160], "link": link, "resumo": resumo,
                                  "data": (it.findtext("pubDate") or "").strip()})
                    if sum(1 for x in itens if x["fonte"] == fonte) >= 8:
                        break
            if itens:
                from email.utils import parsedate_to_datetime

                def quando(x):
                    try:
                        return parsedate_to_datetime(x["data"]).timestamp()
                    except Exception:
                        return 0
                for x in itens:
                    x["ts"] = quando(x)
                itens.sort(key=lambda x: -x["ts"])
                c["itens"] = itens[:20]
        finally:
            c["em"] = time.time()
            c["buscando"] = False
