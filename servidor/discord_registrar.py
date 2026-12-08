"""Registra o comando /ranking do bot do RADEON no Discord (rode uma vez; rodar de novo so atualiza).

    set DISCORD_APP_ID=...            (PowerShell: $env:DISCORD_APP_ID="...")
    set DISCORD_BOT_TOKEN=...
    python servidor/discord_registrar.py                 -> comando global (pode levar alguns minutos para aparecer)
    python servidor/discord_registrar.py --servidor ID   -> so no seu servidor do Discord (aparece na hora)

Le os valores do ambiente; nunca mostra o token. Passo a passo completo: docs/DISCORD_BOT.md.
"""
import argparse
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bot_discord.config import Config  # noqa: E402
from bot_discord.rest import ErroDiscord, Rest  # noqa: E402

COMANDOS = [{
    "name": "ranking", "type": 1, "description": "Mostra o ranking do RADEON (Competitivo, Foco ou Faturamento)",
    "options": [
        {"type": 3, "name": "aba", "description": "Qual ranking mostrar primeiro", "required": False,
         "choices": [{"name": "Competitivo", "value": "competitivo"}, {"name": "Foco", "value": "foco"},
                     {"name": "Faturamento", "value": "faturamento"}]},
        {"type": 3, "name": "periodo", "description": "Período (Foco e Faturamento)", "required": False,
         "choices": [{"name": "Este mês", "value": "mes"}, {"name": "Mês passado", "value": "anterior"},
                     {"name": "Geral", "value": "total"}]},
    ],
}]


def main():
    ap = argparse.ArgumentParser(description="Registra o /ranking do bot do RADEON")
    ap.add_argument("--servidor", default=os.environ.get("DISCORD_GUILD_ID") or "",
                    help="id do servidor (guild) do Discord: registra so nele e aparece na hora")
    a = ap.parse_args()
    cfg = Config.do_ambiente()
    falta = [n for n in ("DISCORD_APP_ID", "DISCORD_BOT_TOKEN") if n in cfg.faltando()]
    if falta:
        print("Faltam as variáveis: " + ", ".join(falta) + " (veja docs/DISCORD_BOT.md).")
        return 2
    guild = re.sub(r"\D", "", a.servidor or "")
    caminho = f"/applications/{cfg.app_id}" + (f"/guilds/{guild}" if guild else "") + "/commands"
    try:
        r = Rest(cfg.token).pedir("PUT", caminho, COMANDOS)
    except ErroDiscord as e:
        print(f"O Discord recusou: {e}")
        if e.status == 401:
            print("Confira o DISCORD_BOT_TOKEN (Developer Portal > Bot > Reset Token).")
        return 1
    nomes = ", ".join("/" + c.get("name", "?") for c in (r or []))
    print(f"Pronto: {nomes or 'nenhum comando'} registrado " + (f"no servidor {guild}." if guild else "globalmente."))
    return 0


if __name__ == "__main__":
    sys.exit(main())
