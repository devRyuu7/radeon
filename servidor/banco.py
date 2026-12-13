"""Banco do servidor do ranking: SQLite num arquivo (no seu PC) ou Turso (na internet, de graca).

    abrir("dados/ranking.db")      -> SQLite local
    com TURSO_URL e TURSO_TOKEN no ambiente -> Turso (libSQL) pela API HTTP /v2/pipeline

As duas opcoes falam a mesma lingua para o rank_server.py: execute(sql, args) devolve um cursor com
fetchall() / lastrowid / rowcount, commit() e executescript(). Linhas funcionam como sqlite3.Row
(linha["coluna"], linha[0], linha.keys(), dict(linha)).
Na Turso, escritas seguidas ficam numa fila e vao num pedido so (no commit ou quando algo precisa do resultado).
"""

import base64
import http.client
import json
import os
import sqlite3
import threading
import re
import sys
import time
import unicodedata
import urllib.parse

IntegrityError = sqlite3.IntegrityError


def limpar_segredo(valor, nome="chave"):
    """Tokens/chaves sao ASCII puro. Copiar de chat/navegador as vezes traz espacos, quebras e caracteres
    invisiveis (ou letras 'largas'): normaliza e tira tudo que nao pode estar num token."""
    bruto = str(valor or "")
    limpo = re.sub(r"[^A-Za-z0-9._\-]", "", unicodedata.normalize("NFKC", bruto))
    if limpo != bruto.strip():
        print(f"Aviso: {nome} tinha {len(bruto) - len(limpo)} caractere(s) estranho(s) (espaço/invisível); "
              f"limpei sozinho.", file=sys.stderr, flush=True)
    return limpo


def limpar_url(valor):
    return re.sub(r"[^!-~]", "", unicodedata.normalize("NFKC", str(valor or "")))


def turso_configurado():
    return bool(os.environ.get("TURSO_URL") and os.environ.get("TURSO_TOKEN"))


