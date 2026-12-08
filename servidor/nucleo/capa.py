from nucleo.constantes import MAX_CAPA, MAX_LADO_CAPA
from nucleo.erros import ApiErro
from nucleo.utilitarios import tipo_imagem


class CapaMixin:
    """Imagem no fundo do cartao do perfil."""

    def capa_url(self, u):
        r = self._q("SELECT ver FROM capas WHERE usuario_id=?", (u["id"],), um=True)
        return f"/api/v1/usuarios/{u['usuario']}/capa?v={r['ver']}" if r else None

    def salvar_capa(self, u, dados):
        if not dados:
            raise ApiErro(400, "Mande a imagem no corpo da requisição.")
        if len(dados) > MAX_CAPA:
            raise ApiErro(413, "Capa grande demais (máximo 2 MB).")
        mime, w, h = tipo_imagem(dados)
        if not mime:
            raise ApiErro(415, "A capa precisa ser PNG ou GIF.")
        if not (1 <= w <= MAX_LADO_CAPA and 1 <= h <= MAX_LADO_CAPA):
            raise ApiErro(400, f"Capa com no máximo {MAX_LADO_CAPA}x{MAX_LADO_CAPA} pixels.")
        r = self._q("SELECT ver FROM capas WHERE usuario_id=?", (u["id"],), um=True)
        self._q("INSERT OR REPLACE INTO capas(usuario_id, dados, tipo, ver) VALUES(?,?,?,?)",
                (u["id"], dados, mime, (r["ver"] if r else 0) + 1))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def remover_capa(self, u):
        self._q("DELETE FROM capas WHERE usuario_id=?", (u["id"],))
        return self.privado(self._q("SELECT * FROM usuarios WHERE id=?", (u["id"],), um=True))

    def capa(self, usuario):
        u = self._usuario_por_nome(usuario)
        r = self._q("SELECT dados, tipo FROM capas WHERE usuario_id=?", (u["id"],), um=True) if u else None
        if not r:
            raise ApiErro(404, "Sem capa.")
        return bytes(r["dados"]), r["tipo"]
