# Atalho antigo: abre o RADEON (mesmo que o RADEON.pyw).
import os
import runpy

runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "RADEON.pyw"), run_name="__main__")
