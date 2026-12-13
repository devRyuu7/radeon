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


def tamanho_real(dados, max_quadros=300):
    """(largura, altura) de verdade, lida pelo Pillow (o cabecalho do GIF pode dizer 1x1 e o quadro ser
    9000x9000: bomba de memoria). None se a imagem nao abre ou tem quadros demais. Sem Pillow: (0, 0)."""
    try:
        from PIL import Image
    except ImportError:
        return 0, 0
    import io
    try:
        im = Image.open(io.BytesIO(dados))
        w, h = im.size
        n = getattr(im, "n_frames", 1)
        if n > max_quadros:
            return None
        for i in range(min(n, max_quadros)):      # cada quadro pode aumentar a tela (o Pillow cresce junto)
            im.seek(i)
            w, h = max(w, im.size[0]), max(h, im.size[1])
            for t in getattr(im, "tile", None) or ():
                w, h = max(w, t[1][2]), max(h, t[1][3])
        return w, h
    except Exception:  # noqa: BLE001 - imagem quebrada = recusa
        return None


def tipo_imagem(dados):
    """PNG e GIF (o app em tkinter mostra os dois sem bibliotecas extras). Retorna (mime, largura, altura)."""
    if dados[:8] == b"\x89PNG\r\n\x1a\n" and dados[12:16] == b"IHDR":
        mime, w, h = "image/png", int.from_bytes(dados[16:20], "big"), int.from_bytes(dados[20:24], "big")
    elif dados[:6] in (b"GIF87a", b"GIF89a"):
        mime, w, h = "image/gif", int.from_bytes(dados[6:8], "little"), int.from_bytes(dados[8:10], "little")
    else:
        return None, 0, 0
    real = tamanho_real(dados)
    if real is None:
        return None, 0, 0
    return mime, max(w, real[0]), max(h, real[1])
