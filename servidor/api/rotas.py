import os

import fala
import pacote

from api.despachante import PASTA_SERVIDOR, rota
from nucleo.constantes import ADMIN_USUARIO, MOEDAS, NO_AR_DESDE, RANKINGS, REPO_GITHUB, VERSAO
from nucleo.acessos import origem_de
from nucleo.erros import ApiErro
from nucleo import turnstile
from nucleo.utilitarios import agora, mes_atual

PASTA_SITE = os.path.join(os.path.dirname(PASTA_SERVIDOR), "site")     # site de download (a mesma pasta sobe em qualquer hospedagem)
TIPOS_SITE = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
              ".ico": "image/x-icon", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
              ".gif": "image/gif", ".woff": "font/woff", ".woff2": "font/woff2"}


@rota("GET", "/api/v1")
def r_indice(s, h, m, u):
    return {"servico": "RADEON · Ranking", "versao": VERSAO, "docs": "veja docs/API.md na raiz do repositorio",
            "moedas": list(MOEDAS), "metricas": list(RANKINGS), "mes_atual": mes_atual(), "voz": s.fala.ligada,
            "voz_fixa": bool(s.fala.voz_fixa)}


@rota("GET", "/api/v1/status")
def r_status(s, h, m, u):
    """Estado do servidor para a pagina de download (online, versao do app publicada, voz)."""
    return {"online": True, "servidor": VERSAO, "app": pacote.versao(), "voz": s.fala.ligada,
            "no_ar_desde": NO_AR_DESDE, "agora": agora(), "turnstile": turnstile.ligado()}


@rota("GET", "/humano")
def r_humano(s, h, m, u):
    """Pagina do anti-robo (Cloudflare Turnstile) que o app abre antes de criar a conta."""
    return ("raw", turnstile.pagina().encode(), "text/html; charset=utf-8")


@rota("GET", "/humano/ok")
def r_humano_ok(s, h, m, u):
    return ("raw", "<!doctype html><meta charset=utf-8><body style='background:#0b0b0d'></body>".encode(), "text/html; charset=utf-8")


@rota("GET", "/api/v1/galera")
def r_galera(s, h, m, u):
    try:
        limite = int(h.query().get("limite", 60))
    except ValueError:
        limite = 60
    return s.galera(limite)


@rota("GET", "/api/v1/moedas")
def r_moedas(s, h, m, u):
    return {"taxas_brl": s.taxas, "obs": "quanto 1 unidade vale em reais; usado para somar faturamentos"}


def _com_hw(h):
    b = h.json()
    b["_hw"] = h.headers.get("X-Vertex-Dispositivo", "")       # id do PC (ban pra sempre vale pro PC)
    b["_origem"] = origem_de(h.headers.get("User-Agent"))      # app ou navegador (vai pro registro de acessos)
    return b


@rota("POST", "/api/v1/contas")
def r_registrar(s, h, m, u):
    return 201, s.registrar(_com_hw(h), h.ip())


@rota("POST", "/api/v1/sessoes")
def r_entrar(s, h, m, u):
    return s.entrar(_com_hw(h), h.ip())


@rota("POST", "/api/v1/eu/discord/verificar", auth="sessao")
def r_discord_verificar(s, h, m, u):
    return s.verificar_codigo_discord(u, h.json())


@rota("PUT", "/api/v1/eu/discord", auth="sessao")
def r_discord_auto(s, h, m, u):
    return s.discord_automatico(u, h.json())


@rota("POST", "/api/v1/admin/verificacao", auth="sessao")
def r_admin_verificacao(s, h, m, u):
    return s.admin_verificacao(u, h.ip(), h.json())


@rota("POST", "/api/v1/admin/quem", auth="sessao", muda_conta=False)
def r_admin_quem(s, h, m, u):
    return s.admin_quem(u, h.ip(), h.json())


@rota("POST", "/api/v1/admin/desvincular", auth="sessao")
def r_admin_desvincular(s, h, m, u):
    return s.admin_desvincular(u, h.ip(), h.json())


@rota("GET", "/api/v1/admin/acessos", auth="sessao", muda_conta=False)
def r_admin_acessos(s, h, m, u):
    return s.admin_acessos(u, h.ip(), h.query())


