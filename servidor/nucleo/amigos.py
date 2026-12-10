import json
import time

from nucleo.constantes import ADMIN_USUARIO, MAX_AMIGOS, RE_USUARIO
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora


class AmigosMixin:
    def _amizade(self, a, b):
        return self._q("SELECT * FROM amizades WHERE (de_id=? AND para_id=?) OR (de_id=? AND para_id=?)",
                       (a, b, b, a), um=True)

    def amigos(self, u):
        uid = u["id"]
        rows = self._q(
            "SELECT a.de_id, a.para_id, a.estado, a.criado, x.id, x.usuario, x.nome, x.cor, x.foto IS NOT NULL tem_foto, "
            "x.foto_ver, x.roblox_id, p.status, p.atividade, p.visto "
            "FROM amizades a JOIN usuarios x ON x.id = CASE WHEN a.de_id=? THEN a.para_id ELSE a.de_id END "
            "LEFT JOIN presenca p ON p.usuario_id=x.id WHERE a.de_id=? OR a.para_id=? ORDER BY x.usuario",
            (uid, uid, uid))
        amigos, recebidos, enviados = [], [], []
        agora_t = time.time()
        for r in rows:
            base = {"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "cor": r["cor"],
                    "avatar": self.avatar_url(r), "dono": str(r["usuario"]).strip().lower() == ADMIN_USUARIO, "verificado": self.verificado(r)}
            if r["estado"] != "aceita":
                (enviados if r["de_id"] == uid else recebidos).append({**base, "desde": r["criado"][:10]})
                continue
            st = self._status_de(r if r["visto"] is not None else None)
            try:
                ativ = json.loads(r["atividade"] or "{}") if st != "offline" else {}
            except ValueError:
                ativ = {}
            tem_tela = bool(st != "offline" and ativ.get("tela"))      # transmitindo agora (tela do app ou Crystal)
            ativ.pop("tela", None)
            tela_v = ativ.pop("tela_v", 0)
            tela_v = tela_v if isinstance(tela_v, int) and not isinstance(tela_v, bool) else 0
            visto = float(r["visto"] or 0)
            amigos.append({**base, "status": st, "atividade": ativ, "tela": tem_tela, "tela_v": tela_v,
                           "sala": self.sala(r["id"]),
                           "visto_ha_seg": int(agora_t - visto) if visto else None})
        ordem = {"online": 0, "ocupado": 1, "ausente": 2, "offline": 3}
        amigos.sort(key=lambda a: (ordem.get(a["status"], 9), a["nome"].lower()))
        return {"amigos": amigos, "recebidos": recebidos, "enviados": enviados}

    def adicionar_amigo(self, u, body):
        nome = str(body.get("usuario") or "").strip().lstrip("@")
        if not RE_USUARIO.fullmatch(nome):
            raise ApiErro(400, "Digite o nome de usuário da pessoa (3 a 20 letras, números, _ ou .).")
        x = self._usuario_por_nome(nome)
        if not x:
            raise ApiErro(404, f"Não achei ninguém chamado \"{nome}\" no ranking.")
        if x["id"] == u["id"]:
            raise ApiErro(400, "Esse é você. :)")
        r = self._amizade(u["id"], x["id"])
        if r and r["estado"] == "aceita":
            return {"ok": True, "estado": "aceita", "msg": f"Você e {x['usuario']} já são amigos."}
        if r and r["de_id"] == x["id"]:          # ele ja tinha pedido: aceita
            self._q("UPDATE amizades SET estado='aceita' WHERE de_id=? AND para_id=?", (x["id"], u["id"]))
            return {"ok": True, "estado": "aceita", "msg": f"Agora você e {x['usuario']} são amigos!"}
        if r:
            return {"ok": True, "estado": "pendente", "msg": "Pedido já enviado. Espere a pessoa aceitar."}
        n = self._q("SELECT COUNT(*) n FROM amizades WHERE de_id=? OR para_id=?", (u["id"], u["id"]), um=True)["n"]
        if n >= MAX_AMIGOS:
            raise ApiErro(400, f"Limite de {MAX_AMIGOS} amigos e pedidos.")
        self._q("INSERT INTO amizades(de_id, para_id, estado, criado) VALUES(?,?, 'pendente', ?)",
                (u["id"], x["id"], agora()))
        return {"ok": True, "estado": "pendente", "msg": f"Pedido enviado para {x['usuario']}."}

    def aceitar_amigo(self, u, nome):
        x = self._usuario_por_nome(nome)
        r = self._q("SELECT * FROM amizades WHERE de_id=? AND para_id=?", (x["id"], u["id"]), um=True) if x else None
        if not r:
            raise ApiErro(404, "Não há pedido de amizade dessa pessoa.")
        self._q("UPDATE amizades SET estado='aceita' WHERE de_id=? AND para_id=?", (x["id"], u["id"]))
        return {"ok": True, "estado": "aceita"}

    def remover_amigo(self, u, nome):
        x = self._usuario_por_nome(nome)
        if x:
            self._q("DELETE FROM amizades WHERE (de_id=? AND para_id=?) OR (de_id=? AND para_id=?)",
                    (u["id"], x["id"], x["id"], u["id"]))
        return {"ok": True}
