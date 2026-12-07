"""Voz do RADEON: fala com Fish Audio (TTS) e, sem chave/sem internet, com a voz do Windows.

- A voz e sorteada pelo NOME do dono da conta: nome de homem -> voz masculina, de mulher -> feminina
  (sempre a mesma voz para a mesma pessoa). Da pra trocar em Ajustes.
- Uma fala por vez (fila), com cache em disco: a mesma frase nao gasta credito duas vezes.
- Tudo em thread: o app nunca trava esperando audio.
"""

import ctypes
import hashlib
import io
import json
import os
import queue
import subprocess
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.request
import wave

try:
    import winsound
except ImportError:          # fora do Windows: sem som
    winsound = None

FISH_URL = "https://api.fish.audio/v1/tts"
TAXA = 24000

# Vozes genericas em PT-BR da biblioteca do Fish (sem imitacao de pessoas reais ou personagens).
# Conferidas pelo tom: femininas ~235-270 Hz, masculinas ~120-160 Hz.
VOZES = {
    "F": [("0e26d2df0d0848e3b34099bfb55fd6ea", "Beatriz"), ("302d4d27c9344460a815ee46efdd5cf0", "Mulher"),
          ("2d37e2c0457740079ed9eb1ddcaf0630", "Menina do grupo"), ("148da69cf74b4530b1c41d5c1e87c688", "Mulher comum"),
          ("5b5a485751824c1993e210602cee16cb", "Voz feminina"), ("eb81775a43bc469dafda02de59d13cb7", "Julia"),
          ("85a38b8e90444d358329dd156d650a4b", "Myra"), ("ceaf7f569bef42c7bd322d88e3a356b7", "Clara")],
    "M": [("0ffee1af32254090b3630823baade12b", "Rafael"), ("7344de0f70a84483975a5163f2a21837", "Caio"),
          ("d8178b2723e845d2a3995fe99112faa5", "Narrador"), ("0ba1afd27db44eb2b4cb27fd331b93aa", "Bruno"),
          ("a7f67c4e2d94440aad9c5a82365d9d92", "Alex")],
}

PADRAO = {"ligada": True, "fish_key": "", "fish_modelo": "s3-pro", "genero_voz": "auto", "voz_id": "",
          "frequencia": "normal", "ia_key": "", "ia_ligada": False}

# ---------------------------------------------------------------- nome -> genero
_FEM_SEM_A = {"raquel", "isabel", "mabel", "beatriz", "ines", "rute", "ruth", "carmen", "ester", "esther", "liz",
              "alice", "lais", "thais", "tais", "iris", "miriam", "agnes", "gisele", "michele", "nicole", "simone",
              "denise", "elaine", "aline", "rachel", "sophie", "emily", "kelly", "nathaly", "nataly", "evelyn",
              "jennifer", "karen", "lauren", "megan", "pietra", "yasmin", "jasmin", "ingrid", "suellen", "ellen",
              "helen", "hellen", "irene", "lourdes", "mercedes", "dolores", "lucy", "nancy", "betty", "sabrina",
              "joyce", "rose", "ivy", "noemi", "abigail", "zoe", "chloe", "eloise", "manu", "babi", "bel", "lu",
              "mel", "dani", "gabi", "isa", "bia", "duda", "nath", "carol", "cris", "lari", "vivi", "ju", "rafa"}
_MASC_COM_A = {"luca", "lucca", "nicola", "joshua", "mustafa", "andrea", "sasha", "misha", "nikita", "jonah",
               "elisha", "noa", "juca", "zeca", "tuca", "dudu", "kaka", "jota", "costa", "batista", "garcia"}
_AMBOS = {"rafa", "dani", "cris", "gabi", "lu", "ju", "isa"}      # apelidos que servem pros dois: nao decide
_FEM_FINAIS = ("ane", "ine", "elle", "ele", "ise", "ice", "iane", "ene", "ly", "lyn", "ynn", "ah", "ete", "ette")


def _plano(t):
    t = unicodedata.normalize("NFKD", (t or "").lower())
    return "".join(c for c in t if not unicodedata.combining(c))


def primeiro_nome(nome):
    for parte in _plano(nome).replace("_", " ").replace(".", " ").split():
        p = "".join(c for c in parte if c.isalpha())
        if len(p) >= 2:
            return p
    return ""


