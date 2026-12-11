import hmac
import secrets
import sqlite3
import time

from nucleo.constantes import RE_USUARIO
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora, hash_senha, hash_token

import correio
from nucleo import turnstile


class AutenticacaoMixin:
    SESSAO_CACHE_S = 30          # o login fica na memoria por um tempinho: 1 ida ao banco a menos por pedido
    USADO_GRAVAR_S = 600         # "usado" do token so e gravado de 10 em 10 min

    def autenticar(self, token):
        if not token:
            return None, None
        h = hash_token(token)
        t = time.time()
        c = self.sessoes.get(h)
        if c and t - c[2] < self.SESSAO_CACHE_S:
            return c[0], c[1]
        row = self._q("SELECT t.id tid, t.tipo, t.usado t_usado, u.* FROM tokens t JOIN usuarios u "
                      "ON u.id=t.usuario_id WHERE t.hash=?", (h,), um=True)
        if not row:
            self.sessoes.pop(h, None)
            return None, None
        if self.ban_de(row["id"]):
            return None, None
        gravado = c[3] if c else 0
        if t - gravado >= self.USADO_GRAVAR_S:
            self._q("UPDATE tokens SET usado=? WHERE id=?", (agora(), row["tid"]))
            gravado = t
        if len(self.sessoes) > 5000:
            self.sessoes.clear()
        self.sessoes[h] = (row, row["tipo"], t, gravado)
        return row, row["tipo"]

    def esquecer_sessoes(self, uid):
        """Depois de qualquer mudanca feita pela pessoa (perfil, senha, sair...): le do banco de novo."""
        for h, c in list(self.sessoes.items()):
            if c[0]["id"] == uid:
                self.sessoes[h] = (c[0], c[1], 0, c[3])

    def _checar_limite(self, ip):
        t = time.time()
        lst = [x for x in self.falhas.get(ip, []) if t - x < 600]
        self.falhas[ip] = lst
        if len(lst) >= 10:
            raise ApiErro(429, "Muitas tentativas erradas. Espere uns minutos e tente de novo.")

    def registrar(self, body, ip="?"):
        usuario = str(body.get("usuario") or "").strip()
        senha = str(body.get("senha") or "")
        if not RE_USUARIO.fullmatch(usuario):
            raise ApiErro(400, "Usuário: 3 a 20 letras, números, _ ou . (sem espaço).")
        if len(senha) < 6 or len(senha) > 200:
            raise ApiErro(400, "A senha precisa ter pelo menos 6 caracteres.")
        email = str(body.get("email") or "").strip().lower()
        if email:
            if not correio.email_valido(email):
                raise ApiErro(400, "E-mail inválido.")
            self._email_livre(email)
        nome = str(body.get("nome") or usuario).strip()[:40]
        self._checar_dono("nome", self.chave_nome(nome), None)
        self._checar_limite(ip)
        if not turnstile.conferir(body.get("turnstile"), ip):
            raise ApiErro(403, "Não deu pra confirmar que você é gente. Tente criar a conta de novo.")
        sal = secrets.token_bytes(16)
        try:
            self._q("INSERT INTO usuarios(usuario, senha_hash, sal, nome, criado) VALUES(?,?,?,?,?)",
                    (usuario, hash_senha(senha, sal), sal, nome, agora()))
        except sqlite3.IntegrityError:
            raise ApiErro(409, "Esse nome de usuário já existe.")
        u = self._usuario_por_nome(usuario)
        self._registrar_dono("nome", self.chave_nome(nome), u["id"])
        res = {"token": self._novo_token(u["id"], "sessao", "app")}
        if email:
            self._q("INSERT OR REPLACE INTO emails(usuario_id, email, verificado, dois_fatores) VALUES(?,?,0,1)",
                    (u["id"], email))
            try:
                self._mandar_codigo(u, "verificar")
                res["verificar_email"] = True
            except ApiErro as e:
                res["aviso"] = e.msg          # a conta foi criada; da pra pedir o codigo de novo depois
        res["perfil"] = self.privado(u)
        return res

    def entrar(self, body, ip="?"):
        self._checar_limite(ip)
        usuario = str(body.get("usuario") or "").strip()
        senha = str(body.get("senha") or "")
        u = self._usuario_por_nome(usuario) if RE_USUARIO.fullmatch(usuario) else None
        ok = u is not None and hmac.compare_digest(hash_senha(senha, u["sal"]), u["senha_hash"])
        if not ok:
            self.falhas.setdefault(ip, []).append(time.time())
            raise ApiErro(401, "Usuário ou senha errados.")
        ban = self.ban_de(u["id"])
        if ban:
            quando = "pra sempre" if ban["ate"] == self.BAN_SEMPRE else "até " + time.strftime("%d/%m %H:%M", time.localtime(ban["ate"]))
            raise ApiErro(403, f"Conta banida {quando}." + (f" Motivo: {ban['motivo']}" if ban["motivo"] else ""))
        disp = str(body.get("dispositivo") or "app")[:40]
        e = self._email_de(u["id"])
        if e and e["verificado"] and e["dois_fatores"] and self.correio.ligado:
            desafio = self._mandar_codigo(u, "login", disp)
            return {"dois_fatores": True, "desafio": desafio, "email": correio.mascarar(e["email"])}
        return {"token": self._novo_token(u["id"], "sessao", disp), "perfil": self.privado(u)}

    def entrar_com_codigo(self, body, ip="?"):
        """Segunda etapa do login: o codigo que chegou no e-mail."""
        self._checar_limite(ip)
        row = self._conferir_codigo(str(body.get("desafio") or ""), body.get("codigo"), "login", ip)
        u = self._q("SELECT * FROM usuarios WHERE id=?", (row["usuario_id"],), um=True)
        return {"token": self._novo_token(u["id"], "sessao", row["dados"] or "app"), "perfil": self.privado(u)}

    def trocar_senha(self, u, body):
        if not hmac.compare_digest(hash_senha(str(body.get("atual") or ""), u["sal"]), u["senha_hash"]):
            raise ApiErro(401, "Senha atual errada.")
        nova = str(body.get("nova") or "")
        if len(nova) < 6:
            raise ApiErro(400, "A senha nova precisa ter pelo menos 6 caracteres.")
        sal = secrets.token_bytes(16)
        self._q("UPDATE usuarios SET senha_hash=?, sal=? WHERE id=?", (hash_senha(nova, sal), sal, u["id"]))
        self._q("DELETE FROM tokens WHERE usuario_id=? AND tipo='sessao' AND id<>?", (u["id"], u["tid"]))
        return {"ok": True}

    def excluir_conta(self, u, body):
        if not hmac.compare_digest(hash_senha(str(body.get("senha") or ""), u["sal"]), u["senha_hash"]):
            raise ApiErro(401, "Senha errada.")
        uid = u["id"]
        with self.lock:      # na Turso nao ha ON DELETE CASCADE garantido: apaga tudo na mao
            for sql in ("DELETE FROM tokens WHERE usuario_id=?", "DELETE FROM stats WHERE usuario_id=?",
                        "DELETE FROM entrada WHERE usuario_id=?", "DELETE FROM dias WHERE usuario_id=?",
                        "DELETE FROM presenca WHERE usuario_id=?", "DELETE FROM capas WHERE usuario_id=?",
                        "DELETE FROM salas WHERE usuario_id=?", "DELETE FROM emails WHERE usuario_id=?",
                        "DELETE FROM codigos WHERE usuario_id=?", "DELETE FROM steam WHERE usuario_id=?",
                        "DELETE FROM competitivo WHERE usuario_id=?", "DELETE FROM donos WHERE usuario_id=?",
                        "DELETE FROM amizades WHERE de_id=? OR para_id=?", "DELETE FROM usuarios WHERE id=?"):
                self.db.execute(sql, (uid,) * sql.count("?"))
            self.db.commit()
        self.salas.pop(uid, None)
        return {"ok": True}
