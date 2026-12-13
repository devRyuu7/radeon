"""Registro de acessos (seguranca): quem entrou, quando, de qual IP, pelo app ou pelo navegador e de qual PC.

Serve pra descobrir conta roubada e conta fake (mesmo IP/PC de outra conta). So o dono ve, pelo Admin.
Guarda 90 dias. Opcional: o bot do Discord manda no privado do dono os acessos importantes (entrada na conta do
dono, senha errada na conta do dono, banido tentando voltar) ou, se ele quiser, todo login.
"""
import json
import re
import threading
import time

from nucleo.constantes import ADMIN_USUARIO
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora

GUARDA_S = 90 * 86400
RE_ID = re.compile(r"\d{5,25}")
NOMES = {"login": "Entrou", "login_falhou": "Senha errada", "conta_criada": "Criou a conta", "uso": "Usando (IP/PC novo)",
         "download": "Baixou o instalador", "bloqueado": "Barrado (ban)", "dois_fatores": "Entrou (código do e-mail)"}


def origem_de(ua):
    """'App Vertex' pro nosso app; 'Navegador (Chrome · Windows)' pra site; senao o comeco do User-Agent."""
    ua = str(ua or "")
    if ua.startswith("RADEON-App") or "Vertex-App" in ua:
        return "App Vertex"
    if "Mozilla/" in ua:
        nav = next((n for k, n in (("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"),
                                   ("Safari/", "Safari")) if k in ua), "navegador")
        so = next((n for k, n in (("Windows", "Windows"), ("Android", "Android"), ("iPhone", "iPhone"), ("Mac OS", "Mac"),
                                  ("Linux", "Linux")) if k in ua), "")
        return f"Navegador ({nav}{' · ' + so if so else ''})"
    return ("Outro: " + re.sub(r"[\x00-\x1f\x7f]", "", ua)[:50]) if ua else "Desconhecido"


