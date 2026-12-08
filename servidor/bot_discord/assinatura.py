"""Confere a assinatura Ed25519 que o Discord manda em cada interacao (X-Signature-Ed25519 / X-Signature-Timestamp).

Usa o PyNaCl (rapido, em C) se estiver instalado; senao uma verificacao Ed25519 em Python puro (RFC 8032),
mais lenta (alguns milissegundos) mas correta. So VERIFICA: nunca assina nada.
"""
import hashlib


def verificar(chave_publica_hex, assinatura_hex, timestamp, corpo):
    """True se `assinatura` (hex) for a assinatura de timestamp+corpo pela chave publica (hex). Nunca levanta."""
    try:
        chave = bytes.fromhex(chave_publica_hex or "")
        assinatura = bytes.fromhex(assinatura_hex or "")
        msg = (timestamp or "").encode("ascii") + (corpo or b"")
    except (ValueError, UnicodeEncodeError):
        return False
    if len(chave) != 32 or len(assinatura) != 64 or not timestamp:
        return False
    try:
        from nacl.exceptions import BadSignatureError
        from nacl.signing import VerifyKey
    except ImportError:
        return verificar_puro(chave, assinatura, msg)
    try:
        VerifyKey(chave).verify(msg, assinatura)
        return True
    except (BadSignatureError, ValueError, TypeError):
        return False
    except Exception:       # chave invalida para a lib (ponto fora da curva etc.)
        return False


# ------------------------------------------------------------- Ed25519 em Python puro (so verificacao)
_P = 2 ** 255 - 19
_Q = 2 ** 252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_RAIZ_M1 = pow(2, (_P - 1) // 4, _P)


def _soma(a, b):
    x1, y1, z1, t1 = a
    x2, y2, z2, t2 = b
    aa = (y1 - x1) * (y2 - x2) % _P
    bb = (y1 + x1) * (y2 + x2) % _P
    cc = t1 * 2 * _D * t2 % _P
    dd = z1 * 2 * z2 % _P
    e, f, g, h = bb - aa, dd - cc, dd + cc, bb + aa
    return (e * f % _P, g * h % _P, f * g % _P, e * h % _P)


def _mult(s, ponto):
    r = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            r = _soma(r, ponto)
        ponto = _soma(ponto, ponto)
        s >>= 1
    return r


def _iguais(a, b):
    return (a[0] * b[2] - b[0] * a[2]) % _P == 0 and (a[1] * b[2] - b[1] * a[2]) % _P == 0


def _recuperar_x(y, sinal):
    if y >= _P:
        return None
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P) % _P
    if x2 == 0:
        return None if sinal else 0
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P:
        x = x * _RAIZ_M1 % _P
    if (x * x - x2) % _P:
        return None
    if (x & 1) != sinal:
        x = _P - x
    return x


def _descomprimir(s):
    if len(s) != 32:
        return None
    y = int.from_bytes(s, "little")
    sinal = y >> 255
    y &= (1 << 255) - 1
    x = _recuperar_x(y, sinal)
    if x is None:
        return None
    return (x, y, 1, x * y % _P)


_GY = 4 * pow(5, _P - 2, _P) % _P
_GX = _recuperar_x(_GY, 0)
_G = (_GX, _GY, 1, _GX * _GY % _P)


def verificar_puro(chave, assinatura, msg):
    if len(chave) != 32 or len(assinatura) != 64:
        return False
    a = _descomprimir(chave)
    r = _descomprimir(assinatura[:32])
    if a is None or r is None:
        return False
    s = int.from_bytes(assinatura[32:], "little")
    if s >= _Q:
        return False
    h = int.from_bytes(hashlib.sha512(assinatura[:32] + chave + msg).digest(), "little") % _Q
    return _iguais(_mult(s, _G), _soma(r, _mult(h, a)))
