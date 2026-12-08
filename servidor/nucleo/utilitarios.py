import datetime as dt
import hashlib

from nucleo.constantes import PBKDF2_ITER


def agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def mes_atual():
    return dt.date.today().strftime("%Y-%m")


def nome_mes(mes):
    nomes = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro",
             "outubro", "novembro", "dezembro"]
    try:
        a, m = mes.split("-")
        return f"{nomes[int(m) - 1]} de {a}"
    except (ValueError, IndexError):
        return mes


def hash_token(token):
    return hashlib.sha256(token.encode()).hexdigest()


def hash_senha(senha, sal):
    return hashlib.pbkdf2_hmac("sha256", senha.encode(), sal, PBKDF2_ITER)


def tipo_imagem(dados):
    """PNG e GIF (o app em tkinter mostra os dois sem bibliotecas extras). Retorna (mime, largura, altura)."""
    if dados[:8] == b"\x89PNG\r\n\x1a\n" and dados[12:16] == b"IHDR":
        return "image/png", int.from_bytes(dados[16:20], "big"), int.from_bytes(dados[20:24], "big")
    if dados[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif", int.from_bytes(dados[6:8], "little"), int.from_bytes(dados[8:10], "little")
    return None, 0, 0
