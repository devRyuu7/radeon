"""Atualizacao do app pelo servidor do RADEON (o repositorio no GitHub e privado).

O servidor no Render roda a partir do proprio repositorio, entao ele ja tem o codigo da versao publicada:
    GET /api/v1/app/versao   -> {"sha": commit}                 (publico, so o numero da versao)
    GET /api/v1/app/pacote   -> ZIP com o codigo dessa versao   (publico: todo mundo que usa atualiza)
O app (atualizador.py) usa isso no lugar do GitHub. Nenhuma chave do GitHub vai dentro do app.
"""

import io
import os
import subprocess
import threading
import zipfile

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# nunca entra no pacote: dados do servidor, git, ambientes, caches e qualquer coisa com cara de segredo
PASTAS_FORA = {".git", ".github", ".venv", "venv", "env", "node_modules", "__pycache__", ".pytest_cache",
               "_versao_anterior", "_atualizando", "voz_cache", "saida", "build", "dist"}
CAMINHOS_FORA = ("servidor/dados/",)

# o atualizador antigo (app.py/RADEON.pyw) e o do Electron esperam esses arquivos na raiz do zip,
# mas aqui no repositorio eles moraram pra pastas proprias: achata de volta na hora de empacotar
ACHATAR_PREFIXOS = ("legacy/", "addon/")
ARQUIVOS_FORA = {"dados.json", "config.json", "conta.json", "voz.json", "memoria.json", "projetos.json",
                 "erro.log", ".radeon_versao.json", ".env"}
EXTENSOES_FORA = (".pyc", ".pyo", ".db", ".db-journal", ".db-wal", ".sqlite", ".log", ".tmp", ".zip", ".exe",
                  ".pem", ".key")

_lock = threading.Lock()
_cache = {}


def versao(raiz=RAIZ):
    sha = (os.environ.get("RENDER_GIT_COMMIT") or os.environ.get("VERTEX_COMMIT") or "").strip()
    if sha:
        return sha
    try:
        r = subprocess.run(["git", "-C", raiz, "rev-parse", "HEAD"], capture_output=True, text=True, timeout=10)
        if r.returncode == 0:
            return r.stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        pass
    return _versao_do_conteudo(raiz)


def _versao_do_conteudo(raiz):
    """Sem git nem RENDER_GIT_COMMIT (ex.: Fly.io): a versao vira o hash dos arquivos que vao no pacote.
    Muda so quando o pacote muda, entao o app atualiza na hora certa do mesmo jeito."""
    if "conteudo" in _cache:
        return _cache["conteudo"]
    import hashlib
    h = hashlib.sha1()
    for topo in PASTAS_DENTRO:
        base = os.path.join(raiz, topo)
        for pasta, subs, arqs in os.walk(base):
            subs.sort()
            for nome in sorted(arqs):
                cam = os.path.join(pasta, nome)
                rel = os.path.relpath(cam, raiz).replace("\\", "/")
                if fora(rel):
                    continue
                try:
                    with open(cam, "rb") as f:
                        h.update(rel.encode() + b"\0" + f.read() + b"\0")
                except OSError:
                    continue
    v = h.hexdigest() if h.digest() != hashlib.sha1().digest() else ""
    _cache["conteudo"] = v
    return v


# so o que o app precisa vai no pacote publico (antes ia o repositorio inteiro: servidor, cloudflare, n8n, docs...)
PASTAS_DENTRO = ("electron/", "legacy/", "addon/")


def fora(rel):
    rel = rel.replace("\\", "/")
    if not rel.startswith(PASTAS_DENTRO):
        return True
    partes = rel.split("/")
    if any(p in PASTAS_FORA for p in partes[:-1]):
        return True
    nome = partes[-1]
    return (rel.startswith(CAMINHOS_FORA) or nome in ARQUIVOS_FORA or nome.lower().endswith(EXTENSOES_FORA)
            or nome.startswith(".env"))


def montar_zip(raiz=RAIZ, sha=None):
    """ZIP no mesmo formato do GitHub (uma pasta raiz com tudo dentro). Fica guardado na memoria."""
    sha = sha if sha is not None else versao(raiz)
    chave = (raiz, sha)
    with _lock:
        if chave in _cache:
            return _cache[chave]
        buf = io.BytesIO()
        topo = f"radeon-{(sha or 'local')[:12]}/"
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            for base, pastas, arqs in os.walk(raiz):
                pastas[:] = sorted(p for p in pastas if p not in PASTAS_FORA)
                for a in sorted(arqs):
                    full = os.path.join(base, a)
                    rel = os.path.relpath(full, raiz).replace("\\", "/")
                    if fora(rel) or not os.path.isfile(full):
                        continue
                    rel_no_zip = rel
                    for prefixo in ACHATAR_PREFIXOS:
                        if rel_no_zip.startswith(prefixo):
                            rel_no_zip = rel_no_zip[len(prefixo):]
                            break
                    z.write(full, topo + rel_no_zip)
        dados = buf.getvalue()
        _cache.clear()
        _cache[chave] = dados
        return dados
