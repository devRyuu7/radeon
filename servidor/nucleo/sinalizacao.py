import collections
import json
import os
import re
import sys
import threading
import time

from nucleo.constantes import RE_USUARIO
from nucleo.erros import ApiErro

TIPOS_SINAL = {"pedido", "oferta", "resposta", "ice", "qualidade", "recusa", "fim"}
RE_SESSAO = re.compile(r"[A-Za-z0-9_-]{1,64}")
RE_ROTA_ID = re.compile(r"[A-Za-z0-9_-]{1,32}")
STUN_PUBLICOS = [{"urls": ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"]}]
MAX_CORPO_SINAL = 32 * 1024
MAX_BYTES_FILA = 1024 * 1024   # bytes guardados por destinatario (o JSON vira objetos Python ~16x maiores)
ESPERA_MAX = 25.0


class SinalizacaoMixin:
    """Sinalizacao da tela ao vivo (WebRTC): ofertas/respostas/ICE passam por uma fila na memoria.
    Nada vai para o banco; o video vai direto entre os PCs (ou por um TURN de TELA_ROTAS)."""

    sinal_ttl = 60.0           # segundos que cada mensagem vive
    sinal_fila = 200           # mensagens por destinatario (a mais velha sai)
    sinal_por_min = 600        # sinais por remetente por minuto
    sinal_varrer_cada = 30.0   # de quanto em quanto tempo limpa as filas de quem nao busca

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.sinal_cond = threading.Condition(threading.Lock())
        self.sinal_ultimo = 0                 # maior id ja criado (cresce sempre)
        self.sinal_filas = {}                 # usuario_id -> deque de mensagens
        self.sinal_envios = {}                # usuario_id -> deque de tempos (limite por minuto)
        self.sinal_varrido = time.monotonic()
        self._rotas_cache = (None, [])        # (texto de TELA_ROTAS, rotas validas)

    # ---- mandar ----

    def _sinal_destino(self, u, nome):
        nome = str(nome or "").strip().lstrip("@")
        if not RE_USUARIO.fullmatch(nome):
            raise ApiErro(400, "para = nome de usuário do amigo.")
        x = self._usuario_por_nome(nome)
        if not x:
            raise ApiErro(404, "Esse usuário não existe.")
        if x["id"] == u["id"]:
            raise ApiErro(400, "Não dá para mandar sinal para você mesmo.")
        r = self._amizade(u["id"], x["id"])
        if not r or r["estado"] != "aceita":
            raise ApiErro(403, "Só dá para mandar sinal para amigos.")
        return x

    @staticmethod
    def _sinal_validar(body):
        sessao, tipo, dados = body.get("sessao"), body.get("tipo"), body.get("dados")
        if not isinstance(sessao, str) or not RE_SESSAO.fullmatch(sessao):
            raise ApiErro(400, "sessao = 1 a 64 caracteres (letras, números, _ ou -).")
        if tipo not in TIPOS_SINAL:
            raise ApiErro(400, "tipo = " + ", ".join(sorted(TIPOS_SINAL)) + ".")
        if dados is not None and not isinstance(dados, dict):
            raise ApiErro(400, "dados = objeto JSON ou null.")
        return sessao, tipo, dados

    def _sinal_limite(self, uid, agora_m):
        """Janela deslizante de 60 s por remetente. Chamar com sinal_cond travado."""
        q = self.sinal_envios.setdefault(uid, collections.deque())
        while q and agora_m - q[0] >= 60:
            q.popleft()
        if len(q) >= self.sinal_por_min:
            raise ApiErro(429, "Sinais demais; espere um pouco.")
        q.append(agora_m)

    def mandar_sinal(self, u, body, tamanho=0):
        if tamanho > MAX_CORPO_SINAL:
            raise ApiErro(413, "Sinal grande demais (máx. 32 KB).")
        sessao, tipo, dados = self._sinal_validar(body)
        txt = json.dumps(dados, separators=(",", ":"))     # guarda como texto: ocupa o tamanho real
        if len(txt) > MAX_CORPO_SINAL:
            raise ApiErro(413, "Sinal grande demais (máx. 32 KB).")
        x = self._sinal_destino(u, body.get("para"))      # banco: fora do lock dos sinais
        if tipo == "pedido" and not self._limite(f"pedido_tela:{u['id']}:{x['id']}", 10, 60):
            raise ApiErro(429, "Pedidos demais para essa pessoa; espere um pouco.")
        with self.sinal_cond:
            agora_m = time.monotonic()
            self._sinal_limite(u["id"], agora_m)
            self.sinal_ultimo += 1
            fila = self.sinal_filas.get(x["id"])
            if fila is None:
                fila = self.sinal_filas[x["id"]] = collections.deque(maxlen=self.sinal_fila)
            fila.append({"id": self.sinal_ultimo, "de": u["usuario"], "sessao": sessao, "tipo": tipo,
                         "dados": txt, "em": round(time.time(), 3), "_vence": agora_m + self.sinal_ttl})
            total = sum(len(m["dados"]) for m in fila)
            while total > MAX_BYTES_FILA and len(fila) > 1:      # fila cheia de bytes: a mais velha sai
                total -= len(fila.popleft()["dados"])
            self._sinal_varrer(agora_m)
            self.sinal_cond.notify_all()
            return {"ok": True, "id": self.sinal_ultimo}

    # ---- buscar ----

    @staticmethod
    def _sinal_tirar_vencidas(fila, agora_m):
        while fila and fila[0]["_vence"] <= agora_m:
            fila.popleft()

    def _sinal_varrer(self, agora_m):
        """De tempos em tempos limpa filas e limites de quem sumiu (memoria nao cresce sem fim)."""
        if agora_m - self.sinal_varrido < self.sinal_varrer_cada:
            return
        self.sinal_varrido = agora_m
        for uid in list(self.sinal_filas):
            self._sinal_tirar_vencidas(self.sinal_filas[uid], agora_m)
            if not self.sinal_filas[uid]:
                del self.sinal_filas[uid]
        for uid in list(self.sinal_envios):
            q = self.sinal_envios[uid]
            if not q or agora_m - q[-1] >= 60:
                del self.sinal_envios[uid]

    def _sinal_pegar(self, uid, desde):
        fila = self.sinal_filas.get(uid)
        if not fila:
            return []
        agora_m = time.monotonic()
        self._sinal_tirar_vencidas(fila, agora_m)
        return [{**{k: v for k, v in m.items() if k != "_vence"}, "dados": json.loads(m["dados"])} for m in fila
                if m["id"] > desde and m["_vence"] > agora_m]

    def buscar_sinais(self, u, desde=0, espera=0.0):
        """Long-poll: segura ate `espera` s se nao houver nada. So espera na Condition (sem lock do banco)."""
        espera = max(0.0, min(ESPERA_MAX, float(espera)))
        fim = time.monotonic() + espera
        with self.sinal_cond:
            if desde > self.sinal_ultimo:      # o servidor reiniciou: manda tudo o que tiver
                desde = 0
            while True:
                sinais = self._sinal_pegar(u["id"], desde)
                falta = fim - time.monotonic()
                if sinais or falta <= 0:
                    return {"sinais": sinais, "ultimo": self.sinal_ultimo}
                self.sinal_cond.wait(falta)

    # ---- servidores ICE ----

    @staticmethod
    def _ice_valido(s):
        if not isinstance(s, dict):
            return None
        urls = s.get("urls")
        urls = [urls] if isinstance(urls, str) else urls
        if not isinstance(urls, list) or not urls:
            return None
        if not all(isinstance(x, str) and x.startswith(("stun:", "turn:", "turns:")) for x in urls):
            return None
        out = {"urls": urls}
        for k in ("username", "credential"):
            if k in s:
                if not isinstance(s[k], str):
                    return None
                out[k] = s[k]
        return out

    @classmethod
    def _rota_valida(cls, r):
        if not isinstance(r, dict):
            return None
        rid, nome, ping = r.get("id"), r.get("nome"), r.get("ping_url")
        if not isinstance(rid, str) or not RE_ROTA_ID.fullmatch(rid):
            return None
        if not isinstance(nome, str) or not nome.strip():
            return None
        if not isinstance(ping, str) or not ping.startswith(("http://", "https://")):
            return None
        lista = r.get("ice_servers")
        ice = [s for s in (cls._ice_valido(x) for x in lista) if s] if isinstance(lista, list) else []
        if not ice:
            return None
        return {"id": rid, "nome": nome.strip()[:60], "ping_url": ping, "ice_servers": ice}

    def _rotas_tela(self):
        texto = os.environ.get("TELA_ROTAS") or ""
        if texto == self._rotas_cache[0]:
            return self._rotas_cache[1]
        rotas = []
        if texto.strip():
            try:
                bruto = json.loads(texto)
            except ValueError as e:
                sys.stderr.write(f"TELA_ROTAS: JSON invalido ({e}); usando so STUN\n")
                bruto = []
            if not isinstance(bruto, list):
                sys.stderr.write("TELA_ROTAS: precisa ser uma lista; usando so STUN\n")
                bruto = []
            rotas = [r for r in (self._rota_valida(x) for x in bruto) if r]
            if len(rotas) != len(bruto):
                sys.stderr.write(f"TELA_ROTAS: {len(bruto) - len(rotas)} rota(s) invalida(s) ignorada(s)\n")
        self._rotas_cache = (texto, rotas)
        return rotas

    def ice_tela(self):
        return {"ice_servers": [dict(s, urls=list(s["urls"])) for s in STUN_PUBLICOS], "rotas": self._rotas_tela()}
