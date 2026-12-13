"""Testes do servidor de ranking (sobe um servidor de verdade numa porta livre, com Roblox/Discord simulados).

    python teste_servidor.py
"""

import base64
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("RADEON_ADMIN_CADASTRO", "1")     # os testes criam a conta do dono do zero
import rank_server as rs  # noqa: E402

PNG_1PX = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                        "1f15c4890000000d49444154789c6360f8cfc0f01f0005000201e2b1a96b0000000049454e44ae426082")
MES = rs.mes_atual()



class Servidor(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.discord = []
        roblox = {"builderman": {"id": 156, "usuario": "builderman", "nome": "Builder"},
                  "rbx_dono": {"id": 777, "usuario": "rbx_dono", "nome": "Dono"}}
        cls.serv = rs.Servico(os.path.join(cls.tmp, "r.db"),
                              roblox_buscar_fn=lambda n: roblox.get(n.lower()),
                              roblox_foto_fn=lambda i: PNG_1PX,
                              discord_fn=lambda url, p: cls.discord.append((url, p)) or 204,
                              discord_async=False)
        cls.srv = rs.criar_servidor("127.0.0.1", 0, cls.serv, silencioso=True)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.serv.db.close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def req(self, metodo, caminho, body=None, token=None, raw=None, ctype="application/json", headers=None):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        h = {"Content-Type": ctype, **(headers or {})}
        if token:
            h["Authorization"] = "Bearer " + token
        r = urllib.request.Request(self.base + caminho, data=data, method=metodo, headers=h)
        try:
            with urllib.request.urlopen(r, timeout=10) as resp:
                dados = resp.read()
                tipo = resp.headers.get("Content-Type", "")
                return resp.status, (json.loads(dados) if "json" in tipo else dados)
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read() or b"{}")

    def conta(self, nome, senha="segredo1"):
        st, d = self.req("POST", "/api/v1/contas", {"usuario": nome, "senha": senha, "nome": nome.title()})
        self.assertEqual(st, 201, d)
        return d["token"]

    def test_01_conta_login_e_erros(self):
        tok = self.conta("ana_3d")
        self.assertEqual(self.req("POST", "/api/v1/contas", {"usuario": "ANA_3D", "senha": "outra123"})[0], 409)
        self.assertEqual(self.req("POST", "/api/v1/contas", {"usuario": "a b", "senha": "123456"})[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/contas", {"usuario": "curta", "senha": "123"})[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "ana_3d", "senha": "errada"})[0], 401)
        st, d = self.req("POST", "/api/v1/sessoes", {"usuario": "ana_3d", "senha": "segredo1"})
        self.assertEqual(st, 200)
        st, eu = self.req("GET", "/api/v1/eu", token=d["token"])
        self.assertEqual((st, eu["usuario"], eu["nome"]), (200, "ana_3d", "Ana_3D"))
        self.assertEqual(self.req("GET", "/api/v1/eu")[0], 401)
        self.assertEqual(self.req("DELETE", "/api/v1/sessoes", token=tok)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=tok)[0], 401)      # saiu = token morto

    def test_02_perfil_foto_roblox_webhook(self):
        tok = self.conta("bruno")
        st, p = self.req("PATCH", "/api/v1/eu", {"nome": "Bruno Rigs", "bio": "rigger", "cor": "#7C4DFF",
                                                  "roblox": "Builderman",
                                                  "discord_webhook": "https://discord.com/api/webhooks/111111/" + "a" * 40},
                         token=tok)
        self.assertEqual(st, 200, p)
        self.assertEqual(p["roblox"]["usuario"], "builderman")
        self.assertTrue(p["discord_webhook_configurado"])
        self.assertNotIn("abc", json.dumps(p))                      # o link do webhook nunca volta
        self.assertEqual(p["cor"], "#7c4dff")
        st, img = self.req("GET", "/api/v1/usuarios/bruno/avatar")
        self.assertEqual((st, img[:4]), (200, b"\x89PNG"))          # rosto do Roblox
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"roblox": "naoexiste123"}, token=tok)[0], 404)
        # horas de Blender da Steam: aparecem no perfil publico; None tira
        st, p = self.req("PATCH", "/api/v1/eu", {"blender_steam_min": 1499}, token=tok)
        self.assertEqual((st, p["blender_steam"]["minutos"]), (200, 1499))
        self.assertEqual(self.req("GET", "/api/v1/usuarios/bruno")[1]["blender_steam"]["minutos"], 1499)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"blender_steam_min": -5}, token=tok)[0], 400)
        # ranking de Blender (Steam)
        st, r = self.req("GET", "/api/v1/ranking?por=blender")
        self.assertEqual((st, r["itens"][0]["usuario"], r["itens"][0]["valor"]), (200, "bruno", 1499))
        self.assertEqual(self.req("GET", "/api/v1/eu", token=tok)[1]["posicoes"]["blender"], 1)
        # nao da pra pular de 1499 para 900000 minutos em segundos
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"blender_steam_min": 900000}, token=tok)[0], 400)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"blender_steam_min": 1550}, token=tok)[0], 200)   # +51 min ok
        st, p = self.req("PATCH", "/api/v1/eu", {"blender_steam_min": None}, token=tok)
        self.assertIsNone(p["blender_steam"])
        self.assertEqual(self.req("GET", "/api/v1/ranking?por=blender")[1]["participantes"], 0)
        # rank competitivo: o RR vem junto com as estatisticas
        st, r = self.req("PUT", "/api/v1/eu/stats", {"meses": {}, "competitivo": {"rr": 735, "partidas": 12}}, token=tok)
        self.assertEqual((st, r["posicoes"]["competitivo"]), (200, 1), r)
        st, r = self.req("GET", "/api/v1/ranking?por=competitivo")
        self.assertEqual((r["itens"][0]["usuario"], r["itens"][0]["rr"], r["itens"][0]["partidas"]), ("bruno", 735, 12))
        self.assertEqual(self.req("GET", "/api/v1/usuarios/bruno")[1]["competitivo"]["rr"], 735)
        self.assertEqual(self.req("PUT", "/api/v1/eu/stats", {"meses": {}, "competitivo": "x"}, token=tok)[0], 400)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"discord_webhook": "https://evil.com/x"}, token=tok)[0], 400)
        # foto propria: so PNG/GIF
        self.assertEqual(self.req("PUT", "/api/v1/eu/foto", raw=b"JFIF....", token=tok, ctype="image/jpeg")[0], 415)
        st, p = self.req("PUT", "/api/v1/eu/foto", raw=PNG_1PX, token=tok, ctype="image/png")
        self.assertEqual(st, 200)
        self.assertIn("v=1-156", p["avatar"])
        self.assertEqual(self.req("POST", "/api/v1/eu/discord/teste", token=tok)[0], 200)
        self.assertTrue(any("conectado" in json.dumps(x[1]) for x in self.discord))

    def test_03_ranking_moedas_e_aviso_discord(self):
        a = self.conta("carla")
        b = self.conta("davi")
        self.req("PATCH", "/api/v1/eu", {"discord_webhook": "https://discord.com/api/webhooks/222222/" + "x" * 40}, token=a)
        self.discord.clear()
        mes = {"foco_seg": 3600 * 10, "entregas": 2, "faturamento": {"BRL": 300, "USD": 0, "ROBUX": 10000}}
        self.assertEqual(self.req("PUT", "/api/v1/eu/stats", {"meses": {MES: mes}}, token=a)[0], 200)
        self.assertTrue(self.discord, "deveria avisar no Discord ao entrar no ranking")
        st, d = self.req("PUT", "/api/v1/eu/stats", {"meses": {MES: {"foco_seg": 3600 * 20, "entregas": 1,
                                                                      "faturamento": {"USD": 100}}}}, token=b)
        self.assertEqual(st, 200)
        st, r = self.req("GET", f"/api/v1/ranking?periodo={MES}&por=foco", token=a)
        self.assertEqual([i["usuario"] for i in r["itens"]][:2], ["davi", "carla"])
        self.assertEqual(r["eu"]["pos"], 2)
        st, r = self.req("GET", f"/api/v1/ranking?periodo={MES}&por=entregas")
        self.assertEqual(r["itens"][0]["usuario"], "carla")
        # faturamento convertido: carla = 300 + 10000*0,0189 = 489 BRL; davi = 100*5,40 = 540 BRL
        st, r = self.req("GET", f"/api/v1/ranking?periodo={MES}&por=faturamento&moeda=BRL")
        tops = {i["usuario"]: i["valor"] for i in r["itens"]}
        self.assertAlmostEqual(tops["carla"], 489.0, places=1)
        self.assertAlmostEqual(tops["davi"], 540.0, places=1)
        self.assertEqual(r["itens"][0]["usuario"], "davi")
        st, r = self.req("GET", f"/api/v1/ranking?periodo={MES}&por=faturamento&moeda=USD")
        self.assertAlmostEqual({i["usuario"]: i["valor"] for i in r["itens"]}["davi"], 100.0, places=1)
        self.assertEqual(self.req("GET", "/api/v1/ranking?por=xx")[0], 400)
        # carla passa o davi em foco -> aviso de subida no Discord
        self.discord.clear()
        self.req("PUT", "/api/v1/eu/stats", {"meses": {MES: dict(mes, foco_seg=3600 * 30)}}, token=a)
        self.assertTrue(any("subiu" in json.dumps(p, ensure_ascii=False) for _, p in self.discord))
        # limites: foco maior que o mes inteiro e cortado
        self.req("PUT", "/api/v1/eu/stats", {"meses": {"2026-02": {"foco_seg": 10 ** 9}}}, token=b)
        st, p = self.req("GET", "/api/v1/usuarios/davi?periodo=2026-02")
        self.assertEqual(p["mes"]["foco_seg"], 28 * 86400)
        self.assertEqual(self.req("PUT", "/api/v1/eu/stats", {"meses": {"2026-13": {}}}, token=b)[0], 400)

    def test_04_tokens_de_api(self):
        tok = self.conta("eva")
        st, t = self.req("POST", "/api/v1/eu/tokens", {"nome": "bot"}, token=tok)
        self.assertEqual(st, 201)
        api = t["token"]
        self.assertTrue(api.startswith("c3d_"))
        self.assertEqual(self.req("PUT", "/api/v1/eu/stats", {"meses": {MES: {"entregas": 1}}}, token=api)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=api)[0], 200)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"nome": "x"}, token=api)[0], 403)   # so o app muda perfil
        st, lst = self.req("GET", "/api/v1/eu/tokens", token=tok)
        self.assertEqual(len(lst["tokens"]), 1)
        self.req("DELETE", f"/api/v1/eu/tokens/{lst['tokens'][0]['id']}", token=tok)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=api)[0], 401)

    def test_05_senha_excluir_e_pagina(self):
        tok = self.conta("fabio")
        self.assertEqual(self.req("POST", "/api/v1/eu/senha", {"atual": "errada", "nova": "novasenha"}, token=tok)[0],
                         401)
        self.assertEqual(self.req("POST", "/api/v1/eu/senha", {"atual": "segredo1", "nova": "novasenha"},
                                  token=tok)[0], 200)
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "fabio", "senha": "novasenha"})[0], 200)
        self.assertEqual(self.req("DELETE", "/api/v1/eu", {"senha": "novasenha"}, token=tok)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/usuarios/fabio")[0], 404)
        st, html = self.req("GET", "/ranking")
        self.assertEqual(st, 200)
        self.assertIn(b"Ranking", html)
        st, html = self.req("GET", "/")                      # site de download
        self.assertEqual(st, 200)
        # site novo (Vite): o link de download fica no script da pagina, servido de /assets/
        import re as _re
        js = _re.search(rb'src="(/assets/[^"]+\.js)"', html)
        self.assertTrue(js, "pagina sem o script do site")
        st, codigo = self.req("GET", js.group(1).decode())
        self.assertEqual(st, 200)
        self.assertIn(b"/baixar", codigo)
        st, _ = self.req("GET", "/assets/..%2Fapi%2Frotas.py")
        self.assertEqual(st, 404)
        self.assertEqual(self.req("GET", "/elos.js")[0], 200)
        self.assertEqual(self.req("GET", "/nada.js")[0], 404)
        st, d = self.req("GET", "/api/v1/status")
        self.assertTrue(d["online"])
        st, g = self.req("GET", "/api/v1/galera?limite=5")
        self.assertEqual(st, 200)
        self.assertLessEqual(len(g["itens"]), 5)
        self.assertGreaterEqual(g["membros"], len(g["itens"]))
        self.assertNotIn("email", json.dumps(g))
        self.assertEqual(self.req("GET", "/nada")[0], 404)

    def test_06_limite_de_tentativas(self):
        self.serv.falhas.clear()
        self.conta("gabi")
        for _ in range(10):
            self.req("POST", "/api/v1/sessoes", {"usuario": "gabi", "senha": "errada"})
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "gabi", "senha": "segredo1"})[0], 429)
        self.serv.falhas.clear()

    def test_07_foco_por_dia_no_perfil(self):
        import datetime as dt
        tok = self.conta("heitor")
        hoje = dt.date.today()
        dias = {hoje.isoformat(): 3 * 3600, (hoje - dt.timedelta(days=10)).isoformat(): 1800,
                (hoje - dt.timedelta(days=500)).isoformat(): 999, (hoje - dt.timedelta(days=3)).isoformat(): 10 ** 7}
        st, d = self.req("PUT", "/api/v1/eu/stats", {"meses": {}, "dias": dias}, token=tok)
        self.assertEqual(st, 200, d)
        st, p = self.req("GET", "/api/v1/usuarios/heitor")
        self.assertEqual(p["dias"][hoje.isoformat()], 3 * 3600)
        self.assertEqual(p["dias"][(hoje - dt.timedelta(days=3)).isoformat()], 86400)     # dia tem 24h no maximo
        self.assertNotIn((hoje - dt.timedelta(days=500)).isoformat(), p["dias"])            # mais de 1 ano: ignora
        self.assertEqual(self.req("PUT", "/api/v1/eu/stats", {"meses": {}, "dias": {"ontem": 5}}, token=tok)[0], 400)

    def test_08_comissoes_vindas_do_n8n(self):
        tok = self.conta("iara")
        api = self.req("POST", "/api/v1/eu/tokens", {"nome": "n8n"}, token=tok)[1]["token"]
        outro = self.conta("joao")
        self.assertEqual(self.req("POST", "/api/v1/eu/comissoes", {"texto": "x"})[0], 401)          # sem token
        st, d = self.req("POST", "/api/v1/eu/comissoes", {"texto": "Ana dragão 850 sexta 12h"}, token=api)
        self.assertEqual(st, 201, d)
        st, d = self.req("POST", "/api/v1/eu/comissoes", {"comissoes": [
            {"cliente": "Bob", "valor": 49.9, "moeda": "USD", "extra": "ignorado"},
            {"descricao": "x" * 500, "horas_est": 3}]}, token=api)
        self.assertEqual((st, d["pendentes"]), (201, 3))
        self.assertEqual(self.req("POST", "/api/v1/eu/comissoes", {"valor": 5}, token=api)[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/eu/comissoes", {"cliente": {"a": 1}}, token=api)[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/eu/comissoes", {"comissoes": []}, token=api)[0], 400)
        itens = self.req("GET", "/api/v1/eu/comissoes/entrada", token=tok)[1]["itens"]
        self.assertEqual([i["dados"].get("cliente") for i in itens], [None, "Bob", None])
        self.assertNotIn("extra", itens[1]["dados"])
        self.assertEqual(len(itens[2]["dados"]["descricao"]), 120)
        self.assertEqual(itens[2]["dados"]["horas"], 3)
        self.assertEqual(self.req("GET", "/api/v1/eu/comissoes/entrada", token=outro)[1]["itens"], [])  # so a sua
        self.req("POST", "/api/v1/eu/comissoes/entrada/confirmar", {"ids": [itens[0]["id"]]}, token=outro)
        self.assertEqual(len(self.req("GET", "/api/v1/eu/comissoes/entrada", token=tok)[1]["itens"]), 3)
        st, d = self.req("POST", "/api/v1/eu/comissoes/entrada/confirmar", {"ids": [i["id"] for i in itens[:2]]},
                         token=api)
        self.assertEqual((st, d["removidos"]), (200, 2))
        self.assertEqual(len(self.req("GET", "/api/v1/eu/comissoes/entrada", token=tok)[1]["itens"]), 1)

    def test_09_amigos_presenca_e_tela(self):
        a = self.conta("lia_3d")
        b = self.conta("rui_3d")
        c = self.conta("teo_3d")
        st, d = self.req("POST", "/api/v1/eu/amigos", {"usuario": "ninguem_aqui"}, token=a)
        self.assertEqual(st, 404)
        self.assertEqual(self.req("POST", "/api/v1/eu/amigos", {"usuario": "lia_3d"}, token=a)[0], 400)
        st, d = self.req("POST", "/api/v1/eu/amigos", {"usuario": "@RUI_3D"}, token=a)
        self.assertEqual((st, d["estado"]), (200, "pendente"))
        st, d = self.req("GET", "/api/v1/eu/amigos", token=b)
        self.assertEqual([x["usuario"] for x in d["recebidos"]], ["lia_3d"])
        self.assertEqual(d["amigos"], [])
        # aceitar; ainda offline (sem presenca)
        self.assertEqual(self.req("POST", "/api/v1/eu/amigos/lia_3d/aceitar", token=b)[0], 200)
        d = self.req("GET", "/api/v1/eu/amigos", token=a)[1]
        self.assertEqual([(x["usuario"], x["status"]) for x in d["amigos"]], [("rui_3d", "offline")])
        # b fica online pintando no Substance e manda a tela
        ativ = {"estado": "trabalhando", "app": "Substance Painter", "verbo": "pintando", "tela": True,
                "lixo": "x" * 999}
        st, d = self.req("PUT", "/api/v1/eu/presenca", {"status": "online", "atividade": ativ}, token=b)
        self.assertEqual((st, d["eu"]["status"], d["amigos"][0]["usuario"]), (200, "online", "lia_3d"))
        self.assertEqual(self.req("PUT", "/api/v1/eu/presenca", {"status": "dormindo"}, token=b)[0], 400)
        amigo = self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"][0]
        self.assertEqual((amigo["status"], amigo["atividade"]["app"], amigo["atividade"]["verbo"], amigo["tela"]),
                         ("online", "Substance Painter", "pintando", True))
        self.assertNotIn("lixo", amigo["atividade"])
        # tela ao vivo pelo Crystal: o amigo recebe o link da sala privada de b (o mesmo que b ve no proprio perfil)
        self.assertTrue(amigo["sala"].startswith("https://crystal.lat/watch/priv-radeon-"))
        self.assertEqual(self.req("GET", "/api/v1/eu", token=b)[1]["sala"], amigo["sala"])
        self.assertNotEqual(self.req("GET", "/api/v1/eu", token=a)[1]["sala"], amigo["sala"])
        self.assertNotIn("sala", self.req("GET", "/api/v1/usuarios/rui_3d")[1])           # nunca no perfil publico
        self.assertEqual(self.req("GET", "/api/v1/eu/amigos/rui_3d/tela", token=a)[0], 404)  # rota antiga saiu
        # perfil publico mostra o status, mas nao a atividade
        pub = self.req("GET", "/api/v1/usuarios/rui_3d")[1]
        self.assertEqual(pub["status"], "online")
        self.assertNotIn("atividade", pub)
        # ausente / invisivel / offline
        self.req("PUT", "/api/v1/eu/presenca", {"status": "ausente", "atividade": {"tela": True}}, token=b)
        self.assertEqual(self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"][0]["status"], "ausente")
        self.req("PUT", "/api/v1/eu/presenca", {"status": "invisivel", "atividade": {"app": "Blender"}}, token=b)
        amigo = self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"][0]
        self.assertEqual((amigo["status"], amigo["atividade"], amigo["tela"]), ("offline", {}, False))
        self.req("PUT", "/api/v1/eu/presenca", {"status": "online"}, token=b)
        self.assertEqual(self.req("DELETE", "/api/v1/eu/presenca", token=b)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/usuarios/rui_3d")[1]["status"], "offline")
        # pedido cruzado vira amizade; remover desfaz
        self.req("POST", "/api/v1/eu/amigos", {"usuario": "lia_3d"}, token=c)
        st, d = self.req("POST", "/api/v1/eu/amigos", {"usuario": "teo_3d"}, token=a)
        self.assertEqual(d["estado"], "aceita")
        self.assertEqual(len(self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"]), 2)
        self.assertEqual(self.req("DELETE", "/api/v1/eu/amigos/teo_3d", token=a)[0], 200)
        self.assertEqual(len(self.req("GET", "/api/v1/eu/amigos", token=c)[1]["amigos"]), 0)
        # token de API nao mexe em amigos
        api = self.req("POST", "/api/v1/eu/tokens", {"nome": "bot"}, token=a)[1]["token"]
        self.assertEqual(self.req("GET", "/api/v1/eu/amigos", token=api)[0], 403)
        # excluir conta apaga as amizades
        self.assertEqual(self.req("DELETE", "/api/v1/eu", {"senha": "segredo1"}, token=b)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"], [])

    def test_15_tela_sinalizacao(self):
        a, b, c = self.conta("sin_a3d"), self.conta("sin_b3d"), self.conta("sin_c3d")
        self.req("POST", "/api/v1/eu/amigos", {"usuario": "sin_b3d"}, token=a)
        self.req("POST", "/api/v1/eu/amigos/sin_a3d/aceitar", token=b)
        self.req("POST", "/api/v1/eu/amigos", {"usuario": "sin_c3d"}, token=a)    # pendente: ainda nao e amigo
        sinal = {"para": "sin_b3d", "sessao": "a1B2-c_3", "tipo": "pedido", "dados": {"qualidade": "720p60"}}
        # ping publico
        self.assertEqual(self.req("GET", "/api/v1/tela/ping"), (200, {"ok": True}))
        # validacoes
        self.assertEqual(self.req("POST", "/api/v1/tela/sinal", sinal)[0], 401)
        self.assertEqual(self.req("POST", "/api/v1/tela/sinal", {**sinal, "para": "sin_c3d"}, token=a)[0], 403)
        self.assertEqual(self.req("POST", "/api/v1/tela/sinal", {**sinal, "para": "sin_a3d"}, token=c)[0], 403)
        self.assertEqual(self.req("POST", "/api/v1/tela/sinal", {**sinal, "para": "ninguem_x"}, token=a)[0], 404)
        self.assertEqual(self.req("POST", "/api/v1/tela/sinal", {**sinal, "para": "sin_a3d"}, token=a)[0], 400)
        for ruim in ({"tipo": "video"}, {"tipo": None}, {"sessao": ""}, {"sessao": "x" * 65}, {"sessao": "a b"},
                     {"sessao": 12}, {"dados": [1]}, {"dados": "sdp"}):
            self.assertEqual(self.req("POST", "/api/v1/tela/sinal", {**sinal, **ruim}, token=a)[0], 400, ruim)
        grande = {**sinal, "dados": {"sdp": "x" * (65 * 1024)}}
        self.assertEqual(self.req("POST", "/api/v1/tela/sinal", grande, token=a)[0], 413)
        self.assertEqual(self.req("GET", "/api/v1/tela/sinais?desde=x", token=a)[0], 400)
        # token de API nao serve
        api = self.req("POST", "/api/v1/eu/tokens", {"nome": "bot"}, token=a)[1]["token"]
        for metodo, cam in (("POST", "/api/v1/tela/sinal"), ("GET", "/api/v1/tela/sinais"), ("GET", "/api/v1/tela/ice")):
            self.assertEqual(self.req(metodo, cam, sinal if metodo == "POST" else None, token=api)[0], 403, cam)
        # mandar e receber com desde
        st, d = self.req("GET", "/api/v1/tela/sinais", token=b)
        self.assertEqual((st, d["sinais"]), (200, []))
        base = d["ultimo"]
        st, r1 = self.req("POST", "/api/v1/tela/sinal", sinal, token=a)
        self.assertEqual((st, r1["ok"], r1["id"]), (201, True, base + 1))
        st, r2 = self.req("POST", "/api/v1/tela/sinal", {**sinal, "tipo": "fim", "dados": None}, token=a)
        st, d = self.req("GET", f"/api/v1/tela/sinais?desde={base}", token=b)
        self.assertEqual([(x["id"], x["de"], x["sessao"], x["tipo"], x["dados"]) for x in d["sinais"]],
                         [(r1["id"], "sin_a3d", "a1B2-c_3", "pedido", {"qualidade": "720p60"}),
                          (r2["id"], "sin_a3d", "a1B2-c_3", "fim", None)])
        self.assertIsInstance(d["sinais"][0]["em"], float)
        self.assertEqual(d["ultimo"], r2["id"])
        self.assertEqual([x["id"] for x in self.req("GET", f"/api/v1/tela/sinais?desde={r1['id']}", token=b)[1]["sinais"]],
                         [r2["id"]])
        self.assertEqual(self.req("GET", f"/api/v1/tela/sinais?desde={base}", token=a)[1]["sinais"], [])  # so o destinatario
        # desde maior que o ultimo (servidor reiniciou): manda tudo
        self.assertEqual(len(self.req("GET", "/api/v1/tela/sinais?desde=999999999", token=b)[1]["sinais"]), 2)
        # long-poll: volta vazio depois da espera curta...
        t0 = time.time()
        st, d = self.req("GET", f"/api/v1/tela/sinais?desde={r2['id']}&espera=0.4", token=b)
        self.assertEqual((st, d["sinais"]), (200, []))
        self.assertGreaterEqual(time.time() - t0, 0.35)
        # ...e volta cedo quando chega mensagem (outro amigo mandando no meio nao acorda b a toa)
        res = {}

        def esperar():
            t = time.time()
            res["r"] = self.req("GET", f"/api/v1/tela/sinais?desde={r2['id']}&espera=20", token=a)
            res["t"] = time.time() - t
        th = threading.Thread(target=esperar)
        th.start()
        time.sleep(0.3)
        st, r3 = self.req("POST", "/api/v1/tela/sinal", {"para": "sin_a3d", "sessao": "s2", "tipo": "oferta",
                                                         "dados": {"sdp": "v=0"}}, token=b)
        th.join(10)
        self.assertEqual(res["r"][0], 200)
        self.assertEqual([(x["id"], x["de"], x["tipo"]) for x in res["r"][1]["sinais"]], [(r3["id"], "sin_b3d", "oferta")])
        self.assertLess(res["t"], 5)
        # fila: no maximo 200 por destinatario (a mais velha sai)
        for i in range(205):
            st, ult = self.req("POST", "/api/v1/tela/sinal", {**sinal, "tipo": "ice", "dados": {"i": i}}, token=a)
        sinais = self.req("GET", f"/api/v1/tela/sinais?desde={base}", token=b)[1]["sinais"]
        self.assertEqual((len(sinais), sinais[0]["dados"], sinais[-1]["id"]), (200, {"i": 5}, ult["id"]))
        # validade (TTL) curta so no teste
        self.serv.sinal_ttl = 0.2
        try:
            x = self.req("POST", "/api/v1/tela/sinal", {**sinal, "para": "sin_a3d"}, token=b)[1]["id"]
            self.assertEqual([s["id"] for s in self.req("GET", f"/api/v1/tela/sinais?desde={x - 1}", token=a)[1]["sinais"]], [x])
            time.sleep(0.3)
            self.assertEqual(self.req("GET", f"/api/v1/tela/sinais?desde={x - 1}", token=a)[1]["sinais"], [])
        finally:
            del self.serv.sinal_ttl
        # limite por remetente (429)
        self.serv.sinal_por_min = 3
        try:
            codigos = [self.req("POST", "/api/v1/tela/sinal", {**sinal, "para": "sin_a3d"}, token=b)[0]
                       for _ in range(6)]
            self.assertIn(429, codigos)
            self.assertEqual(self.req("POST", "/api/v1/tela/sinal", sinal, token=a)[0], 429)      # a ja mandou 200+
        finally:
            del self.serv.sinal_por_min
        # servidores ICE: STUN sempre; TURN de TELA_ROTAS (lixo e ignorado, JSON ruim nao derruba)
        velho = os.environ.pop("TELA_ROTAS", None)
        try:
            st, d = self.req("GET", "/api/v1/tela/ice", token=a)
            self.assertEqual(st, 200)
            self.assertIn("stun:stun.l.google.com:19302", d["ice_servers"][0]["urls"])
            self.assertIn("stun:stun.cloudflare.com:3478", d["ice_servers"][0]["urls"])
            self.assertEqual(d["rotas"], [])
            boa = {"id": "gru", "nome": "São Paulo", "ping_url": "https://gru.exemplo.com/ping",
                   "ice_servers": [{"urls": ["turn:gru.exemplo.com:3478"], "username": "u", "credential": "p"},
                                   {"urls": "http://errado"}]}
            os.environ["TELA_ROTAS"] = json.dumps([boa, {"id": "sem_nome", "ping_url": "https://x", "ice_servers": []},
                                                   {"id": "x y", "nome": "X", "ping_url": "https://x",
                                                    "ice_servers": [{"urls": ["stun:x"]}]}, "lixo", 3])
            d = self.req("GET", "/api/v1/tela/ice", token=a)[1]
            self.assertEqual(d["rotas"], [{**boa, "ice_servers": boa["ice_servers"][:1]}])
            os.environ["TELA_ROTAS"] = "{nao e json"
            st, d = self.req("GET", "/api/v1/tela/ice", token=a)
            self.assertEqual((st, d["rotas"]), (200, []))
            os.environ["TELA_ROTAS"] = '{"id": "gru"}'
            self.assertEqual(self.req("GET", "/api/v1/tela/ice", token=a)[1]["rotas"], [])
        finally:
            os.environ.pop("TELA_ROTAS", None)
            if velho is not None:
                os.environ["TELA_ROTAS"] = velho
        # lista de amigos traz tela_v (0 se nao mandou)
        self.assertEqual(self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"][0]["tela_v"], 0)
        self.req("PUT", "/api/v1/eu/presenca", {"status": "online", "atividade": {"tela": True, "tela_v": 2}}, token=b)
        amigo = self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"][0]
        self.assertEqual((amigo["tela"], amigo["tela_v"]), (True, 2))
        self.assertNotIn("tela_v", amigo["atividade"])
        self.assertTrue(amigo["sala"].startswith("https://crystal.lat/watch/"))     # app antigo continua
        self.req("PUT", "/api/v1/eu/presenca", {"status": "online", "atividade": {"tela": True, "tela_v": 99}}, token=b)
        self.assertEqual(self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"][0]["tela_v"], 9)
        self.req("PUT", "/api/v1/eu/presenca", {"status": "online", "atividade": {"tela": True, "tela_v": "2"}}, token=b)
        self.assertEqual(self.req("GET", "/api/v1/eu/amigos", token=a)[1]["amigos"][0]["tela_v"], 0)

    def test_20_cada_dado_tem_um_dono(self):
        a, b = self.conta("dono_a3d"), self.conta("dono_b3d")
        # nome de exibicao: o mesmo nome (sem acento, maiuscula ou simbolo) nao pode ir para outra conta
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"nome": "Mestre do Blender"}, token=a)[0], 200)
        st, r = self.req("PATCH", "/api/v1/eu", {"nome": "mestre do blendér!"}, token=b)
        self.assertEqual(st, 409, r)
        self.assertIn("@dono_a3d", r["erro"] if "erro" in r else json.dumps(r, ensure_ascii=False))
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"nome": "Dono_A3D"}, token=b)[0], 409)     # o @ de outra pessoa
        self.assertEqual(self.req("POST", "/api/v1/contas", {"usuario": "copiao3d", "senha": "segredo1",
                                                              "nome": "Mestre do Blender"})[0], 409)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"nome": "Mestre do Blender"}, token=a)[0], 200)   # o dono pode
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"nome": "Outro Nome"}, token=a)[0], 200)        # trocou: libera
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"nome": "Mestre do Blender"}, token=b)[0], 200)
        # Roblox: a mesma conta do Roblox so em um perfil
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"roblox": "rbx_dono"}, token=a)[0], 200)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"roblox": "RBX_DONO"}, token=b)[0], 409)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"roblox": ""}, token=a)[0], 200)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"roblox": "rbx_dono"}, token=b)[0], 200)
        self.req("PATCH", "/api/v1/eu", {"roblox": ""}, token=b)
        # Steam: a mesma conta da Steam so em um perfil (o servidor guarda so um hash dela)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"blender_steam_min": 60, "steam_conta": "123456"}, token=a)[0], 200)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"blender_steam_min": 60, "steam_conta": "123456"}, token=b)[0], 409)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"blender_steam_min": 60, "steam_conta": "abc"}, token=b)[0], 400)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"blender_steam_min": None}, token=a)[0], 200)
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"blender_steam_min": 60, "steam_conta": "123456"}, token=b)[0], 200)
        # selo de verificado: quem e dono do nome tem; nome com letra de outro alfabeto imitando (copia) nao tem
        self.assertTrue(self.req("GET", "/api/v1/usuarios/dono_b3d")[1]["verificado"])
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"nome": "M\u0435stre do Blender"}, token=a)[0], 200)
        self.assertFalse(self.req("GET", "/api/v1/usuarios/dono_a3d")[1]["verificado"])

    def test_22_comunidade(self):
        self.serv.FONTES_NOTICIAS = ()          # sem internet no teste
        a, b, c = self.conta("com_a3d"), self.conta("com_b3d"), self.conta("com_c3d")
        st, d = self.req("GET", "/api/v1/comunidade", token=a)
        self.assertEqual(st, 200, d)
        self.assertEqual([x["id"] for x in d["salas"]][:2], ["geral", "anuncios"])
        # chat geral: texto e GIF (so do GIPHY/Tenor), sem arquivo, so a galera logada
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "salve galera 🔥"}, token=a)[0], 201)
        time.sleep(0.9)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"gif": "https://media.giphy.com/media/abc/giphy.gif"}, token=a)[0], 201)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"gif": "https://evil.com/x.gif"}, token=b)[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "x", "arquivo": "AAAA"}, token=b)[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/anuncios/msgs", {"texto": "fake"}, token=b)[0], 403)
        self.assertEqual(self.req("GET", "/api/v1/comunidade/geral/msgs")[0], 401)
        st, d = self.req("GET", "/api/v1/comunidade/geral/msgs", token=b)
        self.assertEqual([x["texto"] for x in d["msgs"]][-2:], ["salve galera 🔥", ""])
        ult = d["msgs"][-1]
        self.assertFalse(ult["pode_apagar"])
        self.assertEqual(len(self.req("GET", f"/api/v1/comunidade/geral/msgs?depois={ult['id']}", token=b)[1]["msgs"]), 0)
        self.assertEqual(self.req("DELETE", f"/api/v1/comunidade/msgs/{ult['id']}", token=b)[0], 403)
        self.assertEqual(self.req("DELETE", f"/api/v1/comunidade/msgs/{ult['id']}", token=a)[0], 200)
        # figurinha (so o nome) e imagem colada (PNG/JPG/GIF/WEBP, guardada e servida por id aleatorio)
        import base64 as _b64
        time.sleep(0.9)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"figurinha": "../x"}, token=a)[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"figurinha": "gg"}, token=a)[0], 201)
        png = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"imagem": _b64.b64encode(b"MZ" + b"0" * 50).decode()}, token=b)[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"imagem": "nao-e-base64!!"}, token=b)[0], 400)
        st, r = self.req("POST", "/api/v1/comunidade/geral/msgs", {"imagem": _b64.b64encode(png).decode(), "texto": "olha"}, token=b)
        self.assertEqual(st, 201, r)
        msgs = self.req("GET", "/api/v1/comunidade/geral/msgs", token=c)[1]["msgs"]
        fig, im = msgs[-2], msgs[-1]
        self.assertEqual((fig["figurinha"], fig["gif"]), ("gg", None))
        self.assertTrue(im["imagem"].startswith("/api/v1/comunidade/imgs/"))
        self.assertEqual(im["texto"], "olha")
        st, dados = self.req("GET", im["imagem"])
        self.assertEqual((st, dados), (200, png))
        self.assertEqual(self.req("GET", "/api/v1/comunidade/imgs/" + "0" * 24)[0], 404)
        self.assertEqual(self.req("DELETE", f"/api/v1/comunidade/msgs/{im['id']}", token=b)[0], 200)
        self.assertEqual(self.req("GET", im["imagem"])[0], 404)       # apagou a mensagem: a imagem some junto
        # figurinha da galera: importa, todo mundo ve e usa, so o dono apaga
        time.sleep(0.9)
        st, fg = self.req("POST", "/api/v1/comunidade/figurinhas", {"imagem": _b64.b64encode(png).decode(), "nome": "meu gato"}, token=a)
        self.assertEqual(st, 201, fg)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/figurinhas", {"imagem": _b64.b64encode(b"MZ" + b"0" * 40).decode()}, token=a)[0], 400)
        lista_b = self.req("GET", "/api/v1/comunidade/figurinhas", token=b)[1]
        self.assertIn(fg["id"], [x["id"] for x in lista_b["comunidade"]])
        self.assertEqual(self.req("GET", "/api/v1/comunidade/figurinhas", token=a)[1]["minhas"][0]["nome"], "meu gato")
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"figurinha": fg["id"]}, token=b)[0], 201)
        ult_fig = self.req("GET", "/api/v1/comunidade/geral/msgs", token=c)[1]["msgs"][-1]
        self.assertEqual(ult_fig["figurinha_url"], fg["url"])
        st, dados = self.req("GET", fg["url"])
        self.assertEqual((st, dados), (200, png))
        self.assertEqual(self.req("DELETE", f"/api/v1/comunidade/figurinhas/{fg['id']}", token=b)[0], 403)
        self.assertEqual(self.req("DELETE", f"/api/v1/comunidade/figurinhas/{fg['id']}", token=a)[0], 200)
        time.sleep(0.9)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"figurinha": fg["id"]}, token=b)[0], 404)
        # link perigoso e barrado; link normal passa
        time.sleep(0.9)
        st, r = self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "pega nitro https://discord-nitro.gift/claim"}, token=c)
        self.assertEqual(st, 400, r)
        self.assertIn("Link bloqueado", r.get("erro", ""))
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "olha www.artstation.com/x"}, token=c)[0], 201)
        # anti-spam: a mesma mensagem 3x seguida segura a pessoa
        for i in range(2):
            time.sleep(0.85)
            self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "compra meu curso"}, token=c)[0], 201)
        time.sleep(0.85)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "compra meu curso"}, token=c)[0], 429)
        time.sleep(0.85)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "outra coisa"}, token=c)[0], 429)
        self.serv._com_spam.clear()
        # sala criada: o dono escolhe quem ve, oculta e apaga
        st, sala = self.req("POST", "/api/v1/comunidade/salas", {"nome": "Blender BR", "quem": "convidados", "convidados": ["com_b3d"]}, token=a)
        self.assertEqual(st, 201, sala)
        sid = sala["id"]
        ids = lambda tok: [x["id"] for x in self.req("GET", "/api/v1/comunidade", token=tok)[1]["salas"]]
        self.assertIn(sid, ids(b))
        self.assertNotIn(sid, ids(c))
        self.assertEqual(self.req("GET", f"/api/v1/comunidade/{sid}/msgs", token=c)[0], 403)
        self.assertEqual(self.req("PATCH", f"/api/v1/comunidade/salas/{sid}", {"quem": "todos"}, token=b)[0], 403)
        self.assertEqual(self.req("PATCH", f"/api/v1/comunidade/salas/{sid}", {"quem": "amigos"}, token=a)[0], 200)
        self.assertNotIn(sid, ids(c))
        self.req("POST", "/api/v1/eu/amigos", {"usuario": "com_a3d"}, token=c)
        self.req("POST", "/api/v1/eu/amigos/com_c3d/aceitar", token=a)
        self.assertIn(sid, ids(c))
        self.assertEqual(self.req("PATCH", f"/api/v1/comunidade/salas/{sid}", {"oculta": True}, token=a)[0], 200)
        self.assertNotIn(sid, ids(c))
        self.assertIn(sid, ids(a))
        self.assertEqual(self.req("DELETE", f"/api/v1/comunidade/salas/{sid}", token=b)[0], 403)
        self.assertEqual(self.req("DELETE", f"/api/v1/comunidade/salas/{sid}", token=a)[0], 200)
        self.assertNotIn(sid, ids(a))
        # marcar com @: a pessoa recebe o aviso; abrir a sala marca como visto
        time.sleep(0.9)
        st, r = self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "@com_b3d olha isso, e @naoexiste"}, token=a)
        self.assertEqual(r["marcados"], ["com_b3d"])
        av = self.req("GET", "/api/v1/comunidade/avisos", token=b)[1]
        self.assertEqual((av["total"], av["mencoes"][0]["de"], av["mencoes"][0]["sala"]), (1, "com_a3d", "geral"))
        geral = lambda tok: next(x for x in self.req("GET", "/api/v1/comunidade", token=tok)[1]["salas"] if x["id"] == "geral")
        self.assertTrue(geral(b)["nao_lida"])
        self.assertEqual(geral(b)["mencoes"], 1)
        self.req("GET", "/api/v1/comunidade/geral/msgs", token=b)
        self.assertEqual(self.req("GET", "/api/v1/comunidade/avisos", token=b)[1]["total"], 0)
        self.assertFalse(geral(b)["nao_lida"])

    def test_21_admin_trocar_senha(self):
        admin = self.conta(rs.ADMIN_USUARIO)
        normal = self.conta("ivo_3d")
        alvo = self.conta("joao_3d")
        self.req("GET", "/api/v1/eu", token=alvo)                   # cacheia a sessao do alvo
        # so o dono pode
        self.assertEqual(self.req("POST", "/api/v1/admin/trocar_senha",
                                  {"usuario": "joao_3d", "senha": "outrasenha"}, token=normal)[0], 403)
        # token de API do dono nao serve pra isso (precisa ser sessao de login)
        api = self.req("POST", "/api/v1/eu/tokens", {"nome": "bot"}, token=admin)[1]["token"]
        self.assertEqual(self.req("POST", "/api/v1/admin/trocar_senha",
                                  {"usuario": "joao_3d", "senha": "outrasenha"}, token=api)[0], 403)
        # usuario inexistente / senha curta
        self.assertEqual(self.req("POST", "/api/v1/admin/trocar_senha",
                                  {"usuario": "naoexiste3d", "senha": "outrasenha"}, token=admin)[0], 404)
        self.assertEqual(self.req("POST", "/api/v1/admin/trocar_senha",
                                  {"usuario": "joao_3d", "senha": "123"}, token=admin)[0], 400)
        # funciona, aceitando @ na frente do usuario
        st, d = self.req("POST", "/api/v1/admin/trocar_senha",
                         {"usuario": "@joao_3d", "senha": "outrasenha"}, token=admin)
        self.assertEqual((st, d["usuario"]), (200, "joao_3d"))
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "joao_3d", "senha": "segredo1"})[0], 401)
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "joao_3d", "senha": "outrasenha"})[0], 200)
        # a sessao antiga do alvo morre na hora, mesmo tendo acabado de ser usada (cache de sessao)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=alvo)[0], 401)
        # tag de dono: so no admin, em todo lugar que mostra perfil publico
        self.assertTrue(self.req("GET", f"/api/v1/usuarios/{rs.ADMIN_USUARIO}")[1]["dono"])
        self.assertFalse(self.req("GET", "/api/v1/usuarios/joao_3d")[1]["dono"])
        self.assertFalse(any(i["dono"] for i in self.req("GET", "/api/v1/galera?limite=50")[1]["itens"]
                              if i["usuario"] != rs.ADMIN_USUARIO))


    def test_23_admin_ban_nome_ocio_e_comunidade_fechada(self):
        st, d = self.req("POST", "/api/v1/sessoes", {"usuario": rs.ADMIN_USUARIO, "senha": "segredo1"})
        admin = d["token"] if st == 200 else self.conta(rs.ADMIN_USUARIO)
        normal = self.conta("bia_3d")
        alvo = self.conta("leo_3d")
        # so o admin
        self.assertEqual(self.req("POST", "/api/v1/admin/banir", {"usuario": "leo_3d"}, token=normal)[0], 403)
        # tempo de ocio: aparece no /eu da pessoa; vazio volta pro padrao
        self.assertEqual(self.req("POST", "/api/v1/admin/ocio", {"usuario": "leo_3d", "segundos": 5}, token=admin)[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/admin/ocio", {"usuario": "leo_3d", "segundos": 300}, token=admin)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=alvo)[1]["ocio_seg"], 300)
        self.assertEqual(self.req("POST", "/api/v1/admin/ocio", {"usuario": rs.ADMIN_USUARIO, "segundos": 90}, token=admin)[0], 200)
        # sem ocio: so pra conta do dono
        self.assertEqual(self.req("POST", "/api/v1/admin/ocio", {"usuario": "leo_3d", "segundos": "sem"}, token=admin)[0], 400)
        self.assertEqual(self.req("POST", "/api/v1/admin/ocio", {"usuario": rs.ADMIN_USUARIO, "segundos": "sem"}, token=admin)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=admin)[1]["ocio_seg"], -1)
        self.req("POST", "/api/v1/admin/ocio", {"usuario": rs.ADMIN_USUARIO, "segundos": None}, token=admin)
        self.assertIsNone(self.req("GET", "/api/v1/eu", token=admin)[1]["ocio_seg"])
        self.req("POST", "/api/v1/admin/ocio", {"usuario": "leo_3d", "segundos": None}, token=admin)
        self.assertIsNone(self.req("GET", "/api/v1/eu", token=alvo)[1]["ocio_seg"])
        # trocar nome: livre, ocupado, invalido; o login passa a ser o nome novo
        self.assertEqual(self.req("POST", "/api/v1/admin/renomear", {"usuario": "leo_3d", "novo": "bia_3d"}, token=admin)[0], 409)
        self.assertEqual(self.req("POST", "/api/v1/admin/renomear", {"usuario": "leo_3d", "novo": "a b"}, token=admin)[0], 400)
        st, d = self.req("POST", "/api/v1/admin/renomear", {"usuario": "@leo_3d", "novo": "leozin_3d"}, token=admin)
        self.assertEqual((st, d["usuario"]), (200, "leozin_3d"))
        self.assertEqual(self.req("GET", "/api/v1/eu", token=alvo)[1]["usuario"], "leozin_3d")
        # ban: sai na hora, nao loga, mostra o motivo; desbanir volta tudo
        self.assertEqual(self.req("POST", "/api/v1/admin/banir", {"usuario": rs.ADMIN_USUARIO}, token=admin)[0], 400)
        st, d = self.req("POST", "/api/v1/admin/banir", {"usuario": "leozin_3d", "horas": 24, "motivo": "autoclicker"}, token=admin)
        self.assertEqual(st, 200)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=alvo)[0], 401)
        st, d = self.req("POST", "/api/v1/sessoes", {"usuario": "leozin_3d", "senha": "segredo1"})
        self.assertEqual(st, 403); self.assertIn("autoclicker", d["erro"])
        self.req("POST", "/api/v1/admin/desbanir", {"usuario": "leozin_3d"}, token=admin)
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "leozin_3d", "senha": "segredo1"})[0], 200)
        # comunidade fechada: precisa de motivo; a galera ve e nao manda; o admin manda; reabrir libera
        self.assertEqual(self.req("POST", "/api/v1/admin/comunidade", {"fechar": True}, token=admin)[0], 400)
        st, d = self.req("POST", "/api/v1/admin/comunidade", {"fechar": True, "motivo": "manutenção", "horas": 2}, token=admin)
        self.assertEqual((st, d["fechada"]["motivo"]), (200, "manutenção"))
        self.assertEqual(self.req("GET", "/api/v1/comunidade", token=normal)[1]["fechada"]["motivo"], "manutenção")
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "oi"}, token=normal)[0], 423)
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "volto já"}, token=admin)[0], 201)
        self.req("POST", "/api/v1/admin/comunidade", {"fechar": False}, token=admin)
        self.assertIsNone(self.req("GET", "/api/v1/comunidade", token=normal)[1]["fechada"])
        self.assertEqual(self.req("POST", "/api/v1/comunidade/geral/msgs", {"texto": "oi"}, token=normal)[0], 201)
        self.serv._com_spam.clear()


    def test_24_blindagem_de_seguranca(self):
        tok = self.conta("seg_3d")
        # corpo grande demais em rota sem imagem: recusa antes de ler; NaN no JSON: 400
        self.assertEqual(self.req("POST", "/api/v1/sessoes", raw=b"{" + b" " * (300 * 1024) + b"}")[0], 413)
        self.assertEqual(self.req("POST", "/api/v1/eu/comissoes", raw=b'{"texto":"x","valor":NaN}', token=tok)[0], 400)
        self.assertEqual(self.req("GET", "/api/v1/ranking?limite=abc")[0], 200)
        # mes futuro e ignorado; o mes atual nao passa do tempo que ja correu
        self.req("PUT", "/api/v1/eu/stats", {"meses": {"2099-12": {"foco_seg": 999}, MES: {"foco_seg": 10 ** 9}}}, token=tok)
        st, p = self.req("GET", f"/api/v1/usuarios/seg_3d?periodo={MES}")
        self.assertLessEqual(p["mes"]["foco_seg"], (int(MES[-2:]) and 32) * 86400)
        self.assertLess(p["mes"]["foco_seg"], 10 ** 9)
        # token de API morre quando a senha e trocada
        st, t = self.req("POST", "/api/v1/eu/tokens", {"nome": "bot"}, token=tok)
        api = t["token"]
        self.assertEqual(self.req("POST", "/api/v1/eu/senha", {"atual": "segredo1", "nova": "segredo2"}, token=tok)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=api)[0], 401)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=tok)[0], 200)
        # webhook so com o formato real do Discord
        self.assertEqual(self.req("PATCH", "/api/v1/eu", {"discord_webhook": "https://discord.com/api/webhooks/x"}, token=tok)[0], 400)
        # chute de senha na mesma conta trava, mesmo vindo de IPs diferentes
        self.serv.falhas.clear()
        for i in range(self.serv.FALHAS_CONTA):
            self.serv.falhas.pop("127.0.0.1", None)
            self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "seg_3d", "senha": f"errada{i}"})[0], 401)
        self.serv.falhas.pop("127.0.0.1", None)
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "seg_3d", "senha": "segredo2"})[0], 429)
        self.serv.falhas.clear()
        # excluir conta: sai das salas onde era convidada (quem pegar o nome depois nao entra)
        dono = self.conta("dona_sala")
        st, sala = self.req("POST", "/api/v1/comunidade/salas", {"nome": "segredo", "quem": "convidados",
                                                                 "convidados": ["seg_3d"]}, token=dono)
        self.assertIn(st, (200, 201), sala)
        self.assertEqual(self.req("DELETE", "/api/v1/eu", {"senha": "segredo2"}, token=tok)[0], 200)
        novo = self.conta("seg_3d")
        self.assertEqual(self.req("GET", f"/api/v1/comunidade/{sala['id']}/msgs", token=novo)[0], 403)

