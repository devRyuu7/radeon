"""Configuracao do bot do Discord (so variaveis de ambiente; nada de segredo no GitHub nem no app).

    DISCORD_APP_ID          id da aplicacao (Developer Portal > General Information)
    DISCORD_PUBLIC_KEY      chave publica (mesma tela) -> confere a assinatura dos cliques
    DISCORD_BOT_TOKEN       token do bot (Developer Portal > Bot) -> posta/edita a mensagem do ranking
    DISCORD_CANAL_RANKING   id do canal onde fica a mensagem fixa do ranking
    DISCORD_INTERVALO_MIN   (opcional) minutos entre as atualizacoes da mensagem fixa (padrao 10, minimo 2)
    DISCORD_AVISOS          (opcional) 0 = nao anunciar quem subiu (padrao 1)
    DISCORD_WEBHOOK_RANKING (opcional) link de um webhook do canal: sem bot nenhum, posta e vai atualizando UMA
                            mensagem com as 3 imagens (Competitivo, Foco, Faturamento) e os anuncios de quem subiu

Sem APP_ID + PUBLIC_KEY os botoes/comando ficam desligados; sem BOT_TOKEN + CANAL a mensagem fixa e os
anuncios ficam desligados. Sem Pillow instalado, tudo do Discord fica desligado (o resto do servidor nao muda).
"""
import importlib.util
import os
import re

RE_ID = re.compile(r"\d{5,25}")
RE_CHAVE = re.compile(r"[0-9a-fA-F]{64}")
RE_WEBHOOK = re.compile(r"https://(?:ptb\.|canary\.)?discord(?:app)?\.com/api(?:/v\d+)?/webhooks/(\d{5,25})/([A-Za-z0-9_\-]{20,200})/?")


def _webhook():
    """(id, token) do link do webhook, ou ("", "")."""
    m = RE_WEBHOOK.fullmatch((os.environ.get("DISCORD_WEBHOOK_RANKING") or "").strip())
    return (m.group(1), m.group(2)) if m else ("", "")


def _limpo(nome):
    # copiar do navegador as vezes traz espaco/quebra/invisivel: tokens e ids sao ASCII sem espaco
    return re.sub(r"[^A-Za-z0-9._\-]", "", os.environ.get(nome) or "")


def tem_modulo(nome):
    try:
        return importlib.util.find_spec(nome) is not None
    except (ImportError, ValueError):
        return False


class Config:
    def __init__(self, app_id="", chave_publica="", token="", canal="", intervalo_min=10.0, avisos=True, webhook=("", "")):
        self.webhook_id, self.webhook_token = webhook or ("", "")
        self.app_id = app_id if RE_ID.fullmatch(app_id or "") else ""
        self.chave_publica = (chave_publica or "").lower() if RE_CHAVE.fullmatch(chave_publica or "") else ""
        self.token = token or ""
        self.canal = canal if RE_ID.fullmatch(canal or "") else ""
        self.intervalo_min = max(2.0, float(intervalo_min or 10))
        self.avisos = bool(avisos)

    @classmethod
    def do_ambiente(cls):
        try:
            intervalo = float(os.environ.get("DISCORD_INTERVALO_MIN") or 10)
        except ValueError:
            intervalo = 10.0
        return cls(_limpo("DISCORD_APP_ID"), _limpo("DISCORD_PUBLIC_KEY"), _limpo("DISCORD_BOT_TOKEN"),
                   _limpo("DISCORD_CANAL_RANKING"), intervalo, (os.environ.get("DISCORD_AVISOS") or "1").strip() != "0",
                   _webhook())

    @property
    def webhook(self):
        return bool(self.webhook_id and self.webhook_token)

    @property
    def interacoes(self):
        return bool(self.app_id and self.chave_publica)

    @property
    def painel(self):
        return bool(self.token and self.canal) or self.webhook

    def faltando(self):
        """Nomes das variaveis que faltam (para o aviso no log; nunca mostra valores)."""
        f = []
        if not self.app_id:
            f.append("DISCORD_APP_ID")
        if not self.chave_publica:
            f.append("DISCORD_PUBLIC_KEY")
        if not self.token:
            f.append("DISCORD_BOT_TOKEN")
        if not self.canal:
            f.append("DISCORD_CANAL_RANKING")
        return f
