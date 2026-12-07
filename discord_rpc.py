"""Discord Rich Presence do RADEON (aparece no perfil: "Jogando RADEON · Pintando no Substance Painter").

Fala direto com o Discord aberto no PC pelo "pipe" local \\\\.\\pipe\\discord-ipc-N (o mesmo que os jogos usam).
Sem biblioteca extra, sem internet, sem token: o Discord so precisa do Application ID (publico) do app "RADEON"
criado em https://discord.com/developers/applications.

Tudo roda numa thread: se o Discord estiver fechado, tenta de novo a cada 30 s; nunca trava o RADEON.
"""

import json
import os
import queue
import struct
import threading
import time
import uuid

OP_HANDSHAKE, OP_FRAME, OP_CLOSE, OP_PING, OP_PONG = 0, 1, 2, 3, 4
MIN_INTERVALO = 15.0        # Discord aceita ~5 atualizacoes a cada 20 s; 15 s fica bem folgado


class ErroDiscord(Exception):
    pass


def empacotar(op, dados):
    corpo = json.dumps(dados, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return struct.pack("<II", op, len(corpo)) + corpo


def ler_pacote(f):
    cab = _ler_exato(f, 8)
    op, n = struct.unpack("<II", cab)
    corpo = _ler_exato(f, n) if n else b""
    try:
        return op, json.loads(corpo.decode("utf-8")) if corpo else {}
    except ValueError:
        return op, {}


def _ler_exato(f, n):
    buf = b""
    while len(buf) < n:
        parte = f.read(n - len(buf))
        if not parte:
            raise ErroDiscord("o Discord fechou a conexão")
        buf += parte
    return buf


def abrir_pipe():
    """Primeiro pipe do Discord que responder (0..9: Discord, PTB, Canary...)."""
    if os.name == "nt":
        caminhos = [rf"\\.\pipe\discord-ipc-{i}" for i in range(10)]
    else:
        base = os.environ.get("XDG_RUNTIME_DIR") or os.environ.get("TMPDIR") or "/tmp"
        caminhos = [os.path.join(base, f"discord-ipc-{i}") for i in range(10)]
    for c in caminhos:
        try:
            if os.name == "nt":
                return open(c, "r+b", buffering=0)
            import socket
            s = socket.socket(socket.AF_UNIX)
            s.connect(c)
            return s.makefile("rwb", buffering=0)
        except OSError:
            continue
    return None


class Conexao:
    def __init__(self, client_id, abrir=abrir_pipe):
        self.client_id = str(client_id)
        self._abrir = abrir
        self.f = None
        self.usuario = None

    def conectar(self):
        f = self._abrir()
        if f is None:
            raise ErroDiscord("Discord fechado")
        try:
            f.write(empacotar(OP_HANDSHAKE, {"v": 1, "client_id": self.client_id}))
            op, d = ler_pacote(f)
        except (OSError, struct.error) as e:
            f.close()
            raise ErroDiscord(f"o Discord não aceitou a conexão: {e}")
        if op == OP_CLOSE or d.get("evt") == "ERROR":
            f.close()
            msg = d.get("message") or (d.get("data") or {}).get("message") or "recusou"
            raise ErroDiscord(f"o Discord recusou o Application ID ({msg})")
        self.f = f
        self.usuario = ((d.get("data") or {}).get("user") or {}).get("username")
        return self.usuario

    def comando(self, cmd, args):
        if self.f is None:
            raise ErroDiscord("sem conexão")
        try:
            self.f.write(empacotar(OP_FRAME, {"cmd": cmd, "args": args, "nonce": uuid.uuid4().hex}))
            while True:
                op, d = ler_pacote(self.f)
                if op == OP_PING:
                    self.f.write(empacotar(OP_PONG, d))
                    continue
                if op == OP_CLOSE:
                    raise ErroDiscord(d.get("message") or "o Discord fechou a conexão")
                if d.get("evt") == "ERROR":
                    raise ErroDiscord((d.get("data") or {}).get("message") or "erro do Discord")
                return d
        except (OSError, struct.error) as e:
            self.fechar()
            raise ErroDiscord(f"conexão caiu: {e}")

    def atividade(self, act):
        return self.comando("SET_ACTIVITY", {"pid": os.getpid(), "activity": act})

    def fechar(self):
        try:
            if self.f:
                self.f.close()
        except OSError:
            pass
        self.f = None


def montar_atividade(info, botao_url=""):
    """info: {estado, app, verbo, foco_hoje_seg, inicio, fila, distraido_aparece}. None = limpar."""
    est = info.get("estado")
    if est == "trabalhando":
        verbo = (info.get("verbo") or "trabalhando").strip()
        details = f"{verbo[:1].upper()}{verbo[1:]} no {info.get('app') or 'Blender'}"
    elif est == "distraido":
        details = "Procrastinando 👀 (volta pro trabalho!)"
    elif est == "parado":
        details = "Planejando as comissões"
    else:
        return None
    partes = []
    foco = int(info.get("foco_hoje_seg") or 0)
    if foco >= 60:
        h, m = divmod(foco // 60, 60)
        partes.append(f"{h}h{m:02d} de foco hoje" if h else f"{m} min de foco hoje")
    fila = info.get("fila")
    if fila:
        partes.append(f"{fila} na fila")
    act = {"details": details[:128], "assets": {"large_image": "radeon", "large_text": "RADEON · foco no 3D"}}
    if partes:
        act["state"] = " · ".join(partes)[:128]
    if est == "trabalhando" and info.get("inicio"):
        act["timestamps"] = {"start": int(info["inicio"])}
    if botao_url.startswith("https://"):
        act["buttons"] = [{"label": "Ranking do RADEON", "url": botao_url}]
    return act


class Presenca:
    """Thread que mantem o status no Discord. atualizar(info) pode ser chamado a cada tick (so manda se mudou)."""

    def __init__(self, client_id, botao_url="", log=None, conexao=None):
        self.client_id = str(client_id or "").strip()
        self.botao_url = botao_url
        self.log = log or (lambda *a: None)
        self.q = queue.Queue()
        self.conexao = conexao
        self.estado = "desligado"       # desligado | conectando | conectado | sem_discord | erro
        self.erro = ""
        self.usuario = None
        self._ultimo = None
        self._ultimo_envio = 0.0
        self._pendente = None
        self._parar = threading.Event()
        self._thread = None

    def iniciar(self):
        if not self.client_id.isdigit() or self._thread:
            return False
        self._thread = threading.Thread(target=self._rodar, daemon=True, name="discord-rpc")
        self._thread.start()
        return True

    def atualizar(self, info):
        self.q.put(("atv", montar_atividade(info, self.botao_url) if info else None))

    def parar(self):
        self._parar.set()
        self.q.put(("fim", None))

    def _rodar(self):
        con = self.conexao or Conexao(self.client_id)
        proxima_tentativa = 0.0
        while not self._parar.is_set():
            try:
                k, v = self.q.get(timeout=1.0)
                if k == "fim":
                    break
                self._pendente = ("atv", v)
            except queue.Empty:
                pass
            if self._pendente is None:
                continue
            agora = time.time()
            if con.f is None:
                if agora < proxima_tentativa:
                    continue
                try:
                    self.estado = "conectando"
                    self.usuario = con.conectar()
                    self.estado, self.erro = "conectado", ""
                    self._ultimo = object()          # forca reenviar depois de reconectar
                    self.log(f"Discord conectado ({self.usuario or 'ok'}).")
                except ErroDiscord as e:
                    self.estado = "sem_discord" if "fechado" in str(e) else "erro"
                    self.erro = str(e)
                    proxima_tentativa = agora + 30
                    continue
            _, act = self._pendente
            if act == self._ultimo:
                self._pendente = None
                continue
            if agora - self._ultimo_envio < MIN_INTERVALO:
                continue
            try:
                con.atividade(act)
                self._ultimo, self._ultimo_envio, self._pendente = act, agora, None
            except ErroDiscord as e:
                self.estado, self.erro = "sem_discord", str(e)
                con.fechar()
                proxima_tentativa = agora + 30
        try:
            if con.f is not None:
                con.atividade(None)
        except ErroDiscord:
            pass
        con.fechar()
        self.estado = "desligado"
