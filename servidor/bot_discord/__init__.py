"""Ranking do Vertex no Discord (bot com botoes). Passo a passo para ligar: docs/DISCORD_BOT.md.

Tudo aqui e OPCIONAL: sem as variaveis DISCORD_* ou sem o Pillow instalado, o bot fica desligado e o resto do
servidor funciona exatamente como antes (nada daqui e importado no caminho normal das outras rotas).
"""
from bot_discord.config import Config, tem_modulo


def iniciar(servico, log=print, cfg=None, comecar_painel=True):
    """Liga o bot se der (guarda em servico.bot_discord). Devolve o bot ou None. Nunca levanta."""
    try:
        cfg = cfg or Config.do_ambiente()
        if not (cfg.app_id or cfg.chave_publica or cfg.token or cfg.canal or cfg.webhook):
            return None                                     # ninguem configurou: silencio
        if not (cfg.interacoes or cfg.painel):
            log("Aviso: bot do Discord desligado; falta(m): " + ", ".join(cfg.faltando()))
            return None
        if not tem_modulo("PIL"):
            log("Aviso: bot do Discord desligado: falta o Pillow. No Render, use o Build Command "
                "'pip install -r servidor/requirements.txt' (veja docs/DISCORD_BOT.md).")
            return None
        if cfg.faltando() and not cfg.webhook:
            log("Aviso: bot do Discord pela metade; falta(m): " + ", ".join(cfg.faltando()))
        if cfg.interacoes and not tem_modulo("nacl"):
            log("Aviso: PyNaCl nao instalado; conferindo as assinaturas do Discord em Python puro (mais lento).")
        from bot_discord.bot import BotDiscord
        bot = BotDiscord(servico, cfg, log=log)
        servico.bot_discord = bot
        if comecar_painel:
            bot.iniciar_painel()
            if cfg.token:                                   # bolinha verde: "Assistindo o ranking do Vertex"
                from bot_discord.gateway import Online
                bot.online = Online(cfg.token, log=log)
                bot.online.iniciar()
        return bot
    except Exception as e:       # o bot nunca impede o servidor de subir
        log(f"Aviso: bot do Discord nao ligou: {type(e).__name__}")
        return None
