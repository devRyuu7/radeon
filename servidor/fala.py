"""Voz do RADEON pelo servidor (Fish Audio) — a mesma voz realista para todo mundo que tem conta.

O app manda o texto e a voz escolhida; o servidor chama o Fish com a chave DELE (variavel FISH_API_KEY no
Render, ou "fish_key" no config_servidor.json) e devolve o audio WAV. A chave nunca vai para o app nem para o
GitHub.

VOZ FIXA: com FISH_VOZ (link fish.audio/m/<id> ou so o id; pode ser uma voz PRIVADA da conta dona da chave)
o servidor usa essa voz para todo mundo e ignora a escolha do app. Fica so no servidor, nunca no codigo publico.
Limites por pessoa e um cache na memoria (frases repetidas nao gastam credito de novo).
"""

import collections
import hashlib
import json
import os
import re
import struct
import threading
import time
import urllib.error
import urllib.request

FISH_URL = "https://api.fish.audio/v1/tts"
TAXA = 24000
MAX_TEXTO = 400
POR_HORA = 90                 # falas novas (fora do cache) por pessoa
POR_DIA = 500
CACHE_ITENS = 150
CACHE_BYTES = 30 * 1024 * 1024

# Mesmas vozes genericas PT-BR do app (voz.py). So estas: nada de imitar pessoas reais.
VOZES = {
    "0e26d2df0d0848e3b34099bfb55fd6ea", "302d4d27c9344460a815ee46efdd5cf0", "2d37e2c0457740079ed9eb1ddcaf0630",
    "148da69cf74b4530b1c41d5c1e87c688", "5b5a485751824c1993e210602cee16cb", "eb81775a43bc469dafda02de59d13cb7",
    "85a38b8e90444d358329dd156d650a4b", "ceaf7f569bef42c7bd322d88e3a356b7",
    "0ffee1af32254090b3630823baade12b", "7344de0f70a84483975a5163f2a21837", "d8178b2723e845d2a3995fe99112faa5",
    "0ba1afd27db44eb2b4cb27fd331b93aa", "a7f67c4e2d94440aad9c5a82365d9d92",
    "5661bf8cb97740fcb10d2f756abf7779",
    "1d8cb595b6284ff7aa7e8fec7b93249d",
    "ca0326921a254a7295650b2cf85fe098",
    "d84c7e351cde4d81ad5ed1d88ec1453c",
    "85f238551f0b4f059f033be868c01158",
    "74f28613269e48d19d001f0c39e901dc",
    "2c0cfb2f5c5e4e55806d48c97b8e512f",
    "4e018643336e468d8ee0f6240d728db1",
    "f10700a1a6fb400880df70b9d176ccb2",
    "df1fa6d2ae194b3ebcbae60df48fde35",
    "f105557f5588463993a92c2dab364544",
    "4d72497e3ceb4c75a7c5563900975afd",
    "b59c8403f2354d46ba0003589b947316",
    "7ce2f29bf73549d1a4d0bcfd7a72fc19",
    "3cd7afcc61e34d6c8aef448350d9e94e",
    "c9d3da0bdf61417d929dc67966e4befe",
    "a4cda660acdf45bea5125cd239095354",
}


