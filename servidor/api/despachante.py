import argparse
import hmac
import ipaddress
import json
import os
import re
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from nucleo.constantes import MAX_BODY, TAXAS_PADRAO, VERSAO
from nucleo.acessos import origem_de
from nucleo.erros import ApiErro
from nucleo.escudo import Escudo
from nucleo.servico import Servico

PASTA_SERVIDOR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

ROTAS = []
# corpo maximo: so as rotas com imagem aceitam os 3 MB; o resto fica bem menor (um JSON gigante na rota de
# login ocupava ~80 MB de RAM no parse e poucos derrubavam a instancia)
CORPO_PADRAO = 128 * 1024
# 3 MB so pra foto/capa; a imagem do chat (900 KB) e a figurinha (320 KB) vem em base64 dentro de JSON
RE_CORPO_GRANDE = re.compile(r"^/api/v1/(eu/foto|eu/capa)$")
RE_CORPO_MEDIO = re.compile(r"^/api/v1/comunidade/(figurinhas|[^/]+/msgs)$")
CORPO_MEDIO = 1300 * 1024
CAMINHO_LONGPOLL = "/api/v1/tela/sinais"
LONGPOLL_MAX = 160          # long-polls parados ao mesmo tempo (cada um segura uma thread ate 25 s)


def _sem_nan(c):
    raise ApiErro(400, "Número inválido.")


def rota(metodo, padrao, auth=None, muda_conta=True):
    """auth: None = publico, 'opcional', 'conta' (sessao ou token de API), 'sessao' (so login, nao token de API).
    muda_conta=False: a rota nao mexe no perfil nem nos tokens (o login guardado na memoria continua valendo)."""
    def deco(fn):
        fn.so_leitura = not muda_conta
        ROTAS.append((metodo, re.compile("^" + padrao + "$"), fn, auth))
        return fn
    return deco