@rota("POST", "/api/v1/admin/alertas", auth="sessao")
def r_admin_alertas(s, h, m, u):
    return s.admin_alertas(u, h.ip(), h.json())


@rota("GET", "/api/v1/admin/banidos", auth="sessao", muda_conta=False)
def r_admin_banidos(s, h, m, u):
    return s.admin_banidos(u, h.ip())


@rota("POST", "/api/v1/sessoes/codigo")
def r_entrar_codigo(s, h, m, u):
    return s.entrar_com_codigo(_com_hw(h), h.ip())


@rota("POST", "/api/v1/senha/esqueci")
def r_esqueci(s, h, m, u):
    return s.esqueci_senha(h.json(), h.ip())


@rota("POST", "/api/v1/senha/redefinir")
def r_redefinir(s, h, m, u):
    return s.redefinir_senha(h.json(), h.ip())


@rota("PUT", "/api/v1/eu/email", auth="sessao")
def r_email(s, h, m, u):
    return s.definir_email(u, h.json())


@rota("POST", "/api/v1/eu/email/reenviar", auth="sessao", muda_conta=False)
def r_email_reenviar(s, h, m, u):
    return s.reenviar_verificacao(u)


@rota("POST", "/api/v1/eu/email/verificar", auth="sessao")
def r_email_verificar(s, h, m, u):
    return s.verificar_email(u, h.json(), h.ip())


@rota("PATCH", "/api/v1/eu/seguranca", auth="sessao")
def r_seguranca(s, h, m, u):
    return s.seguranca(u, h.json())


@rota("DELETE", "/api/v1/sessoes", auth="conta")
def r_sair(s, h, m, u):
    return s.sair(h.token())


@rota("GET", "/api/v1/eu", auth="conta")
def r_eu(s, h, m, u):
    d = s.privado(u)
    d["posicoes"] = {"periodo": mes_atual(), **s.posicoes(u["id"], mes_atual())}
    return d


@rota("GET", "/baixar")
def r_baixar(s, h, m, u):
    """Link fixo do instalador: o ultimo Release do GitHub (o Action "Instalador" publica a cada tag v*).
    RADEON_DOWNLOAD_URL troca o destino, se um dia o arquivo morar em outro lugar."""
    destino = (os.environ.get("RADEON_DOWNLOAD_URL") or "").strip()
    if not destino.startswith("https://"):
        destino = f"https://github.com/{REPO_GITHUB}/releases/latest/download/RADEON-Instalador.exe"
    ip = h.ip()
    if s._limite(f"baixou:{ip}", 1, 600):          # um registro por IP a cada 10 min (F5 nao enche o log)
        s.registrar_acesso("download", ip, origem_de(h.headers.get("User-Agent")))
    return ("redirect", destino)


@rota("GET", "/api/v1/app/versao")
def r_app_versao(s, h, m, u):
    return {"sha": pacote.versao()}


@rota("GET", "/api/v1/app/comando")
def r_app_comando(s, h, m, u):
    return s.comando_app()


@rota("POST", "/api/v1/admin/reiniciar", auth="sessao")
def r_admin_reiniciar(s, h, m, u):
    return s.forcar_reinicio(u, h.ip())


@rota("POST", "/api/v1/admin/banir", auth="sessao")
def r_admin_banir(s, h, m, u):
    return s.admin_banir(u, h.ip(), h.json())


@rota("POST", "/api/v1/admin/desbanir", auth="sessao")
def r_admin_desbanir(s, h, m, u):
    return s.admin_desbanir(u, h.ip(), h.json())


@rota("POST", "/api/v1/admin/renomear", auth="sessao")
def r_admin_renomear(s, h, m, u):
    return s.admin_renomear(u, h.ip(), h.json())


@rota("POST", "/api/v1/admin/ocio", auth="sessao")
def r_admin_ocio(s, h, m, u):
    return s.admin_ocio(u, h.ip(), h.json())


@rota("POST", "/api/v1/admin/comunidade", auth="sessao")
def r_admin_comunidade(s, h, m, u):
    return s.admin_comunidade(u, h.ip(), h.json())


