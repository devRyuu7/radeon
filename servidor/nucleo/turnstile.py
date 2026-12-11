"""Anti-robo na criacao de conta (Cloudflare Turnstile, gratis).

Fica DESLIGADO ate o Render ter TURNSTILE_SITE_KEY e TURNSTILE_SECRET (painel do Cloudflare > Turnstile).
Ligado: o app abre a pagina /humano do servidor (o widget invisivel do Cloudflare), pega o token e manda junto
no POST /api/v1/contas; aqui o token e conferido no Cloudflare antes de criar a conta.
"""

import html
import json
import os
import urllib.parse
import urllib.request

URL_VERIFICAR = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def chave_site():
    return os.environ.get("TURNSTILE_SITE_KEY", "").strip()


def ligado():
    return bool(chave_site() and os.environ.get("TURNSTILE_SECRET", "").strip())


def conferir(token, ip=""):
    """True se o Cloudflare confirmou que e gente. Desligado = sempre True."""
    if not ligado():
        return True
    token = str(token or "").strip()
    if not token or len(token) > 4096:
        return False
    dados = {"secret": os.environ["TURNSTILE_SECRET"].strip(), "response": token}
    if ip and ip != "?":
        dados["remoteip"] = ip
    try:
        req = urllib.request.Request(URL_VERIFICAR, data=urllib.parse.urlencode(dados).encode(), method="POST")
        with urllib.request.urlopen(req, timeout=10) as r:
            return bool(json.loads(r.read().decode()).get("success"))
    except Exception:
        return False


def pagina():
    k = html.escape(chave_site(), quote=True)
    return f"""<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>Vertex · verificação</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
<style>body{{margin:0;height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#eee;font:14px system-ui}}
.c{{text-align:center}}h1{{font-size:16px;font-weight:600;margin:0 0 14px}}</style></head>
<body><div class="c"><h1>Só confirmando que você é gente 🙂</h1>
<div class="cf-turnstile" data-sitekey="{k}" data-theme="dark" data-callback="pronto"></div></div>
<script>function pronto(t){{location.replace('/humano/ok#'+encodeURIComponent(t));}}</script></body></html>"""
