import json
import time

from nucleo.constantes import ADMIN_USUARIO, ONLINE_ATE, STATUS, SEM_BANIDOS
from nucleo.erros import ApiErro


class PresencaMixin:
    """Online / ausente / ocupado / offline, e o que a pessoa esta fazendo."""

    def _status_de(self, row):
        if row is None or row["visto"] is None or time.time() - float(row["visto"] or 0) > ONLINE_ATE:
            return "offline"
        st = row["status"]
        return "offline" if st == "invisivel" else (st if st in STATUS else "online")

    def galera(self, limite=60):
        """A galera do RADEON (pagina de download): membros, quem esta online e o elo de cada um.
        So o que ja e publico no perfil (nome, foto, status, RR); quem esta invisivel aparece offline."""
        rows = self._q("SELECT u.id, u.usuario, u.nome, u.cor, u.foto IS NOT NULL tem_foto, u.foto_ver, u.roblox_id, u.criado, "
                       "p.status, p.visto, c.rr, c.partidas FROM usuarios u "
                       f"LEFT JOIN presenca p ON p.usuario_id=u.id LEFT JOIN competitivo c ON c.usuario_id=u.id WHERE {SEM_BANIDOS}")
        itens = []
        for r in rows:
            st = self._status_de(r if r["visto"] is not None else None)
            itens.append({"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"], "avatar": self.avatar_url(r),
                          "status": st, "rr": r["rr"] if r["partidas"] else None, "desde": str(r["criado"] or "")[:10],
                          "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO, "verificado": self.verificado(r)})
        ordem = {"online": 0, "ocupado": 1, "ausente": 2}
        itens.sort(key=lambda x: (ordem.get(x["status"], 3), -(x["rr"] or -1), x["desde"]))
        limite = max(1, min(200, int(limite or 60)))
        return {"membros": len(itens), "online": sum(1 for x in itens if x["status"] != "offline"), "itens": itens[:limite]}

    def status_publico(self, uid):
        return self._status_de(self._q("SELECT status, visto FROM presenca WHERE usuario_id=?", (uid,), um=True))

    @staticmethod
    def _limpar_atividade(a):
        if not isinstance(a, dict):
            return {}
        out = {}
        for k, lim in (("estado", 20), ("app", 40), ("verbo", 40), ("fase", 20), ("onde", 40)):
            v = a.get(k)
            if isinstance(v, str) and v.strip():
                out[k] = v.strip()[:lim]
        for k in ("desde", "foco_hoje_seg"):
            v = a.get(k)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                out[k] = int(max(0, min(v, 10 ** 10)))
        out["tela"] = bool(a.get("tela"))
        v = a.get("tela_v")      # versao da tela ao vivo do app (2 = WebRTC no proprio app; 0 = nao mandou)
        out["tela_v"] = int(max(0, min(v, 9))) if isinstance(v, (int, float)) and not isinstance(v, bool) else 0
        return out

    def presenca(self, u, body):
        st = str(body.get("status") or "online").lower()
        if st not in STATUS:
            raise ApiErro(400, "status = online, ausente, ocupado ou invisivel")
        ativ = self._limpar_atividade(body.get("atividade"))
        self._q("INSERT INTO presenca(usuario_id, status, atividade, visto) VALUES(?,?,?,?) "
                "ON CONFLICT(usuario_id) DO UPDATE SET status=excluded.status, atividade=excluded.atividade, "
                "visto=excluded.visto", (u["id"], st, json.dumps(ativ, ensure_ascii=False), time.time()))
        d = self.amigos(u)
        d["eu"] = {"status": st}
        return d

    def ficar_offline(self, u):
        self._q("UPDATE presenca SET visto=0 WHERE usuario_id=?", (u["id"],))
        return {"ok": True}