@rota("POST", "/api/v1/admin/trocar_senha", auth="sessao")
def r_admin_trocar_senha(s, h, m, u):
    return s.admin_trocar_senha(u, h.ip(), h.json())


@rota("GET", "/api/v1/app/pacote")
def r_app_pacote(s, h, m, u):
    """Codigo da versao publicada para o atualizador do app. Publico: todo mundo que usa o RADEON atualiza,
    com ou sem conta (o instalador ja entrega o mesmo codigo; nenhum segredo vai no pacote)."""
    return ("raw", pacote.montar_zip(), "application/zip")


@rota("POST", "/api/v1/eu/voz", auth="sessao", muda_conta=False)
def r_voz(s, h, m, u):
    b = h.json() or {}
    try:
        return ("raw", s.fala.gerar(u["id"], b.get("texto"), b.get("voz")), "audio/wav")
    except fala.ErroFala as e:
        raise ApiErro(e.status, e.msg)


@rota("PATCH", "/api/v1/eu", auth="sessao")
def r_perfil(s, h, m, u):
    return s.atualizar_perfil(u, h.json())


@rota("DELETE", "/api/v1/eu", auth="sessao")
def r_excluir(s, h, m, u):
    return s.excluir_conta(u, h.json())


@rota("PUT", "/api/v1/eu/foto", auth="sessao")
def r_foto(s, h, m, u):
    return s.salvar_foto(u, h.corpo)


@rota("DELETE", "/api/v1/eu/foto", auth="sessao")
def r_foto_del(s, h, m, u):
    return s.remover_foto(u)


@rota("POST", "/api/v1/eu/senha", auth="sessao")
def r_senha(s, h, m, u):
    return s.trocar_senha(u, h.json())


@rota("POST", "/api/v1/eu/discord/teste", auth="sessao")
def r_discord(s, h, m, u):
    return s.testar_discord(u)


@rota("POST", "/api/v1/discord/interacoes")
def r_discord_interacoes(s, h, m, u):
    """Botoes e /ranking do bot do Discord (o Discord assina cada pedido; veja docs/DISCORD_BOT.md)."""
    bot = getattr(s, "bot_discord", None)
    if bot is None or not bot.interacoes_ligadas:
        raise ApiErro(503, "Bot do Discord desligado neste servidor.")
    return bot.tratar_http(h.corpo, h.headers.get("X-Signature-Ed25519", ""), h.headers.get("X-Signature-Timestamp", ""))


@rota("PUT", "/api/v1/eu/stats", auth="conta", muda_conta=False)
def r_stats(s, h, m, u):
    return s.salvar_stats(u, h.json())


@rota("POST", "/api/v1/eu/comissoes", auth="conta")
def r_entrada_nova(s, h, m, u):
    return 201, s.nova_entrada(u, h.json(), h.headers.get("User-Agent", ""))


@rota("GET", "/api/v1/eu/comissoes/entrada", auth="conta")
def r_entrada(s, h, m, u):
    return s.listar_entrada(u)


@rota("POST", "/api/v1/eu/comissoes/entrada/confirmar", auth="conta")
def r_entrada_ok(s, h, m, u):
    return s.confirmar_entrada(u, h.json())


@rota("GET", "/api/v1/eu/tokens", auth="sessao")
def r_tokens(s, h, m, u):
    return s.listar_tokens(u)


@rota("POST", "/api/v1/eu/tokens", auth="sessao")
def r_token_novo(s, h, m, u):
    return 201, s.criar_token(u, h.json())


@rota("DELETE", r"/api/v1/eu/tokens/(\d+)", auth="sessao")
def r_token_del(s, h, m, u):
    return s.apagar_token(u, int(m.group(1)))


@rota("PUT", "/api/v1/eu/presenca", auth="sessao", muda_conta=False)
def r_presenca(s, h, m, u):
    return s.presenca(u, h.json())


@rota("DELETE", "/api/v1/eu/presenca", auth="sessao", muda_conta=False)
def r_presenca_off(s, h, m, u):
    return s.ficar_offline(u)


