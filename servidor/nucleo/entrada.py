import json

from nucleo.erros import ApiErro
from nucleo.utilitarios import agora


class EntradaMixin:
    """Comissoes que chegam de fora (n8n, bots...) e esperam o app buscar."""

    CAMPOS_ENTRADA = {"texto": 200, "cliente": 60, "descricao": 120, "tipo": 30, "valor": 30, "moeda": 10,
                      "prazo": 40, "horas": 20, "apelido": 40}

    def nova_entrada(self, u, body, origem=""):
        itens = body.get("comissoes") if isinstance(body.get("comissoes"), list) else [body]
        if not 1 <= len(itens) <= 20:
            raise ApiErro(400, "Mande 1 a 20 comissões por vez.")
        limpos = []
        for it in itens:
            if not isinstance(it, dict):
                raise ApiErro(400, "Cada comissão é um objeto JSON.")
            d = {}
            for k, lim in self.CAMPOS_ENTRADA.items():
                v = it.get(k, it.get("horas_est") if k == "horas" else None)
                if v is None or v == "":
                    continue
                if isinstance(v, bool) or not isinstance(v, (str, int, float)):
                    raise ApiErro(400, f"Campo {k}: texto ou número.")
                d[k] = v if isinstance(v, (int, float)) else str(v).strip()[:lim]
            if not (d.get("texto") or d.get("cliente") or d.get("descricao")):
                raise ApiErro(400, "Mande pelo menos texto, cliente ou descricao.")
            limpos.append(d)
        n = self._q("SELECT COUNT(*) n FROM entrada WHERE usuario_id=?", (u["id"],), um=True)["n"]
        if n + len(limpos) > 100:
            raise ApiErro(429, "Já tem 100 comissões esperando o app buscar. Abra o RADEON.")
        ids = []
        with self.lock:
            for d in limpos:
                cur = self.db.execute("INSERT INTO entrada(usuario_id, dados, origem, criado) VALUES(?,?,?,?)",
                                      (u["id"], json.dumps(d, ensure_ascii=False), origem[:40], agora()))
                ids.append(cur.lastrowid)
            self.db.commit()
        return {"ok": True, "ids": ids, "pendentes": n + len(ids),
                "obs": "O RADEON coloca na fila quando estiver aberto (confere a cada ~20 s)."}

    def listar_entrada(self, u):
        rows = self._q("SELECT id, dados, origem, criado FROM entrada WHERE usuario_id=? ORDER BY id LIMIT 50",
                       (u["id"],))
        return {"itens": [{"id": r["id"], "dados": json.loads(r["dados"]), "origem": r["origem"],
                           "criado": r["criado"]} for r in rows]}

    def confirmar_entrada(self, u, body):
        ids = [int(i) for i in (body.get("ids") or []) if isinstance(i, int) and not isinstance(i, bool)][:100]
        if ids:
            self._q(f"DELETE FROM entrada WHERE usuario_id=? AND id IN ({','.join('?' * len(ids))})",
                    (u["id"], *ids))
        return {"ok": True, "removidos": len(ids)}
