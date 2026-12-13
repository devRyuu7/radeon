import hmac
import os
import secrets
import sqlite3
import time

from nucleo.constantes import ADMIN_USUARIO, RE_USUARIO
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
        row = self._q(f"SELECT t.id tid, t.tipo, t.usado t_usado, {self.COLS_U} FROM tokens t JOIN usuarios u "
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

    FALHAS_CONTA = 20            # senhas erradas na mesma conta (qualquer IP) em 15 min: trava o chute distribuido

    def _checar_limite(self, ip, conta=None):
        # conta travada por chute: quem ja entrou nessa conta a partir deste IP continua podendo tentar
        # (senao qualquer um trava o login de outra pessoa so errando a senha dela 20 vezes)
        t = time.time()
        if len(self.falhas) > 20000:          # IPs inventados nao enchem a memoria pra sempre
            for k in [k for k, v in self.falhas.items() if not v or t - v[-1] >= 900]:
                self.falhas.pop(k, None)
        lst = [x for x in self.falhas.get(ip, []) if t - x < 600]
        if lst:
            self.falhas[ip] = lst
        else:
            self.falhas.pop(ip, None)
        if len(lst) >= 10:
            raise ApiErro(429, "Muitas tentativas erradas. Espere uns minutos e tente de novo.")
        if conta:
            k = "conta:" + conta.lower()
            lc = [x for x in self.falhas.get(k, []) if t - x < 900]
            if lc:
                self.falhas[k] = lc
            else:
                self.falhas.pop(k, None)
            bons = self.__dict__.setdefault("_ips_bons", {}).get(conta.lower(), ())
            if len(lc) >= self.FALHAS_CONTA and ip not in bons:
                raise ApiErro(429, "Muitas tentativas erradas nessa conta. Espere uns minutos e tente de novo.")

    def registrar(self, body, ip="?"):
        usuario = str(body.get("usuario") or "").strip()
        senha = str(body.get("senha") or "")
        self._checar_limite(ip)          # antes de qualquer resposta que diga se o nome/e-mail ja existe
        try:
            self.barrar_hw(body.get("_hw"))   # PC banido nao cria conta nova
        except ApiErro:
            self.registrar_acesso("bloqueado", ip, body.get("_origem"), nome=usuario, hw=body.get("_hw"),
                                  detalhe="PC banido tentou criar conta")
            raise
        if not RE_USUARIO.fullmatch(usuario):
            raise ApiErro(400, "Usuário: 3 a 20 letras, números, _ ou . (sem espaço).")
        if usuario.lower() == ADMIN_USUARIO and os.environ.get("RADEON_ADMIN_CADASTRO") != "1":
            # o nome do dono nunca fica livre pra outra pessoa pegar (so com a chave ligada no Render, pra recriar)
            raise ApiErro(409, "Esse nome de usuário já existe.")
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
        self.lembrar_hw(u["id"], body.get("_hw"))
        self.registrar_acesso("conta_criada", ip, body.get("_origem"), usuario=u, hw=body.get("_hw"))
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
        usuario = str(body.get("usuario") or "").strip()
        valido = bool(RE_USUARIO.fullmatch(usuario))
        self._checar_limite(ip, usuario if valido else None)
        senha = str(body.get("senha") or "")
        u = self._usuario_por_nome(usuario) if valido else None
        ok = u is not None and hmac.compare_digest(hash_senha(senha, u["sal"]), u["senha_hash"])
        if not ok:
            self.falhas.setdefault(ip, []).append(time.time())
            if u is not None:
                self.falhas.setdefault("conta:" + usuario.lower(), []).append(time.time())
                self.registrar_acesso("login_falhou", ip, body.get("_origem"), usuario=u, hw=body.get("_hw"))
            raise ApiErro(401, "Usuário ou senha errados.")
        if not self._limite(f"login_ok:{u['id']}", 30, 600):     # login certo tambem custa (senha forte + token novo)
            raise ApiErro(429, "Muitos logins seguidos nessa conta. Espere uns minutos.")
        bons = self.__dict__.setdefault("_ips_bons", {})
        if len(bons) > 20000:
            bons.clear()
        lst = [x for x in bons.get(usuario.lower(), ()) if x != ip][-4:]
        bons[usuario.lower()] = lst + [ip]
        try:
            self.barrar_hw(body.get("_hw"), u)
        except ApiErro:
            self.registrar_acesso("bloqueado", ip, body.get("_origem"), usuario=u, hw=body.get("_hw"),
                                  detalhe="entrou num PC banido")
            raise
        ban = self.ban_de(u["id"])
        if ban:
            self.lembrar_hw(u["id"], body.get("_hw"))       # banido tentando de outro PC: esse PC tambem fica marcado
            self.registrar_acesso("bloqueado", ip, body.get("_origem"), usuario=u, hw=body.get("_hw"),
                                  detalhe="conta banida tentou entrar")
            quando = "pra sempre" if ban["ate"] == self.BAN_SEMPRE else "até " + time.strftime("%d/%m %H:%M", time.localtime(ban["ate"]))
            raise ApiErro(403, f"Conta banida {quando}." + (f" Motivo: {ban['motivo']}" if ban["motivo"] else ""))
        self.lembrar_hw(u["id"], body.get("_hw"))
        disp = str(body.get("dispositivo") or "app")[:40]
        e = self._email_de(u["id"])
        if e and e["verificado"] and e["dois_fatores"] and self.correio.ligado:
            desafio = self._mandar_codigo(u, "login", disp)
            return {"dois_fatores": True, "desafio": desafio, "email": correio.mascarar(e["email"])}
        self.registrar_acesso("login", ip, body.get("_origem"), usuario=u, hw=body.get("_hw"))
        return {"token": self._novo_token(u["id"], "sessao", disp), "perfil": self.privado(u)}

    def entrar_com_codigo(self, body, ip="?"):
        """Segunda etapa do login: o codigo que chegou no e-mail."""
        self._checar_limite(ip)
        row = self._conferir_codigo(str(body.get("desafio") or ""), body.get("codigo"), "login", ip)
        u = self._q("SELECT * FROM usuarios WHERE id=?", (row["usuario_id"],), um=True)
        self.registrar_acesso("dois_fatores", ip, body.get("_origem"), usuario=u, hw=body.get("_hw"))
        return {"token": self._novo_token(u["id"], "sessao", row["dados"] or "app"), "perfil": self.privado(u)}

    def trocar_senha(self, u, body):
        if not hmac.compare_digest(hash_senha(str(body.get("atual") or ""), u["sal"]), u["senha_hash"]):
            raise ApiErro(401, "Senha atual errada.")
        nova = str(body.get("nova") or "")
        if len(nova) < 6 or len(nova) > 200:
            raise ApiErro(400, "A senha nova precisa ter pelo menos 6 caracteres.")
        sal = secrets.token_bytes(16)
        self._q("UPDATE usuarios SET senha_hash=?, sal=? WHERE id=?", (hash_senha(nova, sal), sal, u["id"]))
        # todos os outros logins E tokens de API caem (um token criado por quem invadiu nao sobrevive a troca)
        self._q("DELETE FROM tokens WHERE usuario_id=? AND id<>?", (u["id"], u["tid"]))
        return {"ok": True}

    def excluir_conta(self, u, body):
        if not hmac.compare_digest(hash_senha(str(body.get("senha") or ""), u["sal"]), u["senha_hash"]):
            raise ApiErro(401, "Senha errada.")
        if str(u["usuario"]).strip().lower() == ADMIN_USUARIO:
            raise ApiErro(403, "A conta do dono não pode ser excluída.")
        uid = u["id"]
        nome = str(u["usuario"]).lower()
        # convite de sala privada e guardado pelo nome: sai de todas, senao quem pegar o nome depois entrava
        for r in self._q("SELECT id, convidados FROM com_salas WHERE convidados<>''"):
            lst = [x for x in r["convidados"].split(",") if x and x.lower() != nome]
            if len(lst) != len([x for x in r["convidados"].split(",") if x]):
                self._q("UPDATE com_salas SET convidados=? WHERE id=?", (",".join(lst), r["id"]))
        with self.lock:      # na Turso nao ha ON DELETE CASCADE garantido: apaga tudo na mao
            for sql in ("DELETE FROM com_msgs WHERE sala IN (SELECT 's' || id FROM com_salas WHERE dono_id=?)",
                        "DELETE FROM com_salas WHERE dono_id=?", "DELETE FROM com_msgs WHERE usuario_id=?",
                        "DELETE FROM com_figs WHERE usuario_id=?", "DELETE FROM com_imgs WHERE usuario_id=?",
                        "DELETE FROM com_lidas WHERE usuario_id=?", "DELETE FROM discord_vinculo WHERE usuario_id=?",
                        "DELETE FROM discord_auto WHERE usuario_id=?", "DELETE FROM dispositivos WHERE usuario_id=?",
                        "DELETE FROM com_mencoes WHERE usuario_id=? OR de_id=?",
                        "DELETE FROM visitas WHERE usuario_id=? OR visitante_id=?",
                        "DELETE FROM admin_usuario WHERE usuario_id=?","DELETE FROM tokens WHERE usuario_id=?", "DELETE FROM stats WHERE usuario_id=?",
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
