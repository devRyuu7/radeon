"""Testes do bot do ranking no Discord (sem Discord de verdade: a API REST e simulada).

    python servidor/teste_discord.py
    (RADEON_AMOSTRAS=pasta salva os PNGs de exemplo nessa pasta)

Precisa de Pillow e PyNaCl (pip install -r servidor/requirements.txt); sem eles os testes que dependem pulam.
"""
import io
import json
import time
import os
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rank_server as rs  # noqa: E402
import bot_discord  # noqa: E402
from bot_discord import assinatura  # noqa: E402
from bot_discord.bot import BotDiscord, componentes, detectar_subidas, frase_subida, ler_custom_id, texto_seguro  # noqa: E402
from bot_discord.config import Config, tem_modulo  # noqa: E402
from bot_discord.rest import ErroDiscord, Rest, multipart  # noqa: E402

TEM_PIL = tem_modulo("PIL")
TEM_NACL = tem_modulo("nacl")
MES = rs.mes_atual()
APP = "123456789012345678"
CANAL = "223456789012345678"


class RestFalso:
    def __init__(self):
        self.pedidos = []
        self.erro_patch = None
        self.erro_get = None
        self.n = 0

    def pedir(self, metodo, caminho, payload=None, arquivos=None, com_token=True):
        self.pedidos.append({"metodo": metodo, "caminho": caminho, "payload": payload, "arquivos": arquivos,
                             "com_token": com_token})
        if metodo == "GET" and self.erro_get:
            e, self.erro_get = self.erro_get, None
            raise e
        if metodo == "PATCH" and self.erro_patch:
            e, self.erro_patch = self.erro_patch, None
            raise e
        if metodo == "POST":
            self.n += 1
            return {"id": str(900000 + self.n)}
        return {}


def chaves():
    from nacl.signing import SigningKey
    sk = SigningKey.generate()
    return sk, sk.verify_key.encode().hex()


