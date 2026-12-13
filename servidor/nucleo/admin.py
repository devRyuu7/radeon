import datetime as dt
import json
import math
import secrets
import time

from nucleo.constantes import ADMIN_IPS, ADMIN_USUARIO, RE_USUARIO, SEM_BANIDOS
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora, hash_senha, mes_atual


class AdminMixin:
    """Acoes exclusivas da conta do dono do RADEON: forcar reinicio de todo mundo e trocar a senha de alguem."""

    def _eh_admin(self, u, ip):
        if not u or str(u["usuario"]).strip().lower() != ADMIN_USUARIO:
            return False
        return not ADMIN_IPS or ip in ADMIN_IPS

    def _log_admin(self, ip, texto):
        """Toda acao de admin fica registrada no banco (alem do log do Render), pra dar pra auditar depois."""
        print(texto)
        try:
            self._q("INSERT INTO admin_log(texto, ip, em) VALUES(?,?,?)", (texto[:500], str(ip)[:64], agora()))
        except Exception as e:      # registro nunca impede a acao
            print(f"[admin] falhou gravar o registro: {e!r}")

    def forcar_reinicio(self, u, ip):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        self._log_admin(ip, f"[admin] {u['usuario']} forcou o reinicio de todo mundo em {agora()}")
        agora_iso = agora()
        self._q("INSERT OR REPLACE INTO admin_cmd(chave, valor, em) VALUES('reiniciar_apos', ?, ?)", (agora_iso, agora_iso))
        return {"ok": True, "em": agora_iso}

    @staticmethod
    def _horas(body):
        try:
            h = float(body.get("horas") or 0)
        except (TypeError, ValueError):
            raise ApiErro(400, "Duração inválida.")
        if not math.isfinite(h) or h < 0 or h > 24 * 365 * 10:
            raise ApiErro(400, "Duração inválida.")
        return h

    def comando_app(self):
        r = self._q("SELECT valor FROM admin_cmd WHERE chave='reiniciar_apos'", um=True)
        return {"reiniciar_apos": r["valor"] if r else None}

    # ------------------------------------------------------------ ban, nome, tempo de ocio, comunidade fechada
    BAN_SEMPRE = -1.0

    def _alvo_admin(self, u, ip, body, pode_admin=False):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        usuario = str(body.get("usuario") or "").strip().lstrip("@")
        alvo = self._usuario_por_nome(usuario) if RE_USUARIO.fullmatch(usuario) else None
        if not alvo:
            raise ApiErro(404, "Esse usuário não existe.")
        if not pode_admin and str(alvo["usuario"]).strip().lower() == ADMIN_USUARIO:
            raise ApiErro(400, "Isso não dá pra fazer na conta do admin.")
        return alvo

    def _admin_usuario(self, uid):
        return self._q("SELECT * FROM admin_usuario WHERE usuario_id=?", (uid,), um=True)

    def _admin_usuario_set(self, uid, **campos):
        atual = self._admin_usuario(uid)
        d = {"ban_ate": None, "ban_motivo": None, "ocio_seg": None}
        if atual:
            d.update({k: atual[k] for k in d})
        d.update(campos)
        self._q("INSERT OR REPLACE INTO admin_usuario(usuario_id, ban_ate, ban_motivo, ocio_seg, em) VALUES(?,?,?,?,?)",
                (uid, d["ban_ate"], d["ban_motivo"], d["ocio_seg"], agora()))

    def ban_de(self, uid):
        """None se nao esta banido; senao {ate (epoch, -1 = pra sempre), motivo}."""
        r = self._admin_usuario(uid)
        if not r or r["ban_ate"] is None:
            return None
        ate = float(r["ban_ate"])
        if ate != self.BAN_SEMPRE and ate <= time.time():
            return None
        return {"ate": ate, "motivo": r["ban_motivo"] or ""}

    OCIO_DESLIGADO = -1

    def ocio_de(self, uid):
        r = self._admin_usuario(uid)
        return int(r["ocio_seg"]) if r and r["ocio_seg"] else None

    def admin_banir(self, u, ip, body):
        alvo = self._alvo_admin(u, ip, body)
        horas = self._horas(body)
        motivo = str(body.get("motivo") or "").strip()[:200]
        if horas < 0:
            raise ApiErro(400, "Duração inválida.")
        ate = self.BAN_SEMPRE if horas == 0 else time.time() + horas * 3600
        self._admin_usuario_set(alvo["id"], ban_ate=ate, ban_motivo=motivo)
        pcs = self.banir_hws(alvo["id"]) if ate == self.BAN_SEMPRE else 0     # pra sempre: os PCs dela tambem
        self.esquecer_ranking()                                               # some do ranking na hora
        self._q("DELETE FROM tokens WHERE usuario_id=?", (alvo["id"],))      # sai de todo lugar na hora
        self.esquecer_sessoes(alvo["id"])
        for h, c in list(self.sessoes.items()):
            if c[0]["id"] == alvo["id"]:
                self.sessoes.pop(h, None)
        self._log_admin(ip, f"[admin] {u['usuario']} baniu @{alvo['usuario']} ({'pra sempre' if horas == 0 else f'{horas}h'}) em {agora()}")
        return {"ok": True, "usuario": alvo["usuario"], "ban": self.ban_de(alvo["id"]), "pcs": pcs}

    def admin_desbanir(self, u, ip, body):
        alvo = self._alvo_admin(u, ip, body)
        self._admin_usuario_set(alvo["id"], ban_ate=None, ban_motivo=None)
        self.desbanir_hws(alvo["id"])
        self.esquecer_ranking()
        self._log_admin(ip, f"[admin] {u['usuario']} desbaniu @{alvo['usuario']} em {agora()}")
        return {"ok": True, "usuario": alvo["usuario"]}

    def admin_renomear(self, u, ip, body):
        alvo = self._alvo_admin(u, ip, body)
        novo = str(body.get("novo") or "").strip().lstrip("@")
        if not RE_USUARIO.fullmatch(novo):
            raise ApiErro(400, "Nome de usuário: 3 a 20 letras, números, _ ou .")
        if novo.lower() == ADMIN_USUARIO:
            raise ApiErro(400, "Esse nome é reservado.")
        outro = self._usuario_por_nome(novo)
        if outro and outro["id"] != alvo["id"]:
            raise ApiErro(409, "Já existe alguém com esse nome.")
        antigo = alvo["usuario"]
        self._q("UPDATE usuarios SET usuario=? WHERE id=?", (novo, alvo["id"]))
        self.esquecer_sessoes(alvo["id"])
        self._log_admin(ip, f"[admin] {u['usuario']} renomeou @{antigo} para @{novo} em {agora()}")
        return {"ok": True, "antes": antigo, "usuario": novo}

    def admin_ocio(self, u, ip, body):
        alvo = self._alvo_admin(u, ip, body, pode_admin=True)
        seg = body.get("segundos")
        try:                                   # -1.0 / "-1.0" passavam direto e tiravam o ocio de qualquer conta
            seg = seg if seg in (None, "", "sem") else int(float(seg))
        except (TypeError, ValueError, OverflowError):
            raise ApiErro(400, "Tempo de ócio inválido.")
        if seg in ("sem", -1):                    # sem ocio: o foco nunca pausa por estar parado (so o dono)
            if str(alvo["usuario"]).strip().lower() != ADMIN_USUARIO:
                raise ApiErro(400, "Tirar o ócio só vale pra conta do dono.")
            seg = self.OCIO_DESLIGADO
        else:
            seg = None if seg in (None, "", 0, "0") else int(seg)
        if seg is not None and seg != self.OCIO_DESLIGADO and not 15 <= seg <= 3600:
            raise ApiErro(400, "Tempo de ócio: de 15 segundos a 60 minutos (ou vazio pro padrão).")
        self._admin_usuario_set(alvo["id"], ocio_seg=seg)
        self.esquecer_sessoes(alvo["id"])
        self._log_admin(ip, f"[admin] {u['usuario']} pos o ocio de @{alvo['usuario']} em {seg or 'padrao'} em {agora()}")
        return {"ok": True, "usuario": alvo["usuario"], "ocio_seg": seg}

    def comunidade_fechada(self):
        """None se aberta; senao {motivo, ate (epoch ou null = ate reabrir)}."""
        r = self._q("SELECT valor FROM admin_cmd WHERE chave='com_fechada'", um=True)
        if not r:
            return None
        try:
            d = json.loads(r["valor"])
        except ValueError:
            return None
        if d.get("ate") and float(d["ate"]) <= time.time():
            return None
        return {"motivo": d.get("motivo") or "", "ate": d.get("ate")}

    def admin_comunidade(self, u, ip, body):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        if not body.get("fechar"):
            self._q("DELETE FROM admin_cmd WHERE chave='com_fechada'")
            self._log_admin(ip, f"[admin] {u['usuario']} reabriu a comunidade em {agora()}")
            return {"ok": True, "fechada": None}
        horas = self._horas(body)
        motivo = str(body.get("motivo") or "").strip()[:240]
        if not motivo:
            raise ApiErro(400, "Escreve o motivo: é o que a galera vai ver.")
        valor = json.dumps({"motivo": motivo, "ate": time.time() + horas * 3600 if horas > 0 else None})
        self._q("INSERT OR REPLACE INTO admin_cmd(chave, valor, em) VALUES('com_fechada', ?, ?)", (valor, agora()))
        self._log_admin(ip, f"[admin] {u['usuario']} fechou a comunidade ({horas or 'sem prazo'}h) em {agora()}")
        return {"ok": True, "fechada": self.comunidade_fechada()}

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
        self._q("DELETE FROM tokens WHERE usuario_id=?", (alvo["id"],))       # sessoes e tokens de API
        self.esquecer_sessoes(alvo["id"])
        self._log_admin(ip, f"[admin] {u['usuario']} trocou a senha de @{alvo['usuario']} em {agora()}")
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
        if not u or self.ban_de(u["id"]):              # banido some: o perfil fica como se nao existisse
            raise ApiErro(404, "Usuário não encontrado.")
        try:
            self.contar_visita(u["id"], visitante_id)
        except Exception as e:          # contar visita nunca derruba o perfil
            print(f"[visitas] erro: {e}")
        d = self.publico(u)
        d["visualizacoes"] = self.visitas_de(u["id"])
        d["discord_nome"] = self.discord_nome_publico(u["id"])     # pra galera reconhecer quem e quem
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
