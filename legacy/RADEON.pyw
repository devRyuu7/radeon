# Abre o RADEON sem janela de cmd. De dois cliques aqui.
# Primeiro a tela de carregamento (atualiza pelo GitHub, liga o servidor, puxa seus dados), depois o app.
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    import carregamento  # noqa: E402
    carregamento.rodar()
except Exception:  # a tela nunca impede o app de abrir
    pass
import app  # noqa: E402

app.main()
