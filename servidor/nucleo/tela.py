import secrets

from nucleo.constantes import CRYSTAL


class TelaMixin:
    """Tela ao vivo pelo Crystal (crystal.lat): o video vai direto do PC de quem mostra para quem assiste."""

    def sala(self, uid):
        """Link da sala privada da pessoa no Crystal. Criado uma vez; so ela e os amigos recebem."""
        if uid in self.salas:
            return self.salas[uid]
        r = self._q("SELECT sala FROM salas WHERE usuario_id=?", (uid,), um=True)
        if not r:
            self._q("INSERT OR IGNORE INTO salas(usuario_id, sala) VALUES(?,?)",
                    (uid, "priv-radeon-" + secrets.token_hex(6)))
            r = self._q("SELECT sala FROM salas WHERE usuario_id=?", (uid,), um=True)
        self.salas[uid] = CRYSTAL + r["sala"]
        return self.salas[uid]
