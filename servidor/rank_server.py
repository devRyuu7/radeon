"""Servidor do RANKING do Comissoes 3D: contas, perfil, ranking mensal e API para integrar.

So usa a biblioteca padrao do Python (nada para instalar).

    python rank_server.py                       -> http://127.0.0.1:8765
    python rank_server.py --host 0.0.0.0 --porta 8765 --dados C:\\pasta\\dos\\dados

Documentacao da API: API.md (nesta pasta). Pagina publica do ranking: GET /
Na internet, rode atras de HTTPS (Render, Railway, Caddy, nginx...): senhas e tokens viajam no corpo/cabecalho.
"""

import argparse
import calendar
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import banco  # noqa: E402  (SQLite local ou Turso)
import fala  # noqa: E402  (voz do RADEON pelo Fish Audio)
import pacote  # noqa: E402  (atualizacao do app pelo servidor)
import correio  # noqa: E402  (e-mails: confirmar e-mail, recuperar senha, codigo de entrada)

PASTA = os.path.dirname(os.path.abspath(__file__))
VERSAO = "1.1"
MOEDAS = ("BRL", "USD", "ROBUX")
# quanto vale 1 unidade em reais (edite no config_servidor.json). Robux = taxa DevEx (US$ 0,0035) x dolar.
TAXAS_PADRAO = {"BRL": 1.0, "USD": 5.40, "ROBUX": 0.0189}
METRICAS = ("foco", "entregas", "faturamento")
RANKINGS = METRICAS + ("blender", "competitivo")   # blender = horas de Blender na Steam (total da conta, nao muda por mes)
MAX_BODY = 3 * 1024 * 1024
MAX_FOTO = 1024 * 1024
MAX_LADO_FOTO = 2048
MAX_CAPA = 2 * 1024 * 1024       # capa do perfil (fundo do cartao): PNG ou GIF (animado vale)
MAX_LADO_CAPA = 4096
CODIGO_VALIDADE = 600        # codigos por e-mail valem 10 min
CODIGO_TENTATIVAS = 5        # erros no mesmo codigo antes de ele ser apagado
ENVIO_INTERVALO = 45         # segundos entre dois e-mails para a mesma conta
ENVIOS_POR_DIA = 12
CRYSTAL = "https://crystal.lat/watch/"     # tela ao vivo: sala privada de cada um no Crystal (video direto P2P)
ONLINE_ATE = 90              # segundos sem sinal = offline
STATUS = ("online", "ausente", "ocupado", "invisivel")
MAX_AMIGOS = 200
PBKDF2_ITER = 240_000
RE_USUARIO = re.compile(r"[A-Za-z0-9_.]{3,20}")
RE_MES = re.compile(r"\d{4}-(0[1-9]|1[0-2])")
RE_ROBLOX = re.compile(r"[A-Za-z0-9_]{3,20}")
RE_COR = re.compile(r"#[0-9a-fA-F]{6}")
WEBHOOK_PREFIXOS = ("https://discord.com/api/webhooks/", "https://discordapp.com/api/webhooks/",
                    "https://ptb.discord.com/api/webhooks/", "https://canary.discord.com/api/webhooks/")

SCHEMA = """
CREATE TABLE IF NOT EXISTS usuarios(
  id INTEGER PRIMARY KEY,
  usuario TEXT UNIQUE COLLATE NOCASE NOT NULL,
  senha_hash BLOB NOT NULL, sal BLOB NOT NULL,
  nome TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', cor TEXT NOT NULL DEFAULT '#e0182d',
  foto BLOB, foto_tipo TEXT, foto_ver INTEGER NOT NULL DEFAULT 0,
  roblox_id INTEGER, roblox_usuario TEXT, roblox_nome TEXT, roblox_img BLOB, roblox_img_em REAL,
  discord_webhook TEXT NOT NULL DEFAULT '', avisar_discord INTEGER NOT NULL DEFAULT 1,
  criado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  hash TEXT UNIQUE NOT NULL, tipo TEXT NOT NULL, nome TEXT NOT NULL DEFAULT '',
  criado TEXT NOT NULL, usado TEXT);
CREATE TABLE IF NOT EXISTS stats(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  mes TEXT NOT NULL,
  foco_seg INTEGER NOT NULL DEFAULT 0, entregas INTEGER NOT NULL DEFAULT 0,
  fat_brl REAL NOT NULL DEFAULT 0, fat_usd REAL NOT NULL DEFAULT 0, fat_robux REAL NOT NULL DEFAULT 0,
  atualizado TEXT NOT NULL,
  PRIMARY KEY(usuario_id, mes));
CREATE TABLE IF NOT EXISTS entrada(
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  dados TEXT NOT NULL, origem TEXT NOT NULL DEFAULT '', criado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dias(
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  dia TEXT NOT NULL,
  foco_seg INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(usuario_id, dia));
CREATE TABLE IF NOT EXISTS presenca(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'online', atividade TEXT NOT NULL DEFAULT '{}', visto REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS amizades(
  de_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  para_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  estado TEXT NOT NULL DEFAULT 'pendente', criado TEXT NOT NULL,
  PRIMARY KEY(de_id, para_id));
CREATE INDEX IF NOT EXISTS amizades_para ON amizades(para_id);
CREATE TABLE IF NOT EXISTS salas(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  sala TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS emails(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  email TEXT NOT NULL, verificado INTEGER NOT NULL DEFAULT 0, dois_fatores INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS emails_email ON emails(email);
CREATE TABLE IF NOT EXISTS codigos(
  id TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL, hash TEXT NOT NULL, expira REAL NOT NULL, tentativas INTEGER NOT NULL DEFAULT 0,
  dados TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS capas(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  dados BLOB NOT NULL, tipo TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS competitivo(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  rr INTEGER NOT NULL DEFAULT 0, partidas INTEGER NOT NULL DEFAULT 0, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_cmd(chave TEXT PRIMARY KEY, valor TEXT NOT NULL, em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS donos(
  tipo TEXT NOT NULL, chave TEXT NOT NULL,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, em TEXT NOT NULL,
  PRIMARY KEY(tipo, chave));
CREATE TABLE IF NOT EXISTS steam(
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  blender_min INTEGER NOT NULL DEFAULT 0, em TEXT NOT NULL);
"""


class ApiErro(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def mes_atual():
    return dt.date.today().strftime("%Y-%m")


def nome_mes(mes):
    nomes = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro",
             "outubro", "novembro", "dezembro"]
    try:
        a, m = mes.split("-")
        return f"{nomes[int(m) - 1]} de {a}"
    except (ValueError, IndexError):
        return mes


def hash_token(token):
    return hashlib.sha256(token.encode()).hexdigest()


def hash_senha(senha, sal):
    return hashlib.pbkdf2_hmac("sha256", senha.encode(), sal, PBKDF2_ITER)