class PurasSemDiscord(unittest.TestCase):
    def test_detectar_subidas(self):
        antes = {"foco": {"periodo": "2026-12", "pos": {"ana": 3, "bia": 1, "caio": 2, "duda": 12}},
                 "faturamento": {"periodo": "2026-11", "pos": {"ana": 5}},
                 "competitivo": {"periodo": "total", "pos": {"ana": 1}}}
        depois = {"foco": {"periodo": "2026-12", "pos": {"ana": 1, "bia": 2, "caio": 3, "duda": 11, "eva": 4, "fe": 15}},
                  "faturamento": {"periodo": "2026-12", "pos": {"ana": 1}},      # virou o mes: nao anuncia
                  "competitivo": {"periodo": "total", "pos": {"ana": 1}}}        # igual: nada
        s = detectar_subidas(antes, depois)
        self.assertEqual([(x["usuario"], x["de"], x["para"]) for x in s], [("ana", 3, 1), ("eva", None, 4)])
        self.assertEqual(detectar_subidas(None, depois), [])
        self.assertEqual(detectar_subidas(antes, depois, top=11)[-1]["usuario"], "duda")
        self.assertIn("1º lugar", frase_subida(s[0], "Ana"))
        self.assertIn("4º", frase_subida(s[1], "Eva"))

    def test_custom_id_e_componentes(self):
        self.assertEqual(ler_custom_id("rank:foco:total:a"), ("foco", "total"))
        for ruim in ("rank:x:mes", "rank:foco:2026-01", "outra:foco:mes", "", None, "rank:foco"):
            self.assertIsNone(ler_custom_id(ruim))
        comp = componentes("faturamento", "anterior")
        ids = [b["custom_id"] for linha in comp for b in linha["components"]]
        self.assertEqual(len(ids), len(set(ids)))                     # custom_id unico na mensagem
        ativos = [b["label"] for linha in comp for b in linha["components"] if b["style"] == 4]
        self.assertEqual(ativos, ["Faturamento", "Mês passado"])
        self.assertTrue(all(b["disabled"] for b in componentes("competitivo", "mes")[1]["components"][:3]))

    def test_texto_seguro(self):
        self.assertEqual(texto_seguro("@everyone **oi**\n[x](http://a)"), "\\@everyone \\*\\*oi\\*\\* \\[x\\]\\(http\\://a\\)")

    def test_multipart(self):
        corpo, tipo = multipart({"content": "oi"}, [("ranking.png", b"\x89PNGxx", "image/png")])
        fronteira = tipo.split("boundary=")[1]
        self.assertIn(b'name="payload_json"', corpo)
        self.assertIn(b'name="files[0]"; filename="ranking.png"', corpo)
        self.assertTrue(corpo.endswith(f"--{fronteira}--\r\n".encode()))

    def test_rest_respeita_429(self):
        dormiu, chamadas = [], []

        class Resp(io.BytesIO):
            headers = {}

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        def abrir(req, timeout):
            chamadas.append(req)
            if len(chamadas) == 1:
                raise urllib.error.HTTPError(req.full_url, 429, "x", {}, io.BytesIO(b'{"retry_after": 1.5}'))
            return Resp(b'{"id": "1"}')
        r = Rest("TOKEN_FALSO", abrir=abrir, dormir=dormiu.append)
        self.assertEqual(r.pedir("POST", "/channels/1/messages", {"content": "a"}), {"id": "1"})
        self.assertEqual(dormiu, [1.5])
        self.assertEqual(chamadas[1].get_header("Authorization"), "Bot TOKEN_FALSO")

        def proibido(req, timeout):
            raise urllib.error.HTTPError(req.full_url, 403, "x", {}, io.BytesIO(b'{"message": "Missing Access"}'))
        with self.assertRaises(ErroDiscord) as c:
            Rest("T", abrir=proibido, dormir=lambda s: None).pedir("GET", "/x")
        self.assertEqual(c.exception.status, 403)
        self.assertNotIn("T", str(c.exception).replace("Discord", "").replace("Missing", ""))

    def test_desligado_sem_ambiente(self):
        logs = []
        tmp = tempfile.mkdtemp()
        try:
            s = rs.Servico(os.path.join(tmp, "r.db"))
            self.assertIsNone(bot_discord.iniciar(s, logs.append, cfg=Config()))
            self.assertEqual(logs, [])                                    # nada configurado: silencio
            self.assertIsNone(bot_discord.iniciar(s, logs.append, cfg=Config(app_id=APP)))
            self.assertIn("DISCORD_PUBLIC_KEY", logs[-1])
            self.assertIsNone(getattr(s, "bot_discord", None))
            ruim = Config(app_id="abc", chave_publica="zz", canal="12")    # valores invalidos sao ignorados
            self.assertFalse(ruim.interacoes or ruim.painel)
            s.db.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


@unittest.skipUnless(TEM_NACL, "precisa do PyNaCl")
class Assinatura(unittest.TestCase):
    def test_nacl_e_python_puro(self):
        sk, pub = chaves()
        ts, corpo = "1765200000", b'{"type":1}'
        sig = sk.sign(ts.encode() + corpo).signature.hex()
        self.assertTrue(assinatura.verificar(pub, sig, ts, corpo))
        self.assertFalse(assinatura.verificar(pub, sig, ts, corpo + b" "))
        self.assertFalse(assinatura.verificar(pub, sig, "1765200001", corpo))
        self.assertFalse(assinatura.verificar(pub, "00" * 64, ts, corpo))
        self.assertFalse(assinatura.verificar(pub, "xyz", ts, corpo))
        self.assertFalse(assinatura.verificar(pub, sig, "", corpo))
        # o plano B em Python puro concorda com o PyNaCl
        msg = ts.encode() + corpo
        self.assertTrue(assinatura.verificar_puro(bytes.fromhex(pub), bytes.fromhex(sig), msg))
        self.assertFalse(assinatura.verificar_puro(bytes.fromhex(pub), bytes.fromhex(sig), msg + b"!"))
        _, outra = chaves()
        self.assertFalse(assinatura.verificar_puro(bytes.fromhex(outra), bytes.fromhex(sig), msg))