@rota("GET", "/api/v1/eu/amigos", auth="sessao")
def r_amigos(s, h, m, u):
    return s.amigos(u)


@rota("POST", "/api/v1/eu/amigos", auth="sessao")
def r_amigo_add(s, h, m, u):
    return s.adicionar_amigo(u, h.json())


@rota("POST", r"/api/v1/eu/amigos/([A-Za-z0-9_.]{3,20})/aceitar", auth="sessao")
def r_amigo_ok(s, h, m, u):
    return s.aceitar_amigo(u, m.group(1))


@rota("DELETE", r"/api/v1/eu/amigos/([A-Za-z0-9_.]{3,20})", auth="sessao")
def r_amigo_del(s, h, m, u):
    return s.remover_amigo(u, m.group(1))


@rota("POST", "/api/v1/tela/sinal", auth="sessao", muda_conta=False)
def r_tela_sinal(s, h, m, u):
    """Sinalizacao da tela ao vivo (WebRTC) entre amigos; fila na memoria. Veja docs/TELA.md."""
    return 201, s.mandar_sinal(u, h.json(), len(h.corpo))


@rota("GET", "/api/v1/tela/sinais", auth="sessao", muda_conta=False)
def r_tela_sinais(s, h, m, u):
    q = h.query()
    try:
        desde, espera = int(q.get("desde") or 0), float(q.get("espera") or 0)
    except ValueError:
        raise ApiErro(400, "desde = número inteiro; espera = segundos (0 a 25).")
    if espera != espera:      # NaN
        espera = 0.0
    return s.buscar_sinais(u, desde, espera)


@rota("GET", "/api/v1/tela/ice", auth="sessao", muda_conta=False)
def r_tela_ice(s, h, m, u):
    return s.ice_tela()


@rota("GET", "/api/v1/tela/ping")
def r_tela_ping(s, h, m, u):
    """Publico e leve: o app mede o ping ate o servidor do RADEON."""
    return {"ok": True}


@rota("GET", "/api/v1/ranking", auth="opcional")
def r_ranking(s, h, m, u):
    q = h.query()
    try:
        limite = int(q.get("limite", 50))
    except ValueError:
        limite = 50
    return s.ranking(q.get("periodo"), q.get("por", "foco"), q.get("moeda", "BRL"), limite,
                     eu=u["id"] if u else None)


@rota("GET", r"/api/v1/usuarios/([A-Za-z0-9_.]{3,20})", auth="opcional")
def r_usuario(s, h, m, u):
    return s.perfil_publico(m.group(1), h.query().get("periodo"), visitante_id=u["id"] if u else None)


@rota("GET", r"/api/v1/usuarios/([A-Za-z0-9_.]{3,20})/capa")
def r_capa(s, h, m, u):
    dados, mime = s.capa(m.group(1))
    return ("raw", dados, mime)


@rota("PUT", "/api/v1/eu/capa", auth="sessao")
def r_capa_put(s, h, m, u):
    return s.salvar_capa(u, h.corpo)


@rota("DELETE", "/api/v1/eu/capa", auth="sessao")
def r_capa_del(s, h, m, u):
    return s.remover_capa(u)


@rota("GET", r"/api/v1/usuarios/([A-Za-z0-9_.]{3,20})/avatar")
def r_avatar(s, h, m, u):
    dados, mime = s.avatar(m.group(1))
    return ("raw", dados, mime)


@rota("GET", "/")
def r_site(s, h, m, u):
    with open(os.path.join(PASTA_SITE, "index.html"), "rb") as f:
        return ("raw", f.read(), TIPOS_SITE[".html"])


@rota("GET", r"/([a-z0-9_-]+\.(?:js|css|ico|png|jpg|webp|svg))")
def r_site_arquivo(s, h, m, u):
    nome = m.group(1)
    caminho = os.path.join(PASTA_SITE, nome)
    if not os.path.isfile(caminho):
        raise ApiErro(404, "Não encontrado.")
    with open(caminho, "rb") as f:
        return ("raw", f.read(), TIPOS_SITE[os.path.splitext(nome)[1]])