class Handler(BaseHTTPRequestHandler):
    server_version = "RADEON-Ranking/" + VERSAO
    servico = None      # definido em criar_servidor
    corpo = b""
    escudo = Escudo()   # limite por IP + teto de requisicoes ao mesmo tempo (contra enxurrada/DDoS de aplicacao)
    longpoll = threading.BoundedSemaphore(LONGPOLL_MAX)
    timeout = 30        # conexao parada/lenta demais (slowloris) cai sozinha em vez de segurar uma thread

    def log_message(self, fmt, *args):
        if not getattr(self.server, "silencioso", False):
            sys.stderr.write(f"{self.log_date_time_string()} {self.address_string()} {fmt % args}\n")

    def ip(self):
        # pelo portal do Cloudflare (vertex3d.pages.dev): ele manda o IP de quem acessou junto com um segredo
        # que so ele e o servidor conhecem (PROXY_SEGREDO). Sem o segredo, esse cabecalho e ignorado.
        seg = os.environ.get("PROXY_SEGREDO", "")
        if seg and hmac.compare_digest(self.headers.get("X-Vertex-Proxy", ""), seg):
            try:
                return str(ipaddress.ip_address(self.headers.get("X-Vertex-IP", "").strip()))
            except ValueError:
                pass
        # no Fly.io o proxy deles poe o IP real no Fly-Client-IP (e apaga o que o cliente mandar nesse nome)
        if os.environ.get("FLY_APP_NAME"):
            fly = self.headers.get("Fly-Client-IP", "").strip()
            if fly:
                return fly
        # atras do proxy do Render (ou outro com CONFIAR_PROXY=1) o IP real vem no X-Forwarded-For
        if os.environ.get("RENDER") or os.environ.get("CONFIAR_PROXY"):
            cf = self.headers.get("CF-Connecting-IP", "").strip()     # o Cloudflare na frente do Render: nao da pra forjar
            if cf:
                return cf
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
            d = json.loads(self.corpo.decode("utf-8"), parse_constant=_sem_nan)      # NaN/Infinity: recusa
        except (UnicodeDecodeError, ValueError, RecursionError):
            raise ApiErro(400, "JSON inválido.")
        if not isinstance(d, dict):
            raise ApiErro(400, "Mande um objeto JSON.")
        return d

    def _enviar(self, status, dados, mime="application/json; charset=utf-8"):
        if not isinstance(dados, (bytes, bytearray)):
            dados = json.dumps(dados, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(dados)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("X-Content-Type-Options", "nosniff")
        if mime.startswith("image/"):
            self.send_header("Cache-Control", "private, max-age=3600")     # imagem de sala privada nao fica em proxy
        else:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(dados)

    def do_OPTIONS(self):
        if self._barrar():
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.end_headers()

    def _barrar(self):
        """Escudo: True = ja respondeu (429/503) e a requisicao para aqui."""
        if not self.escudo:
            return False
        ip = self.ip()
        if ip in ("127.0.0.1", "::1") and not (os.environ.get("RENDER") or os.environ.get("FLY_APP_NAME")):
            return False                     # rodando local (testes, app no mesmo PC)
        r = self.escudo.entrar(ip)
        if r:
            status, msg, seg = r
            dados = json.dumps({"erro": msg}, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(dados)))
            self.send_header("Retry-After", str(seg))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Connection", "close")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(dados)
            self.close_connection = True
            return True
        return False

    def _tratar(self):
        if self._barrar():
            return None
        # long-poll (fica parado esperando sinal, ate 25 s) tem teto proprio: senao poucos usuarios online lotavam o
        # geral. So a rota de sinais de verdade (antes qualquer rota com "espera=" na URL escapava do teto)
        lp = urllib.parse.urlparse(self.path).path.rstrip("/") == CAMINHO_LONGPOLL
        sem = None
        if self.escudo:
            sem = self.longpoll if lp else None
            ok = self.longpoll.acquire(blocking=False) if lp else self.escudo.ocupar()
            if not ok:
                self._enviar(503, {"erro": "Servidor lotado agora. Tente de novo em instantes."})
                self.close_connection = True
                return None
        try:
            return self._tratar_dentro()
        finally:
            if self.escudo:
                if lp:
                    sem.release()
                else:
                    self.escudo.soltar()

    def _tratar_dentro(self):
        try:
            caminho = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
            n = int(self.headers.get("Content-Length") or 0)
            if n > (MAX_BODY if RE_CORPO_GRANDE.match(caminho) else
                    CORPO_MEDIO if RE_CORPO_MEDIO.match(caminho) else CORPO_PADRAO):      # recusa antes de ler
                self.close_connection = True
                raise ApiErro(413, "Requisição grande demais.")
            self.corpo = self.rfile.read(n) if n > 0 else b""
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
                    if u and auth in ("conta", "sessao"):
                        hw = self.headers.get("X-Vertex-Dispositivo", "")
                        self.servico.registrar_uso(u, self.ip(), origem_de(self.headers.get("User-Agent")), hw)
                        if hw:
                            self.servico.barrar_hw(hw, u)       # PC banido: nada funciona
                            self.servico.lembrar_hw(u["id"], hw)
                        self.servico.barrar_sem_verificar(u, self.command, caminho)
                    elif u and self.servico.precisa_verificar(u):
                        u = None                                  # rota aberta: sem verificar conta como visitante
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
            self._enviar(e.status, {"erro": e.msg, **getattr(e, "extra", {})})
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
    import banco
    import correio
    import fala

    from api import rotas  # noqa: F401  (so importar ja registra as rotas em ROTAS; idempotente se ja importado)

    ap = argparse.ArgumentParser(description="Servidor do RADEON (contas e ranking)")
    ap.add_argument("--host")
    ap.add_argument("--porta", type=int)
    ap.add_argument("--dados", default=os.environ.get("C3D_RANK_DADOS") or os.path.join(PASTA_SERVIDOR, "dados"))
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
    import bot_discord      # ranking no Discord (opcional: sem DISCORD_* ou sem Pillow fica desligado)
    bot = bot_discord.iniciar(servico, log=lambda m: print(m, flush=True))
    srv = criar_servidor(host, porta, servico)
    print(f"Servidor do RADEON rodando em http://{'127.0.0.1' if host in ('0.0.0.0', '') else host}:{porta}",
          flush=True)
    print(f"Banco: {banco.descrever()}" + ("" if banco.turso_configurado() else f" em {a.dados}")
          + ("  ·  reserva no Supabase" if res else "") + ("  ·  voz Fish ligada" if servico.fala.ligada else "")
          + ("  ·  e-mail ligado" if servico.correio.ligado else "")
          + ("  ·  bot do Discord ligado" if bot else "")
          + "  ·  Ctrl+C para parar", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