@unittest.skipUnless(TEM_PIL, "precisa do Pillow")
class Imagem(unittest.TestCase):
    def itens(self, aba, n=10):
        out = []
        for i in range(n):
            v = [2650, 1840, 1500, 1210, 930, 640, 420, 260, 120, 30][i % 10]
            out.append({"pos": i + 1, "nome": f"Pessoa {i} com um nome bem comprido para cortar" if i == 4 else f"Pessoa {i}",
                        "usuario": f"pessoa_{i}", "cor": "#7c4dff" if i % 2 else None,
                        "valor": v if aba != "foco" else v * 90, "partidas": i + 1, "entregas": i, "foco_seg": 3600 * i})
        return out

    def test_tres_abas_e_vazio(self):
        from bot_discord import imagem
        pasta = os.environ.get("RADEON_AMOSTRAS")
        for aba in ("competitivo", "foco", "faturamento"):
            for n in (10, 3):
                png = imagem.renderizar({"aba": aba, "periodo_rel": "mes", "periodo_nome": "dezembro de 2026",
                                         "participantes": 14, "atualizado": "08/12 às 20:30", "itens": self.itens(aba, n)})
                self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
                from PIL import Image
                self.assertEqual(Image.open(io.BytesIO(png)).size, imagem.tamanho_esperado(n))
                if pasta and n == 10:
                    with open(os.path.join(pasta, f"teste_{aba}.png"), "wb") as f:
                        f.write(png)
        vazio = imagem.renderizar({"aba": "foco", "periodo_rel": "total", "itens": []})
        from PIL import Image
        self.assertEqual(Image.open(io.BytesIO(vazio)).size, imagem.tamanho_esperado(0))

    def test_fonte_embutida_do_pillow(self):
        """No Render (Linux sem Bahnschrift/Segoe) pode cair na fonte embutida do Pillow: tem que funcionar igual."""
        from bot_discord import imagem
        velhas, cache = imagem._PASTAS, dict(imagem._FONTES)
        imagem._PASTAS, imagem._FONTES = [], {}
        try:
            png = imagem.renderizar({"aba": "competitivo", "periodo_rel": "mes", "participantes": 3,
                                     "itens": self.itens("competitivo", 3)})
            self.assertEqual(png[:4], b"\x89PNG")
            pasta = os.environ.get("RADEON_AMOSTRAS")
            if pasta:
                with open(os.path.join(pasta, "teste_fonte_pillow.png"), "wb") as f:
                    f.write(png)
        finally:
            imagem._PASTAS, imagem._FONTES = velhas, cache

    def test_elo_igual_ao_app(self):
        from bot_discord.imagem import elo_de, fmt_hm, fmt_valor, nome_elo
        self.assertEqual(nome_elo(elo_de(0)), "Ferro 1")
        self.assertEqual(nome_elo(elo_de(299)), "Ferro 3")
        self.assertEqual(nome_elo(elo_de(300)), "Bronze 1")
        self.assertEqual(nome_elo(elo_de(2399)), "Mítico 3")
        self.assertEqual(nome_elo(elo_de(99999)), "RADEON")
        self.assertEqual(fmt_hm(3725), "1h02")
        self.assertEqual(fmt_valor(1234.5), "R$ 1.234,50")


