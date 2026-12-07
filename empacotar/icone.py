"""Gera radeon.ico (relogio vermelho do RADEON) sem dependencias alem do numpy. Uso: python empacotar/icone.py"""
import os
import struct
import zlib

import numpy as np

AQUI = os.path.dirname(os.path.abspath(__file__))


def desenhar(n, ss=4):
    N = n * ss
    y, x = np.mgrid[0:N, 0:N].astype(np.float32)
    u, v = (x + 0.5) / N - 0.5, (y + 0.5) / N - 0.5
    img = np.zeros((N, N, 4), np.float32)

    def pintar(mask, cor):
        img[mask] = cor

    r = 0.2                                                       # quadrado arredondado
    qx, qy = np.maximum(np.abs(u) - (0.5 - r) + 0.0, 0), np.maximum(np.abs(v) - (0.5 - r), 0)
    pintar(np.hypot(qx, qy) <= r - 0.01, (0.07, 0.07, 0.08, 1))
    d = np.hypot(u, v)
    pintar((d > 0.27) & (d < 0.355), (0.878, 0.094, 0.176, 1))   # aro vermelho

    def segmento(ax, ay, bx, by, esp):
        px, py = u - ax, v - ay
        dx, dy = bx - ax, by - ay
        t = np.clip((px * dx + py * dy) / (dx * dx + dy * dy), 0, 1)
        return np.hypot(px - t * dx, py - t * dy) <= esp

    branco = (0.95, 0.95, 0.95, 1)
    pintar(segmento(0, 0, 0, -0.19, 0.035), branco)               # ponteiros
    pintar(segmento(0, 0, 0.14, 0, 0.035), branco)
    pintar(segmento(-0.1, -0.43, 0.1, -0.43, 0.035), (0.878, 0.094, 0.176, 1))   # botao do cronometro
    pintar(d <= 0.05, (0.878, 0.094, 0.176, 1))
    img = img.reshape(n, ss, n, ss, 4).mean(axis=(1, 3))
    rgb = np.where(img[..., 3:] > 0, img[..., :3] / np.maximum(img[..., 3:], 1e-6), 0)
    return (np.dstack([rgb, img[..., 3:]]) * 255).round().astype(np.uint8)


def png(a):
    h, w = a.shape[:2]
    raw = b"".join(b"\0" + a[i].tobytes() for i in range(h))
    ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
            + ch(b"IDAT", zlib.compress(raw, 9)) + ch(b"IEND", b""))


def ico(destino, tamanhos=(256, 64, 48, 32, 24, 16)):
    imgs = [png(desenhar(t)) for t in tamanhos]
    cab = struct.pack("<HHH", 0, 1, len(imgs))
    off = 6 + 16 * len(imgs)
    dir_ = b""
    for t, d in zip(tamanhos, imgs):
        dir_ += struct.pack("<BBBBHHII", t % 256, t % 256, 0, 0, 1, 32, len(d), off)
        off += len(d)
    with open(destino, "wb") as f:
        f.write(cab + dir_ + b"".join(imgs))
    with open(os.path.join(os.path.dirname(destino), "radeon.png"), "wb") as f:
        f.write(png(desenhar(64)))


if __name__ == "__main__":
    ico(os.path.join(os.path.dirname(AQUI), "radeon.ico"))
    print("radeon.ico pronto")
