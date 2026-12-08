from nucleo.erros import ApiErro


class TokensMixin:
    """Tokens de API, para bots, sites, planilhas..."""

    def listar_tokens(self, u):
        rows = self._q("SELECT id, nome, criado, usado FROM tokens WHERE usuario_id=? AND tipo='api' ORDER BY id",
                       (u["id"],))
        return {"tokens": [dict(r) for r in rows]}

    def criar_token(self, u, body):
        if self._q("SELECT COUNT(*) n FROM tokens WHERE usuario_id=? AND tipo='api'", (u["id"],), um=True)["n"] >= 10:
            raise ApiErro(400, "Máximo de 10 tokens de API. Apague algum.")
        nome = str(body.get("nome") or "integração").strip()[:40]
        return {"token": self._novo_token(u["id"], "api", nome), "nome": nome,
                "aviso": "Guarde agora: o token não aparece de novo."}

    def apagar_token(self, u, tid):
        self._q("DELETE FROM tokens WHERE id=? AND usuario_id=? AND tipo='api'", (tid, u["id"]))
        return {"ok": True}
