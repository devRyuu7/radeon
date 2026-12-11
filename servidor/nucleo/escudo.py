"""Escudo contra enxurrada de requisicoes (DDoS de aplicacao / bot martelando a API).

Na frente de TODA rota, antes de ler corpo ou mexer no banco:
  - limite por IP (balde de fichas): da pra fazer rajada curta, mas quem passa do ritmo leva 429;
  - quem estoura o limite muitas vezes seguidas fica de castigo (bloqueado por um tempo);
  - teto de requisicoes rodando ao mesmo tempo no servidor todo: passou disso, 503 na hora
    (melhor recusar rapido do que travar todo mundo).
O resto (ataque de rede, SYN flood etc.) o Render ja segura na frente (Cloudflare).
"""
import threading
import time


class Escudo:
    def __init__(self, por_minuto=600, rajada=120, castigo_seg=600, estouros_pro_castigo=50, simultaneas=96):
        self.taxa = por_minuto / 60.0           # fichas que voltam por segundo
        self.rajada = float(rajada)             # tamanho do balde
        self.castigo_seg = castigo_seg
        self.estouros_pro_castigo = estouros_pro_castigo
        self.vagas = threading.BoundedSemaphore(simultaneas)
        self._trava = threading.Lock()
        self._baldes = {}                       # ip -> [fichas, ultimo_ts, estouros]
        self._castigo = {}                      # ip -> ate quando
        self._limpeza = 0.0

    def entrar(self, ip, agora=None):
        """None = pode passar; senao (status, mensagem, segundos pra tentar de novo)."""
        agora = time.monotonic() if agora is None else agora
        with self._trava:
            self._limpar(agora)
            ate = self._castigo.get(ip)
            if ate:
                if agora < ate:
                    return 429, "Muitas requisições deste endereço. Tente de novo mais tarde.", int(ate - agora) + 1
                del self._castigo[ip]
            b = self._baldes.get(ip)
            if b is None:
                b = self._baldes[ip] = [self.rajada, agora, 0]
            b[0] = min(self.rajada, b[0] + (agora - b[1]) * self.taxa)
            b[1] = agora
            if b[0] < 1:
                b[2] += 1
                if b[2] >= self.estouros_pro_castigo:
                    self._castigo[ip] = agora + self.castigo_seg
                    b[2] = 0
                return 429, "Devagar: muitas requisições seguidas.", max(1, int((1 - b[0]) / self.taxa) + 1)
            b[0] -= 1
            if b[2]:
                b[2] = max(0, b[2] - 1)
        return None

    def ocupar(self):
        """Pega uma vaga de requisicao simultanea (False = servidor lotado)."""
        return self.vagas.acquire(blocking=False)

    def soltar(self):
        try:
            self.vagas.release()
        except ValueError:
            pass

    def _limpar(self, agora):
        if agora - self._limpeza < 60:
            return
        self._limpeza = agora
        cheio = self.rajada / self.taxa             # balde que ja encheu de novo nao precisa ficar na memoria
        for ip in [ip for ip, b in self._baldes.items() if agora - b[1] > cheio]:
            del self._baldes[ip]
        for ip in [ip for ip, ate in self._castigo.items() if agora >= ate]:
            del self._castigo[ip]
