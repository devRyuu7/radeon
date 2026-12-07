"""E-mails do RADEON: confirmar o e-mail da conta, recuperar a senha e o codigo de entrada (verificacao em 2 etapas).

Manda pelo Gmail com uma "senha de app" (Conta Google > Seguranca > Verificacao em 2 etapas > Senhas de app).
No Render: SMTP_USUARIO (o Gmail, ex.: radeon.app@gmail.com) e SMTP_SENHA (a senha de app, 16 letras).
No PC: "smtp_usuario" / "smtp_senha" no servidor/dados/config_servidor.json. Nunca no app nem no GitHub.
"""

import html
import os
import re
import smtplib
import ssl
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


ASSUNTOS = {
    "verificar": "Confirme seu e-mail no RADEON",
    "recuperar": "Recuperar sua senha do RADEON",
    "login": "Seu código para entrar no RADEON",
}
TEXTOS = {
    "verificar": "Use este código no RADEON para confirmar o seu e-mail.",
    "recuperar": "Alguém pediu para trocar a senha da sua conta. Se foi você, use este código no RADEON.",
    "login": "Use este código para terminar de entrar na sua conta.",
}


def montar(tipo, usuario, codigo):
    """(assunto, texto, html) do e-mail com o codigo."""
    assunto = ASSUNTOS[tipo]
    explica = TEXTOS[tipo]
    rodape = ("O código vale por 10 minutos. Se não foi você, ignore este e-mail"
              + (" e troque sua senha." if tipo == "login" else "."))
    texto = f"Olá, @{usuario}!\n\n{explica}\n\n    {codigo}\n\n{rodape}\n\n— RADEON"
    h = html.escape
    corpo = f"""<div style="background:#0b0b0d;padding:32px 0;font-family:Segoe UI,Arial,sans-serif">
<div style="max-width:440px;margin:0 auto;background:#151518;border:1px solid #2a2a30;border-radius:16px;padding:28px">
<div style="font-size:26px;font-weight:800;letter-spacing:1px;color:#f2f2f5">RADE<span style="color:#e0182d">ON</span></div>
<p style="color:#c8c8d0;font-size:15px;margin:18px 0 6px">Olá, <b style="color:#fff">@{h(usuario)}</b>!</p>
<p style="color:#a0a0aa;font-size:14px;margin:0 0 18px">{h(explica)}</p>
<div style="font-size:34px;font-weight:800;letter-spacing:10px;color:#fff;background:#0b0b0d;border:1px solid #e0182d;
border-radius:12px;text-align:center;padding:14px 0">{h(codigo)}</div>
<p style="color:#6a6a73;font-size:12px;margin:18px 0 0">{h(rodape)}</p>
</div></div>"""
    return assunto, texto, corpo


class Correio:
    def __init__(self, usuario="", senha="", nome="RADEON", envio_fn=None):
        self.usuario = (usuario or "").strip()
        self.senha = re.sub(r"\s+", "", senha or "")          # a senha de app vem com espacos: "abcd efgh ..."
        self.nome = nome
        self.envio = envio_fn or (lambda msg: smtp_gmail(self.usuario, self.senha, msg))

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
            raise ErroCorreio("Não consegui mandar o e-mail agora. Tente de novo em instantes.") from e


def de_config(cfg=None):
    cfg = cfg or {}
    return Correio(os.environ.get("SMTP_USUARIO") or cfg.get("smtp_usuario") or "",
                   os.environ.get("SMTP_SENHA") or cfg.get("smtp_senha") or "")
