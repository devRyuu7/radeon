"""Verificacao pelo Discord: pra usar o app, a pessoa entra no servidor do Discord do Vertex, clica no botao do bot no
canal de verificacao e recebe um codigo unico (so ela ve). Digita o codigo no app e a conta fica ligada aquele
Discord. Assim o dono sabe quem e quem, e quem foi banido nao volta com outra conta usando o mesmo Discord.

Tambem guarda o Discord que o app viu aberto no PC (automatico, sem codigo): so pra reconhecer a pessoa no perfil.
Isso vem do proprio app, entao nao prova nada; quem prova e o codigo do bot.

O dono liga tudo pelo painel Admin do app: cola o id do canal e o convite do servidor e o bot posta o botao.
Enquanto o dono nao ligar a exigencia, ninguem e obrigado a verificar (nada trava se o bot estiver fora).
"""
import hashlib
import json
import re
import secrets
import threading
import time

from nucleo.constantes import ADMIN_USUARIO, RE_USUARIO
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora

ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"      # sem 0/O, 1/I: facil de digitar
VALIDADE_S = 15 * 60
RE_ID = re.compile(r"\d{5,25}")
RE_CONVITE = re.compile(r"https://(?:www\.)?(?:discord\.gg|discord\.com/invite)/[A-Za-z0-9-]{2,40}/?")
# o que quem ainda nao verificou pode fazer (o resto responde 403 pedindo a verificacao)
LIVRES = (("GET", "/api/v1/eu"), ("POST", "/api/v1/eu/discord/verificar"), ("PUT", "/api/v1/eu/discord"),
          ("DELETE", "/api/v1/sessoes"))
CUSTOM_ID = "verif:gerar"


def _h(codigo):
    return hashlib.sha256(("vertex-discord:" + codigo).encode()).hexdigest()


def normalizar(codigo):
    c = re.sub(r"[^A-Za-z0-9]", "", str(codigo or "")).upper()
    if c.startswith("VTX"):
        c = c[3:]
    return c if len(c) == 8 and all(x in ALFABETO for x in c) else ""