def genero_do_nome(nome):
    """'M', 'F' ou None (nao da pra saber)."""
    n = primeiro_nome(nome)
    if not n or n in _AMBOS:
        return None
    if n in _FEM_SEM_A:
        return "F"
    if n in _MASC_COM_A:
        return "M"
    if n.endswith("a"):
        return "F"
    if n.endswith(_FEM_FINAIS):
        return "F"
    if len(n) >= 3:
        return "M"
    return None


def escolher_voz(usuario, genero):
    """Sorteio fixo: a mesma pessoa sempre cai na mesma voz."""
    pool = VOZES.get(genero) or (VOZES["F"] + VOZES["M"])
    h = int(hashlib.sha1(("radeon:" + (usuario or "").lower()).encode()).hexdigest(), 16)
    return pool[h % len(pool)]


def nome_da_voz(vid):
    for g, lst in VOZES.items():
        for i, n in lst:
            if i == vid:
                return n, g
    return "personalizada", None


# ---------------------------------------------------------------- audio
def pcm_para_wav(pcm, taxa=TAXA):
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(taxa)
        w.writeframes(pcm)
    return b.getvalue()


class ErroVoz(Exception):
    pass


def _mci(cmd):
    buf = ctypes.create_unicode_buffer(256)
    r = ctypes.windll.winmm.mciSendStringW(cmd, buf, 255, 0)
    return r, buf.value


def tocar_wav(arq, continuar=lambda: True):
    """Toca um .wav pelo MCI (canal proprio: nao corta os sons do app). Bloqueia; para se continuar() der False."""
    alias = "rdnvoz%d" % threading.get_ident()
    if os.name != "nt" or _mci(f'open "{arq}" type waveaudio alias {alias}')[0] != 0:
        if winsound:
            winsound.PlaySound(arq, winsound.SND_FILENAME | winsound.SND_NODEFAULT)
        return
    try:
        if _mci(f"play {alias}")[0] != 0:
            return
        fim = time.time() + 120
        while time.time() < fim and continuar():
            r, modo = _mci(f"status {alias} mode")
            if r != 0 or modo != "playing":
                break
            time.sleep(0.08)
        _mci(f"stop {alias}")
    finally:
        _mci(f"close {alias}")


def fish_tts(texto, chave, voz_id, modelo="s3-pro", timeout=40):
    body = {"text": texto, "format": "pcm", "sample_rate": TAXA, "latency": "normal", "normalize": True}
    if voz_id:
        body["reference_id"] = voz_id
    for tent in range(4):
        req = urllib.request.Request(FISH_URL, data=json.dumps(body).encode("utf-8"), method="POST", headers={
            "Authorization": "Bearer " + chave, "Content-Type": "application/json", "model": modelo or "s3-pro"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                pcm = r.read()
            if len(pcm) < 400:
                raise ErroVoz("o Fish devolveu um áudio vazio")
            return pcm_para_wav(pcm)
        except urllib.error.HTTPError as e:
            with e:
                codigo = e.code
            if codigo == 429 and tent < 3:
                time.sleep(1.5 * (tent + 1))
                continue
            if codigo in (401, 403):
                raise ErroVoz("chave do Fish inválida")
            if codigo == 402:
                raise ErroVoz("sem crédito no Fish")
            raise ErroVoz(f"o Fish respondeu erro {codigo}")
        except (urllib.error.URLError, OSError) as e:
            raise ErroVoz("sem conexão com o Fish") from e
    raise ErroVoz("o Fish está ocupado (muitas falas seguidas)")


_PS_FALA = r"""
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::$env:RADEON_GEN, [System.Speech.Synthesis.VoiceAge]::Adult, 0, [Globalization.CultureInfo]'pt-BR') } catch {}
$s.Rate = 1
$s.Speak($env:RADEON_TXT)
"""


def fala_windows(texto, genero):
    """Voz do Windows (reserva). Bloqueia ate terminar."""
    env = dict(os.environ, RADEON_TXT=texto, RADEON_GEN="Female" if genero == "F" else "Male")
    subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
                    _PS_FALA], env=env, capture_output=True, timeout=90,
                   creationflags=0x08000000 if sys.platform == "win32" else 0)