class ErroFala(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def pcm_para_wav(pcm, taxa=TAXA):
    return (b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " +
            struct.pack("<IHHIIHH", 16, 1, 1, taxa, taxa * 2, 2, 16) + b"data" + struct.pack("<I", len(pcm)) + pcm)


def fish_http(texto, voz_id, chave, modelo, timeout=15):
    body = {"text": texto, "format": "pcm", "sample_rate": TAXA, "latency": "normal", "normalize": True,
            "reference_id": voz_id}
    for tent in range(3):
        req = urllib.request.Request(FISH_URL, data=json.dumps(body).encode("utf-8"), method="POST", headers={
            "Authorization": "Bearer " + chave, "Content-Type": "application/json", "model": modelo})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            with e:
                cod = e.code
            if cod == 429 and tent < 2:
                time.sleep(1.5 * (tent + 1))
                continue
            if cod == 402:
                raise ErroFala(503, "A voz do RADEON está sem crédito no momento.")
            raise ErroFala(502, f"O Fish Audio respondeu erro {cod}.")
        except (urllib.error.URLError, OSError):
            raise ErroFala(502, "O servidor não conseguiu falar com o Fish Audio.")
    raise ErroFala(503, "A voz está ocupada, tente de novo em instantes.")


def id_da_voz(txt):
    """Aceita o link da voz no site do Fish (fish.audio/m/<id>) ou so o id. \"\" se nao achar."""
    m = re.search(r"(?<![0-9a-f])([0-9a-f]{32})(?![0-9a-f])", str(txt or "").strip().lower())
    return m.group(1) if m else ""


class Fala:
    def __init__(self, chave, modelo="s3-pro", fish_fn=None, voz_fixa=""):
        self.chave = (chave or "").strip()
        self.voz_fixa = id_da_voz(voz_fixa)        # escolhida pelo dono do servidor: vale para todos
        self.modelo = modelo or "s3-pro"
        self.fish = fish_fn or (lambda t, v: fish_http(t, v, self.chave, self.modelo))
        self.lock = threading.Lock()
        self.cache = collections.OrderedDict()      # hash -> wav
        self.bytes = 0
        self.uso = {}                               # usuario_id -> [tempos]
        self.uso_total = collections.deque()        # todas as falas pagas (teto do servidor inteiro por dia)
        self.teto_dia = int(os.environ.get("FISH_TETO_DIA") or 1500)

    @property
    def ligada(self):
        return bool(self.chave)

    def _contar(self, uid):
        agora = time.time()
        while self.uso_total and agora - self.uso_total[0] >= 86400:
            self.uso_total.popleft()
        if len(self.uso_total) >= self.teto_dia:     # muitas contas juntas nao estouram a conta do Fish
            raise ErroFala(429, "A voz realista bateu o limite de hoje do servidor. Amanhã ela volta (até lá, voz do Windows).")
        if len(self.uso) > 5000:
            for k in [k for k, v in self.uso.items() if not v or agora - v[-1] >= 86400]:
                del self.uso[k]
        lst = [t for t in self.uso.get(uid, []) if agora - t < 86400]
        if len(lst) >= POR_DIA:
            raise ErroFala(429, "Você usou a voz demais hoje. Amanhã ela volta (até lá, voz do Windows).")
        if sum(1 for t in lst if agora - t < 3600) >= POR_HORA:
            raise ErroFala(429, "Muitas falas nesta hora. Daqui a pouco a voz volta.")
        lst.append(agora)
        self.uso[uid] = lst
        self.uso_total.append(agora)

    def gerar(self, uid, texto, voz_id):
        texto = " ".join(str(texto or "").split())
        voz_id = str(voz_id or "")
        if not self.ligada:
            raise ErroFala(503, "A voz realista ainda não foi ligada neste servidor.")
        if not texto:
            raise ErroFala(400, "Mande o texto da fala.")
        if len(texto) > MAX_TEXTO:
            raise ErroFala(400, f"Fala grande demais (máximo {MAX_TEXTO} letras).")
        if self.voz_fixa:
            voz_id = self.voz_fixa
        elif voz_id not in VOZES and not re.fullmatch(r"[0-9a-f]{32}", voz_id):     # qualquer voz da biblioteca do Fish
            raise ErroFala(400, "Voz desconhecida.")
        k = hashlib.sha1(f"{voz_id}|{self.modelo}|{texto}".encode("utf-8")).hexdigest()
        with self.lock:
            if k in self.cache:
                self.cache.move_to_end(k)
                return self.cache[k]
            self._contar(uid)
        pcm = self.fish(texto, voz_id)
        if not pcm or len(pcm) < 400:
            raise ErroFala(502, "O Fish Audio devolveu um áudio vazio.")
        wav = pcm_para_wav(pcm)
        with self.lock:
            self.cache[k] = wav
            self.bytes += len(wav)
            while self.cache and (len(self.cache) > CACHE_ITENS or self.bytes > CACHE_BYTES):
                _, velho = self.cache.popitem(last=False)
                self.bytes -= len(velho)
        return wav


def de_config(cfg=None):
    cfg = cfg or {}
    chave = os.environ.get("FISH_API_KEY") or cfg.get("fish_key") or ""
    if chave:
        try:
            from banco import limpar_segredo
            chave = limpar_segredo(chave, "FISH_API_KEY")
        except ImportError:
            chave = chave.strip()
    return Fala(chave, os.environ.get("FISH_MODELO") or cfg.get("fish_modelo") or "s3-pro",
                voz_fixa=os.environ.get("FISH_VOZ") or cfg.get("fish_voz") or "")