class TursoFalsa:
    """Imita a API HTTP /v2/pipeline da Turso usando um SQLite local (para testar o backend Turso sem internet)."""

    def __init__(self, arquivo):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        self.db = sqlite3.connect(arquivo, check_same_thread=False, isolation_level=None)
        self.lock = threading.Lock()
        self.pedidos = 0
        falsa = self

        def val(v):
            t = v["type"]
            if t == "null":
                return None
            if t == "integer":
                return int(v["value"])
            if t == "float":
                return float(v["value"])
            if t == "blob":
                return base64.b64decode(v["base64"])
            return v["value"]

        def enc(x):
            if x is None:
                return {"type": "null"}
            if isinstance(x, int):
                return {"type": "integer", "value": str(x)}
            if isinstance(x, float):
                return {"type": "float", "value": x}
            if isinstance(x, bytes):
                return {"type": "blob", "base64": base64.b64encode(x).decode().rstrip("=")}
            return {"type": "text", "value": x}

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                if self.path != "/v2/pipeline" or self.headers.get("Authorization") != "Bearer tok-teste":
                    self.send_response(401)
                    self.end_headers()
                    return
                corpo = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                falsa.pedidos += 1
                res = []
                with falsa.lock:
                    for r in corpo["requests"]:
                        if r["type"] == "close":
                            res.append({"type": "ok", "response": {"type": "close"}})
                            continue
                        st = r["stmt"]
                        try:
                            cur = falsa.db.execute(st["sql"], [val(a) for a in st.get("args", [])])
                            rows = cur.fetchall()
                            res.append({"type": "ok", "response": {"type": "execute", "result": {
                                "cols": [{"name": d[0]} for d in (cur.description or [])],
                                "rows": [[enc(x) for x in row] for row in rows],
                                "affected_row_count": max(cur.rowcount, 0),
                                "last_insert_rowid": str(cur.lastrowid) if cur.lastrowid is not None else None}}})
                        except sqlite3.Error as e:
                            res.append({"type": "error", "error": {"message": f"SQLite error: {e}"}})
                dados = json.dumps({"baton": None, "base_url": None, "results": res}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(dados)))
                self.end_headers()
                self.wfile.write(dados)

        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def fechar(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.db.close()


class ServidorNaTurso(Servidor):
    """Os mesmos testes, mas com o banco na 'Turso' (falsa)."""

    @classmethod
    def setUpClass(cls):
        cls.tmp_turso = tempfile.mkdtemp()
        cls.turso = TursoFalsa(os.path.join(cls.tmp_turso, "turso.db"))
        os.environ["TURSO_URL"], os.environ["TURSO_TOKEN"] = cls.turso.url, "tok-teste"
        try:
            super().setUpClass()
        finally:
            os.environ.pop("TURSO_URL", None)
            os.environ.pop("TURSO_TOKEN", None)
        assert isinstance(cls.serv.db, rs.banco.TursoDB)

    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        cls.turso.fechar()
        shutil.rmtree(cls.tmp_turso, ignore_errors=True)

    def test_11_capa_do_perfil(self):
        tok = self.conta("capa_3d")
        st, p = self.req("GET", "/api/v1/usuarios/capa_3d")
        self.assertIsNone(p["capa"])
        self.assertEqual(self.req("PUT", "/api/v1/eu/capa", raw=b"JFIF....", token=tok, ctype="image/jpeg")[0], 415)
        gif = (b"GIF89a\x02\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff,\x00\x00\x00\x00\x02\x00\x01\x00"
               b"\x00\x02\x02\x04\n\x00;")      # GIF de verdade (2x1): o servidor confere o tamanho real
        st, p = self.req("PUT", "/api/v1/eu/capa", raw=gif, token=tok, ctype="image/gif")
        self.assertEqual(st, 200, p)
        self.assertTrue(p["capa"].startswith("/api/v1/usuarios/capa_3d/capa?v=1"))
        url = self.req("GET", "/api/v1/usuarios/capa_3d")[1]["capa"]
        st, dados = self.req("GET", url)
        self.assertEqual((st, dados), (200, gif))
        st, p = self.req("PUT", "/api/v1/eu/capa", raw=PNG_1PX, token=tok, ctype="image/png")
        self.assertIn("?v=2", p["capa"])
        st, p = self.req("DELETE", "/api/v1/eu/capa", token=tok)
        self.assertIsNone(p["capa"])
        self.assertEqual(self.req("GET", "/api/v1/usuarios/capa_3d/capa")[0], 404)

    def test_12_voz_pelo_servidor(self):
        import fala
        tok = self.conta("voz_3d")
        voz = "0ffee1af32254090b3630823baade12b"
        antes = self.serv.fala
        try:
            self.serv.fala = fala.Fala("")
            self.assertEqual(self.req("POST", "/api/v1/eu/voz", {"texto": "oi", "voz": voz}, token=tok)[0], 503)
            chamadas = []
            self.serv.fala = fala.Fala("chave-teste", fish_fn=lambda t, v: chamadas.append((t, v)) or bytes(4800))
            self.assertTrue(self.req("GET", "/api/v1")[1]["voz"])
            self.assertEqual(self.req("POST", "/api/v1/eu/voz", {"texto": "oi"})[0], 401)
            self.assertEqual(self.req("POST", "/api/v1/eu/voz", {"texto": "oi", "voz": "qualquer"}, token=tok)[0], 400)
            st, wav = self.req("POST", "/api/v1/eu/voz", {"texto": "Bora trabalhar!", "voz": voz}, token=tok)
            self.assertEqual(st, 200)
            self.assertEqual(wav[:4], b"RIFF")
            self.req("POST", "/api/v1/eu/voz", {"texto": "Bora trabalhar!", "voz": voz}, token=tok)
            self.assertEqual(len(chamadas), 1)                    # a segunda veio do cache
            # qualquer voz da biblioteca do Fish (id de 32 hex) vale
            self.assertEqual(self.req("POST", "/api/v1/eu/voz", {"texto": "oi", "voz": "cd" * 16}, token=tok)[0], 200)
            uid = self.serv._usuario_por_nome("voz_3d")["id"]
            self.serv.fala.uso[uid] = [time.time()] * fala.POR_HORA
            self.assertEqual(self.req("POST", "/api/v1/eu/voz", {"texto": "outra", "voz": voz}, token=tok)[0], 429)
            # voz fixa do dono (FISH_VOZ): vale para todos, ignora a escolha do app
            self.assertFalse(self.req("GET", "/api/v1")[1]["voz_fixa"])
            fixa = "ab" * 16
            chamadas.clear()
            self.serv.fala = fala.Fala("chave-teste", fish_fn=lambda t, v: chamadas.append(v) or bytes(4800),
                                       voz_fixa=f"https://fish.audio/m/{fixa}/")
            self.assertTrue(self.req("GET", "/api/v1")[1]["voz_fixa"])
            self.assertEqual(self.req("POST", "/api/v1/eu/voz", {"texto": "oi", "voz": voz}, token=tok)[0], 200)
            self.assertEqual(self.req("POST", "/api/v1/eu/voz", {"texto": "ei", "voz": "qualquer"}, token=tok)[0], 200)
            self.assertEqual(chamadas, [fixa, fixa])
            self.assertEqual(fala.id_da_voz("nada aqui"), "")
        finally:
            self.serv.fala = antes

    def test_16_email_recuperacao_e_2_etapas(self):
        import re as _re
        import correio
        enviados = []

        def falso(msg):
            corpo = msg.get_body(("plain",)).get_content()
            enviados.append((msg["To"], msg["Subject"], _re.search(r"(?<!\d)(\d{6})(?!\d)", corpo).group(1)))
        antes = self.serv.correio
        self.serv.correio = correio.Correio("radeon@gmail.com", "abcd efgh ijkl mnop", envio_fn=falso)
        try:
            # criar conta com e-mail manda o codigo de confirmacao
            st, d = self.req("POST", "/api/v1/contas", {"usuario": "mail_3d", "senha": "segredo1",
                                                         "email": "Mail3D@Exemplo.com"})
            self.assertEqual((st, d.get("verificar_email")), (201, True))
            tok = d["token"]
            self.assertEqual(enviados[-1][0], "mail3d@exemplo.com")
            eu = self.req("GET", "/api/v1/eu", token=tok)[1]
            self.assertEqual((eu["email"], eu["email_verificado"], eu["dois_fatores"]),
                             ("mail3d@exemplo.com", False, False))
            # codigo errado / certo
            self.assertEqual(self.req("POST", "/api/v1/eu/email/verificar", {"codigo": "000000"}, token=tok)[0], 400)
            self.assertEqual(self.req("POST", "/api/v1/eu/email/verificar", {"codigo": enviados[-1][2]},
                                      token=tok)[0], 200)
            self.assertTrue(self.req("GET", "/api/v1/eu", token=tok)[1]["dois_fatores"])
            # outra conta nao pode usar o mesmo e-mail confirmado
            self.assertEqual(self.req("POST", "/api/v1/contas", {"usuario": "copia_3d", "senha": "segredo1",
                                                                  "email": "mail3d@exemplo.com"})[0], 409)
            # login agora pede o codigo do e-mail
            st, d = self.req("POST", "/api/v1/sessoes", {"usuario": "mail_3d", "senha": "segredo1"})
            self.assertEqual((st, d["dois_fatores"], "token" in d), (200, True, False))
            self.assertEqual(d["email"], "ma****@exemplo.com")
            self.assertEqual(self.req("POST", "/api/v1/sessoes/codigo",
                                      {"desafio": d["desafio"], "codigo": "111111"})[0], 400)
            st, d2 = self.req("POST", "/api/v1/sessoes/codigo", {"desafio": d["desafio"], "codigo": enviados[-1][2]})
            self.assertEqual((st, d2["perfil"]["usuario"]), (200, "mail_3d"))
            self.assertEqual(self.req("POST", "/api/v1/sessoes/codigo",                 # codigo so vale uma vez
                                      {"desafio": d["desafio"], "codigo": enviados[-1][2]})[0], 400)
            # pedir codigo de novo logo em seguida: espera
            self.serv.envios.clear()
            # esqueci a senha (pelo e-mail) -> codigo -> senha nova; sessoes antigas caem
            st, d = self.req("POST", "/api/v1/senha/esqueci", {"login": "MAIL3D@exemplo.com"})
            self.assertEqual((st, enviados[-1][1]), (200, "Recuperar sua senha do Vertex"))
            self.assertEqual(self.req("POST", "/api/v1/senha/redefinir",
                                      {"login": "mail_3d", "codigo": "123456", "nova": "novasenha"})[0], 400)
            self.assertEqual(self.req("POST", "/api/v1/senha/redefinir",
                                      {"login": "mail_3d", "codigo": enviados[-1][2], "nova": "novasenha"})[0], 200)
            self.assertEqual(self.req("GET", "/api/v1/eu", token=tok)[0], 401)
            # conta sem e-mail: resposta igual (nao entrega quem existe) e nao manda nada
            n = len(enviados)
            self.assertEqual(self.req("POST", "/api/v1/senha/esqueci", {"login": "ninguem_3d"})[0], 200)
            self.assertEqual(len(enviados), n)
            # desligar as 2 etapas pede a senha
            self.serv.envios.clear()
            d = self.req("POST", "/api/v1/sessoes", {"usuario": "mail_3d", "senha": "novasenha"})[1]
            tok = self.req("POST", "/api/v1/sessoes/codigo", {"desafio": d["desafio"],
                                                               "codigo": enviados[-1][2]})[1]["token"]
            self.assertEqual(self.req("PATCH", "/api/v1/eu/seguranca", {"dois_fatores": False, "senha": "x"},
                                      token=tok)[0], 401)
            self.assertEqual(self.req("PATCH", "/api/v1/eu/seguranca", {"dois_fatores": False,
                                                                         "senha": "novasenha"}, token=tok)[0], 200)
            st, d = self.req("POST", "/api/v1/sessoes", {"usuario": "mail_3d", "senha": "novasenha"})
            self.assertIn("token", d)
            tok = d["token"]
            self.serv.falhas.clear()
            # esqueci nao conta qual e o e-mail (nem mascarado)
            self.serv.envios.clear()
            st, d = self.req("POST", "/api/v1/senha/esqueci", {"login": "mail_3d"})
            self.assertEqual(st, 200)
            self.assertNotIn("email", d)
            # trocar um e-mail ja confirmado pede a senha (token roubado nao troca o e-mail da conta)
            self.serv.envios.clear()
            self.assertEqual(self.req("PUT", "/api/v1/eu/email", {"email": "outro3d@exemplo.com"}, token=tok)[0], 401)
            self.assertEqual(self.req("PUT", "/api/v1/eu/email", {"email": "outro3d@exemplo.com", "senha": "x"},
                                      token=tok)[0], 401)
            self.assertEqual(self.req("PUT", "/api/v1/eu/email", {"email": "outro3d@exemplo.com", "senha": "novasenha"},
                                      token=tok)[0], 200)
            codigo_outro = enviados[-1][2]
            self.assertEqual(enviados[-1][0], "outro3d@exemplo.com")
            # o codigo vale so pro e-mail que recebeu: trocou de novo, o codigo velho nao confirma o novo
            self.serv.envios.clear()
            self.assertEqual(self.req("PUT", "/api/v1/eu/email", {"email": "terceiro3d@exemplo.com"}, token=tok)[0], 200)
            st, d = self.req("POST", "/api/v1/eu/email/verificar", {"codigo": codigo_outro}, token=tok)
            self.assertEqual(st, 400, d)
            self.assertEqual(self.req("POST", "/api/v1/eu/email/verificar", {"codigo": enviados[-1][2]}, token=tok)[0], 200)
        finally:
            self.serv.correio = antes

    def test_26_ban_pra_sempre_pc_e_verificacao_discord(self):
        st, d = self.req("POST", "/api/v1/sessoes", {"usuario": rs.ADMIN_USUARIO, "senha": "segredo1"})
        admin = d["token"] if st == 200 else self.conta(rs.ADMIN_USUARIO)
        pc = {"X-Vertex-Dispositivo": "ab" * 32}
        st, d = self.req("POST", "/api/v1/contas", {"usuario": "trapaca_3d", "senha": "segredo1"}, headers=pc)
        tok = d["token"]
        self.assertEqual(self.req("PUT", "/api/v1/eu/stats", {"meses": {MES: {"foco_seg": 900, "entregas": 2}}},
                                  token=tok, headers=pc)[0], 200)
        self.assertEqual(self.req("PUT", "/api/v1/eu/discord", {"id": "123456789", "nome": "Trapaceiro"},
                                  token=tok, headers=pc)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/usuarios/trapaca_3d")[1]["discord_nome"], "Trapaceiro")
        nomes = lambda: [i["usuario"] for i in self.req("GET", "/api/v1/ranking?por=foco&limite=200")[1]["itens"]]
        self.assertIn("trapaca_3d", nomes())
        # ban pra sempre: some do ranking, da galera e do perfil; o PC fica banido
        st, r = self.req("POST", "/api/v1/admin/banir", {"usuario": "trapaca_3d", "horas": 0}, token=admin)
        self.assertEqual((st, r["pcs"]), (200, 1))
        self.assertNotIn("trapaca_3d", nomes())
        self.assertNotIn("trapaca_3d", [i["usuario"] for i in self.req("GET", "/api/v1/galera?limite=200")[1]["itens"]])
        self.assertEqual(self.req("GET", "/api/v1/usuarios/trapaca_3d")[0], 404)
        self.assertIn("trapaca_3d", [i["usuario"] for i in self.req("GET", "/api/v1/admin/banidos", token=admin)[1]["itens"]])
        # o PC do dono nunca e banido (alguem que logou no computador do dono)
        dono_pc = {"X-Vertex-Dispositivo": "cd" * 32}
        self.assertEqual(self.req("GET", "/api/v1/eu", token=admin, headers=dono_pc)[0], 200)
        t2 = self.req("POST", "/api/v1/contas", {"usuario": "visita_3d", "senha": "segredo1"}, headers=dono_pc)[1]["token"]
        self.assertEqual(self.req("GET", "/api/v1/eu", token=t2, headers=dono_pc)[0], 200)
        self.assertEqual(self.req("POST", "/api/v1/admin/banir", {"usuario": "visita_3d", "horas": 0}, token=admin)[1]["pcs"], 0)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=admin, headers=dono_pc)[0], 200)
        # outra conta no mesmo PC: nao entra nem cria
        st, d = self.req("POST", "/api/v1/contas", {"usuario": "outra_3d", "senha": "segredo1"}, headers=pc)
        self.assertEqual(st, 403, d)
        self.conta("limpa_3d")
        self.serv.falhas.clear()
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "limpa_3d", "senha": "segredo1"}, headers=pc)[0], 403)
        # o Discord da conta banida nao gera codigo
        self.assertIn("banida", self.serv.gerar_codigo_discord("123456789", "Trapaceiro"))
        # desbanir: volta tudo
        self.assertEqual(self.req("POST", "/api/v1/admin/desbanir", {"usuario": "trapaca_3d"}, token=admin)[0], 200)
        self.assertIn("trapaca_3d", nomes())
        self.serv.falhas.clear()
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "limpa_3d", "senha": "segredo1"}, headers=pc)[0], 200)

        # verificacao pelo Discord: o bot posta o botao; ligado, quem nao verificou so ve o pedido de verificacao
        postados = []

        class Rest:
            def pedir(self, metodo, caminho, payload=None, *a, **k):
                postados.append((metodo, caminho, payload))
                return {"id": "5555555"}
        self.serv.bot_discord = type("Bot", (), {"cfg": type("C", (), {"token": "x"})(), "rest": Rest()})()
        try:
            self.assertEqual(self.req("POST", "/api/v1/admin/verificacao", {"exigir": True}, token=admin)[0], 400)
            st, r = self.req("POST", "/api/v1/admin/verificacao", {"canal": "12345678", "convite": "https://discord.gg/vertex",
                                                                    "exigir": True}, token=admin)
            self.assertEqual((st, r["msg"]), (200, "5555555"), r)
            self.assertEqual(postados[-1][2]["components"][0]["components"][0]["custom_id"], "verif:gerar")
            novo = self.conta("novato_3d")
            st, d = self.req("GET", "/api/v1/eu/amigos", token=novo)
            self.assertEqual((st, d.get("verificar_discord"), d.get("convite")), (403, True, "https://discord.gg/vertex"))
            eu = self.req("GET", "/api/v1/eu", token=novo)[1]
            self.assertTrue(eu["discord"]["precisa"])
            self.assertEqual(self.req("GET", "/api/v1/eu/amigos", token=admin)[0], 200)        # o dono nunca precisa
            texto = self.serv.gerar_codigo_discord("987654321", "Novato (@novato)")
            cod = texto.split("`")[1]
            self.assertEqual(self.req("POST", "/api/v1/eu/discord/verificar", {"codigo": "VTX-AAAA-AAAA"}, token=novo)[0], 400)
            st, d = self.req("POST", "/api/v1/eu/discord/verificar", {"codigo": cod.lower()}, token=novo)
            self.assertEqual((st, d["discord"]), (200, "Novato (@novato)"), d)
            self.assertEqual(self.req("GET", "/api/v1/eu/amigos", token=novo)[0], 200)
            self.assertEqual(self.req("POST", "/api/v1/eu/discord/verificar", {"codigo": cod}, token=novo)[0], 400)   # uma vez so
            self.assertIn("já está ligado", self.serv.gerar_codigo_discord("987654321", "Novato"))
            q = self.req("POST", "/api/v1/admin/quem", {"usuario": "novato_3d"}, token=admin)[1]
            self.assertEqual(q["discord"]["discord_id"], "987654321")
        finally:
            self.req("POST", "/api/v1/admin/verificacao", {"exigir": False}, token=admin)
            del self.serv.bot_discord

    def test_27_registro_de_acessos_e_aviso_no_privado(self):
        st, d = self.req("POST", "/api/v1/sessoes", {"usuario": rs.ADMIN_USUARIO, "senha": "segredo1"})
        admin = d["token"] if st == 200 else self.conta(rs.ADMIN_USUARIO)
        app = {"User-Agent": "RADEON-App/2.0", "X-Vertex-Dispositivo": "ef" * 32}
        nav = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36"}
        self.assertEqual(self.req("POST", "/api/v1/contas", {"usuario": "logado_3d", "senha": "segredo1"}, headers=app)[0], 201)
        self.serv.falhas.clear()
        self.assertEqual(self.req("POST", "/api/v1/sessoes", {"usuario": "logado_3d", "senha": "errada9"}, headers=nav)[0], 401)
        self.serv.falhas.clear()
        tok = self.req("POST", "/api/v1/sessoes", {"usuario": "logado_3d", "senha": "segredo1"}, headers=app)[1]["token"]
        self.assertEqual(self.req("GET", "/api/v1/eu", token=tok, headers=app)[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/admin/acessos?usuario=logado_3d", token=tok)[0], 403)   # so o dono
        st, r = self.req("GET", "/api/v1/admin/acessos?usuario=logado_3d", token=admin)
        self.assertEqual(st, 200, r)
        tipos = [i["tipo"] for i in r["itens"]]
        for t in ("conta_criada", "login_falhou", "login"):
            self.assertIn(t, tipos)
        falhou = next(i for i in r["itens"] if i["tipo"] == "login_falhou")
        self.assertEqual((falhou["ip"], falhou["origem"]), ("127.0.0.1", "Navegador (Chrome · Windows)"))
        entrou = next(i for i in r["itens"] if i["tipo"] == "login")
        self.assertEqual((entrou["origem"], entrou["pc"]), ("App Vertex", "ef" * 6))
        self.assertEqual(r["resumo"]["ips"], ["127.0.0.1"])
        self.assertTrue(r["resumo"]["mesmo_ip"])                 # outras contas no mesmo IP aparecem
        # aviso no privado do dono pelo bot
        enviados = []

        class Rest:
            def pedir(self, metodo, caminho, payload=None, *a, **k):
                enviados.append((metodo, caminho, payload))
                return {"id": "4242424242"}
        self.serv.bot_discord = type("Bot", (), {"cfg": type("C", (), {"token": "x"})(), "rest": Rest()})()
        try:
            self.assertEqual(self.req("POST", "/api/v1/admin/alertas", {"ligado": True, "discord_id": "abc"}, token=admin)[0], 400)
            st, r = self.req("POST", "/api/v1/admin/alertas", {"ligado": True, "discord_id": "123456789012", "teste": True},
                             token=admin)
            self.assertEqual((st, r["teste_enviado"]), (200, "privado"), r)
            self.assertEqual(enviados[0][2], {"recipient_id": "123456789012"})
            self.assertIn("Teste", enviados[1][2]["content"])
            self.serv.falhas.clear()
            self.req("POST", "/api/v1/sessoes", {"usuario": rs.ADMIN_USUARIO, "senha": "errada9"}, headers=nav)
            self.assertIn("Senha errada", enviados[-1][2]["content"])
            self.assertIn("127.0.0.1", enviados[-1][2]["content"])
            n = len(enviados)
            self.serv.falhas.clear()
            self.req("POST", "/api/v1/sessoes", {"usuario": "logado_3d", "senha": "segredo1"}, headers=app)
            self.assertEqual(len(enviados), n)                   # login comum so avisa com "todos" ligado
            # privado fechado: cai no canal reserva
            Rest.pedir = lambda self, metodo, caminho, payload=None, *a, **k: (_ for _ in ()).throw(RuntimeError("50007")) \
                if caminho.startswith("/users/") else (enviados.append((metodo, caminho, payload)) or {"id": "1"})
            self.serv._ac_dm = {}
            st, r = self.req("POST", "/api/v1/admin/alertas", {"canal": "99999999", "teste": True}, token=admin)
            self.assertEqual((st, r["teste_enviado"]), (200, "canal"), r)
            self.assertEqual(enviados[-1][1], "/channels/99999999/messages")
        finally:
            self.req("POST", "/api/v1/admin/alertas", {"ligado": False}, token=admin)
            del self.serv.bot_discord

    def test_25_sessoes_ranking_e_reserva(self):
        # no maximo 20 sessoes por conta (as mais velhas caem)
        self.conta("muitas_3d")
        toks = [self.req("POST", "/api/v1/sessoes", {"usuario": "muitas_3d", "senha": "segredo1"})[1]["token"]
                for _ in range(22)]
        self.serv.falhas.clear()
        self.assertEqual(self.req("GET", "/api/v1/eu", token=toks[-1])[0], 200)
        self.assertEqual(self.req("GET", "/api/v1/eu", token=toks[0])[0], 401)
        # ranking guardado por 30 s, mas quem salva stats ve a posicao nova na hora
        tok = self.conta("rank_cache_3d")
        mes = rs.mes_atual() if hasattr(rs, "mes_atual") else __import__("datetime").date.today().strftime("%Y-%m")
        self.req("GET", "/api/v1/ranking?por=foco")
        st, d = self.req("PUT", "/api/v1/eu/stats", {"meses": {mes: {"foco_seg": 60, "entregas": 1}}}, token=tok)
        self.assertEqual(st, 200, d)
        itens = self.req("GET", "/api/v1/ranking?por=foco")[1]["itens"]
        self.assertIn("rank_cache_3d", [i["usuario"] for i in itens])
        # GIF que diz 1x1 no cabecalho mas tem um quadro de 5000x5000: recusado
        bomba = (b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff,\x00\x00\x00\x00"
                 + (5000).to_bytes(2, "little") * 2 + b"\x00\x02\x02\x04\n\x00;")
        self.assertEqual(self.req("PUT", "/api/v1/eu/foto", raw=bomba, token=tok, ctype="image/gif")[0], 400)
        # reserva: copia que encolheu de repente (banco vazio por engano) nao sobrescreve a boa
        import reserva
        g = reserva.Guardiao.__new__(reserva.Guardiao)
        g._maior = 100
        g._contas = lambda: 3
        enviou = []
        g.reserva = type("R", (), {"enviar": lambda _s, *a, **k: enviou.append(1)})()
        g.log = lambda m: None
        self.assertFalse(g.copiar())
        self.assertEqual(enviou, [])

    def test_13_atualizacao_pelo_servidor(self):
        import io, zipfile
        st, v = self.req("GET", "/api/v1/app/versao")
        self.assertEqual(st, 200)
        self.assertIn("sha", v)
        st, sem_conta = self.req("GET", "/api/v1/app/pacote")            # todo mundo atualiza, com ou sem conta
        self.assertEqual((st, sem_conta[:2]), (200, b"PK"))
        tok = self.conta("pacote_3d")
        st, dados = self.req("GET", "/api/v1/app/pacote", token=tok)
        self.assertEqual(st, 200)
        nomes = zipfile.ZipFile(io.BytesIO(dados)).namelist()
        raiz = nomes[0].split("/", 1)[0] + "/"
        rel = {n[len(raiz):] for n in nomes}
        for obrig in ("app.py", "RADEON.pyw", "atualizador.py", "comissoes_addon.py", "electron/package.json",
                      "electron/src/main/main.js"):
            self.assertIn(obrig, rel)
        # o pacote e publico: so leva o app (nada do servidor, cloudflare, n8n, docs)
        self.assertFalse(any(r.startswith(("servidor/", "cloudflare/", "n8n/", "docs/", "site/")) for r in rel))
        for proibido in ("voz.json", "conta.json", "config.json", "dados.json", "memoria.json"):
            self.assertNotIn(proibido, rel)
        self.assertFalse(any(r.startswith(("servidor/dados/", ".git/")) or "__pycache__" in r
                             or r.endswith((".db", ".pyc", ".exe")) for r in rel))

    def test_14_link_do_instalador(self):
        import http.client
        host, porta = self.base.split("//")[1].split(":")
        c = http.client.HTTPConnection(host, int(porta), timeout=5)
        c.request("GET", "/baixar")
        r = c.getresponse()
        self.assertEqual(r.status, 302)
        if not os.environ.get("RADEON_DOWNLOAD_URL"):
            self.assertEqual(r.getheader("Location"),
                             "https://github.com/devRyuu7/radeon/releases/latest/download/RADEON-Instalador.exe")
        c.close()

    def test_10_lote_numa_requisicao_so(self):
        tok = self.conta("lote_3d")
        antes = self.turso.pedidos
        import datetime as dt
        dias = {(dt.date.today() - dt.timedelta(days=i)).isoformat(): 3600 for i in range(10)}
        st, d = self.req("PUT", "/api/v1/eu/stats", {"meses": {MES: {"foco_seg": 36000}}, "dias": dias}, token=tok)
        self.assertEqual(st, 200, d)
        self.assertLess(self.turso.pedidos - antes, 30)       # 11 escritas viajaram juntas
        self.assertEqual(len(self.req("GET", "/api/v1/usuarios/lote_3d")[1]["dias"]), 10)


class ReservaSupabase(unittest.TestCase):
    """Copia e restauracao (Supabase Storage simulado na memoria)."""

    def test_copia_e_restaura_banco_vazio(self):
        import reserva

        class Falsa:
            def __init__(self):
                self.arquivos = {}

            def enviar(self, nome, dados):
                self.arquivos[nome] = dados

            def baixar(self, nome):
                return self.arquivos.get(nome)
        tmp = tempfile.mkdtemp()
        try:
            a = rs.Servico(os.path.join(tmp, "a.db"))
            tok = a.registrar({"usuario": "reserva_3d", "senha": "segredo1"})["token"]
            u, _ = a.autenticar(tok)
            a.salvar_foto(u, PNG_1PX)
            a.salvar_stats(u, {"meses": {MES: {"foco_seg": 3600, "entregas": 2}}})
            nuvem = Falsa()
            g = reserva.Guardiao(a, nuvem, log=lambda m: None)
            self.assertTrue(g.copiar())
            self.assertFalse(g.copiar())                       # nada mudou: nao manda de novo
            self.assertEqual(len(nuvem.arquivos), 2)           # ultimo + do dia
            b = rs.Servico(os.path.join(tmp, "b.db"))
            self.assertTrue(reserva.Guardiao(b, nuvem, log=lambda m: None).restaurar_se_vazio())
            self.assertEqual(b.autenticar(tok)[0]["usuario"], "reserva_3d")    # continua logado
            self.assertEqual(b.avatar("reserva_3d")[0], PNG_1PX)
            self.assertEqual(b.ranking(MES)["itens"][0]["foco_seg"], 3600)
            self.assertFalse(reserva.Guardiao(b, nuvem, log=lambda m: None).restaurar_se_vazio())  # ja tem dados
            for s in (a, b):
                s.db.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class EscudoDDoS(unittest.TestCase):
    """Limite por IP, castigo pra quem insiste e teto de requisicoes simultaneas."""

    def test_rajada_depois_429_e_volta_com_o_tempo(self):
        from nucleo.escudo import Escudo
        e = Escudo(por_minuto=60, rajada=5, estouros_pro_castigo=1000)
        for _ in range(5):
            self.assertIsNone(e.entrar("1.1.1.1", agora=100.0))
        r = e.entrar("1.1.1.1", agora=100.0)
        self.assertEqual(r[0], 429)
        self.assertIsNone(e.entrar("2.2.2.2", agora=100.0))       # outro IP nao paga pelo primeiro
        self.assertIsNone(e.entrar("1.1.1.1", agora=101.5))       # 1 ficha por segundo voltou

    def test_quem_insiste_fica_de_castigo(self):
        from nucleo.escudo import Escudo
        e = Escudo(por_minuto=60, rajada=2, estouros_pro_castigo=3, castigo_seg=600)
        for _ in range(2):
            e.entrar("9.9.9.9", agora=0.0)
        for _ in range(3):
            self.assertEqual(e.entrar("9.9.9.9", agora=0.0)[0], 429)
        self.assertEqual(e.entrar("9.9.9.9", agora=120.0)[0], 429)   # mesmo com o balde cheio de novo
        self.assertIsNone(e.entrar("9.9.9.9", agora=700.0))          # castigo acabou

    def test_teto_de_simultaneas(self):
        from nucleo.escudo import Escudo
        e = Escudo(simultaneas=2)
        self.assertTrue(e.ocupar()); self.assertTrue(e.ocupar())
        self.assertFalse(e.ocupar())
        e.soltar()
        self.assertTrue(e.ocupar())

    def test_servidor_responde_429_com_retry_after(self):
        import http.client
        from api.despachante import Handler
        from nucleo.escudo import Escudo
        os.environ["CONFIAR_PROXY"] = "1"
        antigo = Handler.escudo
        Handler.escudo = Escudo(por_minuto=60, rajada=3, estouros_pro_castigo=1000)
        tmp = tempfile.mkdtemp()
        srv = rs.criar_servidor("127.0.0.1", 0, rs.Servico(os.path.join(tmp, "r.db")), silencioso=True)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            codigos = []
            for _ in range(5):
                c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=10)
                c.request("GET", "/api/v1/status", headers={"X-Forwarded-For": "203.0.113.7"})
                r = c.getresponse(); r.read()
                codigos.append((r.status, r.getheader("Retry-After")))
                c.close()
            self.assertEqual([x[0] for x in codigos[:3]], [200, 200, 200])
            self.assertEqual(codigos[3][0], 429)
            self.assertTrue(codigos[3][1])
        finally:
            srv.shutdown(); srv.server_close()
            Handler.escudo = antigo
            del os.environ["CONFIAR_PROXY"]


if __name__ == "__main__":
    unittest.main(verbosity=2)
