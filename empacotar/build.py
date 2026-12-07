"""Gera o instalador do RADEON:  python empacotar/build.py   ->  empacotar/saida/RADEON-Instalador.exe

1. RADEON.exe (PyInstaller, pasta unica) com o Python + biblioteca padrao inteira + SDK do Claude (se tiver).
   O codigo do app NAO vai dentro do .exe: fica solto na pasta, para o atualizador trocar pelo GitHub.
2. payload.zip = RADEON.exe + _internal/ + arquivos do repositorio + .radeon_versao.json (versao = commit).
3. RADEON-Instalador.exe (um arquivo so) com a interface do instalador e o payload dentro.

No GitHub isso roda sozinho (.github/workflows/build.yml) e publica o instalador em Releases.
Precisa: pip install pyinstaller pillow  (anthropic opcional, para a IA vir junto)
"""

import importlib.util
import json
import os
import shutil
import subprocess
import sys
import time
import zipfile

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(AQUI)
SAIDA = os.path.join(AQUI, "saida")
TRAB = os.path.join(SAIDA, "_trabalho")
sys.path.insert(0, RAIZ)
import atualizador  # noqa: E402

# fora do .exe: coisas de teste/IDE/outros sistemas
FORA = {"idlelib", "turtledemo", "test", "tests", "ensurepip", "venv", "lib2to3", "pydoc_data", "distutils",
        "msilib", "curses", "readline", "tty", "pty", "termios", "grp", "pwd", "fcntl", "resource", "posix",
        "spwd", "crypt", "nis", "ossaudiodev", "syslog", "this", "antigravity", "turtle", "xxsubtype",
        "xxlimited", "xxlimited_35", "_xxtestfuzz", "_testcapi", "_testinternalcapi", "_testbuffer",
        "_testimportmultiple", "_testmultiphase", "_testsinglephase", "_testclinic", "_testlimitedcapi",
        "_testconsole", "_ctypes_test", "__phello__", "_scproxy", "_posixsubprocess", "_posixshmem"}
PACOTES = ["tkinter", "email", "http", "urllib", "xml", "json", "concurrent", "ctypes", "sqlite3", "importlib",
           "encodings", "logging", "html", "zoneinfo", "asyncio", "collections", "multiprocessing", "wsgiref",
           "unittest", "dbm", "zipfile", "pathlib", "sysconfig", "re", "string", "tomllib", "compression"]


def rodar(cmd, **kw):
    print(">", " ".join(c if " " not in c else f'"{c}"' for c in cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)


def arquivos_do_repo():
    """O que vai pra pasta instalada: tudo que esta no git (ou, sem git, tudo que nao e protegido)."""
    try:
        r = subprocess.run(["git", "-C", RAIZ, "ls-files", "-z"], capture_output=True, check=True)
        lista = [x for x in r.stdout.decode("utf-8").split("\0") if x]
    except (OSError, subprocess.CalledProcessError):
        lista = []
        for raiz, dirs, arqs in os.walk(RAIZ):
            rel_raiz = os.path.relpath(raiz, RAIZ).replace("\\", "/")
            dirs[:] = [d for d in dirs if d not in (".git", "build", "dist", "saida", "__pycache__")]
            for a in arqs:
                rel = a if rel_raiz == "." else f"{rel_raiz}/{a}"
                lista.append(rel)
    return sorted(x for x in lista if not atualizador.protegido(x) and os.path.isfile(os.path.join(RAIZ, x)))


def versao():
    sha = os.environ.get("GITHUB_SHA", "")
    if not sha:
        try:
            sha = subprocess.run(["git", "-C", RAIZ, "rev-parse", "HEAD"], capture_output=True, text=True,
                                 check=True).stdout.strip()
        except (OSError, subprocess.CalledProcessError):
            sha = ""
    return sha


def main():
    t0 = time.time()
    shutil.rmtree(TRAB, ignore_errors=True)
    os.makedirs(TRAB, exist_ok=True)
    ico = os.path.join(RAIZ, "radeon.ico")
    if not os.path.exists(ico):
        rodar([sys.executable, os.path.join(AQUI, "icone.py")])

    # 1) RADEON.exe
    ocultos = sorted(m for m in sys.stdlib_module_names
                     if not m.startswith("_") and m not in FORA and importlib.util.find_spec(m) is not None)
    cmd = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--windowed", "--onedir",
           "--name", "RADEON", "--icon", ico, "--distpath", os.path.join(TRAB, "dist"),
           "--workpath", os.path.join(TRAB, "build"), "--specpath", TRAB]
    for m in ocultos:
        cmd += ["--hidden-import", m]
    for p in PACOTES:
        if importlib.util.find_spec(p) is not None:
            cmd += ["--collect-submodules", p]
    if importlib.util.find_spec("anthropic") is not None:
        cmd += ["--collect-submodules", "anthropic", "--collect-data", "anthropic"]
        print("SDK do Claude vai junto (IA funciona na versão instalada)")
    else:
        print("AVISO: anthropic não instalado; a versão instalada fica sem IA (pip install anthropic)")
    if importlib.util.find_spec("PIL") is not None:
        cmd += ["--collect-submodules", "PIL"]
        print("Pillow vai junto (imagem do tema e prévia da tela pros amigos)")
    else:
        print("AVISO: Pillow não instalado; sem imagem de tema e sem prévia da tela (pip install pillow)")
    # fora: numpy (o Pillow puxa junto, o app nao usa) e o AVIF do Pillow -> instalador cabe nos 50 MB do Supabase
    cmd += ["--exclude-module", "numpy", "--exclude-module", "PIL._avif", "--exclude-module", "PIL.AvifImagePlugin"]
    rodar(cmd + [os.path.join(AQUI, "radeon_exe.py")])
    exe_dir = os.path.join(TRAB, "dist", "RADEON")

    # 2) payload.zip
    sha = versao()
    arquivos = arquivos_do_repo()
    payload = os.path.join(TRAB, "payload.zip")
    with zipfile.ZipFile(payload, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for raiz, _, arqs in os.walk(exe_dir):
            for a in arqs:
                p = os.path.join(raiz, a)
                z.write(p, os.path.relpath(p, exe_dir).replace("\\", "/"))
        for rel in arquivos:
            z.write(os.path.join(RAIZ, rel), rel)
        z.writestr(atualizador.ARQ_VERSAO, json.dumps({"sha": sha, "quando": time.strftime("%Y-%m-%d %H:%M"),
                                                       "arquivos": arquivos}, indent=1))
    print(f"payload: {len(arquivos)} arquivos do app, versão {sha[:7] or '?'}, "
          f"{os.path.getsize(payload) / 1048576:.1f} MB")

    # 3) instalador
    sep = ";" if os.name == "nt" else ":"
    rodar([sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--windowed", "--onefile",
           "--name", "RADEON-Instalador", "--icon", ico, "--distpath", SAIDA,
           "--workpath", os.path.join(TRAB, "build_inst"), "--specpath", TRAB,
           "--add-data", f"{payload}{sep}.", "--add-data", f"{ico}{sep}.",
           "--add-data", f"{os.path.join(RAIZ, 'radeon.png')}{sep}.",
           os.path.join(AQUI, "instalador_radeon.py")])
    final = os.path.join(SAIDA, "RADEON-Instalador.exe")
    print(f"\nPRONTO: {final}  ({os.path.getsize(final) / 1048576:.1f} MB, {time.time() - t0:.0f}s)")


if __name__ == "__main__":
    main()
