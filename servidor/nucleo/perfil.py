import datetime as dt
import re
import time

from nucleo.constantes import MAX_LADO_FOTO, MAX_FOTO, RE_COR, RE_ROBLOX, RE_WEBHOOK_USUARIO, WEBHOOK_PREFIXOS
from nucleo.erros import ApiErro
from nucleo.utilitarios import agora, tipo_imagem


class PerfilMixin:
    def atualizar_perfil(self, u, body):
        campos = {}
        if "nome" in body:
            nome = str(body["nome"] or "").strip()
            if not 1 <= len(nome) <= 40:
                raise ApiErro(400, "Nome de exibição: 1 a 40 caracteres.")
            if not self.chave_nome(nome):
                raise ApiErro(400, "O nome precisa ter pelo menos uma letra ou número.")
            self._checar_dono("nome", self.chave_nome(nome), u["id"])
            campos["nome"] = nome
        if "bio" in body:
            campos["bio"] = str(body["bio"] or "").strip()[:160]
        if "cor" in body:
            cor = str(body["cor"] or "")
            if not RE_COR.fullmatch(cor):
                raise ApiErro(400, "Cor no formato #rrggbb.")
            campos["cor"] = cor.lower()
        if "avisar_discord" in body:
            campos["avisar_discord"] = 1 if body["avisar_discord"] else 0
        if "discord_webhook" in body:
            url = str(body["discord_webhook"] or "").strip()
            if url and not (url.startswith(WEBHOOK_PREFIXOS) and RE_WEBHOOK_USUARIO.fullmatch(url)):
                raise ApiErro(400, "Isso não parece um link de webhook do Discord.")
            campos["discord_webhook"] = url
        if "roblox" in body:
            nome = str(body["roblox"] or "").strip().lstrip("@")
            if not nome:
                campos.update(roblox_id=None, roblox_usuario=None, roblox_nome=None, roblox_img=None,
                              roblox_img_em=None)
            else:
                if not RE_ROBLOX.fullmatch(nome):
                    raise ApiErro(400, "Usuário do Roblox: 3 a 20 letras, números ou _.")
                try:
                    r = self.roblox_buscar(nome)
                except Exception:
                    raise ApiErro(502, "Não consegui falar com o Roblox agora. Tente de novo.")
                if not r:
                    raise ApiErro(404, f"Não achei o usuário \"{nome}\" no Roblox.")
                self._checar_dono("roblox", str(r["id"]), u["id"])
                try:
                    img = self.roblox_foto(r["id"])
                except Exception:
                    img = None
                campos.update(roblox_id=r["id"], roblox_usuario=r["usuario"], roblox_nome=r["nome"],
                              roblox_img=img, roblox_img_em=time.time() if img else None)
        if "blender_steam_min" in body:      # horas do Blender na Steam (o app le do PC); None = tirar do perfil
            v = body["blender_steam_min"]
            conta_steam = str(body.get("steam_conta") or "").strip()
            if v is None:
                ant = self._q("SELECT blender_min FROM steam WHERE usuario_id=?", (u["id"],), um=True)
                if ant:      # lembra o ultimo valor: tirar e por de novo nao pula a trava de horas
                    self.__dict__.setdefault("_steam_tirado", {})[u["id"]] = (ant["blender_min"], time.time())
                self._q("DELETE FROM steam WHERE usuario_id=?", (u["id"],))
                self._registrar_dono("steam", "", u["id"])
            else:
                try:
                    v = int(v)
                except (TypeError, ValueError):
                    raise ApiErro(400, "Minutos de Blender inválidos.")
                if not 0 <= v <= 10_000_000:
                    raise ApiErro(400, "Minutos de Blender inválidos.")
                ant = self._q("SELECT blender_min, em FROM steam WHERE usuario_id=?", (u["id"],), um=True)
                tirado = self.__dict__.get("_steam_tirado", {}).get(u["id"])
                if not ant and tirado:
                    ant = {"blender_min": tirado[0], "em": dt.datetime.fromtimestamp(tirado[1]).isoformat(timespec="seconds")}
                if ant and v > ant["blender_min"]:
                    try:
                        passou = (dt.datetime.fromisoformat(agora()) - dt.datetime.fromisoformat(ant["em"])).total_seconds() / 60
                    except ValueError:
                        passou = 0
                    if v - ant["blender_min"] > passou + 120:      # mais horas do que o relogio deixa: nao vale
                        raise ApiErro(400, "Essas horas de Blender não batem com o tempo que passou.")
                if conta_steam:
                    if not re.fullmatch(r"\d{1,20}", conta_steam):
                        raise ApiErro(400, "Conta da Steam inválida.")
                    self._checar_dono("steam", self.chave_steam(conta_steam), u["id"])
                    self._registrar_dono("steam", self.chave_steam(conta_steam), u["id"])
                self._q("INSERT OR REPLACE INTO steam(usuario_id, blender_min, em) VALUES(?,?,?)", (u["id"], v, agora()))
        if "nome" in campos:
            self._registrar_dono("nome", self.chave_nome(campos["nome"]), u["id"])
        if "roblox_id" in campos:
            self._registrar_dono("roblox", str(campos["roblox_id"] or ""), u["id"])
        if campos:
            sets = ", ".join(f"{k}=?" for k in campos)
            self._q(f"UPDATE usuarios SET {sets} WHERE id=?", (*campos.values(), u["id"]))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def salvar_foto(self, u, dados):
        if not dados:
            raise ApiErro(400, "Mande a imagem no corpo da requisição.")
        if len(dados) > MAX_FOTO:
            raise ApiErro(413, "Foto grande demais (máximo 1 MB).")
        mime, w, h = tipo_imagem(dados)
        if not mime:
            raise ApiErro(415, "A foto precisa ser PNG ou GIF.")
        if not (1 <= w <= MAX_LADO_FOTO and 1 <= h <= MAX_LADO_FOTO):
            raise ApiErro(400, f"Foto com no máximo {MAX_LADO_FOTO}x{MAX_LADO_FOTO} pixels.")
        self._q("UPDATE usuarios SET foto=?, foto_tipo=?, foto_ver=foto_ver+1 WHERE id=?", (dados, mime, u["id"]))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def remover_foto(self, u):
        self._q("UPDATE usuarios SET foto=NULL, foto_tipo=NULL, foto_ver=foto_ver+1 WHERE id=?", (u["id"],))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def avatar(self, usuario):
        """(bytes, mime) da foto enviada; senao o rosto do avatar do Roblox (renovado 1x por dia)."""
        u = self._usuario_por_nome(usuario)
        if not u:
            raise ApiErro(404, "Usuário não encontrado.")
        u = self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True)
        if u["foto"] is not None:
            return bytes(u["foto"]), u["foto_tipo"]
        if u["roblox_id"]:
            img = u["roblox_img"]
            if img is None or time.time() - (u["roblox_img_em"] or 0) > 86400:
                try:
                    novo = self.roblox_foto(u["roblox_id"])
                except Exception:
                    novo = None
                if novo:
                    img = novo
                    self._q("UPDATE usuarios SET roblox_img=?, roblox_img_em=? WHERE id=?",
                            (img, time.time(), u["id"]))
            if img is not None:
                return bytes(img), "image/png"
        raise ApiErro(404, "Sem foto.")
