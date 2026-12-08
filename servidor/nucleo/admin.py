import datetime as dt
import secrets
import time

from nucleo.constantes import ADMIN_IPS, ADMIN_USUARIO
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora, hash_senha, mes_atual


class AdminMixin:
    """Acoes exclusivas da conta do dono do RADEON: forcar reinicio de todo mundo e trocar a senha de alguem."""

    def _eh_admin(self, u, ip):
        if not u or str(u["usuario"]).strip().lower() != ADMIN_USUARIO:
            return False
        return not ADMIN_IPS or ip in ADMIN_IPS

    def forcar_reinicio(self, u, ip):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        agora_iso = agora()
        self._q("INSERT OR REPLACE INTO admin_cmd(chave, valor, em) VALUES('reiniciar_apos', ?, ?)", (agora_iso, agora_iso))
        return {"ok": True, "em": agora_iso}

    def comando_app(self):
        r = self._q("SELECT valor FROM admin_cmd WHERE chave='reiniciar_apos'", um=True)
        return {"reiniciar_apos": r["valor"] if r else None}

    def admin_trocar_senha(self, u, ip, body):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        usuario = str(body.get("usuario") or "").strip().lstrip("@")
        alvo = self._usuario_por_nome(usuario) if usuario else None
        if not alvo:
            raise ApiErro(404, "Esse usuário não existe.")
        nova = str(body.get("senha") or "")
        if len(nova) < 6 or len(nova) > 200:
            raise ApiErro(400, "A senha nova precisa ter pelo menos 6 caracteres.")
        sal = secrets.token_bytes(16)
        self._q("UPDATE usuarios SET senha_hash=?, sal=? WHERE id=?", (hash_senha(nova, sal), sal, alvo["id"]))
        self._q("DELETE FROM tokens WHERE usuario_id=? AND tipo='sessao'", (alvo["id"],))
        self.esquecer_sessoes(alvo["id"])
        print(f"[admin] {u['usuario']} trocou a senha de @{alvo['usuario']} em {agora()}")
        return {"ok": True, "usuario": alvo["usuario"]}

    # mesma pessoa abrindo o mesmo perfil dentro desse tempo conta uma vez so
    VISITA_JANELA_S = 10 * 60

    def contar_visita(self, uid, visitante_id):
        """Conta uma visualizacao do perfil (o dono vendo o proprio perfil nao conta)."""
        if not visitante_id or visitante_id == uid:
            return
        agora_s = time.time()
        r = self._q("SELECT ultima FROM visitas WHERE usuario_id=? AND visitante_id=?", (uid, visitante_id), um=True)
        if r and agora_s - float(r["ultima"] or 0) < self.VISITA_JANELA_S:
            return
        if r:
            self._q("UPDATE visitas SET vezes=vezes+1, ultima=? WHERE usuario_id=? AND visitante_id=?",
                    (agora_s, uid, visitante_id))
        else:
            self._q("INSERT INTO visitas(usuario_id, visitante_id, vezes, ultima) VALUES(?,?,1,?)",
                    (uid, visitante_id, agora_s))

    def visitas_de(self, uid):
        r = self._q("SELECT COALESCE(SUM(vezes),0) total, COUNT(*) pessoas FROM visitas WHERE usuario_id=?", (uid,), um=True)
        return {"total": int(r["total"] or 0) if r else 0, "pessoas": int(r["pessoas"] or 0) if r else 0}

    def perfil_publico(self, usuario, periodo=None, visitante_id=None):
        u = self._usuario_por_nome(usuario)
        if not u:
            raise ApiErro(404, "Usuário não encontrado.")
        try:
            self.contar_visita(u["id"], visitante_id)
        except Exception as e:          # contar visita nunca derruba o perfil
            print(f"[visitas] erro: {e}")
        d = self.publico(u)
        d["visualizacoes"] = self.visitas_de(u["id"])
        d["status"] = self.status_publico(u["id"])
        d["capa"] = self.capa_url(u)
        d["blender_steam"] = self.blender_steam(u["id"])
        d["competitivo"] = self.competitivo_de(u["id"])
        periodo = periodo or mes_atual()
        d["posicoes"] = {"periodo": periodo, **self.posicoes(u["id"], periodo)}
        tot = self._q("SELECT SUM(foco_seg) foco, SUM(entregas) entregas, SUM(fat_brl) brl, SUM(fat_usd) usd, "
                      "SUM(fat_robux) robux FROM stats WHERE usuario_id=?", (u["id"],), um=True)
        mes = self._q("SELECT * FROM stats WHERE usuario_id=? AND mes=?", (u["id"], periodo), um=True)

        def pack(r, a, b, c, e, f):
            return {"foco_seg": (r[a] or 0) if r else 0, "entregas": (r[b] or 0) if r else 0,
                    "faturamento": {"BRL": (r[c] or 0) if r else 0, "USD": (r[e] or 0) if r else 0,
                                    "ROBUX": (r[f] or 0) if r else 0}}
        d["mes"] = pack(mes, "foco_seg", "entregas", "fat_brl", "fat_usd", "fat_robux")
        d["total"] = pack(tot, "foco", "entregas", "brl", "usd", "robux")
        desde = (dt.date.today() - dt.timedelta(days=371)).isoformat()
        d["dias"] = {r["dia"]: r["foco_seg"] for r in self._q(
            "SELECT dia, foco_seg FROM dias WHERE usuario_id=? AND dia>=? AND foco_seg>0 ORDER BY dia", (u["id"], desde))}
        return d