class AcessosMixin:
    def _ac_trava(self):
        return self.__dict__.setdefault("_ac_lock", threading.Lock())

    def registrar_acesso(self, tipo, ip="", origem="", usuario=None, nome="", hw="", detalhe=""):
        """Nunca derruba o pedido: se falhar, so nao registra."""
        try:
            uid = usuario["id"] if usuario else None
            nome = str(usuario["usuario"] if usuario else nome or "")[:40]
            hw = self.hw_limpo(hw) if hasattr(self, "hw_limpo") else ""
            t = time.time()
            self._q("INSERT INTO acessos(em, usuario_id, usuario, tipo, ip, origem, hw, detalhe) VALUES(?,?,?,?,?,?,?,?)",
                    (t, uid, nome, tipo, str(ip or "")[:64], str(origem or "")[:80], hw, str(detalhe or "")[:200]))
            if t - self.__dict__.get("_ac_limpo", 0) > 3600:
                self._ac_limpo = t
                self._q("DELETE FROM acessos WHERE em<?", (t - GUARDA_S,))
            self._alertar_acesso(tipo, nome, ip, origem, hw, detalhe)
        except Exception as e:  # noqa: BLE001
            self.__dict__.setdefault("_ac_erros", []).append(str(e)[:120])

    def registrar_uso(self, u, ip, origem, hw):
        """Chamado em todo pedido com login: so grava quando aparece um IP ou PC novo pra conta (no maximo 1x/dia)."""
        hw = self.hw_limpo(hw) if hw else ""
        chave = (u["id"], ip, hw)
        vistos = self.__dict__.setdefault("_ac_vistos", {})
        t = time.time()
        if t - vistos.get(chave, 0) < 86400:
            return
        if len(vistos) > 50000:
            vistos.clear()
        vistos[chave] = t
        try:
            r = self._q("SELECT 1 FROM acessos WHERE usuario_id=? AND ip=? AND hw=? AND em>? LIMIT 1",
                        (u["id"], ip, hw, t - 86400), um=True)
        except Exception:  # noqa: BLE001
            return
        if not r:
            self.registrar_acesso("uso", ip, origem, usuario=u, hw=hw)

    # ---------------- aviso no privado do dono (bot do Discord)
    def alertas_cfg(self):
        c = self.__dict__.get("_ac_cfg_mem")
        if c and time.time() - c[0] < 30:
            return c[1]
        try:
            r = self._q("SELECT valor FROM discord_estado WHERE chave='alertas'", um=True)
            d = json.loads(r["valor"]) if r else {}
        except Exception:  # noqa: BLE001
            d = {}
        d = {"discord_id": str(d.get("discord_id") or ""), "canal": str(d.get("canal") or ""), "todos": bool(d.get("todos")),
             "ligado": bool(d.get("ligado"))}
        self._ac_cfg_mem = (time.time(), d)
        return d

    def _alertar_acesso(self, tipo, nome, ip, origem, hw, detalhe):
        cfg = self.alertas_cfg()
        if not cfg["ligado"] or not (cfg["discord_id"] or cfg["canal"]):
            return
        dono = nome.strip().lower() == ADMIN_USUARIO
        importante = (dono and tipo in ("login", "dois_fatores", "login_falhou", "uso")) or tipo == "bloqueado"
        if not importante and not (cfg["todos"] and tipo in ("login", "dois_fatores", "conta_criada")):
            return
        if not self._limite("alerta_dm", 40, 3600):        # nunca vira spam
            return
        icone = "🚨" if dono or tipo == "bloqueado" else "🔐"
        texto = (f"{icone} **{NOMES.get(tipo, tipo)}** — @{nome or '?'}\n"
                 f"🕒 {time.strftime('%d/%m/%Y %H:%M:%S', time.localtime())}\n🌐 IP: `{ip or '?'}`\n💻 {origem or '?'}"
                 + (f"\n🖥️ PC: `{hw[:12]}`" if hw else "") + (f"\n📝 {detalhe}" if detalhe else ""))
        if dono and tipo in ("login", "dois_fatores", "uso"):
            texto += "\n\nSe não foi você: troque a senha agora (todos os outros logins caem)."
        self.mandar_dm_dono(texto, cfg["discord_id"], cfg["canal"])

    def mandar_dm_dono(self, texto, discord_id, canal_reserva="", agora_mesmo=False):
        """Manda no privado do dono; se o Discord nao deixar (DM fechada, sem servidor em comum), manda no canal reserva.
        Devolve 'privado', 'canal' ou None (agora_mesmo=True); senao agenda e devolve True."""
        bot = getattr(self, "bot_discord", None)
        if not bot or not getattr(bot.cfg, "token", ""):
            return None if agora_mesmo else False
        msg = {"content": texto[:1900], "allowed_mentions": {"parse": []}}

        def enviar():
            if discord_id:
                try:
                    canal = self.__dict__.get("_ac_dm", {}).get(discord_id)
                    if not canal:
                        r = bot.rest.pedir("POST", "/users/@me/channels", {"recipient_id": discord_id})
                        canal = str((r or {}).get("id") or "")
                        self.__dict__.setdefault("_ac_dm", {})[discord_id] = canal
                    if canal:
                        bot.rest.pedir("POST", f"/channels/{canal}/messages", msg)
                        return "privado"
                except Exception:  # noqa: BLE001 - privado fechado: tenta o canal
                    self.__dict__.setdefault("_ac_dm", {}).pop(discord_id, None)
            if canal_reserva:
                try:
                    bot.rest.pedir("POST", f"/channels/{canal_reserva}/messages", msg)
                    return "canal"
                except Exception:  # noqa: BLE001
                    return None
            return None
        if agora_mesmo:
            return enviar()
        if hasattr(bot, "_agendar"):
            bot._agendar(enviar)
        else:
            enviar()
        return True

    # ---------------- admin
    def admin_alertas(self, u, ip, body):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        d = dict(self.alertas_cfg())
        if "discord_id" in body:
            did = re.sub(r"\D", "", str(body.get("discord_id") or ""))
            if did and not RE_ID.fullmatch(did):
                raise ApiErro(400, "Id do Discord inválido (só números).")
            d["discord_id"] = did
        if "canal" in body:
            c = re.sub(r"\D", "", str(body.get("canal") or ""))
            if c and not RE_ID.fullmatch(c):
                raise ApiErro(400, "Id do canal inválido (só números).")
            d["canal"] = c
        if not d["discord_id"]:       # sem id: usa o Discord ligado/visto na conta do dono
            v = self.vinculo_de(u["id"]) or self.discord_auto_de(u["id"])
            if v:
                d["discord_id"] = v["discord_id"]
        for k in ("todos", "ligado"):
            if k in body:
                d[k] = bool(body.get(k))
        if d["ligado"] and not (d["discord_id"] or d["canal"]):
            raise ApiErro(400, "Cole o seu id do Discord (botão direito no seu nome → Copiar ID).")
        self._q("INSERT INTO discord_estado(chave, valor, em) VALUES('alertas',?,?) ON CONFLICT(chave) DO UPDATE "
                "SET valor=excluded.valor, em=excluded.em", (json.dumps(d), agora()))
        self._ac_cfg_mem = (time.time(), d)
        enviado = None
        if body.get("teste"):
            if not getattr(getattr(self, "bot_discord", None), "cfg", None) or not self.bot_discord.cfg.token:
                raise ApiErro(503, "O bot do Discord não está ligado no servidor.")
            enviado = self.mandar_dm_dono("✅ Teste: os avisos de acesso do Vertex vão chegar aqui.",
                                          d["discord_id"], d["canal"], agora_mesmo=True)
            if not enviado:
                raise ApiErro(400, "O bot não conseguiu mandar nem no seu privado nem no canal. Confira os ids e se o "
                                   "bot pode enviar mensagens no canal.")
        return {"ok": True, **d, "teste_enviado": enviado}

    def admin_acessos(self, u, ip, q):
        if not self._eh_admin(u, ip):
            raise ApiErro(403, "Essa ação é só para o admin.")
        limite = max(1, min(300, int(q.get("limite") or 100)))
        nome = str(q.get("usuario") or "").strip().lstrip("@")
        filtro_ip = str(q.get("ip") or "").strip()[:64]
        itens_sql, args = "SELECT * FROM acessos", []
        alvo = None
        if nome:
            alvo = self._q("SELECT id, usuario FROM usuarios WHERE lower(usuario)=lower(?)", (nome,), um=True)
            itens_sql += " WHERE (usuario_id=? OR lower(usuario)=lower(?))"
            args += [alvo["id"] if alvo else -1, nome]
        elif filtro_ip:
            itens_sql += " WHERE ip=?"
            args.append(filtro_ip)
        rows = self._q(itens_sql + " ORDER BY em DESC LIMIT ?", tuple(args + [limite]))
        itens = [{"em": float(r["em"]), "tipo": r["tipo"], "o_que": NOMES.get(r["tipo"], r["tipo"]), "usuario": r["usuario"],
                  "ip": r["ip"], "origem": r["origem"], "pc": (r["hw"] or "")[:12], "detalhe": r["detalhe"]} for r in rows]
        res = {"itens": itens}
        if alvo:
            uid = alvo["id"]
            ips = [r["ip"] for r in self._q("SELECT DISTINCT ip FROM acessos WHERE usuario_id=? AND ip<>''", (uid,))]
            pcs = [r["hw"] for r in self._q("SELECT DISTINCT hw FROM dispositivos WHERE usuario_id=?", (uid,))]
            mesmo_ip, mesmo_pc = set(), set()
            for i in ips[:50]:
                for r in self._q("SELECT DISTINCT usuario FROM acessos WHERE ip=? AND usuario_id IS NOT NULL AND usuario_id<>?",
                                 (i, uid)):
                    mesmo_ip.add(r["usuario"])
            for h in pcs[:50]:
                for r in self._q("SELECT u.usuario FROM dispositivos d JOIN usuarios u ON u.id=d.usuario_id "
                                 "WHERE d.hw=? AND d.usuario_id<>?", (h, uid)):
                    mesmo_pc.add(r["usuario"])
            res["resumo"] = {"usuario": alvo["usuario"], "ips": ips[:50], "pcs": [h[:12] for h in pcs[:50]],
                             "mesmo_ip": sorted(mesmo_ip)[:50], "mesmo_pc": sorted(mesmo_pc)[:50]}
        return res
