import base64
import collections
import hmac
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from nucleo.constantes import RE_USUARIO
from nucleo.erros import ApiErro

TIPOS_SINAL = {"pedido", "oferta", "resposta", "ice", "qualidade", "recusa", "fim"}
RE_SESSAO = re.compile(r"[A-Za-z0-9_-]{1,64}")
RE_ROTA_ID = re.compile(r"[A-Za-z0-9_-]{1,32}")
STUN_PUBLICOS = [{"urls": ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"]}]
MAX_CORPO_SINAL = 64 * 1024
ESPERA_MAX = 25.0

# TURN da Cloudflare (Realtime): credenciais curtas geradas pelo servidor com CF_TURN_KEY_ID + CF_TURN_API_TOKEN
CF_TURN_URL = "https://rtc.live.cloudflare.com/v1/turn/keys/{}/credentials/generate-ice-servers"
CF_PING_URL = "https://speed.cloudflare.com/__down?bytes=0"    # anycast da Cloudflare, resposta vazia
# TURN proprio (coturn com use-auth-secret): credencial que vence, gerada aqui com TURN_PROPRIO_SECRET
RE_HOST_TURN = re.compile(r"^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
RE_PORTA_53 = re.compile(r"^[a-z]+:(?:\[[^\]]*\]|[^:?\[]+):53(?:\?|$)")


def _cf_buscar_http(url, headers, corpo, timeout):
    """POST de verdade na Cloudflare. Devolve (status, json ou None). Nunca levanta."""
    req = urllib.request.Request(url, data=corpo, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            st, dados = r.status, r.read(256 * 1024)
    except urllib.error.HTTPError as e:
        with e:
            return e.code, None
    except (OSError, ValueError):
        return 0, None
    try:
        return st, json.loads(dados)
    except ValueError:
        return st, None


class SinalizacaoMixin:
    """Sinalizacao da tela ao vivo (WebRTC): ofertas/respostas/ICE passam por uma fila na memoria.
    Nada vai para o banco; o video vai direto entre os PCs (ou por um TURN de TELA_ROTAS / Cloudflare)."""

    sinal_ttl = 60.0           # segundos que cada mensagem vive
    sinal_fila = 200           # mensagens por destinatario (a mais velha sai)
    sinal_por_min = 600        # sinais por remetente por minuto
    sinal_varrer_cada = 30.0   # de quanto em quanto tempo limpa as filas de quem nao busca
    cf_ttl = 86400             # validade pedida para as credenciais TURN da Cloudflare (s)
    cf_renovar = 2 * 3600      # renova quando falta menos que isso
    cf_margem = 300            # credencial com menos que isso de vida nao e mais entregue
    cf_timeout = 5.0           # o /tela/ice nunca fica pendurado na Cloudflare
    cf_espera_falha = 60.0     # depois de uma falha, espera (dobra a cada falha seguida)
    cf_espera_max = 900.0
    cf_buscar = None           # (url, headers, corpo, timeout) -> (status, json); None = HTTP de verdade (testes trocam)
    cf_agora = None            # relogio (testes trocam); None = time.monotonic

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.sinal_cond = threading.Condition(threading.Lock())
        self.sinal_ultimo = 0                 # maior id ja criado (cresce sempre)
        self.sinal_filas = {}                 # usuario_id -> deque de mensagens
        self.sinal_envios = {}                # usuario_id -> deque de tempos (limite por minuto)
        self.sinal_varrido = time.monotonic()
        self._rotas_cache = (None, [])        # (texto de TELA_ROTAS, rotas validas)
        self._cf_cond = threading.Condition(threading.Lock())
        self._cf_zerar(None)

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
            raise ApiErro(413, "Sinal grande demais (máx. 64 KB).")
        sessao, tipo, dados = self._sinal_validar(body)
        x = self._sinal_destino(u, body.get("para"))      # banco: fora do lock dos sinais
        with self.sinal_cond:
            agora_m = time.monotonic()
            self._sinal_limite(u["id"], agora_m)
            self.sinal_ultimo += 1
            fila = self.sinal_filas.get(x["id"])
            if fila is None:
                fila = self.sinal_filas[x["id"]] = collections.deque(maxlen=self.sinal_fila)
            fila.append({"id": self.sinal_ultimo, "de": u["usuario"], "sessao": sessao, "tipo": tipo,
                         "dados": dados, "em": round(time.time(), 3), "_vence": agora_m + self.sinal_ttl})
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
        return [{k: v for k, v in m.items() if k != "_vence"} for m in fila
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

    # ---- TURN da Cloudflare ----

    def _cf_zerar(self, chave):
        """Estado do cache (chamar com _cf_cond travado ou no __init__)."""
        self._cf_chave = chave        # hash de (key id, token): trocou a variavel, cache novo
        self._cf_lista = None           # ice_servers ja filtrados
        self._cf_vence = 0.0          # relogio monotonic em que as credenciais morrem
        self._cf_tentar = 0.0         # antes disso nao chama a Cloudflare (espera depois de falha)
        self._cf_falhas = 0
        self._cf_buscando = False

    def _cf_relogio(self):
        return (self.cf_agora or time.monotonic)()

    @classmethod
    def _cf_filtrar(cls, lista):
        """So os TURN (STUN ja vai na lista base), sem porta 53 (navegadores nao gostam), validados."""
        out = []
        for s in lista if isinstance(lista, list) else []:
            if not isinstance(s, dict):
                continue
            urls = s.get("urls")
            urls = [urls] if isinstance(urls, str) else urls
            if not isinstance(urls, list):
                continue
            urls = [u for u in urls if isinstance(u, str) and u.startswith(("turn:", "turns:"))
                    and not RE_PORTA_53.match(u)]
            ok = cls._ice_valido(dict(s, urls=urls)) if urls else None
            if ok and "username" in ok and "credential" in ok:
                out.append(ok)
        return out

    def _cf_pedir(self, kid, token):
        """Chama a Cloudflare (fora de qualquer lock). Devolve ice_servers filtrados ou None."""
        buscar = self.cf_buscar or _cf_buscar_http
        url = CF_TURN_URL.format(urllib.parse.quote(kid, safe=""))
        headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
                   "User-Agent": "RADEON-Servidor"}
        try:
            st, dados = buscar(url, headers, json.dumps({"ttl": int(self.cf_ttl)}).encode(), self.cf_timeout)
        except Exception as e:      # funcao injetada com defeito: nunca derruba o /tela/ice
            sys.stderr.write(f"TURN Cloudflare: falhou ({type(e).__name__})\n")
            return None
        ice = self._cf_filtrar(dados.get("iceServers")) if st in (200, 201) and isinstance(dados, dict) else []
        if not ice:
            motivo = "resposta sem TURN" if st in (200, 201) else f"HTTP {st or 'sem resposta'}"
            sys.stderr.write(f"TURN Cloudflare: falhou ({motivo})\n")
            return None
        return ice

    def _cf_ice(self):
        """ice_servers do TURN da Cloudflare (cache na memoria) ou None. Nunca espera mais que ~cf_timeout."""
        kid = (os.environ.get("CF_TURN_KEY_ID") or "").strip()
        token = (os.environ.get("CF_TURN_API_TOKEN") or "").strip()
        if not kid or not token:
            return None
        chave = hashlib.sha256(f"{kid}\n{token}".encode()).hexdigest()
        with self._cf_cond:
            if chave != self._cf_chave:
                self._cf_zerar(chave)
            agora = self._cf_relogio()
            valido = self._cf_lista is not None and agora < self._cf_vence - self.cf_margem
            precisa = not valido or self._cf_vence - agora < self.cf_renovar
            if not precisa or agora < self._cf_tentar:
                return self._cf_lista if valido else None
            if self._cf_buscando:
                if valido:
                    return self._cf_lista          # outro ja esta renovando: serve o velho
                self._cf_cond.wait(self.cf_timeout + 1)
                ok = self._cf_lista is not None and self._cf_relogio() < self._cf_vence - self.cf_margem
                return self._cf_lista if ok and chave == self._cf_chave else None
            self._cf_buscando = True
        ice = None
        try:
            ice = self._cf_pedir(kid, token)
        finally:
            with self._cf_cond:
                self._cf_buscando = False
                if chave == self._cf_chave:
                    agora = self._cf_relogio()
                    if ice:
                        self._cf_lista, self._cf_vence = ice, agora + self.cf_ttl
                        self._cf_falhas, self._cf_tentar = 0, 0.0
                    else:
                        self._cf_falhas += 1
                        espera = min(self.cf_espera_max, self.cf_espera_falha * 2 ** (self._cf_falhas - 1))
                        self._cf_tentar = agora + espera
                        if self._cf_lista is not None and agora >= self._cf_vence - self.cf_margem:
                            self._cf_lista = None      # as velhas morreram: sem rota Cloudflare
                self._cf_cond.notify_all()
        with self._cf_cond:
            return self._cf_lista if self._cf_lista is not None and chave == self._cf_chave else None

    # ---- TURN proprio (coturn) ----

    turn_proprio_ttl = 12 * 3600   # validade da credencial do TURN proprio (s)

    def _turn_proprio(self, agora=None):
        """Rota do coturn proprio (TURN_PROPRIO_HOST + TURN_PROPRIO_SECRET) ou None.
        Credencial no padrao "TURN REST API" do coturn: usuario = vencimento:radeon, senha = base64(HMAC-SHA1(segredo, usuario))."""
        host = (os.environ.get("TURN_PROPRIO_HOST") or "").strip()
        segredo = (os.environ.get("TURN_PROPRIO_SECRET") or "").strip()
        if not host or not segredo:
            return None
        if not RE_HOST_TURN.fullmatch(host) or len(host) > 253:
            sys.stderr.write("TURN_PROPRIO_HOST invalido; rota propria ignorada\n")
            return None
        nome = (os.environ.get("TURN_PROPRIO_NOME") or "São Paulo (próprio)").strip()[:60] or "São Paulo (próprio)"
        vence = int(agora if agora is not None else time.time()) + int(self.turn_proprio_ttl)
        usuario = f"{vence}:radeon"
        senha = base64.b64encode(hmac.new(segredo.encode(), usuario.encode(), "sha1").digest()).decode()
        return {"id": "proprio", "nome": nome, "ping_url": f"tcp://{host}:3478",
                "ice_servers": [{"urls": [f"turn:{host}:3478?transport=udp", f"turn:{host}:3478?transport=tcp"],
                                 "username": usuario, "credential": senha}]}

    def ice_tela(self):
        rotas = list(self._rotas_tela())
        proprio = self._turn_proprio()
        if proprio and not any(r["id"] == "proprio" for r in rotas):
            rotas.append(proprio)
        cf = self._cf_ice()
        if cf and not any(r["id"] == "cloudflare" for r in rotas):
            rotas.append({"id": "cloudflare", "nome": "Cloudflare (relay)", "ping_url": CF_PING_URL,
                          "ice_servers": [dict(s, urls=list(s["urls"])) for s in cf]})
        return {"ice_servers": [dict(s, urls=list(s["urls"])) for s in STUN_PUBLICOS], "rotas": rotas}
