"""Copia o ranking deste PC (servidor/dados/ranking.db) para o banco na Turso.

Contas, senhas (so o hash), tokens, estatisticas, amigos... vao todos. Quem ja estava logado continua logado
depois que o app passar a usar o servidor online.

    python servidor/migrar_para_turso.py
(pergunta a URL e o token da Turso; ou use as variaveis TURSO_URL e TURSO_TOKEN)
"""

import getpass
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import banco  # noqa: E402
import rank_server as rs  # noqa: E402

TABELAS = ("usuarios", "tokens", "stats", "entrada", "dias", "presenca", "amizades")


def main():
    origem = sys.argv[1] if len(sys.argv) > 1 else os.path.join(rs.PASTA, "dados", "ranking.db")
    if not os.path.exists(origem):
        print("Não achei", origem)
        return 1
    url = os.environ.get("TURSO_URL") or input("URL do banco na Turso (libsql://...): ").strip()
    token = os.environ.get("TURSO_TOKEN") or getpass.getpass("Token da Turso (não aparece ao digitar): ").strip()
    loc = sqlite3.connect(origem)
    loc.executescript(rs.SCHEMA)          # garante as tabelas novas no arquivo antigo
    dest = banco.TursoDB(url, token)
    dest.executescript(rs.SCHEMA)
    for t in TABELAS:
        cur = loc.execute(f"SELECT * FROM {t}")
        cols = [d[0] for d in cur.description]
        sql = f"INSERT OR REPLACE INTO {t}({', '.join(cols)}) VALUES({', '.join('?' * len(cols))})"
        n = 0
        for row in cur:
            dest.execute(sql, tuple(row))
            n += 1
            if n % 200 == 0:
                dest.commit()
        dest.commit()
        print(f"  {t}: {n} linha(s)")
    print("Pronto! Os dados deste PC estão na Turso.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