def tipo_imagem(dados):
    """PNG e GIF (o app em tkinter mostra os dois sem bibliotecas extras). Retorna (mime, largura, altura)."""
    if dados[:8] == b"\x89PNG\r\n\x1a\n" and dados[12:16] == b"IHDR":
        return "image/png", int.from_bytes(dados[16:20], "big"), int.from_bytes(dados[20:24], "big")
    if dados[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif", int.from_bytes(dados[6:8], "little"), int.from_bytes(dados[8:10], "little")
    return None, 0, 0


# ------------------------------------------------------------------ Roblox (so leitura de dados publicos)
def _get_json(url, data=None, timeout=8):
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                 method="POST" if data is not None else "GET",
                                 headers={"Content-Type": "application/json", "Accept": "application/json",
                                          "User-Agent": "Comissoes3D-Ranking/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def roblox_buscar(usuario):
    """Nome de usuario do Roblox -> {'id', 'usuario', 'nome'} ou None se nao existir."""
    j = _get_json("https://users.roblox.com/v1/usernames/users",
                  {"usernames": [usuario], "excludeBannedUsers": True})
    data = j.get("data") or []
    if not data:
        return None
    d = data[0]
    return {"id": int(d["id"]), "usuario": d.get("name") or usuario, "nome": d.get("displayName") or d.get("name")}


def roblox_foto(roblox_id):
    """PNG 150x150 do rosto do avatar (ou None)."""
    j = _get_json(f"https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds={int(roblox_id)}"
                  f"&size=150x150&format=Png&isCircular=false")
    url = ((j.get("data") or [{}])[0]).get("imageUrl") or ""
    host = urllib.parse.urlparse(url).hostname or ""
    if not url.startswith("https://") or not host.endswith(".rbxcdn.com"):
        return None
    req = urllib.request.Request(url, headers={"User-Agent": "Comissoes3D-Ranking/1.0"})
    with urllib.request.urlopen(req, timeout=8) as r:
        dados = r.read(MAX_FOTO + 1)
    return dados if len(dados) <= MAX_FOTO and tipo_imagem(dados)[0] else None


def discord_postar(url, payload):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST", headers={
        "Content-Type": "application/json", "User-Agent": "DiscordBot (comissoes_3d_ranking, 1.0)"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return r.status


# ------------------------------------------------------------------ regras do servico
class Servico:
    """Tudo que o servidor faz, sem HTTP (da pra testar direto)."""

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

    # ---- utilidades
    def _q(self, sql, args=(), um=False):
        with self.lock:
            cur = self.db.execute(sql, args)
            rows = cur.fetchall()
            self.db.commit()
            return (rows[0] if rows else None) if um else rows

    def _usuario_por_nome(self, usuario):
        return self._q("SELECT * FROM usuarios WHERE usuario=?", (usuario,), um=True)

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
                "dono": str(u["usuario"]).strip().lower() == ADMIN_USUARIO,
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
        return token

    # ---- autenticacao
    SESSAO_CACHE_S = 30          # o login fica na memoria por um tempinho: 1 ida ao banco a menos por pedido
    USADO_GRAVAR_S = 600         # "usado" do token so e gravado de 10 em 10 min

    def autenticar(self, token):
        if not token:
            return None, None
        h = hash_token(token)
        t = time.time()
        c = self.sessoes.get(h)
        if c and t - c[2] < self.SESSAO_CACHE_S:
            return c[0], c[1]
        row = self._q("SELECT t.id tid, t.tipo, t.usado t_usado, u.* FROM tokens t JOIN usuarios u "
                      "ON u.id=t.usuario_id WHERE t.hash=?", (h,), um=True)
        if not row:
            self.sessoes.pop(h, None)
            return None, None
        gravado = c[3] if c else 0
        if t - gravado >= self.USADO_GRAVAR_S:
            self._q("UPDATE tokens SET usado=? WHERE id=?", (agora(), row["tid"]))
            gravado = t
        if len(self.sessoes) > 5000:
            self.sessoes.clear()
        self.sessoes[h] = (row, row["tipo"], t, gravado)
        return row, row["tipo"]

    def esquecer_sessoes(self, uid):
        """Depois de qualquer mudanca feita pela pessoa (perfil, senha, sair...): le do banco de novo."""
        for h, c in list(self.sessoes.items()):
            if c[0]["id"] == uid:
                self.sessoes[h] = (c[0], c[1], 0, c[3])

    def _checar_limite(self, ip):
        t = time.time()
        lst = [x for x in self.falhas.get(ip, []) if t - x < 600]
        self.falhas[ip] = lst
        if len(lst) >= 10:
            raise ApiErro(429, "Muitas tentativas erradas. Espere uns minutos e tente de novo.")

    def registrar(self, body, ip="?"):
        usuario = str(body.get("usuario") or "").strip()
        senha = str(body.get("senha") or "")
        if not RE_USUARIO.fullmatch(usuario):
            raise ApiErro(400, "Usuário: 3 a 20 letras, números, _ ou . (sem espaço).")
        if len(senha) < 6 or len(senha) > 200:
            raise ApiErro(400, "A senha precisa ter pelo menos 6 caracteres.")
        email = str(body.get("email") or "").strip().lower()
        if email:
            if not correio.email_valido(email):
                raise ApiErro(400, "E-mail inválido.")
            self._email_livre(email)
        nome = str(body.get("nome") or usuario).strip()[:40]
        self._checar_dono("nome", self.chave_nome(nome), None)
        self._checar_limite(ip)
        sal = secrets.token_bytes(16)
        try:
            self._q("INSERT INTO usuarios(usuario, senha_hash, sal, nome, criado) VALUES(?,?,?,?,?)",
                    (usuario, hash_senha(senha, sal), sal, nome, agora()))
        except sqlite3.IntegrityError:
            raise ApiErro(409, "Esse nome de usuário já existe.")
        u = self._usuario_por_nome(usuario)
        self._registrar_dono("nome", self.chave_nome(nome), u["id"])
        res = {"token": self._novo_token(u["id"], "sessao", "app")}
        if email:
            self._q("INSERT OR REPLACE INTO emails(usuario_id, email, verificado, dois_fatores) VALUES(?,?,0,1)",
                    (u["id"], email))
            try:
                self._mandar_codigo(u, "verificar")
                res["verificar_email"] = True
            except ApiErro as e:
                res["aviso"] = e.msg          # a conta foi criada; da pra pedir o codigo de novo depois
        res["perfil"] = self.privado(u)
        return res

    def entrar(self, body, ip="?"):
        self._checar_limite(ip)
        usuario = str(body.get("usuario") or "").strip()
        senha = str(body.get("senha") or "")
        u = self._usuario_por_nome(usuario) if RE_USUARIO.fullmatch(usuario) else None
        ok = u is not None and hmac.compare_digest(hash_senha(senha, u["sal"]), u["senha_hash"])
        if not ok:
            self.falhas.setdefault(ip, []).append(time.time())
            raise ApiErro(401, "Usuário ou senha errados.")
        disp = str(body.get("dispositivo") or "app")[:40]
        e = self._email_de(u["id"])
        if e and e["verificado"] and e["dois_fatores"] and self.correio.ligado:
            desafio = self._mandar_codigo(u, "login", disp)
            return {"dois_fatores": True, "desafio": desafio, "email": correio.mascarar(e["email"])}
        return {"token": self._novo_token(u["id"], "sessao", disp), "perfil": self.privado(u)}

    def entrar_com_codigo(self, body, ip="?"):
        """Segunda etapa do login: o codigo que chegou no e-mail."""
        self._checar_limite(ip)
        row = self._conferir_codigo(str(body.get("desafio") or ""), body.get("codigo"), "login", ip)
        u = self._q("SELECT * FROM usuarios WHERE id=?", (row["usuario_id"],), um=True)
        return {"token": self._novo_token(u["id"], "sessao", row["dados"] or "app"), "perfil": self.privado(u)}

    # ---- e-mail da conta, codigos e recuperacao de senha
    def _email_de(self, uid):
        return self._q("SELECT * FROM emails WHERE usuario_id=?", (uid,), um=True)

    # ---------------- donos: o mesmo dado nao pode ficar em duas contas
    ROTULO_DONO = {"nome": "Esse nome", "roblox": "Essa conta do Roblox", "steam": "Essa conta da Steam"}

    @staticmethod
    def chave_nome(nome):
        """'Bruno', 'bruno.', 'BRUNÔ' -> 'bruno' (sem acento, sem simbolo, minusculo)."""
        s = unicodedata.normalize("NFKD", str(nome or "")).encode("ascii", "ignore").decode().lower()
        return re.sub(r"[^a-z0-9]", "", s)

    @staticmethod
    def chave_steam(conta):
        return hashlib.sha256(f"radeon-steam:{conta}".encode()).hexdigest()

    def _dono(self, tipo, chave):
        r = self._q("SELECT d.usuario_id, u.usuario FROM donos d JOIN usuarios u ON u.id=d.usuario_id "
                    "WHERE d.tipo=? AND d.chave=?", (tipo, chave), um=True)
        return r

    def _checar_dono(self, tipo, chave, uid):
        """Erro 409 se o dado ja for de outra conta."""
        if not chave:
            return
        r = self._dono(tipo, chave)
        if r and r["usuario_id"] != uid:
            raise ApiErro(409, f"{self.ROTULO_DONO[tipo]} já é de @{r['usuario']}. Cada dado só pode ficar em uma conta.")
        if tipo == "nome":        # o nome de exibicao tambem nao pode ser o @ de outra pessoa
            for o in self._q("SELECT id, usuario FROM usuarios WHERE id<>?", (uid or 0,)):
                if self.chave_nome(o["usuario"]) == chave:
                    raise ApiErro(409, f"Esse nome já é de @{o['usuario']}. Cada dado só pode ficar em uma conta.")

    def _registrar_dono(self, tipo, chave, uid):
        self._q("DELETE FROM donos WHERE tipo=? AND usuario_id=?", (tipo, uid))
        if chave:
            self._q("INSERT OR REPLACE INTO donos(tipo, chave, usuario_id, em) VALUES(?,?,?,?)", (tipo, chave, uid, agora()))

    def _preencher_donos(self):
        """Contas antigas: quem colocou primeiro fica de dono (nome de exibicao e Roblox)."""
        try:
            if self._q("SELECT 1 FROM donos LIMIT 1", um=True):
                return                                   # ja preenchido antes
            for r in self._q("SELECT id, nome, roblox_id FROM usuarios ORDER BY id"):
                for tipo, chave in (("nome", self.chave_nome(r["nome"])), ("roblox", str(r["roblox_id"] or ""))):
                    if chave and not self._dono(tipo, chave):
                        self._q("INSERT OR IGNORE INTO donos(tipo, chave, usuario_id, em) VALUES(?,?,?,?)",
                                (tipo, chave, r["id"], agora()))
        except Exception as e:  # noqa: BLE001  (nao impede o servidor de subir)
            print("donos:", e)

    def _email_livre(self, email, uid=None):
        r = self._q("SELECT usuario_id FROM emails WHERE email=? AND verificado=1", (email,), um=True)
        if r and r["usuario_id"] != uid:
            raise ApiErro(409, "Esse e-mail já está em uso em outra conta.")

    def _mandar_codigo(self, u, tipo, dados=""):
        """Cria um codigo de 6 digitos, manda por e-mail e devolve o id dele (o codigo em si so vai no e-mail)."""
        e = self._email_de(u["id"])
        if not e:
            raise ApiErro(400, "Essa conta não tem e-mail.")
        agora_t = time.time()
        lst = [(t, k) for t, k in self.envios.get(u["id"], []) if agora_t - t < 86400]
        ultimo = max((t for t, k in lst if k == tipo), default=0)       # intervalo conta por tipo de e-mail
        if agora_t - ultimo < ENVIO_INTERVALO:
            raise ApiErro(429, f"Espere {int(ENVIO_INTERVALO - (agora_t - ultimo)) + 1} s para pedir outro código.")
        if len(lst) >= ENVIOS_POR_DIA:
            raise ApiErro(429, "Muitos e-mails hoje. Tente de novo amanhã.")
        cid = secrets.token_urlsafe(18)
        codigo = f"{secrets.randbelow(10 ** 6):06d}"
        self._q("DELETE FROM codigos WHERE (usuario_id=? AND tipo=?) OR expira<?", (u["id"], tipo, agora_t))
        self._q("INSERT INTO codigos(id, usuario_id, tipo, hash, expira, dados) VALUES(?,?,?,?,?,?)",
                (cid, u["id"], tipo, hash_token(cid + codigo), agora_t + CODIGO_VALIDADE, dados))
        try:
            self.correio.enviar_codigo(e["email"], tipo, u["usuario"], codigo)
        except correio.ErroCorreio as ex:
            self._q("DELETE FROM codigos WHERE id=?", (cid,))
            raise ApiErro(503, str(ex))
        self.envios[u["id"]] = lst + [(agora_t, tipo)]
        return cid

    def _conferir_codigo(self, cid, codigo, tipo, ip="?", uid=None):
        """Linha do codigo se estiver certo (e apaga ele). Erros contam tentativas; 5 erros apagam o codigo."""
        codigo = re.sub(r"\D", "", str(codigo or ""))
        if uid is not None:
            row = self._q("SELECT * FROM codigos WHERE usuario_id=? AND tipo=?", (uid, tipo), um=True)
        else:
            row = self._q("SELECT * FROM codigos WHERE id=? AND tipo=?", (cid, tipo), um=True)
        if not row or row["expira"] < time.time():
            raise ApiErro(400, "Código vencido. Peça um novo.")
        if len(codigo) != 6 or not hmac.compare_digest(hash_token(row["id"] + codigo), row["hash"]):
            self.falhas.setdefault(ip, []).append(time.time())
            if row["tentativas"] + 1 >= CODIGO_TENTATIVAS:
                self._q("DELETE FROM codigos WHERE id=?", (row["id"],))
                raise ApiErro(400, "Código errado de novo. Peça um novo código.")
            self._q("UPDATE codigos SET tentativas=tentativas+1 WHERE id=?", (row["id"],))
            raise ApiErro(400, "Código errado.")
        self._q("DELETE FROM codigos WHERE id=?", (row["id"],))
        return row

    def definir_email(self, u, body):
        email = str(body.get("email") or "").strip().lower()
        if not correio.email_valido(email):
            raise ApiErro(400, "E-mail inválido.")
        self._email_livre(email, u["id"])
        e = self._email_de(u["id"])
        if e and e["email"] == email and e["verificado"]:
            return {"ok": True, "email": email, "email_verificado": True}
        self._q("INSERT OR REPLACE INTO emails(usuario_id, email, verificado, dois_fatores) VALUES(?,?,0,?)",
                (u["id"], email, e["dois_fatores"] if e else 1))
        self._mandar_codigo(u, "verificar")
        return {"ok": True, "email": email, "email_verificado": False}

    def reenviar_verificacao(self, u):
        e = self._email_de(u["id"])
        if not e:
            raise ApiErro(400, "Coloque um e-mail primeiro.")
        if e["verificado"]:
            return {"ok": True, "email_verificado": True}
        self._mandar_codigo(u, "verificar")
        return {"ok": True}

    def verificar_email(self, u, body, ip="?"):
        self._checar_limite(ip)
        self._conferir_codigo("", body.get("codigo"), "verificar", ip, uid=u["id"])
        e = self._email_de(u["id"])
        self._email_livre(e["email"], u["id"])
        self._q("UPDATE emails SET verificado=1 WHERE usuario_id=?", (u["id"],))
        return {"ok": True, "email_verificado": True, "dois_fatores": bool(e["dois_fatores"])}

    def seguranca(self, u, body):
        """Liga/desliga a verificacao em 2 etapas (desligar pede a senha)."""
        liga = bool(body.get("dois_fatores"))
        e = self._email_de(u["id"])
        if liga and not (e and e["verificado"]):
            raise ApiErro(400, "Confirme seu e-mail antes de ligar a verificação em 2 etapas.")
        if not liga and not hmac.compare_digest(hash_senha(str(body.get("senha") or ""), u["sal"]),
                                                u["senha_hash"]):
            raise ApiErro(401, "Senha errada.")
        if e:
            self._q("UPDATE emails SET dois_fatores=? WHERE usuario_id=?", (1 if liga else 0, u["id"]))
        return {"ok": True, "dois_fatores": liga}

    def _usuario_por_login(self, login):
        """Usuario pelo nome ou pelo e-mail CONFIRMADO."""
        login = str(login or "").strip().lstrip("@")
        if "@" in login:
            r = self._q("SELECT usuario_id FROM emails WHERE email=? AND verificado=1", (login.lower(),), um=True)
            return self._q("SELECT * FROM usuarios WHERE id=?", (r["usuario_id"],), um=True) if r else None
        return self._usuario_por_nome(login) if RE_USUARIO.fullmatch(login) else None

    def esqueci_senha(self, body, ip="?"):
        self._checar_limite(ip)
        msg = "Se essa conta tiver e-mail confirmado, mandamos um código para ele."
        u = self._usuario_por_login(body.get("login"))
        e = self._email_de(u["id"]) if u else None
        if not (e and e["verificado"]):
            self.falhas.setdefault(ip, []).append(time.time())     # conta chute de nomes
            return {"ok": True, "msg": msg}
        self._mandar_codigo(u, "recuperar")
        return {"ok": True, "msg": msg, "email": correio.mascarar(e["email"])}

    def redefinir_senha(self, body, ip="?"):
        self._checar_limite(ip)
        u = self._usuario_por_login(body.get("login"))
        if not u:
            self.falhas.setdefault(ip, []).append(time.time())
            raise ApiErro(400, "Código vencido. Peça um novo.")
        nova = str(body.get("nova") or "")
        if len(nova) < 6 or len(nova) > 200:
            raise ApiErro(400, "A senha nova precisa ter pelo menos 6 caracteres.")
        self._conferir_codigo("", body.get("codigo"), "recuperar", ip, uid=u["id"])
        sal = secrets.token_bytes(16)
        self._q("UPDATE usuarios SET senha_hash=?, sal=? WHERE id=?", (hash_senha(nova, sal), sal, u["id"]))
        self._q("DELETE FROM tokens WHERE usuario_id=? AND tipo='sessao'", (u["id"],))
        self.esquecer_sessoes(u["id"])
        u = self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True)
        # o codigo do e-mail ja provou que e a pessoa: entra direto (sem pedir outro codigo)
        return {"ok": True, "token": self._novo_token(u["id"], "sessao", "app"), "perfil": self.privado(u)}

    def sair(self, token):
        self._q("DELETE FROM tokens WHERE hash=?", (hash_token(token),))
        return {"ok": True}

    # ---- perfil
    def atualizar_perfil(self, u, body):
        campos = {}
        if "nome" in body:
            nome = str(body["nome"] or "").strip()
            if not 1 <= len(nome) <= 40:
                raise ApiErro(400, "Nome de exibição: 1 a 40 caracteres.")
            if not self.chave_nome(nome):
                raise ApiErro(400, "O nome precisa ter pelo menos uma letra ou número.")
            self._checar_dono("nome", self.chave_nome(nome), u["id"])
            campos["nome"] = nome
        if "bio" in body:
            campos["bio"] = str(body["bio"] or "").strip()[:160]
        if "cor" in body:
            cor = str(body["cor"] or "")
            if not RE_COR.fullmatch(cor):
                raise ApiErro(400, "Cor no formato #rrggbb.")
            campos["cor"] = cor.lower()
        if "avisar_discord" in body:
            campos["avisar_discord"] = 1 if body["avisar_discord"] else 0
        if "discord_webhook" in body:
            url = str(body["discord_webhook"] or "").strip()
            if url and not url.startswith(WEBHOOK_PREFIXOS):
                raise ApiErro(400, "Isso não parece um link de webhook do Discord.")
            campos["discord_webhook"] = url
        if "roblox" in body:
            nome = str(body["roblox"] or "").strip().lstrip("@")
            if not nome:
                campos.update(roblox_id=None, roblox_usuario=None, roblox_nome=None, roblox_img=None,
                              roblox_img_em=None)
            else:
                if not RE_ROBLOX.fullmatch(nome):
                    raise ApiErro(400, "Usuário do Roblox: 3 a 20 letras, números ou _.")
                try:
                    r = self.roblox_buscar(nome)
                except Exception:
                    raise ApiErro(502, "Não consegui falar com o Roblox agora. Tente de novo.")
                if not r:
                    raise ApiErro(404, f"Não achei o usuário \"{nome}\" no Roblox.")
                self._checar_dono("roblox", str(r["id"]), u["id"])
                try:
                    img = self.roblox_foto(r["id"])
                except Exception:
                    img = None
                campos.update(roblox_id=r["id"], roblox_usuario=r["usuario"], roblox_nome=r["nome"],
                              roblox_img=img, roblox_img_em=time.time() if img else None)
        if "blender_steam_min" in body:      # horas do Blender na Steam (o app le do PC); None = tirar do perfil
            v = body["blender_steam_min"]
            conta_steam = str(body.get("steam_conta") or "").strip()
            if v is None:
                self._q("DELETE FROM steam WHERE usuario_id=?", (u["id"],))
                self._registrar_dono("steam", "", u["id"])
            else:
                try:
                    v = int(v)
                except (TypeError, ValueError):
                    raise ApiErro(400, "Minutos de Blender inválidos.")
                if not 0 <= v <= 10_000_000:
                    raise ApiErro(400, "Minutos de Blender inválidos.")
                ant = self._q("SELECT blender_min, em FROM steam WHERE usuario_id=?", (u["id"],), um=True)
                if ant and v > ant["blender_min"]:
                    try:
                        passou = (dt.datetime.fromisoformat(agora()) - dt.datetime.fromisoformat(ant["em"])).total_seconds() / 60
                    except ValueError:
                        passou = 0
                    if v - ant["blender_min"] > passou + 120:      # mais horas do que o relogio deixa: nao vale
                        raise ApiErro(400, "Essas horas de Blender não batem com o tempo que passou.")
                if conta_steam:
                    if not re.fullmatch(r"\d{1,20}", conta_steam):
                        raise ApiErro(400, "Conta da Steam inválida.")
                    self._checar_dono("steam", self.chave_steam(conta_steam), u["id"])
                    self._registrar_dono("steam", self.chave_steam(conta_steam), u["id"])
                self._q("INSERT OR REPLACE INTO steam(usuario_id, blender_min, em) VALUES(?,?,?)", (u["id"], v, agora()))
        if "nome" in campos:
            self._registrar_dono("nome", self.chave_nome(campos["nome"]), u["id"])
        if "roblox_id" in campos:
            self._registrar_dono("roblox", str(campos["roblox_id"] or ""), u["id"])
        if campos:
            sets = ", ".join(f"{k}=?" for k in campos)
            self._q(f"UPDATE usuarios SET {sets} WHERE id=?", (*campos.values(), u["id"]))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def salvar_foto(self, u, dados):
        if not dados:
            raise ApiErro(400, "Mande a imagem no corpo da requisição.")
        if len(dados) > MAX_FOTO:
            raise ApiErro(413, "Foto grande demais (máximo 1 MB).")
        mime, w, h = tipo_imagem(dados)
        if not mime:
            raise ApiErro(415, "A foto precisa ser PNG ou GIF.")
        if not (1 <= w <= MAX_LADO_FOTO and 1 <= h <= MAX_LADO_FOTO):
            raise ApiErro(400, f"Foto com no máximo {MAX_LADO_FOTO}x{MAX_LADO_FOTO} pixels.")
        self._q("UPDATE usuarios SET foto=?, foto_tipo=?, foto_ver=foto_ver+1 WHERE id=?", (dados, mime, u["id"]))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def remover_foto(self, u):
        self._q("UPDATE usuarios SET foto=NULL, foto_tipo=NULL, foto_ver=foto_ver+1 WHERE id=?", (u["id"],))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    # ---- capa do perfil (imagem no fundo do cartao do perfil)
    def capa_url(self, u):
        r = self._q("SELECT ver FROM capas WHERE usuario_id=?", (u["id"],), um=True)
        return f"/api/v1/usuarios/{u['usuario']}/capa?v={r['ver']}" if r else None

    def salvar_capa(self, u, dados):
        if not dados:
            raise ApiErro(400, "Mande a imagem no corpo da requisição.")
        if len(dados) > MAX_CAPA:
            raise ApiErro(413, "Capa grande demais (máximo 2 MB).")
        mime, w, h = tipo_imagem(dados)
        if not mime:
            raise ApiErro(415, "A capa precisa ser PNG ou GIF.")
        if not (1 <= w <= MAX_LADO_CAPA and 1 <= h <= MAX_LADO_CAPA):
            raise ApiErro(400, f"Capa com no máximo {MAX_LADO_CAPA}x{MAX_LADO_CAPA} pixels.")
        r = self._q("SELECT ver FROM capas WHERE usuario_id=?", (u["id"],), um=True)
        self._q("INSERT OR REPLACE INTO capas(usuario_id, dados, tipo, ver) VALUES(?,?,?,?)",
                (u["id"], dados, mime, (r["ver"] if r else 0) + 1))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def remover_capa(self, u):
        self._q("DELETE FROM capas WHERE usuario_id=?", (u["id"],))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def capa(self, usuario):
        u = self._usuario_por_nome(usuario)
        r = self._q("SELECT dados, tipo FROM capas WHERE usuario_id=?", (u["id"],), um=True) if u else None
        if not r:
            raise ApiErro(404, "Sem capa.")
        return bytes(r["dados"]), r["tipo"]

    def avatar(self, usuario):
        """(bytes, mime) da foto enviada; senao o rosto do avatar do Roblox (renovado 1x por dia)."""
        u = self._usuario_por_nome(usuario)
        if not u:
            raise ApiErro(404, "Usuário não encontrado.")
        if u["foto"] is not None:
            return bytes(u["foto"]), u["foto_tipo"]
        if u["roblox_id"]:
            img = u["roblox_img"]
            if img is None or time.time() - (u["roblox_img_em"] or 0) > 86400:
                try:
                    novo = self.roblox_foto(u["roblox_id"])
                except Exception:
                    novo = None
                if novo:
                    img = novo
                    self._q("UPDATE usuarios SET roblox_img=?, roblox_img_em=? WHERE id=?",
                            (img, time.time(), u["id"]))
            if img is not None:
                return bytes(img), "image/png"
        raise ApiErro(404, "Sem foto.")

    def trocar_senha(self, u, body):
        if not hmac.compare_digest(hash_senha(str(body.get("atual") or ""), u["sal"]), u["senha_hash"]):
            raise ApiErro(401, "Senha atual errada.")
        nova = str(body.get("nova") or "")
        if len(nova) < 6:
            raise ApiErro(400, "A senha nova precisa ter pelo menos 6 caracteres.")
        sal = secrets.token_bytes(16)
        self._q("UPDATE usuarios SET senha_hash=?, sal=? WHERE id=?", (hash_senha(nova, sal), sal, u["id"]))
        self._q("DELETE FROM tokens WHERE usuario_id=? AND tipo='sessao' AND id<>?", (u["id"], u["tid"]))
        return {"ok": True}

    def excluir_conta(self, u, body):
        if not hmac.compare_digest(hash_senha(str(body.get("senha") or ""), u["sal"]), u["senha_hash"]):
            raise ApiErro(401, "Senha errada.")
        uid = u["id"]
        with self.lock:      # na Turso nao ha ON DELETE CASCADE garantido: apaga tudo na mao
            for sql in ("DELETE FROM tokens WHERE usuario_id=?", "DELETE FROM stats WHERE usuario_id=?",
                        "DELETE FROM entrada WHERE usuario_id=?", "DELETE FROM dias WHERE usuario_id=?",
                        "DELETE FROM presenca WHERE usuario_id=?", "DELETE FROM capas WHERE usuario_id=?",
                        "DELETE FROM salas WHERE usuario_id=?", "DELETE FROM emails WHERE usuario_id=?",
                        "DELETE FROM codigos WHERE usuario_id=?", "DELETE FROM steam WHERE usuario_id=?",
                        "DELETE FROM competitivo WHERE usuario_id=?", "DELETE FROM donos WHERE usuario_id=?",
                        "DELETE FROM amizades WHERE de_id=? OR para_id=?", "DELETE FROM usuarios WHERE id=?"):
                self.db.execute(sql, (uid,) * sql.count("?"))
            self.db.commit()
        self.salas.pop(uid, None)
        return {"ok": True}

    # ---- tokens de API (para bots, sites, planilhas...)
    def listar_tokens(self, u):
        rows = self._q("SELECT id, nome, criado, usado FROM tokens WHERE usuario_id=? AND tipo='api' ORDER BY id",
                       (u["id"],))
        return {"tokens": [dict(r) for r in rows]}

    def criar_token(self, u, body):
        if self._q("SELECT COUNT(*) n FROM tokens WHERE usuario_id=? AND tipo='api'", (u["id"],), um=True)["n"] >= 10:
            raise ApiErro(400, "Máximo de 10 tokens de API. Apague algum.")
        nome = str(body.get("nome") or "integração").strip()[:40]
        return {"token": self._novo_token(u["id"], "api", nome), "nome": nome,
                "aviso": "Guarde agora: o token não aparece de novo."}

    def apagar_token(self, u, tid):
        self._q("DELETE FROM tokens WHERE id=? AND usuario_id=? AND tipo='api'", (tid, u["id"]))
        return {"ok": True}

    # ---- comissoes que chegam de fora (n8n, bots...) e esperam o app buscar
    CAMPOS_ENTRADA = {"texto": 200, "cliente": 60, "descricao": 120, "tipo": 30, "valor": 30, "moeda": 10,
                      "prazo": 40, "horas": 20, "apelido": 40}

    def nova_entrada(self, u, body, origem=""):
        itens = body.get("comissoes") if isinstance(body.get("comissoes"), list) else [body]
        if not 1 <= len(itens) <= 20:
            raise ApiErro(400, "Mande 1 a 20 comissões por vez.")
        limpos = []
        for it in itens:
            if not isinstance(it, dict):
                raise ApiErro(400, "Cada comissão é um objeto JSON.")
            d = {}
            for k, lim in self.CAMPOS_ENTRADA.items():
                v = it.get(k, it.get("horas_est") if k == "horas" else None)
                if v is None or v == "":
                    continue
                if isinstance(v, bool) or not isinstance(v, (str, int, float)):
                    raise ApiErro(400, f"Campo {k}: texto ou número.")
                d[k] = v if isinstance(v, (int, float)) else str(v).strip()[:lim]
            if not (d.get("texto") or d.get("cliente") or d.get("descricao")):
                raise ApiErro(400, "Mande pelo menos texto, cliente ou descricao.")
            limpos.append(d)
        n = self._q("SELECT COUNT(*) n FROM entrada WHERE usuario_id=?", (u["id"],), um=True)["n"]
        if n + len(limpos) > 100:
            raise ApiErro(429, "Já tem 100 comissões esperando o app buscar. Abra o RADEON.")
        ids = []
        with self.lock:
            for d in limpos:
                cur = self.db.execute("INSERT INTO entrada(usuario_id, dados, origem, criado) VALUES(?,?,?,?)",
                                      (u["id"], json.dumps(d, ensure_ascii=False), origem[:40], agora()))
                ids.append(cur.lastrowid)
            self.db.commit()
        return {"ok": True, "ids": ids, "pendentes": n + len(ids),
                "obs": "O RADEON coloca na fila quando estiver aberto (confere a cada ~20 s)."}

    def listar_entrada(self, u):
        rows = self._q("SELECT id, dados, origem, criado FROM entrada WHERE usuario_id=? ORDER BY id LIMIT 50",
                       (u["id"],))
        return {"itens": [{"id": r["id"], "dados": json.loads(r["dados"]), "origem": r["origem"],
                           "criado": r["criado"]} for r in rows]}

    def confirmar_entrada(self, u, body):
        ids = [int(i) for i in (body.get("ids") or []) if isinstance(i, int) and not isinstance(i, bool)][:100]
        if ids:
            self._q(f"DELETE FROM entrada WHERE usuario_id=? AND id IN ({','.join('?' * len(ids))})",
                    (u["id"], *ids))
        return {"ok": True, "removidos": len(ids)}

    # ---- presenca (online / ausente / ocupado / offline) e o que a pessoa esta fazendo
    def _status_de(self, row):
        if row is None or row["visto"] is None or time.time() - float(row["visto"] or 0) > ONLINE_ATE:
            return "offline"
        st = row["status"]
        return "offline" if st == "invisivel" else (st if st in STATUS else "online")

    def galera(self, limite=60):
        """A galera do RADEON (pagina de download): membros, quem esta online e o elo de cada um.
        So o que ja e publico no perfil (nome, foto, status, RR); quem esta invisivel aparece offline."""
        rows = self._q("SELECT u.id, u.usuario, u.nome, u.cor, u.foto IS NOT NULL tem_foto, u.foto_ver, u.roblox_id, u.criado, "
                       "p.status, p.visto, c.rr, c.partidas FROM usuarios u "
                       "LEFT JOIN presenca p ON p.usuario_id=u.id LEFT JOIN competitivo c ON c.usuario_id=u.id")
        itens = []
        for r in rows:
            st = self._status_de(r if r["visto"] is not None else None)
            itens.append({"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"], "avatar": self.avatar_url(r),
                          "status": st, "rr": r["rr"] if r["partidas"] else None, "desde": str(r["criado"] or "")[:10],
                          "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO})
        ordem = {"online": 0, "ocupado": 1, "ausente": 2}
        itens.sort(key=lambda x: (ordem.get(x["status"], 3), -(x["rr"] or -1), x["desde"]))
        limite = max(1, min(200, int(limite or 60)))
        return {"membros": len(itens), "online": sum(1 for x in itens if x["status"] != "offline"), "itens": itens[:limite]}

    def status_publico(self, uid):
        return self._status_de(self._q("SELECT status, visto FROM presenca WHERE usuario_id=?", (uid,), um=True))

    @staticmethod
    def _limpar_atividade(a):
        if not isinstance(a, dict):
            return {}
        out = {}
        for k, lim in (("estado", 20), ("app", 40), ("verbo", 40), ("fase", 20), ("onde", 40)):
            v = a.get(k)
            if isinstance(v, str) and v.strip():
                out[k] = v.strip()[:lim]
        for k in ("desde", "foco_hoje_seg"):
            v = a.get(k)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                out[k] = int(max(0, min(v, 10 ** 10)))
        out["tela"] = bool(a.get("tela"))
        return out

    def presenca(self, u, body):
        st = str(body.get("status") or "online").lower()
        if st not in STATUS:
            raise ApiErro(400, "status = online, ausente, ocupado ou invisivel")
        ativ = self._limpar_atividade(body.get("atividade"))
        self._q("INSERT INTO presenca(usuario_id, status, atividade, visto) VALUES(?,?,?,?) "
                "ON CONFLICT(usuario_id) DO UPDATE SET status=excluded.status, atividade=excluded.atividade, "
                "visto=excluded.visto", (u["id"], st, json.dumps(ativ, ensure_ascii=False), time.time()))
        d = self.amigos(u)
        d["eu"] = {"status": st}
        return d

    def ficar_offline(self, u):
        self._q("UPDATE presenca SET visto=0 WHERE usuario_id=?", (u["id"],))
        return {"ok": True}

    # ---- amigos
    def _amizade(self, a, b):
        return self._q("SELECT * FROM amizades WHERE (de_id=? AND para_id=?) OR (de_id=? AND para_id=?)",
                       (a, b, b, a), um=True)

    def amigos(self, u):
        uid = u["id"]
        rows = self._q(
            "SELECT a.de_id, a.para_id, a.estado, a.criado, x.id, x.usuario, x.nome, x.cor, x.foto IS NOT NULL tem_foto, "
            "x.foto_ver, x.roblox_id, p.status, p.atividade, p.visto "
            "FROM amizades a JOIN usuarios x ON x.id = CASE WHEN a.de_id=? THEN a.para_id ELSE a.de_id END "
            "LEFT JOIN presenca p ON p.usuario_id=x.id WHERE a.de_id=? OR a.para_id=? ORDER BY x.usuario",
            (uid, uid, uid))
        amigos, recebidos, enviados = [], [], []
        agora_t = time.time()
        for r in rows:
            base = {"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"],
                    "avatar": self.avatar_url(r), "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO}
            if r["estado"] != "aceita":
                (enviados if r["de_id"] == uid else recebidos).append({**base, "desde": r["criado"][:10]})
                continue
            st = self._status_de(r if r["visto"] is not None else None)
            try:
                ativ = json.loads(r["atividade"] or "{}") if st != "offline" else {}
            except ValueError:
                ativ = {}
            tem_tela = bool(st != "offline" and ativ.get("tela"))      # transmitindo no Crystal agora
            ativ.pop("tela", None)
            visto = float(r["visto"] or 0)
            amigos.append({**base, "status": st, "atividade": ativ, "tela": tem_tela, "sala": self.sala(r["id"]),
                           "visto_ha_seg": int(agora_t - visto) if visto else None})
        ordem = {"online": 0, "ocupado": 1, "ausente": 2, "offline": 3}
        amigos.sort(key=lambda a: (ordem.get(a["status"], 9), a["nome"].lower()))
        return {"amigos": amigos, "recebidos": recebidos, "enviados": enviados}

    def adicionar_amigo(self, u, body):
        nome = str(body.get("usuario") or "").strip().lstrip("@")
        if not RE_USUARIO.fullmatch(nome):
            raise ApiErro(400, "Digite o nome de usuário da pessoa (3 a 20 letras, números, _ ou .).")
        x = self._usuario_por_nome(nome)
        if not x:
            raise ApiErro(404, f"Não achei ninguém chamado \"{nome}\" no ranking.")
        if x["id"] == u["id"]:
            raise ApiErro(400, "Esse é você. :)")
        r = self._amizade(u["id"], x["id"])
        if r and r["estado"] == "aceita":
            return {"ok": True, "estado": "aceita", "msg": f"Você e {x['usuario']} já são amigos."}
        if r and r["de_id"] == x["id"]:          # ele ja tinha pedido: aceita
            self._q("UPDATE amizades SET estado='aceita' WHERE de_id=? AND para_id=?", (x["id"], u["id"]))
            return {"ok": True, "estado": "aceita", "msg": f"Agora você e {x['usuario']} são amigos!"}
        if r:
            return {"ok": True, "estado": "pendente", "msg": "Pedido já enviado. Espere a pessoa aceitar."}
        n = self._q("SELECT COUNT(*) n FROM amizades WHERE de_id=? OR para_id=?", (u["id"], u["id"]), um=True)["n"]
        if n >= MAX_AMIGOS:
            raise ApiErro(400, f"Limite de {MAX_AMIGOS} amigos e pedidos.")
        self._q("INSERT INTO amizades(de_id, para_id, estado, criado) VALUES(?,?, 'pendente', ?)",
                (u["id"], x["id"], agora()))
        return {"ok": True, "estado": "pendente", "msg": f"Pedido enviado para {x['usuario']}."}

    def aceitar_amigo(self, u, nome):
        x = self._usuario_por_nome(nome)
        r = self._q("SELECT * FROM amizades WHERE de_id=? AND para_id=?", (x["id"], u["id"]), um=True) if x else None
        if not r:
            raise ApiErro(404, "Não há pedido de amizade dessa pessoa.")
        self._q("UPDATE amizades SET estado='aceita' WHERE de_id=? AND para_id=?", (x["id"], u["id"]))
        return {"ok": True, "estado": "aceita"}

    def remover_amigo(self, u, nome):
        x = self._usuario_por_nome(nome)
        if x:
            self._q("DELETE FROM amizades WHERE (de_id=? AND para_id=?) OR (de_id=? AND para_id=?)",
                    (u["id"], x["id"], x["id"], u["id"]))
        return {"ok": True}

    # ---- tela ao vivo pelo Crystal (crystal.lat): o video vai direto do PC de quem mostra para quem assiste
    def sala(self, uid):
        """Link da sala privada da pessoa no Crystal. Criado uma vez; so ela e os amigos recebem."""
        if uid in self.salas:
            return self.salas[uid]
        r = self._q("SELECT sala FROM salas WHERE usuario_id=?", (uid,), um=True)
        if not r:
            self._q("INSERT OR IGNORE INTO salas(usuario_id, sala) VALUES(?,?)",
                    (uid, "priv-radeon-" + secrets.token_hex(6)))
            r = self._q("SELECT sala FROM salas WHERE usuario_id=?", (uid,), um=True)
        self.salas[uid] = CRYSTAL + r["sala"]
        return self.salas[uid]

    # ---- estatisticas e ranking
    def salvar_stats(self, u, body):
        meses = body.get("meses")
        if not isinstance(meses, dict) or len(meses) > 600:
            raise ApiErro(400, "Mande {\"meses\": {\"2026-12\": {\"foco_seg\": ..., \"entregas\": ..., "
                               "\"faturamento\": {\"BRL\": ..., \"USD\": ..., \"ROBUX\": ...}}}}")
        limpo = {}
        for mes, v in meses.items():
            if not RE_MES.fullmatch(str(mes)) or not isinstance(v, dict):
                raise ApiErro(400, f"Mês inválido: {mes!r} (use AAAA-MM).")
            a, m = map(int, mes.split("-"))
            max_seg = calendar.monthrange(a, m)[1] * 86400
            fat = v.get("faturamento") or {}
            if not isinstance(fat, dict):
                raise ApiErro(400, "faturamento deve ser um objeto {BRL, USD, ROBUX}.")
            try:
                limpo[mes] = (int(min(max_seg, max(0, float(v.get("foco_seg") or 0)))),
                              int(min(10000, max(0, float(v.get("entregas") or 0)))),
                              *(round(min(1e9, max(0.0, float(fat.get(k) or 0))), 2) for k in MOEDAS))
            except (TypeError, ValueError):
                raise ApiErro(400, f"Números inválidos em {mes}.")
        # foco por dia (opcional): alimenta o mapa de quadradinhos do perfil (ultimo ano)
        dias_in = body.get("dias") or {}
        if not isinstance(dias_in, dict) or len(dias_in) > 400:
            raise ApiErro(400, "dias = {\"AAAA-MM-DD\": segundos_de_foco} (no máximo 400 dias).")
        hoje = dt.date.today()
        dias = {}
        for k, v in dias_in.items():
            try:
                d = dt.date.fromisoformat(str(k))
                seg = int(min(86400, max(0, float(v or 0))))
            except (TypeError, ValueError):
                raise ApiErro(400, f"Dia inválido: {k!r} (use AAAA-MM-DD).")
            if (hoje - d).days <= 400 and d <= hoje + dt.timedelta(days=1):
                dias[d.isoformat()] = seg
        comp = body.get("competitivo")
        if comp is not None:
            if not isinstance(comp, dict):
                raise ApiErro(400, "competitivo = {\"rr\": ..., \"partidas\": ...}")
            try:
                comp = (int(min(1_000_000, max(0, float(comp.get("rr") or 0)))),
                        int(min(1_000_000, max(0, float(comp.get("partidas") or 0)))))
            except (TypeError, ValueError):
                raise ApiErro(400, "RR inválido.")
        antes = self.posicoes(u["id"], mes_atual())
        with self.lock:
            if comp is not None:
                self.db.execute("INSERT INTO competitivo(usuario_id, rr, partidas, em) VALUES(?,?,?,?) ON CONFLICT(usuario_id) "
                                "DO UPDATE SET rr=excluded.rr, partidas=excluded.partidas, em=excluded.em",
                                (u["id"], *comp, agora()))
            if body.get("substituir"):
                self.db.execute("DELETE FROM stats WHERE usuario_id=?", (u["id"],))
                if dias:
                    self.db.execute("DELETE FROM dias WHERE usuario_id=?", (u["id"],))
            for dia, seg in dias.items():
                self.db.execute("INSERT INTO dias(usuario_id, dia, foco_seg) VALUES(?,?,?) ON CONFLICT(usuario_id, dia) "
                                "DO UPDATE SET foco_seg=excluded.foco_seg", (u["id"], dia, seg))
            for mes, (foco, ent, brl, usd, rbx) in limpo.items():
                self.db.execute(
                    "INSERT INTO stats(usuario_id, mes, foco_seg, entregas, fat_brl, fat_usd, fat_robux, atualizado) "
                    "VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(usuario_id, mes) DO UPDATE SET foco_seg=excluded.foco_seg, "
                    "entregas=excluded.entregas, fat_brl=excluded.fat_brl, fat_usd=excluded.fat_usd, "
                    "fat_robux=excluded.fat_robux, atualizado=excluded.atualizado",
                    (u["id"], mes, foco, ent, brl, usd, rbx, agora()))
            self.db.commit()
        depois = self.posicoes(u["id"], mes_atual())
        subiu = {k: (antes.get(k), p) for k, p in depois.items() if p and (antes.get(k) is None or p < antes[k])}
        if subiu:
            self._avisar_subida(u, subiu)
        return {"ok": True, "meses": len(limpo), "posicoes": depois,
                "subiu": {k: {"antes": a, "agora": p} for k, (a, p) in subiu.items()}}

    def _avisar_subida(self, u, subiu):
        if not (u["discord_webhook"] and u["avisar_discord"]):
            return
        rot = {"foco": "⏱ Tempo de foco", "entregas": "✔ Comissões entregues", "faturamento": "💰 Faturamento",
               "blender": "🧊 Horas de Blender", "competitivo": "🏆 Rank competitivo"}
        campos = [{"name": rot.get(k, k), "value": f"**#{p}**" + (f"  (era #{a})" if a else ""), "inline": True}
                  for k, (a, p) in subiu.items()]
        self._discord_async(u["discord_webhook"], {
            "username": "RADEON · Ranking",
            "embeds": [{"title": f"🏆 {u['nome'] or u['usuario']} subiu no ranking de {nome_mes(mes_atual())}!",
                        "color": int(u["cor"][1:], 16) if RE_COR.fullmatch(u["cor"] or "") else 0xE0182D,
                        "fields": campos,
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"}]})

    def _discord_async(self, url, payload):
        def run():
            for _ in range(3):
                try:
                    self.discord(url, payload)
                    return
                except urllib.error.HTTPError as e:
                    if e.code != 429:
                        return
                    time.sleep(2)
                except Exception:
                    time.sleep(2)
        if self.discord_async:
            threading.Thread(target=run, daemon=True).start()
        else:
            run()

    def testar_discord(self, u):
        if not u["discord_webhook"]:
            raise ApiErro(400, "Salve o link do webhook do Discord primeiro.")
        try:
            self.discord(u["discord_webhook"], {"username": "RADEON · Ranking", "embeds": [{
                "title": "✅ Webhook conectado ao ranking", "color": 0x22DD55,
                "description": f"Avisos de **{u['nome'] or u['usuario']}** vão chegar aqui."}]})
        except urllib.error.HTTPError as e:
            raise ApiErro(502, f"O Discord recusou (erro {e.code}). Confira o link do webhook.")
        except Exception:
            raise ApiErro(502, "Não consegui falar com o Discord.")
        return {"ok": True}

    def _linhas(self, periodo):
        where, args = ("", ()) if periodo == "total" else ("WHERE s.mes=?", (periodo,))
        return self._q(
            "SELECT u.id, u.usuario, u.nome, u.cor, u.foto IS NOT NULL tem_foto, u.foto_ver, u.roblox_id, "
            "u.roblox_usuario, u.roblox_nome, "
            "SUM(s.foco_seg) foco, SUM(s.entregas) entregas, SUM(s.fat_brl) brl, SUM(s.fat_usd) usd, "
            f"SUM(s.fat_robux) robux FROM usuarios u JOIN stats s ON s.usuario_id=u.id {where} GROUP BY u.id", args)

    def total_em(self, brl, usd, rbx, moeda):
        reais = brl * self.taxas["BRL"] + usd * self.taxas["USD"] + rbx * self.taxas["ROBUX"]
        return reais / self.taxas[moeda]

    def ranking(self, periodo=None, por="foco", moeda="BRL", limite=50, eu=None):
        periodo = periodo or mes_atual()
        if periodo != "total" and not RE_MES.fullmatch(periodo):
            raise ApiErro(400, "periodo = AAAA-MM ou total")
        if por not in RANKINGS:
            raise ApiErro(400, "por = foco, entregas, faturamento ou blender")
        if por == "blender":
            return self.ranking_blender(limite, eu)
        if por == "competitivo":
            return self.ranking_competitivo(limite, eu)
        moeda = (moeda or "BRL").upper()
        if moeda not in MOEDAS:
            raise ApiErro(400, "moeda = BRL, USD ou ROBUX")
        itens = []
        for r in self._linhas(periodo):
            fat = {"BRL": round(r["brl"] or 0, 2), "USD": round(r["usd"] or 0, 2), "ROBUX": round(r["robux"] or 0)}
            total = self.total_em(fat["BRL"], fat["USD"], fat["ROBUX"], moeda)
            valor = {"foco": r["foco"] or 0, "entregas": r["entregas"] or 0, "faturamento": round(total, 2)}[por]
            if valor <= 0:
                continue
            itens.append({"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"],
                          "avatar": self.avatar_url(r), "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO,
                          "roblox": r["roblox_usuario"], "foco_seg": r["foco"] or 0, "entregas": r["entregas"] or 0,
                          "faturamento": fat, "faturamento_total": round(total, 2), "valor": valor, "_id": r["id"]})
        itens.sort(key=lambda x: (-x["valor"], x["nome"].lower()))
        pos, ult = 0, None
        for i, it in enumerate(itens):
            if it["valor"] != ult:
                pos, ult = i + 1, it["valor"]
            it["pos"] = pos
        meu = None
        for it in itens:
            if eu is not None and it["_id"] == eu:
                meu = dict(it)
            it.pop("_id")
        if meu:
            meu.pop("_id")
        limite = max(1, min(200, int(limite or 50)))
        return {"periodo": periodo, "por": por, "moeda": moeda, "taxas_brl": self.taxas,
                "participantes": len(itens), "itens": itens[:limite], "eu": meu}

    def ranking_competitivo(self, limite=50, eu=None):
        """Rank competitivo (RR que o app calcula do historico: foco, entregas, prazos). Nao muda por mes."""
        rows = self._q(
            "SELECT u.id, u.usuario, u.nome, u.cor, u.foto IS NOT NULL tem_foto, u.foto_ver, u.roblox_id, "
            "u.roblox_usuario, c.rr, c.partidas FROM usuarios u JOIN competitivo c ON c.usuario_id=u.id WHERE c.partidas>0")
        itens = [{"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"], "avatar": self.avatar_url(r),
                  "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO,
                  "roblox": r["roblox_usuario"], "rr": r["rr"], "partidas": r["partidas"], "valor": r["rr"], "_id": r["id"]}
                 for r in rows]
        return self._ordenar(itens, "competitivo", limite, eu)

    def ranking_blender(self, limite=50, eu=None):
        """Ranking das horas de Blender na Steam (o total da conta; vale para qualquer periodo)."""
        rows = self._q(
            "SELECT u.id, u.usuario, u.nome, u.cor, u.foto IS NOT NULL tem_foto, u.foto_ver, u.roblox_id, "
            "u.roblox_usuario, st.blender_min FROM usuarios u JOIN steam st ON st.usuario_id=u.id WHERE st.blender_min>0")
        itens = [{"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"], "avatar": self.avatar_url(r),
                  "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO,
                  "roblox": r["roblox_usuario"], "blender_min": r["blender_min"], "valor": r["blender_min"], "_id": r["id"]}
                 for r in rows]
        return self._ordenar(itens, "blender", limite, eu)

    def _ordenar(self, itens, por, limite, eu):
        itens.sort(key=lambda x: (-x["valor"], x["nome"].lower()))
        pos, ult = 0, None
        for i, it in enumerate(itens):
            if it["valor"] != ult:
                pos, ult = i + 1, it["valor"]
            it["pos"] = pos
        meu = None
        for it in itens:
            if eu is not None and it["_id"] == eu:
                meu = dict(it)
            it.pop("_id")
        if meu:
            meu.pop("_id")
        limite = max(1, min(200, int(limite or 50)))
        return {"periodo": "total", "por": por, "moeda": "BRL", "taxas_brl": self.taxas,
                "participantes": len(itens), "itens": itens[:limite], "eu": meu}

    def posicoes(self, uid, periodo):
        out = {}
        for por in RANKINGS:
            r = self.ranking(periodo, por, "BRL", 200, eu=uid)
            out[por] = r["eu"]["pos"] if r["eu"] else None
        return out

    # ---------------- admin: forcar todo mundo a reiniciar o app agora (ex.: depois de uma atualizacao)
    def _eh_admin(self, u, ip):
        if not u or str(u["usuario"]).strip().lower() != ADMIN_USUARIO:
            return False
        return not ADMIN_IPS or ip in ADMIN_IPS

    def forcar_reinicio(self, u, ip):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        agora_iso = agora()
        self._q("INSERT OR REPLACE INTO admin_cmd(chave, valor, em) VALUES('reiniciar_apos', ?, ?)", (agora_iso, agora_iso))
        return {"ok": True, "em": agora_iso}

    def comando_app(self):
        r = self._q("SELECT valor FROM admin_cmd WHERE chave='reiniciar_apos'", um=True)
        return {"reiniciar_apos": r["valor"] if r else None}

    def admin_trocar_senha(self, u, ip, body):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        usuario = str(body.get("usuario") or "").strip().lstrip("@")
        alvo = self._usuario_por_nome(usuario) if usuario else None
        if not alvo:
            raise ApiErro(404, "Esse usuário não existe.")
        nova = str(body.get("senha") or "")
        if len(nova) < 6 or len(nova) > 200:
            raise ApiErro(400, "A senha nova precisa ter pelo menos 6 caracteres.")
        sal = secrets.token_bytes(16)
        self._q("UPDATE usuarios SET senha_hash=?, sal=? WHERE id=?", (hash_senha(nova, sal), sal, alvo["id"]))
        self._q("DELETE FROM tokens WHERE usuario_id=? AND tipo='sessao'", (alvo["id"],))
        self.esquecer_sessoes(alvo["id"])
        print(f"[admin] {u['usuario']} trocou a senha de @{alvo['usuario']} em {agora()}")
        return {"ok": True, "usuario": alvo["usuario"]}

    def perfil_publico(self, usuario, periodo=None):
        u = self._usuario_por_nome(usuario)
        if not u:
            raise ApiErro(404, "Usuário não encontrado.")
        d = self.publico(u)
        d["status"] = self.status_publico(u["id"])
        d["capa"] = self.capa_url(u)
        d["blender_steam"] = self.blender_steam(u["id"])
        d["competitivo"] = self.competitivo_de(u["id"])
        periodo = periodo or mes_atual()
        d["posicoes"] = {"periodo": periodo, **self.posicoes(u["id"], periodo)}
        tot = self._q("SELECT SUM(foco_seg) foco, SUM(entregas) entregas, SUM(fat_brl) brl, SUM(fat_usd) usd, "
                      "SUM(fat_robux) robux FROM stats WHERE usuario_id=?", (u["id"],), um=True)
        mes = self._q("SELECT * FROM stats WHERE usuario_id=? AND mes=?", (u["id"], periodo), um=True)

        def pack(r, a, b, c, e, f):
            return {"foco_seg": (r[a] or 0) if r else 0, "entregas": (r[b] or 0) if r else 0,
                    "faturamento": {"BRL": (r[c] or 0) if r else 0, "USD": (r[e] or 0) if r else 0,
                                    "ROBUX": (r[f] or 0) if r else 0}}
        d["mes"] = pack(mes, "foco_seg", "entregas", "fat_brl", "fat_usd", "fat_robux")
        d["total"] = pack(tot, "foco", "entregas", "brl", "usd", "robux")
        desde = (dt.date.today() - dt.timedelta(days=371)).isoformat()
        d["dias"] = {r["dia"]: r["foco_seg"] for r in self._q(
            "SELECT dia, foco_seg FROM dias WHERE usuario_id=? AND dia>=? AND foco_seg>0 ORDER BY dia", (u["id"], desde))}
        return d


# ------------------------------------------------------------------ HTTP
ROTAS = []


def rota(metodo, padrao, auth=None, muda_conta=True):
    """auth: None = publico, 'opcional', 'conta' (sessao ou token de API), 'sessao' (so login, nao token de API).
    muda_conta=False: a rota nao mexe no perfil nem nos tokens (o login guardado na memoria continua valendo)."""
    def deco(fn):
        fn.so_leitura = not muda_conta
        ROTAS.append((metodo, re.compile("^" + padrao + "$"), fn, auth))
        return fn
    return deco


@rota("GET", "/api/v1")
def r_indice(s, h, m, u):
    return {"servico": "RADEON · Ranking", "versao": VERSAO, "docs": "veja API.md",
            "moedas": list(MOEDAS), "metricas": list(RANKINGS), "mes_atual": mes_atual(), "voz": s.fala.ligada,
            "voz_fixa": bool(s.fala.voz_fixa)}


@rota("GET", "/api/v1/status")
def r_status(s, h, m, u):
    """Estado do servidor para a pagina de download (online, versao do app publicada, voz)."""
    return {"online": True, "servidor": VERSAO, "app": pacote.versao(), "voz": s.fala.ligada,
            "no_ar_desde": NO_AR_DESDE, "agora": agora()}


@rota("GET", "/api/v1/galera")
def r_galera(s, h, m, u):
    try:
        limite = int(h.query().get("limite", 60))
    except ValueError:
        limite = 60
    return s.galera(limite)


@rota("GET", "/api/v1/moedas")
def r_moedas(s, h, m, u):
    return {"taxas_brl": s.taxas, "obs": "quanto 1 unidade vale em reais; usado para somar faturamentos"}


@rota("POST", "/api/v1/contas")
def r_registrar(s, h, m, u):
    return 201, s.registrar(h.json(), h.ip())


@rota("POST", "/api/v1/sessoes")
def r_entrar(s, h, m, u):
    return s.entrar(h.json(), h.ip())


@rota("POST", "/api/v1/sessoes/codigo")
def r_entrar_codigo(s, h, m, u):
    return s.entrar_com_codigo(h.json(), h.ip())


@rota("POST", "/api/v1/senha/esqueci")
def r_esqueci(s, h, m, u):
    return s.esqueci_senha(h.json(), h.ip())


@rota("POST", "/api/v1/senha/redefinir")
def r_redefinir(s, h, m, u):
    return s.redefinir_senha(h.json(), h.ip())


@rota("PUT", "/api/v1/eu/email", auth="sessao")
def r_email(s, h, m, u):
    return s.definir_email(u, h.json())


@rota("POST", "/api/v1/eu/email/reenviar", auth="sessao", muda_conta=False)
def r_email_reenviar(s, h, m, u):
    return s.reenviar_verificacao(u)


@rota("POST", "/api/v1/eu/email/verificar", auth="sessao")
def r_email_verificar(s, h, m, u):
    return s.verificar_email(u, h.json(), h.ip())


@rota("PATCH", "/api/v1/eu/seguranca", auth="sessao")
def r_seguranca(s, h, m, u):
    return s.seguranca(u, h.json())


@rota("DELETE", "/api/v1/sessoes", auth="conta")
def r_sair(s, h, m, u):
    return s.sair(h.token())


@rota("GET", "/api/v1/eu", auth="conta")
def r_eu(s, h, m, u):
    d = s.privado(u)
    d["posicoes"] = {"periodo": mes_atual(), **s.posicoes(u["id"], mes_atual())}
    return d


REPO_GITHUB = "devRyuu7/radeon"
# admin: so essa conta (e, se RADEON_ADMIN_IPS estiver definido, so a partir desses IPs) pode forcar o reinicio de todos
ADMIN_USUARIO = (os.environ.get("RADEON_ADMIN_USUARIO") or "yRyuu3D").strip().lower()
ADMIN_IPS = {x.strip() for x in (os.environ.get("RADEON_ADMIN_IPS") or "").split(",") if x.strip()}
NO_AR_DESDE = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@rota("GET", "/baixar")
def r_baixar(s, h, m, u):
    """Link fixo do instalador: o ultimo Release do GitHub (o Action "Instalador" publica a cada tag v*).
    RADEON_DOWNLOAD_URL troca o destino, se um dia o arquivo morar em outro lugar."""
    destino = (os.environ.get("RADEON_DOWNLOAD_URL") or "").strip()
    if not destino.startswith("https://"):
        destino = f"https://github.com/{REPO_GITHUB}/releases/latest/download/RADEON-Instalador.exe"
    return ("redirect", destino)


@rota("GET", "/api/v1/app/versao")
def r_app_versao(s, h, m, u):
    return {"sha": pacote.versao()}


@rota("GET", "/api/v1/app/comando")
def r_app_comando(s, h, m, u):
    return s.comando_app()


@rota("POST", "/api/v1/admin/reiniciar", auth="conta")
def r_admin_reiniciar(s, h, m, u):
    return s.forcar_reinicio(u, h.ip())


@rota("POST", "/api/v1/admin/trocar_senha", auth="sessao")
def r_admin_trocar_senha(s, h, m, u):
    return s.admin_trocar_senha(u, h.ip(), h.json())


@rota("GET", "/api/v1/app/pacote")
def r_app_pacote(s, h, m, u):
    """Codigo da versao publicada para o atualizador do app. Publico: todo mundo que usa o RADEON atualiza,
    com ou sem conta (o instalador ja entrega o mesmo codigo; nenhum segredo vai no pacote)."""
    return ("raw", pacote.montar_zip(), "application/zip")


@rota("POST", "/api/v1/eu/voz", auth="sessao", muda_conta=False)
def r_voz(s, h, m, u):
    b = h.json() or {}
    try:
        return ("raw", s.fala.gerar(u["id"], b.get("texto"), b.get("voz")), "audio/wav")
    except fala.ErroFala as e:
        raise ApiErro(e.status, e.msg)


@rota("PATCH", "/api/v1/eu", auth="sessao")
def r_perfil(s, h, m, u):
    return s.atualizar_perfil(u, h.json())


@rota("DELETE", "/api/v1/eu", auth="sessao")
def r_excluir(s, h, m, u):
    return s.excluir_conta(u, h.json())


@rota("PUT", "/api/v1/eu/foto", auth="sessao")
def r_foto(s, h, m, u):
    return s.salvar_foto(u, h.corpo)


@rota("DELETE", "/api/v1/eu/foto", auth="sessao")
def r_foto_del(s, h, m, u):
    return s.remover_foto(u)


@rota("POST", "/api/v1/eu/senha", auth="sessao")
def r_senha(s, h, m, u):
    return s.trocar_senha(u, h.json())


@rota("POST", "/api/v1/eu/discord/teste", auth="sessao")
def r_discord(s, h, m, u):
    return s.testar_discord(u)


@rota("PUT", "/api/v1/eu/stats", auth="conta", muda_conta=False)
def r_stats(s, h, m, u):
    return s.salvar_stats(u, h.json())


@rota("POST", "/api/v1/eu/comissoes", auth="conta")
def r_entrada_nova(s, h, m, u):
    return 201, s.nova_entrada(u, h.json(), h.headers.get("User-Agent", ""))


@rota("GET", "/api/v1/eu/comissoes/entrada", auth="conta")
def r_entrada(s, h, m, u):
    return s.listar_entrada(u)


@rota("POST", "/api/v1/eu/comissoes/entrada/confirmar", auth="conta")
def r_entrada_ok(s, h, m, u):
    return s.confirmar_entrada(u, h.json())


@rota("GET", "/api/v1/eu/tokens", auth="sessao")
def r_tokens(s, h, m, u):
    return s.listar_tokens(u)


@rota("POST", "/api/v1/eu/tokens", auth="sessao")
def r_token_novo(s, h, m, u):
    return 201, s.criar_token(u, h.json())


@rota("DELETE", r"/api/v1/eu/tokens/(\d+)", auth="sessao")
def r_token_del(s, h, m, u):
    return s.apagar_token(u, int(m.group(1)))


@rota("PUT", "/api/v1/eu/presenca", auth="sessao", muda_conta=False)
def r_presenca(s, h, m, u):
    return s.presenca(u, h.json())


@rota("DELETE", "/api/v1/eu/presenca", auth="sessao", muda_conta=False)
def r_presenca_off(s, h, m, u):
    return s.ficar_offline(u)


@rota("GET", "/api/v1/eu/amigos", auth="sessao")
def r_amigos(s, h, m, u):
    return s.amigos(u)


@rota("POST", "/api/v1/eu/amigos", auth="sessao")
def r_amigo_add(s, h, m, u):
    return s.adicionar_amigo(u, h.json())


@rota("POST", r"/api/v1/eu/amigos/([A-Za-z0-9_.]{3,20})/aceitar", auth="sessao")
def r_amigo_ok(s, h, m, u):
    return s.aceitar_amigo(u, m.group(1))


@rota("DELETE", r"/api/v1/eu/amigos/([A-Za-z0-9_.]{3,20})", auth="sessao")
def r_amigo_del(s, h, m, u):
    return s.remover_amigo(u, m.group(1))


@rota("GET", "/api/v1/ranking", auth="opcional")
def r_ranking(s, h, m, u):
    q = h.query()
    return s.ranking(q.get("periodo"), q.get("por", "foco"), q.get("moeda", "BRL"), q.get("limite", 50),
                     eu=u["id"] if u else None)


@rota("GET", r"/api/v1/usuarios/([A-Za-z0-9_.]{3,20})")
def r_usuario(s, h, m, u):
    return s.perfil_publico(m.group(1), h.query().get("periodo"))


@rota("GET", r"/api/v1/usuarios/([A-Za-z0-9_.]{3,20})/capa")
def r_capa(s, h, m, u):
    dados, mime = s.capa(m.group(1))
    return ("raw", dados, mime)


@rota("PUT", "/api/v1/eu/capa", auth="sessao")
def r_capa_put(s, h, m, u):
    return s.salvar_capa(u, h.corpo)


@rota("DELETE", "/api/v1/eu/capa", auth="sessao")
def r_capa_del(s, h, m, u):
    return s.remover_capa(u)


@rota("GET", r"/api/v1/usuarios/([A-Za-z0-9_.]{3,20})/avatar")
def r_avatar(s, h, m, u):
    dados, mime = s.avatar(m.group(1))
    return ("raw", dados, mime)


PASTA_SITE = os.path.join(os.path.dirname(PASTA), "site")     # site de download (a mesma pasta sobe em qualquer hospedagem)
TIPOS_SITE = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
              ".ico": "image/x-icon", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml"}


@rota("GET", "/")
def r_site(s, h, m, u):
    with open(os.path.join(PASTA_SITE, "index.html"), "rb") as f:
        return ("raw", f.read(), TIPOS_SITE[".html"])


@rota("GET", r"/([a-z0-9_-]+\.(?:js|css|ico|png|jpg|webp|svg))")
def r_site_arquivo(s, h, m, u):
    nome = m.group(1)
    caminho = os.path.join(PASTA_SITE, nome)
    if not os.path.isfile(caminho):
        raise ApiErro(404, "Não encontrado.")
    with open(caminho, "rb") as f:
        return ("raw", f.read(), TIPOS_SITE[os.path.splitext(nome)[1]])


@rota("GET", "/ranking")
def r_pagina(s, h, m, u):
    with open(os.path.join(PASTA, "pagina.html"), "rb") as f:
        return ("raw", f.read(), "text/html; charset=utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "RADEON-Ranking/" + VERSAO
    servico = None      # definido em criar_servidor
    corpo = b""

    def log_message(self, fmt, *args):
        if not getattr(self.server, "silencioso", False):
            sys.stderr.write(f"{self.log_date_time_string()} {self.address_string()} {fmt % args}\n")

    def ip(self):
        # atras do proxy do Render (ou outro com CONFIAR_PROXY=1) o IP real vem no X-Forwarded-For
        if os.environ.get("RENDER") or os.environ.get("CONFIAR_PROXY"):
            xf = self.headers.get("X-Forwarded-For", "").split(",")[0].strip()
            if xf:
                return xf
        return self.client_address[0]

    def token(self):
        a = self.headers.get("Authorization", "")
        return a[7:].strip() if a.lower().startswith("bearer ") else ""

    def query(self):
        return {k: v[-1] for k, v in urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).items()}

    def json(self):
        if not self.corpo:
            return {}
        try:
            d = json.loads(self.corpo.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise ApiErro(400, "JSON inválido.")
        if not isinstance(d, dict):
            raise ApiErro(400, "Mande um objeto JSON.")
        return d

    def _enviar(self, status, dados, mime="application/json; charset=utf-8"):
        if not isinstance(dados, (bytes, bytearray)):
            dados = json.dumps(dados, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(dados)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("X-Content-Type-Options", "nosniff")
        if mime.startswith("image/"):
            self.send_header("Cache-Control", "public, max-age=3600")
        else:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(dados)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.end_headers()

    def _tratar(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_BODY:
                raise ApiErro(413, "Requisição grande demais.")
            self.corpo = self.rfile.read(n) if n > 0 else b""
            caminho = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
            achou_caminho = False
            for metodo, padrao, fn, auth in ROTAS:
                m = padrao.match(caminho)
                if not m:
                    continue
                achou_caminho = True
                if metodo != self.command and not (metodo == "GET" and self.command == "HEAD"):
                    continue
                u = None
                if auth:
                    u, tipo = self.servico.autenticar(self.token())
                    if auth in ("conta", "sessao") and not u:
                        raise ApiErro(401, "Entre na sua conta (token ausente ou expirado).")
                    if auth == "sessao" and tipo != "sessao":
                        raise ApiErro(403, "Tokens de API não podem fazer isso; use o app.")
                try:
                    res = fn(self.servico, self, m, u)
                finally:
                    if u is not None and self.command not in ("GET", "HEAD") and not getattr(fn, "so_leitura", False):
                        self.servico.esquecer_sessoes(u["id"])
                if isinstance(res, tuple) and res and res[0] == "raw":
                    return self._enviar(200, res[1], res[2])
                if isinstance(res, tuple) and res and res[0] == "redirect":
                    self.send_response(302)
                    self.send_header("Location", res[1])
                    self.send_header("Content-Length", "0")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    return None
                status, dados = res if isinstance(res, tuple) else (200, res)
                return self._enviar(status, dados)
            raise ApiErro(405 if achou_caminho else 404, "Método não permitido." if achou_caminho else "Não existe.")
        except ApiErro as e:
            self._enviar(e.status, {"erro": e.msg})
        except Exception as e:      # nunca derruba o servidor
            sys.stderr.write(f"ERRO {self.command} {self.path}: {e!r}\n")
            self._enviar(500, {"erro": "Erro interno do servidor."})

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = _tratar


def carregar_config(pasta_dados):
    path = os.path.join(pasta_dados, "config_servidor.json")
    cfg = {"host": "127.0.0.1", "porta": 8765, "taxas_brl": dict(TAXAS_PADRAO)}
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                cfg.update(json.load(f))
        except (OSError, ValueError):
            pass
    else:
        os.makedirs(pasta_dados, exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2, ensure_ascii=False)
    return cfg


def criar_servidor(host, porta, servico, silencioso=False):
    handler = type("H", (Handler,), {"servico": servico})
    srv = ThreadingHTTPServer((host, porta), handler)
    srv.daemon_threads = True
    srv.silencioso = silencioso
    return srv


def main():
    ap = argparse.ArgumentParser(description="Servidor do RADEON (contas e ranking)")
    ap.add_argument("--host")
    ap.add_argument("--porta", type=int)
    ap.add_argument("--dados", default=os.environ.get("C3D_RANK_DADOS") or os.path.join(PASTA, "dados"))
    a = ap.parse_args()
    cfg = carregar_config(a.dados)
    host = a.host or os.environ.get("HOST") or cfg["host"]
    porta = a.porta or int(os.environ.get("PORT") or cfg["porta"])   # PORT: Render/Railway definem sozinhos
    servico = Servico(os.path.join(a.dados, "ranking.db"), cfg.get("taxas_brl"))
    servico.fala = fala.de_config(cfg)
    servico.correio = correio.de_config(cfg)
    servico.supabase_url = cfg.get("supabase_url") or ""
    import reserva
    res = reserva.de_config(cfg)
    if res:      # copia de seguranca no Supabase Storage (e restaura sozinho se o banco vier vazio)
        reserva.Guardiao(servico, res, float(os.environ.get("RESERVA_HORAS") or cfg.get("reserva_horas") or 6),
                         log=lambda m: print(m, flush=True)).iniciar()
    srv = criar_servidor(host, porta, servico)
    print(f"Servidor do RADEON rodando em http://{'127.0.0.1' if host in ('0.0.0.0', '') else host}:{porta}",
          flush=True)
    print(f"Banco: {banco.descrever()}" + ("" if banco.turso_configurado() else f" em {a.dados}")
          + ("  ·  reserva no Supabase" if res else "") + ("  ·  voz Fish ligada" if servico.fala.ligada else "")
          + ("  ·  e-mail ligado" if servico.correio.ligado else "")
          + "  ·  Ctrl+C para parar", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
