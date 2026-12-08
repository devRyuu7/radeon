"""Sons do Comissoes 3D, sintetizados na hora (nao precisa baixar nada).

Gera arquivos .wav curtinhos na pasta 'sons' na primeira vez e toca com o winsound do Windows.
"""

import math
import os
import struct
import threading
import wave

try:
    import winsound
except ImportError:      # fora do Windows
    winsound = None

RATE = 44100
NOTE = {"C4": 261.63, "E4": 329.63, "G4": 392.0, "A4": 440.0, "C5": 523.25, "D5": 587.33, "E5": 659.25,
        "G5": 783.99, "A5": 880.0, "C6": 1046.5, "E6": 1318.5, "G6": 1568.0}


def _tone(freq, dur, start=0.0, vol=1.0, decay=6.0, harm=(1.0, 0.35, 0.12), attack=0.006, glide=0.0):
    """Lista de (inicio, amostras) de uma nota com harmonicos e decaimento exponencial."""
    n = int(dur * RATE)
    out = []
    ph = 0.0
    for i in range(n):
        t = i / RATE
        f = freq * (1 + glide * t / dur)
        ph += 2 * math.pi * f / RATE
        env = min(1.0, t / attack) * math.exp(-decay * t)
        out.append(vol * env * sum(a * math.sin(ph * (k + 1)) for k, a in enumerate(harm)))
    return int(start * RATE), out


RECEITAS = {
    # entrega: arpejo subindo + brilho
    "entregue": lambda: [_tone(NOTE[n], 0.75, i * 0.075, 0.55, 4.5) for i, n in enumerate(("C5", "E5", "G5", "C6"))]
    + [_tone(NOTE["E6"], 0.5, 0.32, 0.18, 7), _tone(NOTE["G6"], 0.45, 0.38, 0.12, 8)],
    # meta do dia batida: fanfarra curta
    "meta": lambda: [_tone(NOTE["G4"], 0.18, 0.0, 0.5, 8), _tone(NOTE["C5"], 0.18, 0.12, 0.5, 8),
                     _tone(NOTE["E5"], 0.18, 0.24, 0.5, 8)]
    + [_tone(NOTE[n], 1.0, 0.38, 0.4, 3.2) for n in ("C5", "E5", "G5", "C6")],
    # adicionou comissao: dois blips
    "adicionar": lambda: [_tone(NOTE["A5"], 0.09, 0.0, 0.45, 25, (1, 0.2)),
                          _tone(NOTE["E6"], 0.12, 0.07, 0.45, 22, (1, 0.2))],
    # voltou a contar depois do ocio
    "voltou": lambda: [_tone(NOTE["E5"], 0.12, 0.0, 0.4, 20, (1, 0.25)),
                       _tone(NOTE["A5"], 0.18, 0.08, 0.4, 14, (1, 0.25))],
    # pausou por ocio: descendo
    "pausa": lambda: [_tone(NOTE["A5"], 0.14, 0.0, 0.35, 16, (1, 0.25)),
                      _tone(NOTE["D5"], 0.25, 0.11, 0.35, 10, (1, 0.25))],
    # clique de aba / botao
    "clique": lambda: [_tone(1800, 0.03, 0.0, 0.22, 90, (1,))],
    # aviso (render terminou, perguntar)
    "aviso": lambda: [_tone(NOTE["G5"], 0.16, 0.0, 0.4, 14), _tone(NOTE["G5"], 0.22, 0.18, 0.4, 12)],
}

VOLUMES = {"baixo": 0.35, "médio": 0.65, "alto": 1.0}


class Sons:
    def __init__(self, folder, cfg):
        self.folder, self.cfg = folder, cfg
        self.lock = threading.Lock()

    def _path(self, name, vol):
        return os.path.join(self.folder, f"{name}_{int(vol * 100)}.wav")

    def _make(self, name, vol):
        parts = RECEITAS[name]()
        total = max(s + len(a) for s, a in parts)
        buf = [0.0] * total
        for s, a in parts:
            for i, v in enumerate(a):
                buf[s + i] += v
        peak = max(1e-6, max(abs(v) for v in buf))
        gain = 0.8 / peak * vol
        os.makedirs(self.folder, exist_ok=True)
        path = self._path(name, vol)
        tmp = path + ".tmp"
        with wave.open(tmp, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, v * gain)) * 32000)) for v in buf))
        os.replace(tmp, path)
        return path

    def play(self, name, force=False):
        if winsound is None or name not in RECEITAS:
            return
        if not force and not self.cfg.get("sons", True):
            return
        vol = VOLUMES.get(self.cfg.get("volume_sons", "médio"), 0.65)
        if name == "clique":
            vol *= 0.5

        def run():
            try:
                with self.lock:
                    path = self._path(name, vol)
                    if not os.path.exists(path):
                        path = self._make(name, vol)
                winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC | winsound.SND_NODEFAULT)
            except Exception:
                pass

        threading.Thread(target=run, daemon=True).start()

    def pregerar(self):
        """Gera todos os .wav em segundo plano (pro primeiro som nao atrasar)."""
        def run():
            vol = VOLUMES.get(self.cfg.get("volume_sons", "médio"), 0.65)
            for n in RECEITAS:
                try:
                    v = vol * (0.5 if n == "clique" else 1)
                    with self.lock:
                        if not os.path.exists(self._path(n, v)):
                            self._make(n, v)
                except Exception:
                    pass
        threading.Thread(target=run, daemon=True).start()
