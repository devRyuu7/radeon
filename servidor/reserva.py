"""RESERVA (backup) do ranking no Supabase Storage.

O servidor guarda uma copia compactada de tudo (contas, ranking, amigos) num bucket PRIVADO do Supabase:
    radeon-backup/ranking/ultimo.json.gz         (sempre a mais nova)
    radeon-backup/ranking/AAAA-MM-DD.json.gz     (uma por dia)
Se o banco subir vazio (ex.: Render sem Turso, ou banco novo), o servidor restaura sozinho da ultima copia.

Configuracao (so no servidor; a chave secreta NUNCA vai no app nem no GitHub):
    variaveis SUPABASE_URL e SUPABASE_SECRET_KEY   (no Render: Environment)
    ou "supabase_url" e "supabase_secret_key" em servidor/dados/config_servidor.json (este PC)

Na mao:
    python servidor/reserva.py backup       -> manda a copia agora
    python servidor/reserva.py restaurar    -> traz a ultima copia para o banco (substitui linhas iguais)
"""

import base64
import datetime as dt
import gzip
import hashlib
import json
import re
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

BUCKET = "radeon-backup"
TABELAS = ("usuarios", "tokens", "stats", "entrada", "dias", "presenca", "amizades", "capas", "salas", "emails",
           # sem estas, restaurar o banco devolvia banidos, zerava Steam/competitivo e soltava os nomes reservados
           "admin_usuario", "admin_cmd", "admin_log", "steam", "competitivo", "donos", "visitas",
           "com_salas", "com_msgs", "com_figs", "com_lidas", "com_mencoes",
           # quem e quem no Discord e os PCs banidos: sem isso, restaurar soltava os banidos
           "discord_vinculo", "discord_auto", "dispositivos", "hw_banidos", "acessos")


class ErroReserva(Exception):
    pass


