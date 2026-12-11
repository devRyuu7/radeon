"""E-mails do Vertex: confirmar o e-mail da conta, recuperar a senha e o codigo de entrada (verificacao em 2 etapas).

Manda pelo Gmail com uma "senha de app" (Conta Google > Seguranca > Verificacao em 2 etapas > Senhas de app).
No Render: SMTP_USUARIO (o Gmail, ex.: forum.vertexinc@gmail.com) e SMTP_SENHA (a senha de app, 16 letras).
No PC: "smtp_usuario" / "smtp_senha" no servidor/dados/config_servidor.json. Nunca no app nem no GitHub.
"""

import base64
import hashlib
import hmac
import html
import json
import os
import re
import smtplib
import ssl
import sys
import time
import urllib.error
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr

RE_EMAIL = re.compile(r"[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9.\-]{1,190}\.[A-Za-z]{2,24}")


class ErroCorreio(Exception):
    pass


def email_valido(txt):
    return bool(RE_EMAIL.fullmatch(str(txt or "").strip()))


def mascarar(email):
    """fulano@gmail.com -> fu****@gmail.com (para mostrar sem expor o e-mail inteiro)."""
    nome, _, dom = str(email or "").partition("@")
    if not dom:
        return ""
    return nome[:2] + "*" * max(2, len(nome) - 2) + "@" + dom


def smtp_gmail(usuario, senha, msg, timeout=20):
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context(), timeout=timeout) as s:
        s.login(usuario, senha)
        s.send_message(msg)


# O Render gratis bloqueia SMTP (portas 25/465/587). La o e-mail vai por HTTPS pro Worker do Cloudflare
# (cloudflare/correio), que entrega no Gmail. O pedido vai assinado com a senha de app (o Worker tem a mesma).
TOPO_EMAIL = "https://radeon-ranking.onrender.com/email-topo.png"
CARTEIRO_PADRAO = "https://vertex-correio.bjtwoxxx24.workers.dev"


def via_cloudflare(url, senha, msg, timeout=25):
    corpo = json.dumps({"para": str(msg["To"]),
                        "mensagem": base64.b64encode(msg.as_bytes(policy=msg.policy.clone(linesep="\r\n"))).decode()})
    ts = str(int(time.time()))
    assinatura = hmac.new(senha.encode(), (ts + "." + corpo).encode(), hashlib.sha256).hexdigest()
    req = urllib.request.Request(url, data=corpo.encode(), method="POST", headers={
        "Content-Type": "application/json", "X-Vertex-Ts": ts, "X-Vertex-Assinatura": assinatura,
        "User-Agent": "Vertex-servidor"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            r.read()
    except urllib.error.HTTPError as e:
        try:
            motivo = json.loads(e.read().decode()).get("erro", "")
        except Exception:
            motivo = ""
        raise OSError(f"carteiro do Cloudflare {e.code}: {motivo}") from e


ASSUNTOS = {
    "verificar": "Confirme seu e-mail no Vertex",
    "recuperar": "Recuperar sua senha do Vertex",
    "login": "Seu código para entrar no Vertex",
}
TEXTOS = {
    "verificar": "Use este código no Vertex para confirmar o seu e-mail.",
    "recuperar": "Alguém pediu para trocar a senha da sua conta. Se foi você, use este código no Vertex.",
    "login": "Use este código para terminar de entrar na sua conta.",
}


def montar(tipo, usuario, codigo):
    """(assunto, texto, html) do e-mail com o codigo."""
    assunto = ASSUNTOS[tipo]
    explica = TEXTOS[tipo]
    rodape = ("O código vale por 10 minutos. Se não foi você, ignore este e-mail"
              + (" e troque sua senha." if tipo == "login" else "."))
    texto = f"Olá, @{usuario}!\n\n{explica}\n\n    {codigo}\n\n{rodape}\n\n— Vertex"
    h = html.escape
    fonte = "Bahnschrift,'Segoe UI',Arial,sans-serif"
    corpo = f"""<div style="background:#0b0b0d;padding:28px 10px;font-family:{fonte}">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" width="100%" style="max-width:560px;margin:0 auto;background:#151518;border:1px solid #2a2a30;border-radius:6px;overflow:hidden">
<tr><td style="padding:0;line-height:0;background:#0f0f11"><img src="{TOPO_EMAIL}" width="560" alt="VERTEX INC." style="display:block;width:100%;max-width:560px;height:auto;border:0"></td></tr>
<tr><td style="height:4px;background:#FF7A1A;line-height:4px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:26px 28px 8px">
<p style="color:#ededf0;font-size:17px;font-weight:700;margin:0 0 6px;letter-spacing:.3px">Olá, <span style="color:#FF7A1A">@{h(usuario)}</span>!</p>
<p style="color:#a0a0aa;font-size:14px;line-height:1.5;margin:0 0 20px">{h(explica)}</p>
<div style="background:#0b0b0d;border:2px solid #FF7A1A;border-radius:4px;text-align:center;padding:16px 0;box-shadow:6px 6px 0 #000">
<span style="font-family:{fonte};font-size:38px;font-weight:800;letter-spacing:12px;color:#ffffff">{h(codigo)}</span></div>
<p style="color:#6a6a73;font-size:12px;line-height:1.5;margin:22px 0 0">{h(rodape)}</p>
</td></tr>
<tr><td style="padding:18px 28px 22px;color:#4a4a52;font-size:11px;letter-spacing:2px;font-weight:700">✛ VERTEX <span style="color:#FF7A1A">INC.</span></td></tr>
</table></div>"""
    return assunto, texto, corpo


class Correio:
    def __init__(self, usuario="", senha="", nome="Vertex", envio_fn=None, carteiro=""):
        self.usuario = (usuario or "").strip()
        self.senha = re.sub(r"\s+", "", senha or "")          # a senha de app vem com espacos: "abcd efgh ..."
        self.nome = nome
        if envio_fn:
            self.envio = envio_fn
        elif carteiro:
            self.envio = lambda msg: via_cloudflare(carteiro, self.senha, msg)
        else:
            self.envio = lambda msg: smtp_gmail(self.usuario, self.senha, msg)

    @property
    def ligado(self):
        return bool(self.usuario and self.senha)

    def enviar_codigo(self, para, tipo, usuario, codigo):
        if not self.ligado:
            raise ErroCorreio("O envio de e-mail ainda não foi ligado neste servidor.")
        assunto, texto, corpo = montar(tipo, usuario, codigo)
        msg = EmailMessage()
        msg["Subject"] = assunto
        msg["From"] = formataddr((self.nome, self.usuario))
        msg["To"] = para
        msg.set_content(texto)
        msg.add_alternative(corpo, subtype="html")
        try:
            self.envio(msg)
        except (smtplib.SMTPException, OSError) as e:
            sys.stderr.write(f"[correio] falhou mandar {tipo} para {mascarar(para)}: {type(e).__name__}: {e}\n")
            raise ErroCorreio("Não consegui mandar o e-mail agora. Tente de novo em instantes.") from e


def de_config(cfg=None):
    cfg = cfg or {}
    carteiro = os.environ.get("CORREIO_CLOUDFLARE") or (CARTEIRO_PADRAO if os.environ.get("RENDER") else "")
    return Correio(os.environ.get("SMTP_USUARIO") or cfg.get("smtp_usuario") or "",
                   os.environ.get("SMTP_SENHA") or cfg.get("smtp_senha") or "",
                   carteiro=carteiro.strip())
