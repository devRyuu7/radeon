"""Atualizacao automatica do RADEON.

De onde vem a versao nova: do servidor do RADEON ("servidor" no atualizacao.json), que roda a partir do
repositorio privado e entrega o codigo so para quem tem conta. Se nao tiver servidor, tenta o GitHub
(so funciona com repositorio publico).

Dois jeitos, escolhidos sozinhos:
- Pasta com .git (o PC de quem desenvolve): `git fetch` + `git merge --ff-only`. Se tiver mudanca local
  nao salva ou commit que ainda nao subiu, NAO mexe em nada.
- Instalado (pelo instalador ou ZIP): baixa o ZIP do GitHub, confere se todos os .py compilam e troca so os
  arquivos de codigo. Os dados de quem usa (PROTEGIDOS) nunca sao tocados. Guarda a versao anterior em
  _versao_anterior/ e, se der erro no meio, volta tudo como estava.

So usa a biblioteca padrao: roda antes do app abrir (na tela de carregamento).
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile

PASTA = os.path.dirname(os.path.abspath(__file__))
ARQ_CONFIG = "atualizacao.json"
ARQ_VERSAO = ".radeon_versao.json"
SEM_JANELA = 0x08000000 if os.name == "nt" else 0
UA = "RADEON-Atualizador/1.0"

# nunca sobrescreve nem apaga (dados e chaves de quem usa, caches e o proprio controle)
PROTEGIDOS = {"dados.json", "config.json", "conta.json", "voz.json", "memoria.json", "erro.log", ARQ_VERSAO,
              "RADEON.exe", "Desinstalar RADEON.exe"}
PASTAS_PROTEGIDAS = ("voz_cache/", "sons/", "servidor/dados/", "_versao_anterior/", "_atualizando/", ".git/",
                     "_internal/", "__pycache__/")


class ErroAtualizacao(Exception):
    pass


def protegido(rel):
    rel = rel.replace("\\", "/").lstrip("/")
    if rel in PROTEGIDOS or rel.endswith((".pyc", ".tmp")):
        return True
    return rel.startswith(PASTAS_PROTEGIDAS) or "/__pycache__/" in rel


def config(pasta=PASTA):
    cfg = {"repo": "", "ramo": "main", "verificar_a_cada_min": 30}
    try:
        with open(os.path.join(pasta, ARQ_CONFIG), encoding="utf-8") as f:
            cfg.update(json.load(f))
    except (OSError, ValueError):
        pass
    return cfg


def versao_instalada(pasta=PASTA):
    if os.path.isdir(os.path.join(pasta, ".git")):
        r = _git(pasta, "rev-parse", "HEAD")
        sha = r.stdout.strip() if r and r.returncode == 0 else ""
        return {"sha": sha, "modo": "git"}
    try:
        with open(os.path.join(pasta, ARQ_VERSAO), encoding="utf-8") as f:
            d = json.load(f)
        d["modo"] = "zip"
        return d
    except (OSError, ValueError):
        return {"sha": "", "modo": "zip", "arquivos": []}


def _salvar_versao(pasta, sha, arquivos):
    tmp = os.path.join(pasta, ARQ_VERSAO + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"sha": sha, "quando": time.strftime("%Y-%m-%d %H:%M"), "arquivos": sorted(arquivos)}, f,
                  indent=1)
    os.replace(tmp, os.path.join(pasta, ARQ_VERSAO))


# ------------------------------------------------------------------ GitHub
def _get(url, timeout=6, accept=None):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept or "*/*"})
    return urllib.request.urlopen(req, timeout=timeout)


def sha_remoto(repo, ramo="main", timeout=6):
    """SHA do ultimo commit do ramo no GitHub (sem login: repositorio publico).
    Usa o protocolo do git (info/refs), que nao tem o limite de 60 consultas/hora da API."""
    try:
        with _get(f"https://github.com/{repo}.git/info/refs?service=git-upload-pack", timeout) as r:
            dados = r.read(2_000_000)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 404):
            raise ErroAtualizacao("repositório não encontrado (ou é privado)")
        raise ErroAtualizacao(f"GitHub respondeu {e.code}")
    except (urllib.error.URLError, OSError, TimeoutError):
        raise ErroAtualizacao("sem internet")
    m = re.search(rb"([0-9a-f]{40}) refs/heads/" + re.escape(ramo.encode()) + rb"(?:\x00|\n|$)", dados)
    if not m:
        raise ErroAtualizacao(f"o repositório ainda não tem o ramo {ramo}")
    return m.group(1).decode()


def baixar_zip(repo, sha, destino, progresso=None, timeout=20):
    try:
        with _get(f"https://codeload.github.com/{repo}/zip/{sha}", timeout) as r, open(destino, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            feito = 0
            while True:
                bloco = r.read(64 * 1024)
                if not bloco:
                    break
                f.write(bloco)
                feito += len(bloco)
                if progresso:
                    progresso(feito, total)
    except (urllib.error.URLError, OSError, TimeoutError) as e:
        raise ErroAtualizacao(f"não consegui baixar ({e})")


# ------------------------------------------------------------------ servidor do RADEON (repositorio privado)
def _servidor(cfg):
    s = str(cfg.get("servidor") or "").strip().rstrip("/")
    return s if s.startswith(("https://", "http://127.0.0.1", "http://localhost")) else ""


def _token(pasta, servidor):
    """Token da conta deste PC (conta.json), so se for do mesmo servidor."""
    dados = os.environ.get("C3D_DATA_DIR") or pasta
    try:
        with open(os.path.join(dados, "conta.json"), encoding="utf-8") as f:
            c = json.load(f)
    except (OSError, ValueError):
        return ""
    if str(c.get("servidor") or "").rstrip("/") not in ("", servidor):
        return ""
    return str(c.get("token") or "")


def sha_servidor(servidor, timeout=55):
    """Versao publicada (o servidor gratis pode estar dormindo: ate ~1 min para acordar)."""
    try:
        with _get(servidor + "/api/v1/app/versao", timeout, "application/json") as r:
            sha = str(json.loads(r.read().decode("utf-8")).get("sha") or "")
    except urllib.error.HTTPError as e:
        raise ErroAtualizacao(f"o servidor respondeu {e.code}")
    except (urllib.error.URLError, OSError, TimeoutError, ValueError):
        raise ErroAtualizacao("servidor fora do ar ou sem internet")
    if not re.fullmatch(r"[0-9a-f]{7,40}", sha):
        raise ErroAtualizacao("o servidor ainda não sabe a versão")
    return sha


def baixar_zip_servidor(servidor, token, destino, progresso=None, timeout=60):
    """Baixa o codigo novo do servidor. Nao precisa de conta (o token so vai junto se tiver)."""
    h = {"User-Agent": UA}
    if token:
        h["Authorization"] = "Bearer " + token
    req = urllib.request.Request(servidor + "/api/v1/app/pacote", headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r, open(destino, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            feito = 0
            while True:
                bloco = r.read(64 * 1024)
                if not bloco:
                    break
                f.write(bloco)
                feito += len(bloco)
                if progresso:
                    progresso(feito, total)
    except urllib.error.HTTPError as e:
        if e.code == 401:                # servidor antigo (ainda pedia conta)
            raise ErroAtualizacao("entre na sua conta para receber atualizações")
        raise ErroAtualizacao(f"o servidor respondeu {e.code}")
    except (urllib.error.URLError, OSError, TimeoutError) as e:
        raise ErroAtualizacao(f"não consegui baixar ({e})")


def sha_publicado(pasta, cfg):
    """(sha, origem) — servidor do RADEON primeiro, GitHub se nao der."""
    serv = _servidor(cfg)
    erro = None
    if serv:
        try:
            return sha_servidor(serv), "servidor"
        except ErroAtualizacao as e:
            erro = e
    if cfg.get("repo"):
        try:
            return sha_remoto(cfg["repo"], cfg.get("ramo", "main")), "github"
        except ErroAtualizacao:
            if erro:
                raise erro
            raise
    raise erro or ErroAtualizacao("atualização automática desligada")


# ------------------------------------------------------------------ aplicar (modo zip)
def _ler(p):
    with open(p, "rb") as f:
        return f.read()


def aplicar_zip(pasta, arq_zip, sha, progresso=None):
    """Troca os arquivos de codigo pelos do ZIP. Devolve a lista do que mudou."""
    tmp = os.path.join(pasta, "_atualizando")
    shutil.rmtree(tmp, ignore_errors=True)
    try:
        with zipfile.ZipFile(arq_zip) as z:
            nomes = [n for n in z.namelist() if not n.endswith("/")]
            raiz = os.path.commonprefix([n.split("/", 1)[0] + "/" for n in nomes]) if nomes else ""
            novos = {}
            for n in nomes:
                rel = n[len(raiz):] if raiz and n.startswith(raiz) else n
                if not rel or ".." in rel.split("/") or protegido(rel):
                    continue
                novos[rel] = z.read(n)
    except zipfile.BadZipFile:
        raise ErroAtualizacao("o arquivo baixado veio corrompido")
    for obrig in ("app.py", "RADEON.pyw", "atualizador.py"):
        if obrig not in novos:
            raise ErroAtualizacao(f"versão nova sem {obrig}; mantive a atual")
    for rel, dados in novos.items():                      # nao instala versao que nem compila
        if rel.endswith((".py", ".pyw")):
            try:
                compile(dados, rel, "exec")
            except SyntaxError as e:
                raise ErroAtualizacao(f"versão nova com erro em {rel} (linha {e.lineno}); mantive a atual")

    antigos = set(versao_instalada(pasta).get("arquivos") or [])
    mudou = [rel for rel, d in novos.items()
             if not os.path.exists(os.path.join(pasta, rel)) or _ler(os.path.join(pasta, rel)) != d]
    remover = [rel for rel in antigos - set(novos) if not protegido(rel) and os.path.exists(os.path.join(pasta, rel))]

    backup = os.path.join(pasta, "_versao_anterior")
    shutil.rmtree(backup, ignore_errors=True)
    feitos, criados = [], []
    try:
        for i, rel in enumerate(sorted(mudou) + sorted(remover)):
            alvo = os.path.join(pasta, rel)
            if os.path.exists(alvo):
                b = os.path.join(backup, rel)
                os.makedirs(os.path.dirname(b), exist_ok=True)
                shutil.copy2(alvo, b)
                feitos.append(rel)
            else:
                criados.append(rel)
            if rel in novos:
                os.makedirs(os.path.dirname(alvo) or pasta, exist_ok=True)
                with open(alvo + ".novo", "wb") as f:
                    f.write(novos[rel])
                os.replace(alvo + ".novo", alvo)
            else:
                os.remove(alvo)
            if progresso:
                progresso(i + 1, len(mudou) + len(remover))
        _salvar_versao(pasta, sha, list(novos))
    except OSError as e:                                   # volta tudo como estava
        for rel in feitos:
            try:
                shutil.copy2(os.path.join(backup, rel), os.path.join(pasta, rel))
            except OSError:
                pass
        for rel in criados:
            try:
                os.remove(os.path.join(pasta, rel))
            except OSError:
                pass
        raise ErroAtualizacao(f"não consegui trocar os arquivos ({e}); voltei a versão anterior")
    return sorted(mudou) + sorted(remover)


# ------------------------------------------------------------------ modo git (PC de quem desenvolve)
def _git(pasta, *args, timeout=25):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0")
    try:
        return subprocess.run(["git", "-C", pasta, *args], capture_output=True, text=True, timeout=timeout,
                              creationflags=SEM_JANELA, env=env, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return None


def atualizar_git(pasta, ramo):
    r = _git(pasta, "fetch", "--quiet", "origin", ramo)
    if not r or r.returncode != 0:
        raise ErroAtualizacao("sem internet (git)")
    local = _git(pasta, "rev-parse", "HEAD").stdout.strip()
    remoto = _git(pasta, "rev-parse", f"origin/{ramo}").stdout.strip()
    if local == remoto:
        return []
    if _git(pasta, "merge-base", "--is-ancestor", "HEAD", f"origin/{ramo}").returncode != 0:
        raise ErroAtualizacao("você tem commits que ainda não subiram; atualize com git pull")
    if _git(pasta, "status", "--porcelain", "--untracked-files=no").stdout.strip():
        raise ErroAtualizacao("tem mudanças locais não salvas; atualize com git pull")
    m = _git(pasta, "merge", "--ff-only", "--quiet", f"origin/{ramo}")
    if not m or m.returncode != 0:
        raise ErroAtualizacao("git não conseguiu atualizar")
    d = _git(pasta, "diff", "--name-only", local, remoto)
    return [x for x in (d.stdout.split("\n") if d else []) if x.strip()]


# ------------------------------------------------------------------ servidor local
def reiniciar_servidor_local(pasta=PASTA):
    """Se o codigo do servidor mudou, fecha o servidor deste PC (o app liga de novo com o codigo novo)."""
    if os.name != "nt":
        return
    script = os.path.join(pasta, "..", "servidor", "rank_server.py").replace("'", "''")
    cmd = ("Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('"
           + script + "') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }")
    try:
        subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", cmd], timeout=15,
                       creationflags=SEM_JANELA, capture_output=True, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        pass


# ------------------------------------------------------------------ tudo junto
def verificar(pasta=PASTA, timeout=6):
    """(tem_nova, sha_remoto) sem mudar nada. Para o aviso com o app aberto."""
    cfg = config(pasta)
    if not cfg.get("repo") and not _servidor(cfg):
        return False, ""
    sha, _ = sha_publicado(pasta, cfg)
    return sha != versao_instalada(pasta).get("sha"), sha


def atualizar(pasta=PASTA, aviso=None):
    """Procura e aplica a versao nova. aviso(texto, fracao_ou_None). Devolve (mudou, mensagem)."""
    aviso = aviso or (lambda t, f=None: None)
    cfg = config(pasta)
    repo, ramo = cfg.get("repo"), cfg.get("ramo", "main")
    if not repo and not _servidor(cfg):
        return [], "atualização automática desligada"
    if os.path.isdir(os.path.join(pasta, ".git")):
        aviso("Procurando atualização (git)…", None)
        mudou = atualizar_git(pasta, ramo)
    else:
        aviso("Procurando atualização…", None)
        sha, origem = sha_publicado(pasta, cfg)
        if sha == versao_instalada(pasta).get("sha"):
            return [], "você já está na versão mais nova"
        arq = os.path.join(pasta, f"_radeon_{sha[:8]}.zip")
        prog = lambda f, t: aviso(f"Baixando atualização… {f // 1024} KB", (f / t) if t else None)  # noqa: E731
        try:
            if origem == "servidor":
                serv = _servidor(cfg)
                baixar_zip_servidor(serv, _token(pasta, serv), arq, prog)
            else:
                baixar_zip(repo, sha, arq, prog)
            aviso("Instalando atualização…", None)
            mudou = aplicar_zip(pasta, arq, sha, lambda i, n: aviso(f"Instalando atualização… {i}/{n}", i / n))
        finally:
            try:
                os.remove(arq)
            except OSError:
                pass
    if any(m.startswith("servidor/") for m in mudou):
        aviso("Reiniciando o servidor do ranking…", None)
        reiniciar_servidor_local(pasta)
    if not mudou:
        return [], "você já está na versão mais nova"
    return mudou, f"atualizado: {len(mudou)} arquivo{'s' if len(mudou) != 1 else ''}"


def hash_curto(sha):
    return (sha or "")[:7] or "local"


if __name__ == "__main__":                                 # python atualizador.py  -> atualiza no terminal
    try:
        m, msg = atualizar(aviso=lambda t, f=None: print(t))
        print(msg)
        for x in m:
            print("  ", x)
    except ErroAtualizacao as e:
        print("não atualizei:", e)
        sys.exit(1)
