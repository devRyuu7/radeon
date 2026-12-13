import hmac
import re
import secrets
import threading
import time

from nucleo.constantes import CODIGO_TENTATIVAS, CODIGO_VALIDADE, ENVIOS_POR_DIA, ENVIO_INTERVALO, RE_USUARIO
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora, hash_senha, hash_token

import correio


_TRAVA_CODIGO = threading.Lock()      # conferir + contar tentativa de uma vez (pedidos em paralelo nao furam os 5 erros)


class EmailMixin:
    def _email_de(self, uid):
        return self._q("SELECT * FROM emails WHERE usuario_id=?", (uid,), um=True)

    def _email_livre(self, email, uid=None):
        r = self._q("SELECT usuario_id FROM emails WHERE email=? AND verificado=1", (email,), um=True)
        if r and r["usuario_id"] != uid:
            raise ApiErro(409, "Esse e-mail já está em uso em outra conta.")

    def _mandar_codigo(self, u, tipo, dados=""):
        """Cria um codigo de 6 digitos, manda por e-mail e devolve o id dele (o codigo em si so vai no e-mail)."""
        e = self._email_de(u["id"])
        if not e:
            raise ApiErro(400, "Essa conta não tem e-mail.")
        agora_t = time.time()
        lst = [(t, k) for t, k in self.envios.get(u["id"], []) if agora_t - t < 86400]
        ultimo = max((t for t, k in lst if k == tipo), default=0)       # intervalo conta por tipo de e-mail
        if agora_t - ultimo < ENVIO_INTERVALO:
            raise ApiErro(429, f"Espere {int(ENVIO_INTERVALO - (agora_t - ultimo)) + 1} s para pedir outro código.")
        if len(lst) >= ENVIOS_POR_DIA:
            raise ApiErro(429, "Muitos e-mails hoje. Tente de novo amanhã.")
        cid = secrets.token_urlsafe(18)
        codigo = f"{secrets.randbelow(10 ** 6):06d}"
        self._q("DELETE FROM codigos WHERE (usuario_id=? AND tipo=?) OR expira<?", (u["id"], tipo, agora_t))
        self._q("INSERT INTO codigos(id, usuario_id, tipo, hash, expira, dados) VALUES(?,?,?,?,?,?)",
                (cid, u["id"], tipo, hash_token(cid + codigo), agora_t + CODIGO_VALIDADE, dados))
        try:
            self.correio.enviar_codigo(e["email"], tipo, u["usuario"], codigo)
        except correio.ErroCorreio as ex:
            self._q("DELETE FROM codigos WHERE id=?", (cid,))
            raise ApiErro(503, str(ex))
        self.envios[u["id"]] = lst + [(agora_t, tipo)]
        return cid

    def _conferir_codigo(self, cid, codigo, tipo, ip="?", uid=None):
        """Linha do codigo se estiver certo (e apaga ele). Erros contam tentativas; 5 erros apagam o codigo."""
        codigo = re.sub(r"\D", "", str(codigo or ""))
        with _TRAVA_CODIGO:
            return self._conferir_codigo_travado(cid, codigo, tipo, ip, uid)

    def _conferir_codigo_travado(self, cid, codigo, tipo, ip, uid):
        if uid is not None:
            row = self._q("SELECT * FROM codigos WHERE usuario_id=? AND tipo=?", (uid, tipo), um=True)
        else:
            row = self._q("SELECT * FROM codigos WHERE id=? AND tipo=?", (cid, tipo), um=True)
        if not row or row["expira"] < time.time():
            raise ApiErro(400, "Código vencido. Peça um novo.")
        if len(codigo) != 6 or not hmac.compare_digest(hash_token(row["id"] + codigo), row["hash"]):
            self.falhas.setdefault(ip, []).append(time.time())
            if row["tentativas"] + 1 >= CODIGO_TENTATIVAS:
                self._q("DELETE FROM codigos WHERE id=?", (row["id"],))
                raise ApiErro(400, "Código errado de novo. Peça um novo código.")
            self._q("UPDATE codigos SET tentativas=tentativas+1 WHERE id=?", (row["id"],))
            raise ApiErro(400, "Código errado.")
        self._q("DELETE FROM codigos WHERE id=?", (row["id"],))
        return row

    def definir_email(self, u, body):
        email = str(body.get("email") or "").strip().lower()
        if not correio.email_valido(email):
            raise ApiErro(400, "E-mail inválido.")
        self._email_livre(email, u["id"])
        e = self._email_de(u["id"])
        if e and e["email"] == email and e["verificado"]:
            return {"ok": True, "email": email, "email_verificado": True}
        if e and e["verificado"] and not hmac.compare_digest(hash_senha(str(body.get("senha") or ""), u["sal"]),
                                                             u["senha_hash"]):
            # trocar um e-mail ja confirmado pede a senha (sessao roubada nao troca o e-mail e depois a senha)
            raise ApiErro(401, "Senha errada. Pra trocar um e-mail confirmado, digite sua senha.")
        self._q("INSERT OR REPLACE INTO emails(usuario_id, email, verificado, dois_fatores) VALUES(?,?,0,?)",
                (u["id"], email, e["dois_fatores"] if e else 1))
        try:
            self._mandar_codigo(u, "verificar", email)       # o codigo fica preso a ESTE e-mail
        except ApiErro:
            if e:                                            # nao mandou: o e-mail antigo continua valendo
                self._q("INSERT OR REPLACE INTO emails(usuario_id, email, verificado, dois_fatores) VALUES(?,?,?,?)",
                        (u["id"], e["email"], e["verificado"], e["dois_fatores"]))
            else:
                self._q("DELETE FROM emails WHERE usuario_id=?", (u["id"],))
            raise
        return {"ok": True, "email": email, "email_verificado": False}

    def reenviar_verificacao(self, u):
        e = self._email_de(u["id"])
        if not e:
            raise ApiErro(400, "Coloque um e-mail primeiro.")
        if e["verificado"]:
            return {"ok": True, "email_verificado": True}
        self._mandar_codigo(u, "verificar", e["email"])
        return {"ok": True}

    def verificar_email(self, u, body, ip="?"):
        self._checar_limite(ip)
        row = self._conferir_codigo("", body.get("codigo"), "verificar", ip, uid=u["id"])
        e = self._email_de(u["id"])
        if not e or (row["dados"] and row["dados"] != e["email"]):
            raise ApiErro(400, "Esse código era de outro e-mail. Peça um novo.")
        self._email_livre(e["email"], u["id"])
        self._q("UPDATE emails SET verificado=1 WHERE usuario_id=?", (u["id"],))
        return {"ok": True, "email_verificado": True, "dois_fatores": bool(e["dois_fatores"])}

    def seguranca(self, u, body):
        """Liga/desliga a verificacao em 2 etapas (desligar pede a senha)."""
        liga = bool(body.get("dois_fatores"))
        e = self._email_de(u["id"])
        if liga and not (e and e["verificado"]):
            raise ApiErro(400, "Confirme seu e-mail antes de ligar a verificação em 2 etapas.")
        if not liga and not hmac.compare_digest(hash_senha(str(body.get("senha") or ""), u["sal"]),
                                                u["senha_hash"]):
            raise ApiErro(401, "Senha errada.")
        if e:
            self._q("UPDATE emails SET dois_fatores=? WHERE usuario_id=?", (1 if liga else 0, u["id"]))
        return {"ok": True, "dois_fatores": liga}

    def _usuario_por_login(self, login):
        """Usuario pelo nome ou pelo e-mail CONFIRMADO."""
        login = str(login or "").strip().lstrip("@")
        if "@" in login:
            r = self._q("SELECT usuario_id FROM emails WHERE email=? AND verificado=1", (login.lower(),), um=True)
            return self._q("SELECT * FROM usuarios WHERE id=?", (r["usuario_id"],), um=True) if r else None
        return self._usuario_por_nome(login) if RE_USUARIO.fullmatch(login) else None

    def esqueci_senha(self, body, ip="?"):
        self._checar_limite(ip)
        msg = "Se essa conta tiver e-mail confirmado, mandamos um código para ele."
        u = self._usuario_por_login(body.get("login"))
        e = self._email_de(u["id"]) if u else None
        if not (e and e["verificado"]):
            self.falhas.setdefault(ip, []).append(time.time())     # conta chute de nomes
            return {"ok": True, "msg": msg}
        if not self._limite(f"recuperar:{u['id']}", 3, 86400):    # nao vira spam na caixa de quem e dono
            return {"ok": True, "msg": msg}
        try:
            self._mandar_codigo(u, "recuperar")
        except ApiErro:
            pass                        # mesma resposta sempre: nao revela se a conta existe
        return {"ok": True, "msg": msg}

    def redefinir_senha(self, body, ip="?"):
        self._checar_limite(ip)
        u = self._usuario_por_login(body.get("login"))
        if not u:
            self.falhas.setdefault(ip, []).append(time.time())
            raise ApiErro(400, "Código vencido. Peça um novo.")
        nova = str(body.get("nova") or "")
        if len(nova) < 6 or len(nova) > 200:
            raise ApiErro(400, "A senha nova precisa ter pelo menos 6 caracteres.")
        self._conferir_codigo("", body.get("codigo"), "recuperar", ip, uid=u["id"])
        sal = secrets.token_bytes(16)
        self._q("UPDATE usuarios SET senha_hash=?, sal=? WHERE id=?", (hash_senha(nova, sal), sal, u["id"]))
        self._q("DELETE FROM tokens WHERE usuario_id=?", (u["id"],))     # sessoes e tokens de API: tudo cai
        self.esquecer_sessoes(u["id"])
        u = self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True)
        # o codigo do e-mail ja provou que e a pessoa: entra direto (sem pedir outro codigo)
        return {"ok": True, "token": self._novo_token(u["id"], "sessao", "app"), "perfil": self.privado(u)}

    def sair(self, token):
        self._q("DELETE FROM tokens WHERE hash=?", (hash_token(token),))
        return {"ok": True}
