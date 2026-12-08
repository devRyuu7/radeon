"""Cliente do servidor de RANKING (contas, perfil, envio das estatisticas do mes).

A conta fica em conta.json ao lado dos dados: endereco do servidor, usuario e token de sessao.
O token nunca aparece na tela; para sair da conta use "Sair da conta" (o token e apagado no servidor).
"""

import collections
import http.client
import json
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import core

SERVIDOR_LOCAL = "http://127.0.0.1:8765"


def _servidor_padrao():
    """Servidor online oficial (campo "servidor" do atualizacao.json, que vem pelo GitHub); senao, o deste PC."""
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "atualizacao.json"), encoding="utf-8") as f:
            url = (json.load(f).get("servidor") or "").strip().rstrip("/")
        if servidor_valido(url):
            return url
    except (OSError, ValueError, AttributeError):
        pass
    return SERVIDOR_LOCAL


SERVIDOR_PADRAO = SERVIDOR_LOCAL      # trocado logo abaixo (precisa de servidor_valido)


class ErroApi(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def servidor_valido(url):
    p = urllib.parse.urlparse((url or "").strip())
    return p.scheme in ("http", "https") and bool(p.hostname)


def servidor_local(url):
    return (urllib.parse.urlparse(url or "").hostname or "") in ("127.0.0.1", "localhost", "::1")


SERVIDOR_PADRAO = _servidor_padrao()


def servidor_responde(url, timeout=1.5):
    try:
        with urllib.request.urlopen((url or "").rstrip("/") + "/api/v1", timeout=timeout) as r:
            return r.status == 200
    except (urllib.error.URLError, OSError, ValueError):
        return False


def garantir_servidor(url, pasta_servidor, espera=8.0):
    """Se o servidor e deste PC (127.0.0.1) e nao esta ligado, liga ele escondido (sem janela de cmd)."""
    if not servidor_local(url) or servidor_responde(url):
        return False
    pasta_servidor = os.path.abspath(pasta_servidor or ".")
    script = os.path.join(pasta_servidor, "rank_server.py")
    if not os.path.exists(script):
        return False
    porta = urllib.parse.urlparse(url).port or 8765
    exe = sys.executable
    w = os.path.join(os.path.dirname(exe), "pythonw.exe")
    if os.path.exists(w):
        exe = w
    pre = [exe, "--script"] if getattr(sys, "frozen", False) else [exe]     # RADEON.exe instalado
    flags = 0
    if os.name == "nt":
        flags = 0x08000000 | 0x00000008 | 0x00000200      # sem janela, separado do app, grupo proprio
    subprocess.Popen(pre + [script, "--porta", str(porta)], cwd=pasta_servidor, creationflags=flags,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    fim = time.time() + espera
    while time.time() < fim:
        time.sleep(0.25)
        if servidor_responde(url, 0.8):
            return True
    return False


# ------------------------------------------------------------------ conexoes reaproveitadas (keep-alive)
# Abrir uma conexao HTTPS nova custa ~300 ms (o servidor fica nos EUA). Guardando as conexoes abertas cada pedido
# cai de ~470 ms para ~170 ms. Cada thread pega uma conexao livre e devolve no fim.
_POOL = {}                  # (esquema, host, porta) -> [conexoes livres]
_POOL_LOCK = threading.Lock()
_POOL_MAX = 6


def _pegar_conexao(esquema, host, porta, timeout):
    chave = (esquema, host, porta)
    with _POOL_LOCK:
        livres = _POOL.get(chave) or []
        con = livres.pop() if livres else None
    if con is None:
        cls = http.client.HTTPSConnection if esquema == "https" else http.client.HTTPConnection
        con = cls(host, porta, timeout=timeout)
    else:
        con.timeout = timeout
        if con.sock is not None:
            con.sock.settimeout(timeout)
    return chave, con


def _devolver_conexao(chave, con):
    with _POOL_LOCK:
        livres = _POOL.setdefault(chave, [])
        if len(livres) < _POOL_MAX:
            livres.append(con)
            return
    con.close()


def _http(metodo, url, data, headers, timeout):
    """(status, corpo) com conexao reaproveitada. Tenta de novo uma vez se a conexao guardada tinha caido."""
    u = urllib.parse.urlsplit(url)
    esquema = u.scheme or "http"
    porta = u.port or (443 if esquema == "https" else 80)
    caminho = (u.path or "/") + ("?" + u.query if u.query else "")
    for tent in range(2):
        chave, con = _pegar_conexao(esquema, u.hostname, porta, timeout)
        reaproveitada = con.sock is not None
        try:
            con.request(metodo, caminho, body=data, headers=headers)
            r = con.getresponse()
            corpo = r.read()
            cab = {k.lower(): v for k, v in r.getheaders()}
        except (http.client.HTTPException, OSError):
            con.close()
            if reaproveitada and tent == 0:     # o servidor fechou a conexao parada: abre outra
                continue
            raise
        if r.will_close:
            con.close()
        else:
            _devolver_conexao(chave, con)
        return r.status, corpo, cab
    raise OSError("sem conexão")


# imagens (fotos, capas): o endereco ja tem a versao (?v=...), entao pode guardar sem medo de ficar velho
_IMAGENS = collections.OrderedDict()
_IMAGENS_BYTES = [0]
_IMAGENS_MAX = 40 * 1024 * 1024
_IMAGENS_LOCK = threading.Lock()


def _imagem_guardada(chave):
    with _IMAGENS_LOCK:
        if chave in _IMAGENS:
            _IMAGENS.move_to_end(chave)
            return _IMAGENS[chave]
    return None


def _guardar_imagem(chave, dados):
    with _IMAGENS_LOCK:
        if chave in _IMAGENS:
            return
        _IMAGENS[chave] = dados
        _IMAGENS_BYTES[0] += len(dados)
        while _IMAGENS and _IMAGENS_BYTES[0] > _IMAGENS_MAX:
            _, velho = _IMAGENS.popitem(last=False)
            _IMAGENS_BYTES[0] -= len(velho)


class Api:
    def __init__(self, base, token=""):
        self.base = (base or SERVIDOR_PADRAO).strip().rstrip("/")
        self.token = token or ""

    def _req(self, metodo, caminho, body=None, raw=None, ctype="application/json", timeout=12, binario=False,
             rapido=False):
        status, dados, _ = self._bruto(metodo, caminho, body, raw, ctype, timeout, rapido)
        if status == 204:
            return b"" if binario else {}
        try:
            return dados if binario else (json.loads(dados.decode("utf-8")) if dados else {})
        except (ValueError, UnicodeDecodeError):
            raise ErroApi(0, "O servidor mandou uma resposta estranha.")

    def _bruto(self, metodo, caminho, body=None, raw=None, ctype="application/json", timeout=12, rapido=False):
        """(status, corpo, cabecalhos). Erros (4xx/5xx, sem rede) viram ErroApi."""
        data = raw if raw is not None else (json.dumps(body).encode("utf-8") if body is not None else None)
        h = {"Accept": "application/json", "User-Agent": "RADEON-App/1.0"}
        if data is not None:
            h["Content-Type"] = ctype
        if self.token:
            h["Authorization"] = "Bearer " + self.token
        if not servidor_local(self.base) and not rapido:
            timeout = max(timeout, 40)       # servidor gratis na internet pode estar "acordando" (~1 min)
        try:
            status, dados, cab = _http(metodo, self.base + caminho, data, h, timeout)
        except (http.client.HTTPException, OSError, ValueError):
            raise ErroApi(0, f"Não consegui falar com o servidor do ranking ({self.base}). Ele está ligado?")
        if status >= 400:
            try:
                msg = json.loads(dados.decode("utf-8")).get("erro") or f"erro {status}"
            except (ValueError, UnicodeDecodeError, AttributeError):
                msg = f"O servidor respondeu erro {status}."
            raise ErroApi(status, msg)
        return status, dados, cab

    # ---- conta
    def registrar(self, usuario, senha, nome="", email=""):
        body = {"usuario": usuario, "senha": senha, "nome": nome or usuario}
        if email:
            body["email"] = email
        return self._req("POST", "/api/v1/contas", body)

    def entrar(self, usuario, senha):
        """{token, perfil} ou, com verificacao em 2 etapas, {dois_fatores, desafio, email} (codigo no e-mail)."""
        return self._req("POST", "/api/v1/sessoes", {"usuario": usuario, "senha": senha, "dispositivo": "app"})

    def entrar_codigo(self, desafio, codigo):
        return self._req("POST", "/api/v1/sessoes/codigo", {"desafio": desafio, "codigo": codigo})

    def esqueci_senha(self, login):
        return self._req("POST", "/api/v1/senha/esqueci", {"login": login})

    def redefinir_senha(self, login, codigo, nova):
        return self._req("POST", "/api/v1/senha/redefinir", {"login": login, "codigo": codigo, "nova": nova})

    # ---- e-mail e seguranca da conta
    def definir_email(self, email):
        return self._req("PUT", "/api/v1/eu/email", {"email": email}, timeout=30)

    def reenviar_email(self):
        return self._req("POST", "/api/v1/eu/email/reenviar", timeout=30)

    def verificar_email(self, codigo):
        return self._req("POST", "/api/v1/eu/email/verificar", {"codigo": codigo})

    def seguranca(self, dois_fatores, senha=""):
        return self._req("PATCH", "/api/v1/eu/seguranca", {"dois_fatores": bool(dois_fatores), "senha": senha})

    def sair(self):
        return self._req("DELETE", "/api/v1/sessoes")

    def eu(self):
        return self._req("GET", "/api/v1/eu")

    def atualizar(self, **campos):
        return self._req("PATCH", "/api/v1/eu", campos, timeout=25)      # Roblox pode demorar um pouco

    def enviar_foto(self, dados):
        tipo = "image/gif" if dados[:3] == b"GIF" else "image/png"
        return self._req("PUT", "/api/v1/eu/foto", raw=dados, ctype=tipo, timeout=30)

    def remover_foto(self):
        return self._req("DELETE", "/api/v1/eu/foto")

    def voz(self, texto, voz_id):
        """Fala do RADEON pelo servidor (Fish Audio com a chave do servidor). -> bytes WAV."""
        return self._req("POST", "/api/v1/eu/voz", {"texto": texto, "voz": voz_id}, binario=True, timeout=45)

    def enviar_capa(self, dados):
        """Capa do perfil (fundo do cartao do perfil): PNG ou GIF ate 2 MB."""
        tipo = "image/gif" if dados[:3] == b"GIF" else "image/png"
        return self._req("PUT", "/api/v1/eu/capa", raw=dados, ctype=tipo, timeout=45)

    def remover_capa(self):
        return self._req("DELETE", "/api/v1/eu/capa")

    def trocar_senha(self, atual, nova):
        return self._req("POST", "/api/v1/eu/senha", {"atual": atual, "nova": nova})

    def excluir_conta(self, senha):
        return self._req("DELETE", "/api/v1/eu", {"senha": senha})

    def testar_discord(self):
        return self._req("POST", "/api/v1/eu/discord/teste", timeout=20)

    def tokens(self):
        return self._req("GET", "/api/v1/eu/tokens")["tokens"]

    def criar_token(self, nome):
        return self._req("POST", "/api/v1/eu/tokens", {"nome": nome})

    def apagar_token(self, tid):
        return self._req("DELETE", f"/api/v1/eu/tokens/{int(tid)}")

    # ---- comissoes vindas de fora (n8n)
    def entrada(self):
        return self._req("GET", "/api/v1/eu/comissoes/entrada", timeout=8)["itens"]

    def confirmar_entrada(self, ids):
        return self._req("POST", "/api/v1/eu/comissoes/entrada/confirmar", {"ids": list(ids)}, timeout=8)

    # ---- ranking
    def enviar_stats(self, meses, dias=None):
        body = {"meses": meses, "substituir": True}
        if dias is not None:
            body["dias"] = dias
        return self._req("PUT", "/api/v1/eu/stats", body)

    def ranking(self, periodo=None, por="foco", moeda="BRL", limite=100):
        q = urllib.parse.urlencode({k: v for k, v in (("periodo", periodo), ("por", por), ("moeda", moeda),
                                                       ("limite", limite)) if v})
        return self._req("GET", "/api/v1/ranking?" + q)

    def perfil(self, usuario, periodo=None):
        q = "?periodo=" + periodo if periodo else ""
        return self._req("GET", f"/api/v1/usuarios/{urllib.parse.quote(usuario)}{q}")

    def moedas(self):
        return self._req("GET", "/api/v1/moedas")["taxas_brl"]

    # ---- presenca e amigos
    def presenca(self, status="online", atividade=None):
        """Sinal de vida (a cada ~30 s). Devolve a lista de amigos com status e atividade."""
        return self._req("PUT", "/api/v1/eu/presenca", {"status": status, "atividade": atividade or {}})

    def ficar_offline(self, timeout=3):
        return self._req("DELETE", "/api/v1/eu/presenca", timeout=timeout, rapido=True)

    def amigos(self):
        return self._req("GET", "/api/v1/eu/amigos")

    def adicionar_amigo(self, usuario):
        return self._req("POST", "/api/v1/eu/amigos", {"usuario": usuario})

    def aceitar_amigo(self, usuario):
        return self._req("POST", f"/api/v1/eu/amigos/{urllib.parse.quote(usuario)}/aceitar")

    def remover_amigo(self, usuario):
        return self._req("DELETE", f"/api/v1/eu/amigos/{urllib.parse.quote(usuario)}")

    def imagem(self, caminho):
        """Baixa a foto de perfil (caminho relativo vindo da API). None se nao tiver."""
        if not caminho or not caminho.startswith("/api/v1/usuarios/"):
            return None
        chave = self.base + caminho
        dados = _imagem_guardada(chave)
        if dados is not None:
            return dados
        try:
            dados = self._req("GET", caminho, binario=True, timeout=30)
        except ErroApi:
            return None
        if "?v=" in caminho and dados:
            _guardar_imagem(chave, dados)
        return dados


class Conta:
    """conta.json: servidor, usuario e token desta maquina."""

    def __init__(self, pasta):
        self.path = os.path.join(pasta, "conta.json")
        try:
            d = core.load_json(self.path, {})
        except (OSError, ValueError):
            d = {}
        self.servidor = d.get("servidor") or SERVIDOR_PADRAO
        self.servidor_escolhido = bool(d.get("servidor_escolhido"))
        # o RADEON ganhou servidor online: quem estava no servidor deste PC (sem ter escolhido) passa pra ele
        if (not self.servidor_escolhido and servidor_local(self.servidor) and not servidor_local(SERVIDOR_PADRAO)):
            self.servidor = SERVIDOR_PADRAO
        self.usuario = d.get("usuario") or ""
        self.token = d.get("token") or ""
        self.ultimo_envio = d.get("ultimo_envio") or ""
        self.posicoes = d.get("posicoes") or {}

    @property
    def logado(self):
        return bool(self.token and self.usuario)

    def api(self):
        return Api(self.servidor, self.token)

    def salvar(self):
        core.atomic_write_json(self.path, {"servidor": self.servidor, "servidor_escolhido": self.servidor_escolhido,
                                           "usuario": self.usuario, "token": self.token,
                                           "ultimo_envio": self.ultimo_envio, "posicoes": self.posicoes})

    def entrou(self, usuario, token):
        self.usuario, self.token = usuario, token
        self.salvar()

    def saiu(self):
        self.usuario, self.token, self.posicoes = "", "", {}
        self.salvar()


def sincronizar(servidor, token, meses, dias=None):
    """Roda em thread: manda as estatisticas (mes a mes + foco por dia) e pega as taxas de cambio."""
    api = Api(servidor, token)
    res = api.enviar_stats(meses, dias)
    try:
        res["taxas_brl"] = api.moedas()
    except ErroApi:
        pass
    return res
