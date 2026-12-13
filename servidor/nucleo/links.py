"""Links no chat da Comunidade: acha os links da mensagem e barra os perigosos.

1) regras locais (sempre): IP no lugar do dominio, dominio disfarcado (xn--), usuario@ no link, imitacao de
   Discord/Steam/Roblox, "nitro gratis" e arquivo executavel.
2) VirusTotal (se tiver a variavel VIRUSTOTAL_KEY no servidor): link que algum antivirus marca como perigoso e barrado.
   O resultado fica guardado 6 h pra nao gastar a cota (4 consultas por minuto na conta gratis).
"""
import base64
import ipaddress
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request

RE_URL = re.compile(r"(?i)\b(?:https?://|www\.)[^\s<>\"']{2,300}"
                    # sem http/www tambem conta (golpe.ru/nitro.exe passava sem conferir)
                    r"|\b[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){0,4}\.(?:com|net|org|ru|br|xyz|gg|io|co|info|top|site|"
                    r"online|app|me|tk|ml|ga|cf|gq|cc|ly|link|shop|click|live|store|pw|su|cn)\b(?:/[^\s<>\"']{0,300})?")
# sufixos de 2 partes: em loja-roblox.com.br o dominio de verdade e "loja-roblox.com.br", nao "com.br"
SUFIXOS_DUPLOS = {"com.br", "net.br", "org.br", "art.br", "blog.br", "co.uk", "org.uk", "com.ar", "com.mx", "com.co",
                  "co.jp", "com.au", "co.nz", "co.za", "com.tr", "com.pt", "co.in", "com.ru", "com.cn", "co.kr"}
OFICIAIS = {
    "discord": ("discord.com", "discord.gg", "discordapp.com", "discordapp.net", "discord.media", "discordcdn.com"),
    "steam": ("steamcommunity.com", "steampowered.com", "steamstatic.com", "steam.tv", "steamdb.info"),
    "roblox": ("roblox.com", "rbxcdn.com", "roblox.qq.com"),
}
EXECUTAVEIS = (".exe", ".scr", ".bat", ".cmd", ".msi", ".ps1", ".vbs", ".jar", ".com", ".pif", ".hta", ".lnk", ".apk")
ISCA = re.compile(r"(?i)(free|gratis|gift|claim|presente)[-_.]?(nitro|robux|skins?|steam)|nitro[-_.]?(free|gratis|gift)")

_cache = {}
_trava = threading.Lock()
_ult_vt = []
_vt_pessoa = {}          # quem -> tempos das consultas (uma pessoa sozinha nao gasta a cota de todo mundo)
VT_POR_PESSOA = 2        # consultas novas por minuto por pessoa


def urls(texto):
    vistos = []
    for u in RE_URL.findall(str(texto or "")):
        u = u.rstrip(".,;:!?)]}")
        if not u.lower().startswith("http"):
            u = "https://" + u
        if u not in vistos:
            vistos.append(u)
    return vistos[:5]


def _host(url):
    try:
        p = urllib.parse.urlsplit(url)
        return (p.hostname or "").lower(), p
    except ValueError:
        return "", None


def _dominio_de(host, base):
    return host == base or host.endswith("." + base)


def motivo_local(url):
    """Motivo pra barrar o link (texto) ou None."""
    host, p = _host(url)
    if not host or p is None:
        return "link quebrado"
    if "@" in (p.netloc or ""):
        return "link com usuário escondido (golpe comum)"
    try:
        ipaddress.ip_address(host.strip("[]"))
        return "link pra um IP em vez de site"
    except ValueError:
        pass
    if any(parte.startswith("xn--") for parte in host.split(".")):
        return "domínio disfarçado com letras parecidas"
    partes = host.split(".")
    n = 3 if ".".join(partes[-2:]) in SUFIXOS_DUPLOS else 2
    registravel = ".".join(partes[-n:])      # so o dominio de verdade (roblox.fandom.com nao e imitacao)
    for marca, ok in OFICIAIS.items():
        sem_pontos = registravel.replace("-", "").replace(".", "")
        parecido = marca in sem_pontos or marca.replace("o", "0") in sem_pontos or marca.replace("i", "1") in sem_pontos
        if parecido and not any(_dominio_de(host, d) for d in ok):
            return f"imitação de site do {marca.capitalize()}"
    if ISCA.search(url):
        return "isca de prêmio grátis"
    caminho = (p.path or "").lower()
    if caminho.endswith(EXECUTAVEIS):
        return "link direto pra programa (.exe e afins)"
    return None


def _vt_id(url):
    return base64.urlsafe_b64encode(url.encode()).decode().strip("=")


def virustotal(url, chave=None, timeout=4.0, quem=None):
    """'perigoso' | 'limpo' | None (sem chave, sem cota ou nunca analisado)."""
    chave = chave if chave is not None else os.environ.get("VIRUSTOTAL_KEY", "").strip()
    if not chave:
        return None
    agora = time.time()
    with _trava:
        c = _cache.get(url)
        if c and agora - c[0] < 6 * 3600:
            return c[1]
        while _ult_vt and agora - _ult_vt[0] > 60:
            _ult_vt.pop(0)
        if quem is not None:
            if len(_vt_pessoa) > 5000:
                for k in [k for k, v in _vt_pessoa.items() if not v or agora - v[-1] > 60]:
                    del _vt_pessoa[k]
            minhas = [x for x in _vt_pessoa.get(quem, ()) if agora - x < 60]
            if len(minhas) >= VT_POR_PESSOA:
                _vt_pessoa[quem] = minhas
                return "sem_cota"
            _vt_pessoa[quem] = minhas + [agora]
        if len(_ult_vt) >= 4:
            return "sem_cota"
        _ult_vt.append(agora)
    req = urllib.request.Request("https://www.virustotal.com/api/v3/urls/" + _vt_id(url), headers={"x-apikey": chave})
    res = None
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            st = json.loads(r.read())["data"]["attributes"]["last_analysis_stats"]
            res = "perigoso" if (st.get("malicious", 0) >= 1 or st.get("suspicious", 0) >= 2) else "limpo"
    except urllib.error.HTTPError as e:
        if e.code == 404:          # nunca analisado: manda analisar pra proxima vez
            try:
                dados = urllib.parse.urlencode({"url": url}).encode()
                urllib.request.urlopen(urllib.request.Request("https://www.virustotal.com/api/v3/urls", data=dados,
                                                              headers={"x-apikey": chave}), timeout=timeout).close()
            except Exception:
                pass
    except Exception:
        pass
    if res:
        with _trava:
            _cache[url] = (agora, res)
            if len(_cache) > 2000:
                for k in list(_cache)[:500]:
                    _cache.pop(k, None)
    return res


def conferir(texto, quem=None):
    """Levanta ValueError(motivo) se a mensagem tiver link perigoso."""
    for u in urls(texto):
        m = motivo_local(u)
        if m:
            raise ValueError(f"Link bloqueado ({m}): {_host(u)[0] or u[:40]}")
        vt = virustotal(u, quem=quem)
        if vt == "perigoso":
            raise ValueError(f"Link bloqueado: o VirusTotal marcou {_host(u)[0]} como perigoso.")
        if vt == "sem_cota":       # sem conferir nao passa (antes: 4 links bobos e o 5o, perigoso, entrava sem checar)
            raise ValueError("Muitos links novos agora; não deu pra conferir esse. Tenta de novo em 1 minuto.")
