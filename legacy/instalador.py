"""Instala o add-on do Comissoes 3D no Blender com um clique (Steam ou normal).

Copia comissoes_addon.py para  %APPDATA%\\Blender Foundation\\Blender\\<versao>\\scripts\\addons\\
e coloca um scriptzinho em  ...\\scripts\\startup\\  que liga o add-on sozinho quando o Blender abre.
Assim nao precisa passar por Edit > Preferences > Add-ons.
"""

import os
import re
import shutil
import subprocess

ADDON_NAME = "comissoes_addon"
STARTUP_NAME = "comissoes_3d_ativar.py"

STARTUP_CODE = '''# Criado pelo app Comissoes 3D: liga o add-on "Comissoes 3D (conector)" sozinho ao abrir o Blender.
# Para tirar: botao "Remover do Blender" no app (ou apague este arquivo e o comissoes_addon.py).
import bpy


def _ativar():
    try:
        import addon_utils
        if "comissoes_addon" not in bpy.context.preferences.addons:
            addon_utils.enable("comissoes_addon", default_set=True, persistent=True)
            print("[Comissoes 3D] add-on ligado")
    except Exception as e:
        print("[Comissoes 3D] nao consegui ligar o add-on:", e)
    return None


def register():
    bpy.app.timers.register(_ativar, first_interval=0.5, persistent=True)


def unregister():
    pass
'''


def config_root():
    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    return os.path.join(base, "Blender Foundation", "Blender")


def versoes(root=None):
    """Versoes do Blender que ja foram abertas neste PC (pastas tipo 4.5, 5.0...)."""
    root = root or config_root()
    if not os.path.isdir(root):
        return []
    vs = [d for d in os.listdir(root) if re.fullmatch(r"\d+\.\d+", d) and os.path.isdir(os.path.join(root, d))]
    vs = [v for v in vs if tuple(map(int, v.split("."))) >= (2, 93)]
    return sorted(vs, key=lambda v: tuple(map(int, v.split("."))))


def _paths(root, v):
    scripts = os.path.join(root, v, "scripts")
    return (os.path.join(scripts, "addons", ADDON_NAME + ".py"),
            os.path.join(scripts, "startup", STARTUP_NAME))


def instalado_em(root=None):
    root = root or config_root()
    return [v for v in versoes(root) if all(os.path.exists(p) for p in _paths(root, v))]


def instalar(addon_src, root=None):
    """Instala em todas as versoes encontradas. Retorna a lista de versoes."""
    root = root or config_root()
    feitas = []
    for v in versoes(root):
        addon_dst, startup_dst = _paths(root, v)
        os.makedirs(os.path.dirname(addon_dst), exist_ok=True)
        os.makedirs(os.path.dirname(startup_dst), exist_ok=True)
        shutil.copyfile(addon_src, addon_dst)
        with open(startup_dst, "w", encoding="utf-8") as f:
            f.write(STARTUP_CODE)
        feitas.append(v)
    return feitas


def remover(root=None):
    root = root or config_root()
    feitas = []
    for v in versoes(root):
        for p in _paths(root, v):
            if os.path.exists(p):
                os.remove(p)
                feitas.append(v)
    return sorted(set(feitas))


def desatualizado(addon_src, root=None):
    """Versoes onde o add-on instalado e diferente do arquivo atual do app."""
    root = root or config_root()
    try:
        novo = open(addon_src, "rb").read()
    except OSError:
        return []
    out = []
    for v in instalado_em(root):
        try:
            if open(_paths(root, v)[0], "rb").read() != novo:
                out.append(v)
        except OSError:
            pass
    return out


def blender_aberto():
    try:
        r = subprocess.run(["tasklist", "/FI", "IMAGENAME eq blender.exe", "/NH"], capture_output=True, text=True,
                           timeout=10, creationflags=0x08000000)
        return "blender.exe" in r.stdout.lower()
    except Exception:
        return False