def abrir(arquivo_db):
    if turso_configurado():
        return TursoDB(limpar_url(os.environ["TURSO_URL"]), limpar_segredo(os.environ["TURSO_TOKEN"], "TURSO_TOKEN"))
    pasta = os.path.dirname(os.path.abspath(arquivo_db))
    os.makedirs(pasta, exist_ok=True)
    db = sqlite3.connect(arquivo_db, check_same_thread=False, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA journal_mode=WAL")
    return db


def descrever():
    if turso_configurado():
        return "Turso (" + (urllib.parse.urlparse(_url_http(os.environ["TURSO_URL"])).hostname or "?") + ")"
    return "SQLite local"


# ------------------------------------------------------------------ Turso (libSQL por HTTP)
def _url_http(url):
    url = url.strip()
    for velho, novo in (("libsql://", "https://"), ("wss://", "https://"), ("ws://", "http://")):
        if url.startswith(velho):
            url = novo + url[len(velho):]
    return url.rstrip("/")


class Linha:
    """Igual ao sqlite3.Row o suficiente pro servidor."""
    __slots__ = ("_cols", "_vals", "_idx")

    def __init__(self, cols, vals):
        self._cols, self._vals = cols, vals
        self._idx = {c: i for i, c in enumerate(cols)}

    def keys(self):
        return list(self._cols)

    def __getitem__(self, k):
        if isinstance(k, (int, slice)):
            return self._vals[k]
        try:
            return self._vals[self._idx[k]]
        except KeyError:
            low = {c.lower(): i for i, c in enumerate(self._cols)}
            if k.lower() in low:
                return self._vals[low[k.lower()]]
            raise IndexError(f"Sem a coluna {k!r}")

    def __len__(self):
        return len(self._vals)

    def __iter__(self):
        return iter(self._vals)

    def __repr__(self):
        return f"Linha({dict(zip(self._cols, self._vals))!r})"


def _valor_para_turso(v):
    if v is None:
        return {"type": "null"}
    if isinstance(v, bool):
        return {"type": "integer", "value": str(int(v))}
    if isinstance(v, int):
        return {"type": "integer", "value": str(v)}
    if isinstance(v, float):
        return {"type": "float", "value": v}
    if isinstance(v, (bytes, bytearray, memoryview)):
        return {"type": "blob", "base64": base64.b64encode(bytes(v)).decode()}
    return {"type": "text", "value": str(v)}


def _valor_do_turso(v):
    t = v.get("type")
    if t == "null":
        return None
    if t == "integer":
        return int(v["value"])
    if t == "float":
        return float(v["value"])
    if t == "blob":
        b = v.get("base64") or ""
        return base64.b64decode(b + "=" * (-len(b) % 4))
    return v.get("value")


class ErroTurso(Exception):
    pass


class _Cursor:
    def __init__(self, db, idx):
        self._db, self._idx = db, idx
        self._res = None

    def _r(self):
        if self._res is None:
            self._db._despachar()
            self._res = self._db._resultados.pop(self._idx)
        return self._res

    def fetchall(self):
        r = self._r()
        cols = [c.get("name") or "" for c in r.get("cols") or []]
        return [Linha(cols, [_valor_do_turso(v) for v in row]) for row in r.get("rows") or []]

    def fetchone(self):
        rows = self.fetchall()
        return rows[0] if rows else None

    @property
    def lastrowid(self):
        v = self._r().get("last_insert_rowid")
        return int(v) if v is not None else None

    @property
    def rowcount(self):
        return int(self._r().get("affected_row_count") or 0)


class TursoDB:
    def __init__(self, url, token, timeout=8):      # 20 s x 3 tentativas segurava o servidor inteiro ~1 min
        u = urllib.parse.urlparse(_url_http(url))
        self.https = u.scheme == "https"
        self.host, self.porta = u.hostname, u.port
        self.caminho = (u.path or "") + "/v2/pipeline"
        self.token = token
        self.timeout = timeout
        self._conn = None
        self._fila = []            # [(idx, stmt)]
        self._resultados = {}      # idx -> result
        self._prox = 0
        self._lock = threading.RLock()

    # ---- HTTP
    def _conexao(self):
        if self._conn is None:
            cls = http.client.HTTPSConnection if self.https else http.client.HTTPConnection
            self._conn = cls(self.host, self.porta, timeout=self.timeout)
        return self._conn

    def _pipeline(self, stmts):
        corpo = json.dumps({"requests": [{"type": "execute", "stmt": s} for s in stmts] + [{"type": "close"}]})
        cab = {"Authorization": "Bearer " + self.token, "Content-Type": "application/json"}
        ultimo = None
        # so repete o que e so leitura: se a escrita chegou e so a resposta se perdeu, repetir duplicava dados
        so_leitura = all(str(s.get("sql", "")).lstrip()[:6].upper() == "SELECT" for s in stmts)
        for tentativa in range(2):
            enviado = False
            try:
                c = self._conexao()
                c.request("POST", self.caminho, body=corpo, headers=cab)
                enviado = True
                r = c.getresponse()
                dados = r.read()
                if r.status >= 500 and tentativa < 1 and so_leitura:
                    ultimo = ErroTurso(f"Turso respondeu {r.status}")
                    time.sleep(0.4 * (tentativa + 1))
                    continue
                if r.status != 200:
                    raise ErroTurso(f"Turso respondeu {r.status}: {dados[:200]!r}")
                return json.loads(dados)["results"]
            except (http.client.HTTPException, OSError) as e:   # conexao velha/caiu: abre outra
                ultimo = e
                try:
                    self._conn.close()
                except Exception:
                    pass
                self._conn = None
                if enviado and not so_leitura and isinstance(e, TimeoutError):
                    break       # a Turso pode ter gravado: nao repete (conexao velha fechada repete normal)
                time.sleep(0.3 * (tentativa + 1))
        raise ErroTurso(f"Não consegui falar com a Turso: {ultimo}")

    def _despachar(self):
        with self._lock:
            if not self._fila:
                return
            fila, self._fila = self._fila, []
            res = self._pipeline([s for _, s in fila])
            erro = None
            for (idx, _), r in zip(fila, res):
                if r.get("type") == "ok":
                    self._resultados[idx] = r["response"]["result"]
                else:
                    msg = ((r.get("error") or {}).get("message")) or "erro desconhecido"
                    self._resultados[idx] = {"cols": [], "rows": []}
                    if erro is None:
                        erro = msg
            if erro:
                for idx, _ in fila:
                    self._resultados.pop(idx, None)
                if "constraint" in erro.lower() or "unique" in erro.lower():
                    raise IntegrityError(erro)
                raise sqlite3.OperationalError(erro)

    # ---- interface parecida com sqlite3.Connection
    def execute(self, sql, args=()):
        with self._lock:
            idx = self._prox
            self._prox += 1
            self._fila.append((idx, {"sql": sql, "args": [_valor_para_turso(a) for a in args]}))
            return _Cursor(self, idx)

    def commit(self):
        self._despachar()
        if len(self._resultados) > 500:          # resultados que ninguem leu
            self._resultados.clear()

    def executescript(self, script):
        for parte in script.split(";"):
            if parte.strip():
                self.execute(parte.strip())
        self.commit()

    def close(self):
        try:
            if self._conn:
                self._conn.close()
        except Exception:
            pass
