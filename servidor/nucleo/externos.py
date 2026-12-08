"""Roblox (so leitura de dados publicos) e o envio de avisos pro Discord."""
import json
import urllib.error
import urllib.parse
import urllib.request

from nucleo.constantes import MAX_FOTO
from nucleo.utilitarios import tipo_imagem


def _get_json(url, data=None, timeout=8):
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                 method="POST" if data is not None else "GET",
                                 headers={"Content-Type": "application/json", "Accept": "application/json",
                                          "User-Agent": "Comissoes3D-Ranking/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def roblox_buscar(usuario):
    """Nome de usuario do Roblox -> {'id', 'usuario', 'nome'} ou None se nao existir."""
    j = _get_json("https://users.roblox.com/v1/usernames/users",
                  {"usernames": [usuario], "excludeBannedUsers": True})
    data = j.get("data") or []
    if not data:
        return None
    d = data[0]
    return {"id": int(d["id"]), "usuario": d.get("name") or usuario, "nome": d.get("displayName") or d.get("name")}


def roblox_foto(roblox_id):
    """PNG 150x150 do rosto do avatar (ou None)."""
    j = _get_json(f"https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds={int(roblox_id)}"
                  f"&size=150x150&format=Png&isCircular=false")
    url = ((j.get("data") or [{}])[0]).get("imageUrl") or ""
    host = urllib.parse.urlparse(url).hostname or ""
    if not url.startswith("https://") or not host.endswith(".rbxcdn.com"):
        return None
    req = urllib.request.Request(url, headers={"User-Agent": "Comissoes3D-Ranking/1.0"})
    with urllib.request.urlopen(req, timeout=8) as r:
        dados = r.read(MAX_FOTO + 1)
    return dados if len(dados) <= MAX_FOTO and tipo_imagem(dados)[0] else None


def discord_postar(url, payload):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST", headers={
        "Content-Type": "application/json", "User-Agent": "DiscordBot (comissoes_3d_ranking, 1.0)"})
    with urllib.request.urlopen(req, timeout=10) as r:
        return r.status
