"""Conexao com o Gateway do Discord so para o bot aparecer ONLINE ("Assistindo o ranking do Vertex").

So biblioteca padrao: WebSocket feito aqui (TLS + handshake + quadros), JSON sem compressao, intents = 0
(o bot nao le mensagem nenhuma). Os botoes continuam chegando pelo endpoint HTTP (/api/v1/discord/interacoes).

Ciclo: HELLO (op 10) -> IDENTIFY (op 2, com a presenca) -> heartbeat (op 1) no intervalo pedido.
Caiu, pediu reconexao (op 7) ou sessao invalida (op 9): espera um pouco e conecta de novo (backoff ate 2 min).
"""
import base64
import json
import os
import random
import socket
import ssl
import struct
import threading
import time

HOST = "gateway.discord.gg"
CAMINHO = "/?v=10&encoding=json"
OP_TEXTO, OP_FECHAR, OP_PING, OP_PONG = 0x1, 0x8, 0x9, 0xA


class Fechou(Exception):
    pass


# ------------------------------------------------------------------ quadros WebSocket (RFC 6455)
def quadro(dados, opcode=OP_TEXTO, mascara=None):
    """Quadro de cliente (sempre mascarado). dados = bytes."""
    mascara = mascara if mascara is not None else os.urandom(4)
    n = len(dados)
    cab = bytes([0x80 | opcode])
    if n < 126:
        cab += bytes([0x80 | n])
    elif n < 65536:
        cab += bytes([0x80 | 126]) + struct.pack("!H", n)
    else:
        cab += bytes([0x80 | 127]) + struct.pack("!Q", n)
    corpo = bytes(b ^ mascara[i % 4] for i, b in enumerate(dados))
    return cab + mascara + corpo


def ler_quadro(ler):
    """(opcode, dados, fim) de um quadro. ler(n) devolve exatamente n bytes ou levanta Fechou."""
    b0, b1 = ler(2)
    opcode, fim = b0 & 0x0F, bool(b0 & 0x80)
    n = b1 & 0x7F
    if n == 126:
        n = struct.unpack("!H", ler(2))[0]
    elif n == 127:
        n = struct.unpack("!Q", ler(8))[0]
    if n > 16 * 1024 * 1024:
        raise Fechou("quadro grande demais")
    mascara = ler(4) if b1 & 0x80 else None
    dados = ler(n) if n else b""
    if mascara:
        dados = bytes(b ^ mascara[i % 4] for i, b in enumerate(dados))
    return opcode, dados, fim


def presenca(texto, status="online"):
    return {"since": None, "status": status, "afk": False,
            "activities": [{"name": texto, "type": 3}]}          # 3 = "Assistindo ..."


def identificar(token, texto):
    return {"op": 2, "d": {"token": token, "intents": 0,
                           "properties": {"os": "linux", "browser": "radeon", "device": "radeon"},
                           "presence": presenca(texto)}}


