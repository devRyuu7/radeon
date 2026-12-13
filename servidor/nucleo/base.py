import re
import time
import secrets
import threading

import banco
import correio
import fala

from nucleo.constantes import ADMIN_USUARIO, MOEDAS, SCHEMA, TAXAS_PADRAO
from nucleo.externos import discord_postar, roblox_buscar, roblox_foto
from nucleo.utilitarios import agora, hash_token


class ServicoBase:
    """Conexao com o banco e os metodos que todas as outras partes do servico usam."""

    def __init__(self, arquivo_db, taxas=None, roblox_buscar_fn=None, roblox_foto_fn=None, discord_fn=None,
                 discord_async=True):
        self.taxas = dict(TAXAS_PADRAO)
        self.taxas.update({k: float(v) for k, v in (taxas or {}).items() if k in MOEDAS and float(v) > 0})
        self.roblox_buscar = roblox_buscar_fn or roblox_buscar
        self.roblox_foto = roblox_foto_fn or roblox_foto
        self.discord = discord_fn or discord_postar
        self.discord_async = discord_async
        self.lock = threading.RLock()
        self.db = banco.abrir(arquivo_db)
        self.db.executescript(SCHEMA)
        self._preencher_donos()
        self.falhas = {}          # ip -> [tempos de login errado]
        self.salas = {}           # usuario_id -> link da sala no Crystal (cache do banco)
        self.correio = correio.Correio()   # main() liga com o Gmail (SMTP_USUARIO / SMTP_SENHA)
        self.envios = {}          # usuario_id -> [(quando, tipo)] dos e-mails mandados (limite de envio)
        self.sessoes = {}         # hash do token -> (linha, tipo, guardado_em, usado_gravado_em)
        self.fala = fala.Fala("")  # main() liga com a chave do Fish (FISH_API_KEY)
        self.supabase_url = ""     # main() preenche (link /baixar do instalador)

    def _limite(self, chave, n, janela_s):
        """Limite simples na memoria: True se ainda pode (e ja conta esta vez); False se estourou."""
        t = time.time()
        mem = self.__dict__.setdefault("_limites", {})
        trava = self.__dict__.setdefault("_limites_trava", threading.Lock())
        with trava:                                   # duas requisicoes juntas nao passam as duas do limite
            if len(mem) > 50000:                      # tira so o que ja venceu (nao zera o limite de todo mundo)
                for k in [k for k, v in mem.items() if not v or t - v[-1] > 86400]:
                    del mem[k]
                if len(mem) > 50000:
                    mem.clear()
            lst = [x for x in mem.get(chave, ()) if t - x < janela_s]
            if len(lst) >= n:
                mem[chave] = lst
                return False
            lst.append(t)
            mem[chave] = lst
            return True

    _RE_MUDA_RANK = re.compile(r"^\s*(INSERT|UPDATE|DELETE|REPLACE)\b.*\b(usuarios|stats|steam|competitivo)\b",
                               re.I | re.S)

    def _q(self, sql, args=(), um=False):
        with self.lock:
            cur = self.db.execute(sql, args)
            rows = cur.fetchall()
            self.db.commit()
        if self._RE_MUDA_RANK.match(sql):          # mudou algo que aparece no ranking: refaz na proxima
            self.__dict__.get("_rank_mem", {}).clear()
        return (rows[0] if rows else None) if um else rows

    # Colunas de usuarios SEM as imagens (foto/roblox_img ate 1 MB): o cache de sessoes e as buscas por nome
    # nao podem segurar a foto na memoria (centenas de logins com foto grande derrubavam o servidor).
    COLS_U = ("u.id, u.usuario, u.senha_hash, u.sal, u.nome, u.bio, u.cor, u.foto_tipo, u.foto_ver, "
              "u.roblox_id, u.roblox_usuario, u.roblox_nome, u.roblox_img_em, u.discord_webhook, "
              "u.avisar_discord, u.criado, (u.foto IS NOT NULL) tem_foto")

    def _usuario_por_nome(self, usuario):
        return self._q(f"SELECT {self.COLS_U} FROM usuarios u WHERE u.usuario=?", (usuario,), um=True)

    def avatar_url(self, u):
        tem_foto = u["tem_foto"] if "tem_foto" in u.keys() else u["foto"] is not None
        if tem_foto or u["roblox_id"]:
            return f"/api/v1/usuarios/{u['usuario']}/avatar?v={u['foto_ver']}-{u['roblox_id'] or 0}"
        return None

    def publico(self, u):
        return {"usuario": u["usuario"], "nome": u["nome"] or u["usuario"], "bio": u["bio"], "cor": u["cor"],
                "avatar": self.avatar_url(u),
                "roblox": ({"id": u["roblox_id"], "usuario": u["roblox_usuario"], "nome": u["roblox_nome"]}
                           if u["roblox_id"] else None),
                "dono": str(u["usuario"]).strip().lower() == ADMIN_USUARIO, "verificado": self.verificado(u),
                "desde": u["criado"][:10]}

    def privado(self, u):
        d = self.publico(u)
        d["discord_webhook_configurado"] = bool(u["discord_webhook"])   # o link nunca volta pela API
        d["avisar_discord"] = bool(u["avisar_discord"])
        d["capa"] = self.capa_url(u)
        d["sala"] = self.sala(u["id"])
        e = self._email_de(u["id"])
        d["email"] = e["email"] if e else ""
        d["email_verificado"] = bool(e and e["verificado"])
        d["dois_fatores"] = bool(e and e["verificado"] and e["dois_fatores"])
        d["blender_steam"] = self.blender_steam(u["id"])
        d["competitivo"] = self.competitivo_de(u["id"])
        d["ocio_seg"] = self.ocio_de(u["id"])          # tempo de ocio definido pelo admin (null = padrao do app)
        d["discord"] = self.dados_discord(u)            # verificacao pelo bot + Discord visto aberto no PC
        return d

    def competitivo_de(self, uid):
        r = self._q("SELECT rr, partidas FROM competitivo WHERE usuario_id=? AND partidas>0", (uid,), um=True)
        return {"rr": r["rr"], "partidas": r["partidas"]} if r else None

    def blender_steam(self, uid):
        """Horas de Blender que o app leu da Steam do usuario (o app manda; so aparece no perfil)."""
        r = self._q("SELECT blender_min, em FROM steam WHERE usuario_id=?", (uid,), um=True)
        return {"minutos": r["blender_min"], "em": r["em"]} if r else None

    def _novo_token(self, uid, tipo, nome=""):
        token = ("c3d_" if tipo == "api" else "") + secrets.token_urlsafe(32)
        self._q("INSERT INTO tokens(usuario_id, hash, tipo, nome, criado) VALUES(?,?,?,?,?)",
                (uid, hash_token(token), tipo, nome[:40], agora()))
        if tipo == "sessao":                          # no maximo 20 logins por conta: os mais antigos saem
            self._q("DELETE FROM tokens WHERE usuario_id=? AND tipo='sessao' AND id NOT IN "
                    "(SELECT id FROM tokens WHERE usuario_id=? AND tipo='sessao' ORDER BY id DESC LIMIT 20)",
                    (uid, uid))
        return token