# ---------------------------------------------------------------- motor
class Voz:
    def __init__(self, pasta, ao_status=None):
        self.pasta = pasta
        self.path = os.path.join(pasta, "voz.json")
        self.cache = os.path.join(pasta, "voz_cache")
        self.cfg = dict(PADRAO)
        try:
            with open(self.path, encoding="utf-8") as f:
                self.cfg.update(json.load(f))
        except (OSError, ValueError):
            pass
        self.usuario, self.genero_dono = "", None
        self.fila = queue.Queue()
        self.falando = False
        self.ultimo_erro = ""
        self.motor = ""                 # "fish" ou "windows" (ultima fala)
        self.servidor = None            # funcao(texto, voz_id) -> wav: voz do Fish pelo servidor do RADEON
        self.ao_status = ao_status      # funcao(msg) chamada da thread de audio
        self._gen = 0                   # muda ao "calar": descarta falas antigas da fila
        threading.Thread(target=self._loop, daemon=True).start()

    # ---- config
    def salvar(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.cfg, f, indent=2, ensure_ascii=False)
        os.replace(tmp, self.path)

    def definir_dono(self, usuario, nome):
        self.usuario = usuario or ""
        self.genero_dono = genero_do_nome(nome) or genero_do_nome(usuario)

    def genero_voz(self):
        g = self.cfg.get("genero_voz", "auto")
        if g == "masculina":
            return "M"
        if g == "feminina":
            return "F"
        return self.genero_dono

    def voz_atual(self):
        """(id, nome, genero)"""
        if self.cfg.get("voz_id"):
            n, g = nome_da_voz(self.cfg["voz_id"])
            return self.cfg["voz_id"], n, g
        g = self.genero_voz()
        vid, n = escolher_voz(self.usuario, g)
        return vid, n, nome_da_voz(vid)[1]

    # ---- falar
    def falar(self, texto, forcar=False):
        texto = " ".join((texto or "").split())[:600]
        if not texto or (not self.cfg.get("ligada", True) and not forcar):
            return False
        self.fila.put((self._gen, texto))
        return True

    def calar(self):
        self._gen += 1                  # a fala atual para no proximo instante e a fila e descartada

    def _arquivo(self, vid, texto):
        os.makedirs(self.cache, exist_ok=True)
        h = hashlib.sha1(f"{vid}|{self.cfg.get('fish_modelo')}|{texto}".encode()).hexdigest()[:20]
        return os.path.join(self.cache, h + ".wav")

    def _limpar_cache(self, maximo=250):
        try:
            arqs = sorted((os.path.join(self.cache, f) for f in os.listdir(self.cache) if f.endswith(".wav")),
                          key=os.path.getmtime)
            for a in arqs[:-maximo]:
                os.remove(a)
        except OSError:
            pass

    def _loop(self):
        while True:
            gen, texto = self.fila.get()
            if gen != self._gen:
                continue
            self.falando = True
            try:
                self._tocar(texto, gen)
            except Exception as e:          # nunca derruba a thread
                self.ultimo_erro = str(e)
            finally:
                self.falando = False

    def realista(self):
        """True se a voz do Fish esta disponivel (pelo servidor do RADEON ou por uma chave propria)."""
        return bool(winsound and (self.servidor or (self.cfg.get("fish_key") or "").strip()))

    def _gerar(self, texto, vid):
        chave = (self.cfg.get("fish_key") or "").strip()
        if chave:                                    # chave propria (desenvolvimento): fala direto com o Fish
            return fish_tts(texto, chave, vid, self.cfg.get("fish_modelo"))
        try:
            return self.servidor(texto[:400], vid)
        except Exception as e:
            msg = getattr(e, "msg", "") or str(e)
            raise ErroVoz(msg or "o servidor não mandou a voz") from e

    def _tocar(self, texto, gen=None):
        vid, _, g = self.voz_atual()
        if self.realista():
            arq = self._arquivo(vid, texto)
            try:
                if not os.path.exists(arq):
                    dados = self._gerar(texto, vid)
                    with open(arq + ".tmp", "wb") as f:
                        f.write(dados)
                    os.replace(arq + ".tmp", arq)
                    self._limpar_cache()
                else:
                    os.utime(arq)
                self.motor, self.ultimo_erro = "fish", ""
                tocar_wav(arq, lambda: gen is None or gen == self._gen)
                return
            except ErroVoz as e:
                self.ultimo_erro = str(e)
                if self.ao_status:
                    self.ao_status(f"voz: {e} — usando a voz do Windows")
        self.motor = "windows"
        fala_windows(texto, g or self.genero_dono)