# ------------------------------------------------------------------ conexao
class Conexao:
    def __init__(self, sock):
        self.sock = sock
        self._envio = threading.Lock()
        self._buf = b""

    @classmethod
    def abrir(cls, host=HOST, caminho=CAMINHO, timeout=20):
        cru = socket.create_connection((host, 443), timeout=timeout)
        sock = ssl.create_default_context().wrap_socket(cru, server_hostname=host)
        chave = base64.b64encode(os.urandom(16)).decode()
        pedido = (f"GET {caminho} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                  f"Sec-WebSocket-Key: {chave}\r\nSec-WebSocket-Version: 13\r\nUser-Agent: Vertex-bot\r\n\r\n")
        sock.sendall(pedido.encode())
        c = cls(sock)
        cab = c._ate(b"\r\n\r\n")
        if b" 101 " not in cab.split(b"\r\n", 1)[0]:
            sock.close()
            raise Fechou("o Discord recusou o WebSocket: " + cab.split(b"\r\n", 1)[0].decode(errors="replace"))
        sock.settimeout(None)       # parado entre batimentos e normal; conexao morta o batimento detecta
        return c

    def _ate(self, fim):
        while fim not in self._buf:
            p = self.sock.recv(4096)
            if not p:
                raise Fechou("conexao fechada")
            self._buf += p
        cab, self._buf = self._buf.split(fim, 1)
        return cab

    def ler(self, n):
        while len(self._buf) < n:
            p = self.sock.recv(max(4096, n - len(self._buf)))
            if not p:
                raise Fechou("conexao fechada")
            self._buf += p
        out, self._buf = self._buf[:n], self._buf[n:]
        return out

    def enviar(self, obj):
        with self._envio:
            self.sock.sendall(quadro(json.dumps(obj).encode()))

    def receber(self):
        """Proximo JSON do Discord (junta fragmentos, responde ping, levanta Fechou se fechar)."""
        partes = []
        while True:
            op, dados, fim = ler_quadro(self.ler)
            if op == OP_PING:
                with self._envio:
                    self.sock.sendall(quadro(dados, OP_PONG))
                continue
            if op == OP_PONG:
                continue
            if op == OP_FECHAR:
                codigo = struct.unpack("!H", dados[:2])[0] if len(dados) >= 2 else 0
                raise Fechou(f"o Discord fechou ({codigo}) {dados[2:].decode(errors='replace')}"[:200])
            partes.append(dados)
            if fim:
                return json.loads(b"".join(partes).decode("utf-8"))

    def fechar(self):
        try:
            with self._envio:
                self.sock.sendall(quadro(struct.pack("!H", 1000), OP_FECHAR))
        except OSError:
            pass
        try:
            self.sock.close()
        except OSError:
            pass


# ------------------------------------------------------------------ o bot online
class Online:
    """Mantem o bot online em segundo plano. iniciar() / parar(). Nunca derruba o servidor."""

    # codigos de fechamento que nao adianta tentar de novo (token errado, intents etc.)
    FATAIS = {4004: "token do bot inválido (DISCORD_BOT_TOKEN)", 4010: "shard inválido", 4011: "precisa de shards",
              4012: "versão da API inválida", 4013: "intents inválidos", 4014: "intents não permitidos"}

    def __init__(self, token, texto="o ranking do Vertex", log=print, abrir=None):
        self.token = token
        self.texto = texto
        self.log = log
        self._abrir = abrir or Conexao.abrir
        self._parar = threading.Event()
        self._fio = None
        self.conectado = False
        self.seq = None

    def iniciar(self):
        if self._fio or not self.token:
            return
        self._fio = threading.Thread(target=self._laco, name="discord-online", daemon=True)
        self._fio.start()

    def parar(self):
        self._parar.set()

    def _laco(self):
        espera = 5.0
        while not self._parar.is_set():
            inicio = time.monotonic()
            try:
                self.sessao()
            except Fechou as e:
                codigo = next((c for c in self.FATAIS if f"({c})" in str(e)), None)
                if codigo:
                    self.log(f"[discord] online: parou: {self.FATAIS[codigo]}")
                    return
                self.log(f"[discord] online: caiu ({e}); reconectando")
            except Exception as e:      # rede, TLS, JSON...
                self.log(f"[discord] online: erro {type(e).__name__}: {e}")
            self.conectado = False
            if time.monotonic() - inicio > 300:
                espera = 5.0                                # ficou bastante tempo de pe: volta rapido
            if self._parar.wait(espera + random.uniform(0, 3)):
                return
            espera = min(120.0, espera * 2)

    def sessao(self):
        c = self._abrir()
        try:
            hello = c.receber()
            if hello.get("op") != 10:
                raise Fechou("esperava HELLO")
            intervalo = float(hello["d"]["heartbeat_interval"]) / 1000.0
            c.enviar(identificar(self.token, self.texto))
            ack = {"ok": True}
            fim = threading.Event()

            def bater():
                # primeiro batimento com atraso aleatorio (o Discord pede), depois no intervalo
                if fim.wait(intervalo * random.random()):
                    return
                while not fim.is_set() and not self._parar.is_set():
                    if not ack["ok"]:                       # nao respondeu o ultimo: conexao zumbi
                        c.fechar()
                        return
                    ack["ok"] = False
                    try:
                        c.enviar({"op": 1, "d": self.seq})
                    except OSError:
                        return
                    if fim.wait(intervalo):
                        return

            t = threading.Thread(target=bater, name="discord-batimento", daemon=True)
            t.start()
            try:
                while not self._parar.is_set():
                    m = c.receber()
                    if m.get("s") is not None:
                        self.seq = m["s"]
                    op = m.get("op")
                    if op == 11:
                        ack["ok"] = True
                    elif op == 1:
                        c.enviar({"op": 1, "d": self.seq})
                    elif op == 0 and m.get("t") == "READY":
                        if not self.conectado:
                            self.log("[discord] bot online no Discord")
                        self.conectado = True
                    elif op == 7:
                        raise Fechou("o Discord pediu para reconectar")
                    elif op == 9:
                        raise Fechou("sessão inválida")
            finally:
                fim.set()
        finally:
            c.fechar()