@unittest.skipUnless(TEM_PIL and TEM_NACL, "precisa do Pillow e do PyNaCl")
class Interacoes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.serv = rs.Servico(os.path.join(cls.tmp, "r.db"))
        cls.sk, pub = chaves()
        cls.rest = RestFalso()
        cls.logs = []
        cfg = Config(app_id=APP, chave_publica=pub, token="TOKEN_FALSO", canal=CANAL)
        cls.bot = BotDiscord(cls.serv, cfg, rest=cls.rest, log=cls.logs.append, sincrono=True)
        cls.serv.bot_discord = cls.bot
        cls.srv = rs.criar_servidor("127.0.0.1", 0, cls.serv, silencioso=True)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.usuarios = {}
        for nome, foco, rr, fat in (("ana_d", 7200, 950, 300), ("bia_d", 3600, 400, 900), ("caio_d", 1800, 120, 50)):
            tok = cls.serv.registrar({"usuario": nome, "senha": "segredo1", "nome": nome.title()})["token"]
            u, _ = cls.serv.autenticar(tok)
            cls.usuarios[nome] = u
            cls.serv.salvar_stats(u, {"meses": {MES: {"foco_seg": foco, "entregas": 2, "faturamento": {"BRL": fat}}},
                                      "competitivo": {"rr": rr, "partidas": 3}})

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.serv.db.close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        self.rest.pedidos.clear()
        self.bot._cache.clear()
        self.bot._cliques.clear()

    def test_clique_responde_sem_banco(self):
        """O Discord so espera 3 s: o clique nao pode esperar o banco (ele vai para a fila)."""
        fila, q_velho, ag_velho = [], self.serv._q, self.bot._agendar
        def banco_travado(*a, **k):
            raise AssertionError("clique tocou no banco antes de responder")
        self.serv._q, self.bot._agendar = banco_travado, fila.append
        try:
            r = self.bot._clique({"data": {"custom_id": "rank:foco:mes:r"}, "member": {"user": {"id": "77"}},
                                  "message": {"id": "1"}, "token": "x" * 20, "application_id": APP})
        finally:
            self.serv._q, self.bot._agendar = q_velho, ag_velho
        self.assertEqual(r["type"], 6)
        self.assertEqual(len(fila), 1)

    def post(self, corpo, assinar=True, sig=None):
        dados = json.dumps(corpo).encode()
        ts = str(int(time.time()))
        h = {"Content-Type": "application/json", "X-Signature-Timestamp": ts}
        if assinar:
            h["X-Signature-Ed25519"] = sig or self.sk.sign(ts.encode() + dados).signature.hex()
        r = urllib.request.Request(self.base + "/api/v1/discord/interacoes", data=dados, method="POST", headers=h)
        try:
            with urllib.request.urlopen(r, timeout=20) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read() or b"{}")

    def clique(self, cid, usuario="555", msg="777"):
        return {"type": 3, "application_id": APP, "token": "tok_interacao_abcdef", "data": {"custom_id": cid},
                "member": {"user": {"id": usuario}}, "message": {"id": msg}}

    def test_botao_de_verificacao_manda_codigo_so_pra_pessoa(self):
        it = self.clique("verif:gerar", usuario="31415926")
        it["guild_id"] = "1234567"
        it["member"]["user"].update(username="ze3d", global_name="Zé")
        st, r = self.post(it)
        self.assertEqual((st, r["type"], r["data"]["flags"]), (200, 5, 64))
        patch = [p for p in self.rest.pedidos if p["metodo"] == "PATCH" and p["caminho"].endswith("@original")][-1]
        self.assertIn("VTX-", patch["payload"]["content"])
        self.assertFalse(patch["com_token"])
        it.pop("guild_id")                                   # fora do servidor (DM): nao gera
        st, r = self.post(it)
        self.assertEqual((r["type"], r["data"]["flags"]), (4, 64))

    def test_ping(self):
        self.assertEqual(self.post({"type": 1}), (200, {"type": 1}))

    def test_assinatura_invalida_401(self):
        self.assertEqual(self.post({"type": 1}, sig="ab" * 64)[0], 401)
        self.assertEqual(self.post({"type": 1}, assinar=False)[0], 401)
        self.assertEqual(self.rest.pedidos, [])

    def test_botao_atualiza_mensagem_em_texto(self):
        # texto ainda nao pronto: confirma (tipo 6) e edita a mensagem logo depois, em texto, sem anexo
        st, r = self.post(self.clique("rank:foco:mes:a"))
        self.assertEqual((st, r), (200, {"type": 6}))
        ed = self.rest.pedidos[-1]
        self.assertEqual((ed["metodo"], ed["caminho"], ed["com_token"]),
                         ("PATCH", f"/webhooks/{APP}/tok_interacao_abcdef/messages/@original", False))
        self.assertFalse(ed["arquivos"])
        self.assertEqual((ed["payload"]["attachments"], ed["payload"]["content"]), ([], ""))
        emb = ed["payload"]["embeds"][0]
        self.assertIn("FOCO", emb["title"])
        self.assertIn("Ana", emb["description"])
        self.assertIn("🥇", emb["description"])
        ativo = [b["label"] for b in ed["payload"]["components"][0]["components"] if b["style"] == 4]
        self.assertEqual(ativo, ["Foco"])
        self.assertEqual(ed["payload"]["allowed_mentions"], {"parse": []})
        # o mesmo usuario clicando de novo em menos de 1 s: so confirma (tipo 6), nao redesenha
        self.assertEqual(self.post(self.clique("rank:faturamento:mes:a"))[1], {"type": 6})
        # botao velho/estranho: resposta so para quem clicou
        r2 = self.post(self.clique("rank:hack:mes", usuario="556"))[1]
        self.assertEqual((r2["type"], r2["data"]["flags"]), (4, 64))

    def test_clique_com_texto_pronto_responde_na_hora(self):
        self.bot.aquecer()
        self.rest.pedidos.clear()
        r = self.post(self.clique("rank:faturamento:mes:a", usuario="321"))[1]
        self.assertEqual(r["type"], 7)
        self.assertIn("FATURAMENTO", r["data"]["embeds"][0]["title"])
        self.assertEqual((r["data"]["attachments"], r["data"]["content"]), ([], ""))
        self.assertFalse([p for p in self.rest.pedidos if "@original" in p["caminho"]])

    def test_comando_ranking(self):
        st, r = self.post({"type": 2, "application_id": APP, "token": "tok_cmd_abcdefgh",
                           "data": {"name": "ranking", "options": [{"name": "aba", "value": "faturamento"}]}})
        self.assertEqual((st, r), (200, {"type": 5}))
        ed = self.rest.pedidos[-1]
        self.assertEqual(ed["caminho"], f"/webhooks/{APP}/tok_cmd_abcdefgh/messages/@original")
        ativo = [b["label"] for b in ed["payload"]["components"][0]["components"] if b["style"] == 4]
        self.assertEqual(ativo, ["Faturamento"])

    def test_desligado_responde_503(self):
        self.serv.bot_discord = None
        try:
            self.assertEqual(self.post({"type": 1})[0], 503)
        finally:
            self.serv.bot_discord = self.bot

    def test_painel_e_anuncios(self):
        self.serv._q("DELETE FROM discord_estado")
        self.bot.ciclo()                                                  # 1a vez: posta a mensagem fixa
        posts = [p for p in self.rest.pedidos if p["metodo"] == "POST"]
        self.assertEqual(len(posts), 1)                                   # e nenhum anuncio (sem chuva no inicio)
        self.assertEqual(posts[0]["caminho"], f"/channels/{CANAL}/messages")
        self.assertTrue(posts[0]["payload"]["embeds"] and not posts[0]["arquivos"])
        msg = self.bot._ler("painel")["msg"]
        self.rest.pedidos.clear()
        self.bot.ciclo()                                                  # nada mudou: so confere se existe
        self.assertEqual([p["metodo"] for p in self.rest.pedidos], ["GET"])
        self.rest.pedidos.clear()
        # caio passa todo mundo no foco e no competitivo (a mensagem fixa mostra o competitivo)
        self.serv.salvar_stats(self.usuarios["caio_d"], {"meses": {MES: {"foco_seg": 99999, "entregas": 2}},
                                                         "competitivo": {"rr": 5000, "partidas": 9}})
        self.bot.ciclo()
        metodos = [(p["metodo"], p["caminho"]) for p in self.rest.pedidos]
        self.assertIn(("PATCH", f"/channels/{CANAL}/messages/{msg}"), metodos)
        aviso = [p for p in self.rest.pedidos if p["metodo"] == "POST"][-1]["payload"]
        self.assertIn("**Caio\\_D**", aviso["content"])                # nome escapado (markdown)
        self.assertIn("1º lugar", aviso["content"])
        self.assertEqual(aviso["allowed_mentions"], {"parse": []})
        # clicaram na mensagem fixa: o painel passa a mostrar aquela aba
        self.post(self.clique("rank:faturamento:total:a", usuario="999", msg=msg))
        self.assertEqual(self.bot._ler("painel")["aba"], "faturamento")
        # apagaram a mensagem fixa no Discord: o proximo ciclo posta outra
        self.rest.pedidos.clear()
        self.rest.erro_patch = ErroDiscord(404, "Unknown Message")
        self.assertTrue(self.bot.atualizar_painel(forcar=True))
        self.assertEqual([p["metodo"] for p in self.rest.pedidos], ["PATCH", "POST"])
        self.assertNotEqual(self.bot._ler("painel")["msg"], msg)
        # apagaram de novo e nada mudou no ranking: o ciclo percebe pelo GET e posta outra
        msg2 = self.bot._ler("painel")["msg"]
        self.rest.pedidos.clear()
        self.rest.erro_get = ErroDiscord(404, "Unknown Message")
        self.assertTrue(self.bot.atualizar_painel())
        self.assertEqual([p["metodo"] for p in self.rest.pedidos], ["GET", "POST"])
        self.assertNotEqual(self.bot._ler("painel")["msg"], msg2)
        # sem permissao para editar (403): NAO posta outra mensagem (era o que enchia o canal)
        msg3 = self.bot._ler("painel")["msg"]
        self.rest.pedidos.clear()
        self.rest.erro_patch = ErroDiscord(403, "Missing Access")
        with self.assertRaises(ErroDiscord):
            self.bot.atualizar_painel(forcar=True)
        self.assertEqual([p["metodo"] for p in self.rest.pedidos], ["PATCH"])
        self.assertEqual(self.bot._ler("painel")["msg"], msg3)