class Reserva:
    def __init__(self, url, chave, bucket=BUCKET, timeout=30):
        self.url = url.strip().rstrip("/")
        self.chave = chave.strip()
        self.bucket = bucket
        self.timeout = timeout
        self._bucket_ok = False

    def _req(self, metodo, caminho, dados=None, cab=None):
        h = {"apikey": self.chave, "Authorization": "Bearer " + self.chave, "User-Agent": "RADEON-Ranking/1.1"}
        h.update(cab or {})
        req = urllib.request.Request(self.url + caminho, data=dados, method=metodo, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, e.read()
        except (urllib.error.URLError, OSError) as e:
            raise ErroReserva(f"sem conexão com o Supabase: {e}")

    def garantir_bucket(self):
        if self._bucket_ok:
            return
        corpo = json.dumps({"id": self.bucket, "name": self.bucket, "public": False}).encode()
        st, resp = self._req("POST", "/storage/v1/bucket", corpo, {"Content-Type": "application/json"})
        if st not in (200, 201) and b"already exists" not in resp.lower() and b"duplicate" not in resp.lower():
            raise ErroReserva(f"não consegui criar o bucket ({st}): {resp[:200]!r}")
        self._bucket_ok = True

    def enviar(self, nome, dados):
        self.garantir_bucket()
        st, resp = self._req("POST", f"/storage/v1/object/{self.bucket}/{urllib.parse.quote(nome)}", dados,
                             {"Content-Type": "application/gzip", "x-upsert": "true", "Cache-Control": "no-cache"})
        if st not in (200, 201):
            raise ErroReserva(f"upload recusado ({st}): {resp[:200]!r}")

    def baixar(self, nome):
        st, resp = self._req("GET", f"/storage/v1/object/{self.bucket}/{urllib.parse.quote(nome)}")
        if st == 200:
            return resp
        if st in (400, 404):
            return None
        raise ErroReserva(f"download recusado ({st}): {resp[:200]!r}")


def de_config(cfg=None):
    cfg = cfg or {}
    from banco import limpar_segredo, limpar_url
    url = limpar_url(os.environ.get("SUPABASE_URL") or cfg.get("supabase_url") or "")
    chave = os.environ.get("SUPABASE_SECRET_KEY") or cfg.get("supabase_secret_key") or ""
    chave = limpar_segredo(chave, "SUPABASE_SECRET_KEY") if chave else ""
    return Reserva(url, chave) if url.startswith("https://") and chave else None


# ------------------------------------------------------------------ exportar / importar o banco
def _para_json(v):
    if isinstance(v, (bytes, bytearray, memoryview)):
        return {"$b64": base64.b64encode(bytes(v)).decode()}
    return v


def _de_json(v):
    if isinstance(v, dict) and "$b64" in v:
        return base64.b64decode(v["$b64"])
    return v


def exportar(servico):
    """-> (bytes gzip, assinatura do conteudo). Presenca sai sem o 'visto' (muda a cada 30 s)."""
    tabs = {}
    for t in TABELAS:
        rows = servico._q(f"SELECT * FROM {t}")
        tabs[t] = {"cols": list(rows[0].keys()) if rows else [],
                   "linhas": [[_para_json(r[i]) for i in range(len(r))] for r in rows]}
    sem_visto = {k: v for k, v in tabs.items() if k != "presenca"}
    assinatura = hashlib.sha256(json.dumps(sem_visto, sort_keys=True).encode()).hexdigest()
    doc = {"radeon_backup": 1, "quando": dt.datetime.now().isoformat(timespec="seconds"), "tabelas": tabs}
    return gzip.compress(json.dumps(doc, ensure_ascii=False).encode("utf-8"), 6), assinatura


def importar(servico, dados):
    doc = json.loads(gzip.decompress(dados).decode("utf-8"))
    if doc.get("radeon_backup") != 1:
        raise ErroReserva("arquivo de reserva desconhecido")
    n = 0
    with servico.lock:
        for t in TABELAS:              # usuarios primeiro (as outras apontam pra ele)
            d = (doc.get("tabelas") or {}).get(t) or {}
            cols = d.get("cols") or []
            if not cols:
                continue
            if not all(isinstance(c, str) and re.fullmatch(r"[a-z_][a-z0-9_]{0,40}", c) for c in cols):
                raise ErroReserva(f"coluna estranha na cópia ({t}): recusei")
            sql = f"INSERT OR REPLACE INTO {t}({', '.join(cols)}) VALUES({', '.join('?' * len(cols))})"
            for i, linha in enumerate(d.get("linhas") or []):
                servico.db.execute(sql, tuple(_de_json(v) for v in linha))
                n += 1
                if i % 200 == 199:
                    servico.db.commit()
            servico.db.commit()
    return n, doc.get("quando")


# ------------------------------------------------------------------ no servidor
class Guardiao:
    """Restaura se o banco estiver vazio e faz a copia de tempos em tempos (so quando algo mudou)."""

    def __init__(self, servico, reserva, horas=6.0, log=print):
        self.servico, self.reserva, self.log = servico, reserva, log
        self.intervalo = max(0.25, float(horas)) * 3600
        self._assinatura = None
        self._maior = 0             # mais contas que ja vimos: uma copia que "perdeu" metade nao sobrescreve a boa
        self.ultimo = None          # (quando, erro)

    def banco_vazio(self):
        return self.servico._q("SELECT COUNT(*) n FROM usuarios", um=True)["n"] == 0

    def restaurar_se_vazio(self):
        if not self.banco_vazio():
            return False
        dados = self.reserva.baixar("ranking/ultimo.json.gz")
        if not dados:
            self.log("Reserva: banco vazio e ainda não há cópia no Supabase.")
            return False
        n, quando = importar(self.servico, dados)
        self.log(f"Reserva: banco estava vazio; restaurei {n} linha(s) da cópia de {quando}.")
        return True

    def _contas(self):
        return self.servico._q("SELECT COUNT(*) n FROM usuarios", um=True)["n"]

    def copiar(self, forcar=False):
        n = self._contas()
        if not forcar and self._maior >= 10 and n < self._maior * 0.5:
            self.log(f"Reserva: NÃO enviei a cópia: o banco tem {n} conta(s), já teve {self._maior}. "
                     "Algo apagou dados; a última cópia boa ficou guardada.")
            return False
        self._maior = max(self._maior, n)
        dados, assin = exportar(self.servico)
        if not forcar and assin == self._assinatura:
            return False
        self.reserva.enviar("ranking/ultimo.json.gz", dados)
        self.reserva.enviar(f"ranking/{dt.date.today().isoformat()}.json.gz", dados)
        self._assinatura = assin
        self.ultimo = (time.time(), None)
        self.log(f"Reserva: cópia enviada ao Supabase ({len(dados) / 1024:.0f} KB).")
        return True

    def iniciar(self):
        # restaura ANTES de o servidor abrir a porta: ninguem cria conta num banco vazio que depois e
        # sobrescrito pela copia (a conta nova podia herdar o id - e o login - de alguem do backup)
        try:
            self.restaurar_se_vazio()
        except Exception as e:  # noqa: BLE001 - reserva nunca derruba o servidor
            self.log(f"Reserva: não consegui restaurar: {e}")
        try:
            self._maior = self._contas()
        except Exception:  # noqa: BLE001
            pass

        def rodar():
            time.sleep(120)
            while True:
                try:
                    self.copiar()
                except Exception as e:  # noqa: BLE001
                    self.ultimo = (time.time(), str(e))
                    self.log(f"Reserva: cópia falhou: {e}")
                time.sleep(self.intervalo)
        threading.Thread(target=rodar, daemon=True, name="reserva-supabase").start()


def main():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import rank_server as rs
    if len(sys.argv) < 2 or sys.argv[1] not in ("backup", "restaurar"):
        print(__doc__)
        return 1
    pasta = os.environ.get("C3D_RANK_DADOS") or os.path.join(rs.PASTA, "dados")
    cfg = rs.carregar_config(pasta)
    res = de_config(cfg)
    if not res:
        print("Configure SUPABASE_URL e SUPABASE_SECRET_KEY (ou supabase_url/supabase_secret_key em "
              "servidor/dados/config_servidor.json).")
        return 1
    serv = rs.Servico(os.path.join(pasta, "ranking.db"), cfg.get("taxas_brl"))
    if sys.argv[1] == "backup":
        Guardiao(serv, res).copiar(forcar=True)
    else:
        dados = res.baixar("ranking/ultimo.json.gz")
        if not dados:
            print("Não há cópia no Supabase.")
            return 1
        n, quando = importar(serv, dados)
        print(f"Restaurei {n} linha(s) da cópia de {quando}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
