"""Cliente minimo da API REST do Discord (so biblioteca padrao): JSON ou multipart (payload_json + files[0]).

Respeita o limite de pedidos: 429 -> espera o retry_after e tenta de novo; X-RateLimit-Remaining=0 -> espera o
reset antes do proximo pedido da mesma rota. Erros 5xx/rede: ate 3 tentativas com espera crescente.
O token nunca aparece em log nem em mensagem de erro.
"""
import json
import secrets
import threading
import time
import urllib.error
import urllib.request

API = "https://discord.com/api/v10"
AGENTE = "DiscordBot (https://github.com/devRyuu7/radeon, 1.0)"
ESPERA_MAX = 60.0


class ErroDiscord(Exception):
    def __init__(self, status, msg=""):
        super().__init__(f"Discord respondeu {status}: {msg}"[:300])
        self.status = status


def multipart(payload, arquivos):
    """(corpo, content_type). arquivos = [(nome, bytes, mime)] -> files[0], files[1]..."""
    fronteira = "radeon" + secrets.token_hex(12)
    partes = [(f'--{fronteira}\r\nContent-Disposition: form-data; name="payload_json"\r\n'
               f"Content-Type: application/json\r\n\r\n").encode() + json.dumps(payload).encode() + b"\r\n"]
    for i, (nome, dados, mime) in enumerate(arquivos):
        partes.append((f'--{fronteira}\r\nContent-Disposition: form-data; name="files[{i}]"; filename="{nome}"\r\n'
                       f"Content-Type: {mime}\r\n\r\n").encode() + dados + b"\r\n")
    partes.append(f"--{fronteira}--\r\n".encode())
    return b"".join(partes), f"multipart/form-data; boundary={fronteira}"


class Rest:
    def __init__(self, token="", abrir=None, dormir=time.sleep, timeout=15):
        self._token = token
        self._abrir = abrir or urllib.request.urlopen
        self._dormir = dormir
        self.timeout = timeout
        self._livre_em = {}          # rota -> quando pode pedir de novo
        self._lock = threading.Lock()

    def pedir(self, metodo, caminho, payload=None, arquivos=None, com_token=True):
        """Devolve o JSON da resposta (ou None se vier vazio). Levanta ErroDiscord se nao der certo."""
        if arquivos:
            corpo, tipo = multipart(payload or {}, arquivos)
        elif payload is not None:
            corpo, tipo = json.dumps(payload).encode(), "application/json"
        else:
            corpo, tipo = None, None
        rota = metodo + " " + caminho.split("?")[0]
        ultimo = None
        for tentativa in range(4):
            with self._lock:
                espera = self._livre_em.get(rota, 0) - time.monotonic()
            if espera > 0:
                self._dormir(min(espera, ESPERA_MAX))
            h = {"User-Agent": AGENTE}
            if tipo:
                h["Content-Type"] = tipo
            if com_token and self._token:
                h["Authorization"] = "Bot " + self._token
            req = urllib.request.Request(API + caminho, data=corpo, method=metodo, headers=h)
            try:
                with self._abrir(req, timeout=self.timeout) as r:
                    self._anotar_limite(rota, r.headers)
                    dados = r.read()
                    return json.loads(dados) if dados else None
            except urllib.error.HTTPError as e:
                with e:
                    txt = e.read()[:2000]
                    self._anotar_limite(rota, e.headers)
                if e.code == 429:
                    try:
                        espera = float(json.loads(txt or b"{}").get("retry_after") or 1)
                    except (ValueError, AttributeError):
                        espera = float((e.headers or {}).get("Retry-After") or 1)
                    ultimo = ErroDiscord(429, "limite de pedidos")
                    self._dormir(min(max(espera, 0.5), ESPERA_MAX))
                    continue
                if e.code >= 500:
                    ultimo = ErroDiscord(e.code, "erro no Discord")
                    self._dormir(1.5 * (tentativa + 1))
                    continue
                raise ErroDiscord(e.code, _msg_erro(txt))
            except (urllib.error.URLError, OSError, TimeoutError) as e:
                ultimo = ErroDiscord(0, f"rede: {type(e).__name__}")
                self._dormir(1.5 * (tentativa + 1))
        raise ultimo or ErroDiscord(0, "sem resposta")

    def _anotar_limite(self, rota, headers):
        try:
            if headers is not None and headers.get("X-RateLimit-Remaining") == "0":
                depois = float(headers.get("X-RateLimit-Reset-After") or 0)
                with self._lock:
                    self._livre_em[rota] = time.monotonic() + min(depois, ESPERA_MAX)
        except (TypeError, ValueError):
            pass


def _msg_erro(txt):
    try:
        j = json.loads(txt or b"{}")
        return str(j.get("message") or "")[:200]
    except ValueError:
        return ""