@unittest.skipUnless(TEM_PIL, "precisa do Pillow")
class ModoWebhook(unittest.TestCase):
    """So com DISCORD_WEBHOOK_RANKING: 1 mensagem com as 3 imagens, editada depois; anuncios pelo webhook."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.serv = rs.Servico(os.path.join(self.tmp, "r.db"))
        for nome, foco, rr in (("ana_w", 7200, 950), ("bia_w", 3600, 400)):
            tok = self.serv.registrar({"usuario": nome, "senha": "segredo1", "nome": nome.title()})["token"]
            u, _ = self.serv.autenticar(tok)
            self.serv.salvar_stats(u, {"meses": {MES: {"foco_seg": foco, "entregas": 1, "faturamento": {"BRL": 100}}},
                                       "competitivo": {"rr": rr, "partidas": 2}})
        self.rest = RestFalso()
        self.cfg = Config(webhook=("1579699160423080000", "TOKEN_DO_WEBHOOK_FALSO_1234567890"))
        self.bot = BotDiscord(self.serv, self.cfg, rest=self.rest, log=lambda *_: None, sincrono=True)

    def tearDown(self):
        self.serv.db.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_link_do_webhook(self):
        os.environ["DISCORD_WEBHOOK_RANKING"] = " https://discord.com/api/webhooks/123456789012/abcDEF_ghi-JKLmnopqrstuvwx "
        try:
            c = Config.do_ambiente()
            self.assertTrue(c.webhook and c.painel)
            self.assertEqual(c.webhook_id, "123456789012")
        finally:
            os.environ.pop("DISCORD_WEBHOOK_RANKING", None)
        os.environ["DISCORD_WEBHOOK_RANKING"] = "https://exemplo.com/api/webhooks/1/2"
        try:
            self.assertFalse(Config.do_ambiente().webhook)
        finally:
            os.environ.pop("DISCORD_WEBHOOK_RANKING", None)

    def test_posta_3_imagens_e_depois_edita(self):
        self.assertTrue(self.bot.atualizar_painel())
        p = self.rest.pedidos[-1]
        self.assertEqual(p["metodo"], "POST")
        self.assertTrue(p["caminho"].startswith("/webhooks/1579699160423080000/") and p["caminho"].endswith("?wait=true"))
        self.assertFalse(p["com_token"])
        self.assertEqual([a[0] for a in p["arquivos"]], ["ranking_competitivo.png", "ranking_foco.png", "ranking_faturamento.png"])
        self.assertTrue(all(a[1][:8] == b"\x89PNG\r\n\x1a\n" for a in p["arquivos"]))
        self.assertNotIn("components", p["payload"])
        self.assertEqual([e["image"]["url"] for e in p["payload"]["embeds"]],
                         ["attachment://ranking_competitivo.png", "attachment://ranking_foco.png", "attachment://ranking_faturamento.png"])
        self.assertFalse(self.bot.atualizar_painel())          # nada mudou: nao mexe
        self.assertTrue(self.bot.atualizar_painel(forcar=True))
        p = self.rest.pedidos[-1]
        self.assertEqual(p["metodo"], "PATCH")
        self.assertIn("/messages/900001", p["caminho"])

    def test_anuncio_pelo_webhook(self):
        self.bot.anunciar()                                   # primeira vez: so guarda
        tok = self.serv.registrar({"usuario": "caio_w", "senha": "segredo1", "nome": "Caio"})["token"]
        u, _ = self.serv.autenticar(tok)
        self.serv.salvar_stats(u, {"meses": {MES: {"foco_seg": 99999, "entregas": 1, "faturamento": {"BRL": 5}}},
                                   "competitivo": {"rr": 10, "partidas": 1}})
        self.rest.pedidos.clear()
        self.bot.anunciar()
        posts = [p for p in self.rest.pedidos if p["metodo"] == "POST"]
        self.assertTrue(posts and posts[0]["caminho"].startswith("/webhooks/") and not posts[0]["com_token"])


class GatewayOnline(unittest.TestCase):
    """Bot online: WebSocket do zero (quadros) + HELLO/IDENTIFY/heartbeat contra um Discord de mentira."""

    def test_quadros_ida_e_volta(self):
        from bot_discord import gateway as g
        for n in (0, 5, 125, 126, 300, 70000):
            dados = bytes(range(256)) * (n // 256) + bytes(range(n % 256))
            q = g.quadro(dados, mascara=b"")
            pos = [0]
            def ler(k):
                out = q[pos[0]:pos[0] + k]; pos[0] += k; return out
            self.assertEqual(g.ler_quadro(ler), (g.OP_TEXTO, dados, True))

    def test_sessao_identifica_e_bate(self):
        import socket as sk
        from bot_discord import gateway as g
        cli, srv = sk.socketpair()
        recebidos = []

        def servidor():
            con = g.Conexao(srv)
            def mandar(obj):                                   # servidor manda sem mascara
                d = json.dumps(obj).encode()
                srv.sendall(bytes([0x81, len(d)]) + d if len(d) < 126 else bytes([0x81, 126]) + len(d).to_bytes(2, "big") + d)
            mandar({"op": 10, "d": {"heartbeat_interval": 50}})
            for _ in range(3):
                m = con.receber(); recebidos.append(m)
                if m["op"] == 2:
                    mandar({"op": 0, "t": "READY", "s": 1, "d": {}})
                elif m["op"] == 1:
                    mandar({"op": 11})
            srv.sendall(bytes([0x88, 2]) + (4004).to_bytes(2, "big"))   # fecha com "token invalido"

        t = threading.Thread(target=servidor, daemon=True); t.start()
        logs = []
        on = g.Online("TOKEN_FALSO", log=logs.append, abrir=lambda: g.Conexao(cli))
        on._laco()                                            # 4004 e fatal: sai do laco sozinho
        t.join(5)
        ident = recebidos[0]
        self.assertEqual(ident["op"], 2)
        self.assertEqual(ident["d"]["intents"], 0)
        self.assertEqual(ident["d"]["presence"]["status"], "online")
        self.assertEqual([m["op"] for m in recebidos[1:]], [1, 1])
        self.assertEqual(recebidos[2]["d"], 1)                   # heartbeat leva o ultimo seq
        self.assertIn("[discord] bot online no Discord", logs)
        self.assertTrue(any("token do bot inválido" in l for l in logs))


if __name__ == "__main__":
    unittest.main(verbosity=2)