class VerificacaoMixin:
    def _verif_trava(self):
        return self.__dict__.setdefault("_verif_lock", threading.Lock())

    # ---------------- configuracao (guardada no banco: vale mesmo depois de reiniciar)
    def verif_cfg(self):
        c = self.__dict__.get("_verif_cfg_mem")
        if c and time.time() - c[0] < 30:
            return c[1]
        try:
            r = self._q("SELECT valor FROM discord_estado WHERE chave='verificacao'", um=True)
            d = json.loads(r["valor"]) if r else {}
        except Exception:  # noqa: BLE001
            d = {}
        d = {"canal": str(d.get("canal") or ""), "msg": str(d.get("msg") or ""), "convite": str(d.get("convite") or ""),
             "exigir": bool(d.get("exigir"))}
        self._verif_cfg_mem = (time.time(), d)
        return d

    def _verif_gravar(self, d):
        self._q("INSERT INTO discord_estado(chave, valor, em) VALUES('verificacao',?,?) ON CONFLICT(chave) DO UPDATE "
                "SET valor=excluded.valor, em=excluded.em", (json.dumps(d), agora()))
        self._verif_cfg_mem = (time.time(), d)

    # ---------------- quem e quem
    def vinculo_de(self, uid):
        return self._q("SELECT discord_id, discord_nome, em FROM discord_vinculo WHERE usuario_id=?", (uid,), um=True)

    def discord_auto_de(self, uid):
        return self._q("SELECT discord_id, discord_nome, em FROM discord_auto WHERE usuario_id=?", (uid,), um=True)

    def discord_nome_publico(self, uid):
        v = self.vinculo_de(uid) or self.discord_auto_de(uid)
        return v["discord_nome"] if v else None

    def precisa_verificar(self, u):
        if not u or str(u["usuario"]).strip().lower() == ADMIN_USUARIO:
            return False
        if not self.verif_cfg()["exigir"]:
            return False
        ok = self.__dict__.setdefault("_verif_ok", set())
        if u["id"] in ok:
            return False
        if self.vinculo_de(u["id"]):
            if len(ok) > 50000:
                ok.clear()
            ok.add(u["id"])
            return False
        return True

    def barrar_sem_verificar(self, u, metodo, caminho):
        """Chamado pelo despachante em toda rota com login."""
        if (metodo, caminho) in LIVRES or (metodo == "DELETE" and caminho.startswith("/api/v1/sessoes")):
            return
        if self.precisa_verificar(u):
            raise ApiErro(403, "Verifique sua conta no Discord do Vertex pra continuar usando o app.",
                          verificar_discord=True, convite=self.verif_cfg()["convite"])

    def dados_discord(self, u):
        v, a, cfg = self.vinculo_de(u["id"]), self.discord_auto_de(u["id"]), self.verif_cfg()
        return {"verificado": bool(v), "nome": v["discord_nome"] if v else None,
                "visto": a["discord_nome"] if a else None, "precisa": self.precisa_verificar(u),
                "convite": cfg["convite"]}

    # ---------------- Discord visto pelo app (automatico)
    def discord_automatico(self, u, body):
        did = str(body.get("id") or "")
        nome = re.sub(r"[\x00-\x1f\x7f]", "", str(body.get("nome") or "")).strip()[:40]
        if not RE_ID.fullmatch(did) or not nome:
            raise ApiErro(400, "Discord inválido.")
        if not self._limite(f"dc_auto:{u['id']}", 10, 3600):
            raise ApiErro(429, "Calma.")
        self._q("INSERT INTO discord_auto(usuario_id, discord_id, discord_nome, em) VALUES(?,?,?,?) ON CONFLICT(usuario_id) "
                "DO UPDATE SET discord_id=excluded.discord_id, discord_nome=excluded.discord_nome, em=excluded.em",
                (u["id"], did, nome, agora()))
        return {"ok": True}

    # ---------------- codigo pelo bot
    def _discord_banido(self, discord_id):
        """Conta banida ligada a esse Discord (verificada ou vista pelo app) -> nome dela; senao None."""
        for t in ("discord_vinculo", "discord_auto"):
            for r in self._q(f"SELECT x.usuario_id, u.usuario FROM {t} x JOIN usuarios u ON u.id=x.usuario_id "
                             "WHERE x.discord_id=?", (discord_id,)):
                if self.ban_de(r["usuario_id"]):
                    return r["usuario"]
        return None

    def gerar_codigo_discord(self, discord_id, discord_nome):
        """Texto da resposta do bot (so a pessoa ve)."""
        discord_id = str(discord_id or "")
        if not RE_ID.fullmatch(discord_id):
            return "Não consegui ver quem você é no Discord."
        if self._discord_banido(discord_id):
            return "🚫 Esse Discord está ligado a uma conta banida do Vertex."
        ja = self._q("SELECT u.usuario FROM discord_vinculo v JOIN usuarios u ON u.id=v.usuario_id WHERE v.discord_id=?",
                     (discord_id,), um=True)
        if ja:
            return f"Esse Discord já está ligado à conta **@{ja['usuario']}** do Vertex. Se não foi você, fale com o dono."
        if not self._limite(f"dc_cod:{discord_id}", 5, 3600):
            return "Você pediu códigos demais. Espere um pouco e tente de novo."
        cod = "".join(secrets.choice(ALFABETO) for _ in range(8))
        t = time.time()
        self._q("DELETE FROM discord_codigos WHERE criado<? OR discord_id=?", (t - VALIDADE_S, discord_id))
        self._q("INSERT INTO discord_codigos(hash, discord_id, discord_nome, criado) VALUES(?,?,?,?)",
                (_h(cod), discord_id, str(discord_nome or "")[:40], t))
        bonito = f"VTX-{cod[:4]}-{cod[4:]}"
        return (f"🔑 Seu código do Vertex: **`{bonito}`**\n\nAbra o app do Vertex e digite esse código na tela de "
                f"verificação. Vale por 15 minutos e só uma vez. **Não mande pra ninguém.**")

    def verificar_codigo_discord(self, u, body):
        if not self._limite(f"dc_verif:{u['id']}", 10, 600):
            raise ApiErro(429, "Tentativas demais. Espere uns minutos.")
        cod = normalizar(body.get("codigo"))
        if not cod:
            raise ApiErro(400, "Código inválido. Ele tem o formato VTX-XXXX-XXXX.")
        with self._verif_trava():
            r = self._q("SELECT * FROM discord_codigos WHERE hash=?", (_h(cod),), um=True)
            if not r or r["usado"] or time.time() - float(r["criado"]) > VALIDADE_S:
                raise ApiErro(400, "Código errado ou vencido. Gere outro no canal de verificação do Discord.")
            self._q("UPDATE discord_codigos SET usado=1 WHERE hash=?", (_h(cod),))
            if self._discord_banido(r["discord_id"]):
                raise ApiErro(403, "Esse Discord está ligado a uma conta banida.")
            outro = self._q("SELECT usuario_id FROM discord_vinculo WHERE discord_id=?", (r["discord_id"],), um=True)
            if outro and outro["usuario_id"] != u["id"]:
                raise ApiErro(409, "Esse Discord já está ligado a outra conta do Vertex.")
            self._q("INSERT INTO discord_vinculo(usuario_id, discord_id, discord_nome, em) VALUES(?,?,?,?) "
                    "ON CONFLICT(usuario_id) DO UPDATE SET discord_id=excluded.discord_id, "
                    "discord_nome=excluded.discord_nome, em=excluded.em",
                    (u["id"], r["discord_id"], r["discord_nome"], agora()))
        self.__dict__.setdefault("_verif_ok", set()).add(u["id"])
        return {"ok": True, "discord": r["discord_nome"]}

    # ---------------- admin
    def admin_verificacao(self, u, ip, body):
        """Liga/desliga a exigencia, guarda o convite e (com canal) posta ou atualiza o botao do bot."""
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        d = dict(self.verif_cfg())
        if "convite" in body:
            conv = str(body.get("convite") or "").strip()
            if conv and not RE_CONVITE.fullmatch(conv):
                raise ApiErro(400, "Convite inválido. Use um link https://discord.gg/...")
            d["convite"] = conv
        if "exigir" in body:
            d["exigir"] = bool(body.get("exigir"))
        canal = re.sub(r"\D", "", str(body.get("canal") or ""))
        if canal:
            if not RE_ID.fullmatch(canal):
                raise ApiErro(400, "Id do canal inválido.")
            d["msg"] = self._postar_painel_verificacao(canal, d["msg"] if d["canal"] == canal else "")
            d["canal"] = canal
        if d["exigir"] and not (d["canal"] and d["msg"]):
            raise ApiErro(400, "Antes de exigir, poste o botão num canal do Discord (cole o id do canal).")
        self._verif_gravar(d)
        self._log_admin(ip, f"[admin] {u['usuario']} mudou a verificacao do Discord (exigir={d['exigir']}) em {agora()}")
        return {"ok": True, **d}

    def _postar_painel_verificacao(self, canal, msg_antiga):
        bot = getattr(self, "bot_discord", None)
        if not bot or not bot.cfg.token:
            raise ApiErro(503, "O bot do Discord não está ligado no servidor (falta o token).")
        from bot_discord.rest import ErroDiscord
        payload = {"embeds": [{"title": "✅ Verificação do Vertex", "color": 0xE0303A,
                               "description": "Pra usar o app do Vertex, clique no botão abaixo. O bot te manda um código "
                                              "que **só você vê**. Digite esse código no app e pronto.\n\n"
                                              "O código vale 15 minutos e só uma vez. Não mande pra ninguém."}],
                   "components": [{"type": 1, "components": [{"type": 2, "style": 3, "label": "Gerar meu código",
                                                              "emoji": {"name": "🔑"}, "custom_id": CUSTOM_ID}]}]}
        try:
            if msg_antiga:
                try:
                    bot.rest.pedir("PATCH", f"/channels/{canal}/messages/{msg_antiga}", payload)
                    return msg_antiga
                except ErroDiscord as e:
                    if e.status != 404:
                        raise
            r = bot.rest.pedir("POST", f"/channels/{canal}/messages", payload)
            return str((r or {}).get("id") or "")
        except ErroDiscord as e:
            if e.status in (403, 404):
                raise ApiErro(400, "O bot não conseguiu postar nesse canal. Confira o id e dê ao bot permissão de "
                                   "Ver canal e Enviar mensagens lá.")
            raise ApiErro(502, "O Discord recusou agora. Tente de novo.")

    def admin_quem(self, u, ip, body):
        alvo = self._alvo_admin(u, ip, body, pode_admin=True)
        v, a = self.vinculo_de(alvo["id"]), self.discord_auto_de(alvo["id"])
        return {"usuario": alvo["usuario"], "nome": alvo["nome"], "criado": alvo["criado"], "ban": self.ban_de(alvo["id"]),
                "discord": dict(v) if v else None, "discord_visto": dict(a) if a else None}

    def admin_desvincular(self, u, ip, body):
        alvo = self._alvo_admin(u, ip, body, pode_admin=True)
        self._q("DELETE FROM discord_vinculo WHERE usuario_id=?", (alvo["id"],))
        self.__dict__.setdefault("_verif_ok", set()).discard(alvo["id"])
        self._log_admin(ip, f"[admin] {u['usuario']} desligou o Discord de @{alvo['usuario']} em {agora()}")
        return {"ok": True, "usuario": alvo["usuario"]}

    def admin_banidos(self, u, ip):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        rows = self._q("SELECT a.usuario_id, a.ban_ate, a.ban_motivo, u.usuario, u.nome, v.discord_nome, x.discord_nome visto "
                       "FROM admin_usuario a JOIN usuarios u ON u.id=a.usuario_id "
                       "LEFT JOIN discord_vinculo v ON v.usuario_id=a.usuario_id "
                       "LEFT JOIN discord_auto x ON x.usuario_id=a.usuario_id WHERE a.ban_ate IS NOT NULL")
        t = time.time()
        itens = [{"usuario": r["usuario"], "nome": r["nome"] or r["usuario"], "pra_sempre": float(r["ban_ate"]) == -1,
                  "ate": None if float(r["ban_ate"]) == -1 else float(r["ban_ate"]), "motivo": r["ban_motivo"] or "",
                  "discord": r["discord_nome"] or r["visto"]}
                 for r in rows if float(r["ban_ate"]) == -1 or float(r["ban_ate"]) > t]
        itens.sort(key=lambda x: x["usuario"].lower())
        return {"itens": itens}


