"""Publica o RADEON-Instalador.exe no Supabase Storage (bucket PUBLICO "radeon-download").

O repositorio no GitHub e privado, entao os Releases nao servem para quem vai baixar. O link fixo para
divulgar e  https://radeon-ranking.onrender.com/baixar  (o servidor redireciona para o arquivo no Supabase).

    python empacotar/build.py                 -> gera empacotar/saida/RADEON-Instalador.exe
    python empacotar/publicar_instalador.py   -> manda pro Supabase (substitui o anterior)

Chave: variaveis SUPABASE_URL e SUPABASE_SECRET_KEY, ou servidor/dados/config_servidor.json deste PC.
So o instalador fica publico; a reserva do ranking continua no bucket privado.
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(AQUI)
BUCKET = "radeon-download"
NOME = "RADEON-Instalador.exe"


def url_publica(supabase_url):
    return f"{supabase_url.rstrip('/')}/storage/v1/object/public/{BUCKET}/{NOME}"


def _config():
    cfg = {}
    try:
        with open(os.path.join(RAIZ, "servidor", "dados", "config_servidor.json"), encoding="utf-8") as f:
            cfg = json.load(f)
    except (OSError, ValueError):
        pass
    url = (os.environ.get("SUPABASE_URL") or cfg.get("supabase_url") or "").strip().rstrip("/")
    chave = (os.environ.get("SUPABASE_SECRET_KEY") or cfg.get("supabase_secret_key") or "").strip()
    return url, chave


def _req(url, chave, metodo, caminho, dados=None, cab=None, timeout=300):
    h = {"apikey": chave, "Authorization": "Bearer " + chave, "User-Agent": "RADEON-Publicar/1.0"}
    h.update(cab or {})
    req = urllib.request.Request(url + caminho, data=dados, method=metodo, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        with e:
            return e.code, e.read()


def publicar(arquivo):
    url, chave = _config()
    if not url.startswith("https://") or not chave:
        sys.exit("Falta SUPABASE_URL e SUPABASE_SECRET_KEY (ou servidor/dados/config_servidor.json).")
    corpo = json.dumps({"id": BUCKET, "name": BUCKET, "public": True}).encode()
    st, resp = _req(url, chave, "POST", "/storage/v1/bucket", corpo, {"Content-Type": "application/json"})
    if st not in (200, 201) and b"already exists" not in resp.lower() and b"duplicate" not in resp.lower():
        sys.exit(f"Não consegui criar o bucket ({st}): {resp[:200]!r}")
    with open(arquivo, "rb") as f:
        dados = f.read()
    st, resp = _req(url, chave, "POST", f"/storage/v1/object/{BUCKET}/{urllib.parse.quote(NOME)}", dados,
                    {"Content-Type": "application/octet-stream", "x-upsert": "true", "Cache-Control": "max-age=60"})
    if st not in (200, 201):
        sys.exit(f"Upload recusado ({st}): {resp[:300]!r}")
    print(f"Publicado: {len(dados) / 1048576:.1f} MB")
    print("Link para divulgar: https://radeon-ranking.onrender.com/baixar")
    return url_publica(url)


if __name__ == "__main__":
    publicar(sys.argv[1] if len(sys.argv) > 1 else os.path.join(AQUI, "saida", NOME))
