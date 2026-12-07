"""Vira o RADEON.exe da versao instalada (PyInstaller, pasta unica).

O .exe so carrega o Python; o codigo do app (.py) fica solto na pasta de instalacao, por isso o atualizador
consegue trocar o app pelo GitHub sem precisar de outro instalador.

  RADEON.exe                      abre o app (tela de carregamento + painel)
  RADEON.exe --script X.py ...    roda um script da pasta (o servidor do ranking usa isso)
"""

import os
import runpy
import sys

if getattr(sys, "frozen", False):
    PASTA = os.path.dirname(os.path.abspath(sys.executable))
else:                                                       # testando sem compilar: python empacotar/radeon_exe.py
    PASTA = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

for _n in ("stdout", "stderr"):                            # .exe sem console: print nao pode quebrar
    if getattr(sys, _n) is None:
        setattr(sys, _n, open(os.devnull, "w", encoding="utf-8"))
os.chdir(PASTA)
sys.path.insert(0, PASTA)
args = sys.argv[1:]

if args[:1] == ["--script"] and len(args) > 1:
    script = os.path.abspath(args[1])
    sys.argv = [script] + args[2:]
    sys.path.insert(0, os.path.dirname(script))
    os.chdir(os.path.dirname(script))
    runpy.run_path(script, run_name="__main__")
else:
    runpy.run_path(os.path.join(PASTA, "RADEON.pyw"), run_name="__main__")