# ------------------------------------------------------------------ ban por PC (id da maquina)
RE_HW = re.compile(r"[0-9a-f]{64}")


class DispositivoMixin:
    """O app manda um id do PC (hash do MachineGuid do Windows) em todo pedido. Ban pra sempre marca todos os PCs
    em que a conta ja entrou: dali em diante ninguem entra nem cria conta por esses PCs, nem com outra conta."""

    @staticmethod
    def hw_limpo(hw):
        hw = str(hw or "").strip().lower()
        return hw if RE_HW.fullmatch(hw) else ""

    def hw_banido(self, hw):
        hw = self.hw_limpo(hw)
        if not hw:
            return False
        return bool(self._q("SELECT 1 FROM hw_banidos WHERE hw=?", (hw,), um=True))

    def barrar_hw(self, hw, u=None):
        if u is not None and str(u["usuario"]).strip().lower() == ADMIN_USUARIO:
            return                                           # o dono nunca fica preso pelo PC
        if self.hw_banido(hw):
            raise ApiErro(403, "Este computador foi banido do Vertex.")

    def lembrar_hw(self, uid, hw):
        hw = self.hw_limpo(hw)
        if not hw:
            return
        vistos = self.__dict__.setdefault("_hw_vistos", {})
        t = time.time()
        if t - vistos.get((uid, hw), 0) < 3600:            # grava no maximo 1x por hora por conta+PC
            return
        if len(vistos) > 50000:
            vistos.clear()
        vistos[(uid, hw)] = t
        self._q("INSERT INTO dispositivos(usuario_id, hw, em) VALUES(?,?,?) ON CONFLICT(usuario_id, hw) DO UPDATE "
                "SET em=excluded.em", (uid, hw, agora()))
        ban = self.ban_de(uid)
        if ban and ban["ate"] == self.BAN_SEMPRE:                                # banido entrando por PC novo
            self._q("INSERT OR IGNORE INTO hw_banidos(hw, usuario_id, em) VALUES(?,?,?)", (hw, uid, agora()))

    def banir_hws(self, uid):
        # nunca bane um PC em que o dono ja entrou (ex.: alguem que logou no computador do dono)
        self._q("INSERT OR IGNORE INTO hw_banidos(hw, usuario_id, em) SELECT d.hw, d.usuario_id, ? FROM dispositivos d "
                "WHERE d.usuario_id=? AND d.hw NOT IN (SELECT x.hw FROM dispositivos x JOIN usuarios w ON w.id=x.usuario_id "
                "WHERE lower(w.usuario)=?)", (agora(), uid, ADMIN_USUARIO))
        r = self._q("SELECT COUNT(*) n FROM hw_banidos WHERE usuario_id=?", (uid,), um=True)
        return int(r["n"] or 0) if r else 0

    def desbanir_hws(self, uid):
        self._q("DELETE FROM hw_banidos WHERE usuario_id=?", (uid,))