# arquivos do site novo (Vite): site/assets/<nome com hash> e site/elos/<elo>.png. So essas duas pastas, sem "..".
@rota("GET", r"/(assets|elos)/([A-Za-z0-9_-][A-Za-z0-9_.-]{0,80}\.(?:js|css|png|jpg|webp|svg|gif|woff2?))")
def r_site_pasta(s, h, m, u):
    pasta, nome = m.group(1), m.group(2)
    if ".." in nome:
        raise ApiErro(404, "Não encontrado.")
    caminho = os.path.join(PASTA_SITE, pasta, nome)
    if not os.path.isfile(caminho):
        raise ApiErro(404, "Não encontrado.")
    with open(caminho, "rb") as f:
        return ("raw", f.read(), TIPOS_SITE[os.path.splitext(nome)[1]])


@rota("GET", "/ranking")
def r_pagina(s, h, m, u):
    with open(os.path.join(PASTA_SITE, "ranking.html"), "rb") as f:
        return ("raw", f.read(), "text/html; charset=utf-8")


# ---------------------------------------------------------------- Comunidade (chat geral, anuncios e salas da galera)
SALA = r"(geral|anuncios|s\d{1,9})"


@rota("GET", "/api/v1/comunidade", auth="sessao", muda_conta=False)
def r_comunidade(s, h, m, u):
    return s.comunidade(u)


@rota("GET", "/api/v1/comunidade/gifs", auth="sessao", muda_conta=False)
def r_com_gifs(s, h, m, u):
    return s.buscar_gifs(h.query().get("q"), u)


@rota("GET", "/api/v1/comunidade/" + SALA + "/msgs", auth="sessao", muda_conta=False)
def r_com_msgs(s, h, m, u):
    return s.mensagens(u, m.group(1), h.query().get("depois"))


@rota("POST", "/api/v1/comunidade/" + SALA + "/msgs", auth="sessao", muda_conta=False)
def r_com_enviar(s, h, m, u):
    return 201, s.enviar_msg(u, m.group(1), h.json())


@rota("GET", "/api/v1/comunidade/figurinhas", auth="sessao", muda_conta=False)
def r_com_figs(s, h, m, u):
    return s.figurinhas(u)


@rota("POST", "/api/v1/comunidade/figurinhas", auth="sessao", muda_conta=False)
def r_com_fig_criar(s, h, m, u):
    return 201, s.criar_figurinha(u, h.json())


@rota("DELETE", r"/api/v1/comunidade/figurinhas/u:([0-9a-f]{24})", auth="sessao", muda_conta=False)
def r_com_fig_apagar(s, h, m, u):
    return s.apagar_figurinha(u, m.group(1))


@rota("GET", r"/api/v1/comunidade/figs/([0-9a-f]{24})")
def r_com_fig_img(s, h, m, u):
    dados, mime = s.imagem_figurinha(m.group(1))
    return ("raw", dados, mime)


@rota("GET", r"/api/v1/comunidade/imgs/([0-9a-f]{24})")
def r_com_img(s, h, m, u):
    dados, mime = s.imagem_chat(m.group(1))
    return ("raw", dados, mime)


@rota("DELETE", r"/api/v1/comunidade/msgs/(\d{1,12})", auth="sessao", muda_conta=False)
def r_com_apagar_msg(s, h, m, u):
    return s.apagar_msg(u, m.group(1))


@rota("POST", "/api/v1/comunidade/salas", auth="sessao", muda_conta=False)
def r_com_criar(s, h, m, u):
    return 201, s.criar_sala(u, h.json())


@rota("PATCH", r"/api/v1/comunidade/salas/(s\d{1,9})", auth="sessao", muda_conta=False)
def r_com_mudar(s, h, m, u):
    return s.mudar_sala(u, m.group(1), h.json())


@rota("DELETE", r"/api/v1/comunidade/salas/(s\d{1,9})", auth="sessao", muda_conta=False)
def r_com_apagar(s, h, m, u):
    return s.apagar_sala(u, m.group(1))


@rota("GET", "/api/v1/comunidade/avisos", auth="sessao", muda_conta=False)
def r_com_avisos(s, h, m, u):
    return s.avisos_comunidade(u, h.query().get("depois"))
