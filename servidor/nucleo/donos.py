import hashlib
import time
import re
import unicodedata

from nucleo.erros import ApiErro
from nucleo.utilitarios import agora


class DonosMixin:
    """O mesmo dado (nome de exibicao, conta do Roblox, conta da Steam) nao pode ficar em duas contas."""

    ROTULO_DONO = {"nome": "Esse nome", "roblox": "Essa conta do Roblox", "steam": "Essa conta da Steam"}

    @staticmethod
    def chave_nome(nome):
        """'Bruno', 'bruno.', 'BRUNÔ' -> 'bruno' (sem acento, sem simbolo, minusculo)."""
        s = unicodedata.normalize("NFKD", str(nome or "")).encode("ascii", "ignore").decode().lower()
        return re.sub(r"[^a-z0-9]", "", s)

    @staticmethod
    def chave_steam(conta):
        return hashlib.sha256(f"radeon-steam:{conta}".encode()).hexdigest()

    def _dono(self, tipo, chave):
        r = self._q("SELECT d.usuario_id, u.usuario FROM donos d JOIN usuarios u ON u.id=d.usuario_id "
                    "WHERE d.tipo=? AND d.chave=?", (tipo, chave), um=True)
        return r

    def _checar_dono(self, tipo, chave, uid):
        """Erro 409 se o dado ja for de outra conta."""
        if not chave:
            return
        r = self._dono(tipo, chave)
        if r and r["usuario_id"] != uid:
            raise ApiErro(409, f"{self.ROTULO_DONO[tipo]} já é de @{r['usuario']}. Cada dado só pode ficar em uma conta.")
        if tipo == "nome":        # o nome de exibicao tambem nao pode ser o @ de outra pessoa
            for o in self._q("SELECT id, usuario FROM usuarios WHERE id<>?", (uid or 0,)):
                if self.chave_nome(o["usuario"]) == chave:
                    raise ApiErro(409, f"Esse nome já é de @{o['usuario']}. Cada dado só pode ficar em uma conta.")

    def verificado(self, r):
        """Selo de verificado: o nome que a pessoa usa e dela (registrou primeiro; o servidor nao deixa outra conta
        usar o mesmo nome nem variacao com acento/simbolo). Quem so usa o proprio @ tambem e verificado."""
        nome = str(r["nome"] or "").strip()
        # letra de outro alfabeto que imita a nossa (o "е" cirilico em "Ryu") = copia: sem selo
        if any(ord(c) > 127 and c.isalnum() for c in unicodedata.normalize("NFKD", nome)):
            return False
        k = self.chave_nome(nome)
        if not nome or k == self.chave_nome(r["usuario"]):
            return True
        mapa = getattr(self, "_cache_donos_nome", None)
        if not mapa or time.time() - mapa[0] > 30:
            mapa = (time.time(), {x["chave"]: x["usuario_id"] for x in self._q("SELECT chave, usuario_id FROM donos WHERE tipo='nome'")})
            self._cache_donos_nome = mapa
        return mapa[1].get(k) == r["id"]

    def _registrar_dono(self, tipo, chave, uid):
        self._cache_donos_nome = None
        self._q("DELETE FROM donos WHERE tipo=? AND usuario_id=?", (tipo, uid))
        if chave:
            self._q("INSERT OR REPLACE INTO donos(tipo, chave, usuario_id, em) VALUES(?,?,?,?)", (tipo, chave, uid, agora()))

    def _preencher_donos(self):
        """Contas antigas: quem colocou primeiro fica de dono (nome de exibicao e Roblox)."""
        try:
            if self._q("SELECT 1 FROM donos LIMIT 1", um=True):
                return                                   # ja preenchido antes
            for r in self._q("SELECT id, nome, roblox_id FROM usuarios ORDER BY id"):
                for tipo, chave in (("nome", self.chave_nome(r["nome"])), ("roblox", str(r["roblox_id"] or ""))):
                    if chave and not self._dono(tipo, chave):
                        self._q("INSERT OR IGNORE INTO donos(tipo, chave, usuario_id, em) VALUES(?,?,?,?)",
                                (tipo, chave, r["id"], agora()))
        except Exception as e:  # noqa: BLE001  (nao impede o servidor de subir)
            print("donos:", e)
