"""Servidor do RANKING do Comissoes 3D: contas, perfil, ranking mensal e API para integrar.

So usa a biblioteca padrao do Python (nada para instalar). Opcional: o bot do Discord (docs/DISCORD_BOT.md) usa
Pillow + PyNaCl (servidor/requirements.txt); sem eles ele so fica desligado.

    python rank_server.py                       -> http://127.0.0.1:8765
    python rank_server.py --host 0.0.0.0 --porta 8765 --dados C:\\pasta\\dos\\dados

Documentacao da API: docs/API.md (na raiz do repositorio). Pagina publica do ranking: GET /
Na internet, rode atras de HTTPS (Render, Railway, Caddy, nginx...): senhas e tokens viajam no corpo/cabecalho.

Este arquivo e so o ponto de entrada: as regras de negocio estao em nucleo/ e as rotas HTTP em api/.
"""
import os
import sys

PASTA = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, PASTA)

import banco  # noqa: E402  (SQLite local ou Turso; migrar_para_turso.py usa esse re-export)
from nucleo.constantes import ADMIN_USUARIO, SCHEMA  # noqa: E402  (teste_servidor.py/migrar_para_turso.py usam)
from nucleo.servico import Servico  # noqa: E402  (teste_servidor.py importa direto daqui)
from nucleo.utilitarios import mes_atual  # noqa: E402  (teste_servidor.py importa direto daqui)
from api.despachante import criar_servidor, main  # noqa: E402  (teste_servidor.py importa direto daqui)
from api import rotas  # noqa: E402, F401  (so importar ja registra as rotas em api.despachante.ROTAS)

if __name__ == "__main__":
    main()
