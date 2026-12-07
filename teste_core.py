"""Testes do Comissoes 3D (simulam titulo da janela e ocio). Rode:  python teste_core.py"""

import datetime as dt
import json
import os
import shutil
import tempfile
import time
import unittest

import core

BLENDER_EXE = r"C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe"
CHROME_EXE = r"C:\Program Files\Google\Chrome\Application\chrome.exe"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="c3d_")
        self.store = core.Store(os.path.join(self.tmp, "dados.json"))
        self.cfg = dict(core.DEFAULT_CFG, ocio_seg=120, dias_trabalho=list(range(7)))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)


class TestTracker(Base):
    def run_ticks(self, tr, seconds, title, exe, idle_fn, t0=0.0, d=None):
        for i in range(seconds + 1):
            tr.tick(t0 + i, title, exe, idle_fn(i), d)
        return t0 + seconds

    def test_conta_so_com_blender_em_foco(self):
        a = self.store.add(cliente="Ana", descricao="Dragão", apelido="dragao")
        tr = core.Tracker(self.store, self.cfg)
        t = self.run_ticks(tr, 60, "Blender 4.5 [C:\\x\\cena.blend]", BLENDER_EXE, lambda i: 0.5)
        self.assertEqual(tr.estado, "ativo")
        self.assertAlmostEqual(self.store.get(a["id"])["segundos"], 60, delta=0.01)
        # foco no navegador: nao conta
        self.run_ticks(tr, 30, "YouTube - Google Chrome", CHROME_EXE, lambda i: 0.5, t0=t)
        self.assertEqual(tr.estado, "fora")
        self.assertAlmostEqual(self.store.get(a["id"])["segundos"], 60, delta=1.01)

    def test_aba_blender_no_navegador_nao_conta(self):
        self.store.add(cliente="Ana", apelido="dragao")
        tr = core.Tracker(self.store, self.cfg)
        self.run_ticks(tr, 20, "Blender tutorial - YouTube - Google Chrome", CHROME_EXE, lambda i: 0)
        self.assertEqual(tr.estado, "fora")
        self.assertEqual(self.store.fila()[0]["segundos"], 0)

    def test_pausa_no_ocio_e_descarta_tempo_parado(self):
        a = self.store.add(cliente="Ana", apelido="dragao")
        tr = core.Tracker(self.store, self.cfg)
        title = "dragao_v3.blend - Blender 4.5"
        # 10 s mexendo, depois 200 s parado (sem input)
        t = self.run_ticks(tr, 10, title, BLENDER_EXE, lambda i: 0.2)
        t = self.run_ticks(tr, 200, title, BLENDER_EXE, lambda i: i + 0.2, t0=t)
        self.assertEqual(tr.estado, "ocioso")
        # so os 10 s + os primeiros ~5 s antes de virar 'ocio curto' contam
        self.assertLessEqual(self.store.get(a["id"])["segundos"], 16)
        self.assertGreaterEqual(self.store.get(a["id"])["segundos"], 10)

    def test_parado_pensando_menos_que_limite_conta(self):
        a = self.store.add(cliente="Ana", apelido="dragao")
        tr = core.Tracker(self.store, self.cfg)
        title = "dragao_v3.blend - Blender 4.5"
        t = self.run_ticks(tr, 10, title, BLENDER_EXE, lambda i: 0.2)
        t = self.run_ticks(tr, 90, title, BLENDER_EXE, lambda i: i + 0.2, t0=t)   # 90 s olhando o modelo
        self.assertEqual(tr.estado, "ativo")
        self.assertGreater(tr.pending_for(a["id"]), 60)          # pendente ate voltar a mexer
        self.run_ticks(tr, 5, title, BLENDER_EXE, lambda i: 0.1, t0=t)   # mexeu de novo
        self.assertEqual(tr.pending, {})
        self.assertAlmostEqual(self.store.get(a["id"])["segundos"], 105, delta=1.5)

    def test_limite_de_ocio_configuravel(self):
        self.cfg["ocio_seg"] = 30
        self.store.add(cliente="Ana", apelido="dragao")
        tr = core.Tracker(self.store, self.cfg)
        self.assertEqual(tr.tick(0, "x.blend - Blender", BLENDER_EXE, 29), "ativo")
        self.assertEqual(tr.tick(1, "x.blend - Blender", BLENDER_EXE, 31), "ocioso")

    def test_liga_tempo_pelo_nome_do_blend(self):
        a = self.store.add(cliente="Ana", descricao="Dragão", apelido="dragao")
        b = self.store.add(cliente="Bruno", descricao="Robô", apelido="robo_bruno")
        tr = core.Tracker(self.store, self.cfg)
        # a atual e 'a', mas o arquivo aberto e do Bruno
        self.run_ticks(tr, 30, "* Robo-Bruno_final.blend (C:\\jobs\\) - Blender 4.5", BLENDER_EXE, lambda i: 0)
        self.assertTrue(tr.pelo_arquivo)
        self.assertAlmostEqual(self.store.get(b["id"])["segundos"], 30, delta=0.01)
        self.assertEqual(self.store.get(a["id"])["segundos"], 0)
        # arquivo sem apelido conhecido -> vai pra atual
        self.run_ticks(tr, 10, "Blender 4.5 [C:\\temp\\teste.blend]", BLENDER_EXE, lambda i: 0, t0=30)
        self.assertFalse(tr.pelo_arquivo)
        self.assertAlmostEqual(self.store.get(a["id"])["segundos"], 10, delta=0.01)

    def test_salto_de_tempo_limitado(self):
        a = self.store.add(cliente="Ana")
        tr = core.Tracker(self.store, self.cfg)
        tr.tick(0, "Blender", BLENDER_EXE, 0)
        tr.tick(3600, "Blender", BLENDER_EXE, 0)    # PC dormiu: no maximo 5 s
        self.assertLessEqual(self.store.get(a["id"])["segundos"], 5)

    def test_horas_por_dia(self):
        a = self.store.add(cliente="Ana")
        tr = core.Tracker(self.store, self.cfg)
        d = dt.date(2026, 12, 7)
        self.run_ticks(tr, 20, "Blender", BLENDER_EXE, lambda i: 0, d=d)
        self.assertAlmostEqual(self.store.dia(d)["total"], 20, delta=0.01)
        self.assertAlmostEqual(self.store.dia(d)["por"][a["id"]], 20, delta=0.01)


class TestFila(Base):
    def test_ordem_atual_concluir_desfazer(self):
        a = self.store.add(cliente="A")
        b = self.store.add(cliente="B")
        c = self.store.add(cliente="C")
        self.assertEqual(self.store.atual()["id"], a["id"])
        self.store.move(c["id"], -1)
        self.assertEqual([x["cliente"] for x in self.store.fila()], ["A", "C", "B"])
        snap = self.store.concluir(a["id"], "teste")
        self.assertEqual(self.store.atual()["id"], c["id"])
        self.assertEqual(self.store.feitas()[0]["id"], a["id"])
        self.store.desfazer(snap)
        self.assertEqual(self.store.atual()["id"], a["id"])
        self.store.save()
        again = core.Store(self.store.path)
        self.assertEqual(len(again.fila()), 3)

    def test_parsers(self):
        ref = dt.date(2026, 12, 7)
        self.assertEqual(core.parse_date("15/12/2026", ref), "2026-12-15")
        self.assertEqual(core.parse_date("15/12", ref), "2026-12-15")
        self.assertEqual(core.parse_date("10/01", ref), "2027-01-10")
        self.assertEqual(core.parse_date("+3", ref), "2026-12-10")
        self.assertEqual(core.parse_money("1.250,50"), 1250.5)
        self.assertEqual(core.parse_money("350"), 350.0)
        self.assertAlmostEqual(core.parse_hours("3h30"), 3.5)
        self.assertAlmostEqual(core.parse_hours("4,5"), 4.5)
        self.assertEqual(core.fmt_money(1250.5), "R$ 1.250,50")


class TestAdicionarRapido(unittest.TestCase):
    ref = dt.date(2026, 12, 7)   # segunda

    def test_exemplo(self):
        c = core.parse_quick("Ana dragão 850 sexta 12h", self.ref)
        self.assertEqual((c["cliente"], c["descricao"], c["valor"], c["prazo"], c["horas_est"], c["apelido"]),
                         ("Ana", "dragão", 850.0, "2026-12-11", 12.0, "dragao"))

    def test_tipo_data_e_valor_br(self):
        c = core.parse_quick("Bruno rig robô R$1.250,00 15/12 3h30", self.ref)
        self.assertEqual(c["tipo"], "rig")
        self.assertEqual(c["descricao"], "rig robô")
        self.assertEqual(c["apelido"], "robo")
        self.assertEqual(c["valor"], 1250.0)
        self.assertEqual(c["prazo"], "2026-12-15")
        self.assertAlmostEqual(c["horas_est"], 3.5)

    def test_relativos(self):
        self.assertEqual(core.parse_quick("Carla garrafa +3", self.ref)["prazo"], "2026-12-10")
        self.assertEqual(core.parse_quick("Carla garrafa amanhã", self.ref)["prazo"], "2026-12-08")
        self.assertEqual(core.parse_quick("Carla garrafa segunda", self.ref)["prazo"], "2026-12-14")
        self.assertEqual(core.parse_quick("Carla garrafa 300 6", self.ref)["horas_est"], 6)


class TestMetas(Base):
    def test_meta_pelos_prazos(self):
        hoje = dt.date(2026, 12, 7)   # segunda
        self.cfg["dias_trabalho"] = [0, 1, 2, 3, 4]
        self.store.add(cliente="A", horas_est=10, prazo="2026-12-11")   # sexta: 5 dias uteis
        self.store.add(cliente="B", horas_est=2, prazo="2026-12-08")    # terca: 2 dias uteis
        m = core.calc_metas(self.store, self.cfg, hoje)
        # B: 2h/2d = 1h/d ; A+B: 12h/5d = 2.4h/d  -> 2.4h
        self.assertAlmostEqual(m["meta"] / 3600, 2.4, places=2)
        self.assertEqual(m["critico"]["cliente"], "A")
        self.assertFalse(m["risco"])

    def test_meta_nao_muda_enquanto_trabalha(self):
        hoje = dt.date(2026, 12, 7)
        a = self.store.add(cliente="A", horas_est=10, prazo="2026-12-11")
        m1 = core.calc_metas(self.store, self.cfg, hoje)["meta"]
        self.store.add_time(a["id"], 3600, hoje)
        m2 = core.calc_metas(self.store, self.cfg, hoje)["meta"]
        self.assertAlmostEqual(m1, m2, places=3)

    def test_atraso_e_risco(self):
        hoje = dt.date(2026, 12, 7)
        self.store.add(cliente="A", horas_est=30, prazo="2026-12-06")
        m = core.calc_metas(self.store, self.cfg, hoje)
        self.assertEqual(len(m["atrasados"]), 1)
        self.assertTrue(m["risco"])

    def test_folga_e_meta_minima(self):
        self.cfg["dias_trabalho"] = [0, 1, 2, 3, 4]
        self.cfg["meta_minima_h"] = 3
        self.assertEqual(core.calc_metas(self.store, self.cfg, dt.date(2026, 12, 6))["meta"], 0)   # domingo
        self.assertEqual(core.calc_metas(self.store, self.cfg, dt.date(2026, 12, 7))["meta"], 3 * 3600)

    def test_sequencia(self):
        dias = self.store.data["dias"]
        for k, tot in (("2026-12-03", 4), ("2026-12-04", 5), ("2026-12-05", 4)):
            dias[k] = {"total": tot * 3600, "meta": 4 * 3600, "por": {}}
        dias["2026-12-07"] = {"total": 1 * 3600, "meta": 4 * 3600, "por": {}}
        self.cfg["dias_trabalho"] = [0, 1, 2, 3, 4, 5]
        # domingo 06 e folga -> nao quebra; hoje (07) ainda nao bateu -> nao soma
        self.assertEqual(core.sequencia(self.store, self.cfg, dt.date(2026, 12, 7)), 3)
        dias["2026-12-07"]["total"] = 5 * 3600
        self.assertEqual(core.sequencia(self.store, self.cfg, dt.date(2026, 12, 7)), 4)
        dias["2026-12-04"]["total"] = 1 * 3600
        self.assertEqual(core.sequencia(self.store, self.cfg, dt.date(2026, 12, 7)), 2)


class TestEventosEntregas(Base):
    def test_le_e_apaga_eventos(self):
        ev_dir = os.path.join(self.tmp, "eventos")
        os.makedirs(ev_dir)
        with open(os.path.join(ev_dir, "1_render.json"), "w", encoding="utf-8") as f:
            json.dump({"tipo": "render", "arquivo": "C:\\a\\dragao.blend"}, f)
        with open(os.path.join(ev_dir, "2.json.tmp"), "w") as f:
            f.write("{meio arquivo")
        evs = core.read_events(ev_dir)
        self.assertEqual([e["tipo"] for e in evs], ["render"])
        self.assertEqual(os.listdir(ev_dir), ["2.json.tmp"])

    def test_pasta_de_entregas(self):
        d = os.path.join(self.tmp, "entregas")
        os.makedirs(d)
        open(os.path.join(d, "antigo.fbx"), "w").close()
        w = core.FolderWatcher()
        self.assertEqual(w.scan(d), [])              # o que ja existia nao conta
        p = os.path.join(d, "dragao_final.zip")
        with open(p, "w") as f:
            f.write("x" * 10)
        self.assertEqual(w.scan(d), [])              # ainda pode estar copiando
        self.assertEqual(w.scan(d), [p])             # tamanho parou -> novo
        self.assertEqual(w.scan(d), [])

    def test_match(self):
        fila = [{"apelido": "dragao"}, {"apelido": "dragao_azul"}, {"apelido": ""}]
        self.assertIs(core.match_commission("Dragão Azul v2.blend - Blender 4.5", fila), fila[1])
        self.assertIs(core.match_commission("C:\\jobs\\dragao-final.blend", fila), fila[0])
        self.assertIsNone(core.match_commission("Blender 4.5", fila))


class TestMoedasERanking(Base):
    def test_moeda_no_adicionar_rapido(self):
        ref = dt.date(2026, 12, 7)
        casos = {"Ana dragão 850 sexta 12h": (850, "BRL", 12), "Bob espada $50 +3 4h": (50, "USD", 4),
                 "Bob espada 20 usd 4h": (20, "USD", 4), "Caio mapa 10.000 robux 8h": (10000, "ROBUX", 8),
                 "Caio mapa 5000robux 8h": (5000, "ROBUX", 8), "Eli render R$ 1.200,00 15/12 4h": (1200, "BRL", 4)}
        for txt, (v, moeda, h) in casos.items():
            q = core.parse_quick(txt, ref)
            self.assertEqual((q["valor"], q["moeda"], q["horas_est"]), (v, moeda, h), txt)
        self.assertEqual(core.fmt_valor(49.9, "USD"), "US$ 49,90")
        self.assertEqual(core.fmt_valor(12500, "ROBUX"), "12.500 Robux")
        self.assertEqual(core.fmt_valor(1200, "BRL"), "R$ 1.200,00")

    def test_stats_mensais_e_resumo_em_reais(self):
        a = self.store.add(cliente="A", valor=100, moeda="USD", apelido="a")
        b = self.store.add(cliente="B", valor=10000, moeda="ROBUX", apelido="b")
        self.store.add(cliente="C", valor=50, apelido="c")
        self.store.add_time(a["id"], 3600, dt.date(2026, 11, 30))
        self.store.add_time(b["id"], 1800, dt.date(2026, 12, 2))
        self.store.concluir(a["id"])
        self.store.get(a["id"])["concluido"] = "2026-11-30T20:00:00"
        self.store.concluir(b["id"])
        self.store.get(b["id"])["concluido"] = "2026-12-02T10:00:00"
        s = core.stats_mensais(self.store)
        self.assertEqual(s["2026-11"], {"foco_seg": 3600, "entregas": 1,
                                        "faturamento": {"BRL": 0.0, "USD": 100.0, "ROBUX": 0.0}})
        self.assertEqual(s["2026-12"]["faturamento"]["ROBUX"], 10000)
        self.assertEqual(s["2026-12"]["foco_seg"], 1800)
        r = core.resumo_historico(self.store, {"BRL": 1, "USD": 5, "ROBUX": 0.02})
        self.assertAlmostEqual(r["valor"], 100 * 5 + 10000 * 0.02)


class TestN8n(unittest.TestCase):
    def test_entrada_texto_e_campos(self):
        ref = dt.date(2026, 12, 7)      # segunda
        c = core.comissao_de_entrada({"texto": "Ana dragao 850 sexta 12h"}, ref)
        self.assertEqual((c["cliente"], c["valor"], c["moeda"], c["prazo"], c["horas_est"]),
                         ("Ana", 850.0, "BRL", "2026-12-11", 12.0))
        c = core.comissao_de_entrada({"texto": "Ana dragao 850", "valor": "49,90", "moeda": "dólar",
                                      "prazo": "2026-12-20T03:00:00.000Z", "horas": "3h30", "tipo": "rigging"}, ref)
        self.assertEqual((c["valor"], c["moeda"], c["prazo"], c["horas_est"], c["tipo"]),
                         (49.9, "USD", "2026-12-20", 3.5, "rig"))
        c = core.comissao_de_entrada({"descricao": "Espada lendária", "valor": 10000, "moeda": "robux"}, ref)
        self.assertEqual((c["apelido"], c["moeda"], c["cliente"]), ("espada", "ROBUX", ""))
        for ruim in ({"valor": 5}, [], {"cliente": "x", "prazo": "ontem demais"}):
            with self.assertRaises(ValueError):
                core.comissao_de_entrada(ruim, ref)

    def test_url_e_json(self):
        self.assertTrue(core.valid_n8n("http://localhost:5678/webhook/radeon"))
        self.assertTrue(core.valid_n8n("https://x.app.n8n.cloud/webhook/abc"))
        self.assertFalse(core.valid_n8n("https://discord.com/api/webhooks/1/a"))
        self.assertFalse(core.valid_n8n("radeon"))
        j = core.comissao_json({"id": "a", "cliente": "Ana", "valor": 100, "moeda": "USD", "segundos": 7200},
                               {"BRL": 1, "USD": 5.0, "ROBUX": 0.02})
        self.assertEqual((j["valor_brl"], j["horas_trabalhadas"], j["reais_por_hora"], j["valor_texto"]),
                         (500.0, 2.0, 250.0, "US$ 100,00"))
        self.assertIsNone(core.comissao_json(None))


class TestAppsEProcrastinacao(unittest.TestCase):
    CFG = {"apps_liberados": "discord", "ocio_seg": 120, "vigiar_procrastinacao": True, "procrastinacao_min": 3}

    def cl(self, titulo, exe):
        return core.classificar(titulo, exe, self.CFG)

    def test_apps_de_trabalho_e_fase(self):
        self.assertEqual(self.cl("dragao.blend - Blender 4.2", r"C:\B\blender.exe")["fase"], "modelagem")
        sp = self.cl("dragao - Adobe Substance 3D Painter", r"C:\P\Adobe Substance 3D Painter.exe")
        self.assertEqual((sp["tipo"], sp["fase"], sp["verbo"]), ("trabalho", "pintura", "pintando"))
        zb = self.cl("ZBrush 2024", r"C:\Z\ZBrush.exe")
        self.assertEqual((zb["nome"], zb["fase"]), ("ZBrush", "escultura"))

    def test_discord_liberado_e_navegador_distracao(self):
        self.assertEqual(self.cl("#geral - Discord", r"C:\D\Discord.exe")["tipo"], "liberado")
        yt = self.cl("gatinhos - YouTube - Brave", r"C:\B\brave.exe")
        self.assertEqual((yt["tipo"], yt["nome"]), ("distracao", "YouTube"))
        self.assertEqual(self.cl("Nova guia - Brave", r"C:\B\brave.exe")["nome"], "Brave")
        self.assertEqual(self.cl("WhatsApp", r"C:\W\WhatsApp.exe")["nome"], "WhatsApp")
        self.assertEqual(self.cl("Explorador de Arquivos", r"C:\Windows\explorer.exe")["tipo"], "sistema")
        cfg = dict(self.CFG, apps_liberados="discord, pinterest")
        self.assertEqual(core.classificar("refs - Pinterest - Brave", "brave.exe", cfg)["tipo"], "liberado")

    def test_tracker_conta_substance_com_fase(self):
        with tempfile.TemporaryDirectory() as d:
            st = core.Store(os.path.join(d, "dados.json"))
            c = st.add(cliente="Ana", descricao="dragao", apelido="dragao")
            tr = core.Tracker(st, dict(self.CFG))
            for i in range(4):
                tr.tick(i, "dragao - Adobe Substance 3D Painter", "Adobe Substance 3D Painter.exe", 0)
            self.assertEqual(tr.estado, "ativo")
            self.assertEqual(st.get(c["id"])["segundos"], 3)
            self.assertEqual(st.dia()["fases"]["pintura"], 3)

    def test_vigia_bronca_so_em_sessao_e_discord_tolerado(self):
        v = core.Vigia(dict(self.CFG))
        bl = {"tipo": "trabalho", "nome": "Blender"}
        yt = {"tipo": "distracao", "nome": "YouTube"}
        dc = {"tipo": "liberado", "nome": "Discord"}
        self.assertIsNone(v.tick(0, yt, 0, True))                 # nem comecou a trabalhar: nada
        v.tick(10, bl, 0, True)
        evs = [v.tick(10 + i, dc, 0, True) for i in range(1, 400)]  # discord nao conta
        self.assertFalse(any(evs))
        evs = []
        t = 500
        for i in range(0, 200):
            evs.append(v.tick(t + i, yt, 0, True))
        self.assertTrue(v.distraido)
        bronca = [e for e in evs if e]
        self.assertEqual(len(bronca), 1)
        self.assertEqual(bronca[0][0], "procrastinando")
        self.assertEqual(bronca[0][1], "YouTube")
        self.assertEqual(v.tick(t + 201, bl, 0, True)[0], "voltou")
        self.assertIsNone(v.tick(t + 202, yt, 500, True))         # ocioso (saiu do PC): nao conta



class TestDiscordPresence(unittest.TestCase):
    def test_protocolo_e_atividade(self):
        import io
        import discord_rpc as d
        pacote = d.empacotar(1, {"cmd": "X"})
        self.assertEqual(d.ler_pacote(io.BytesIO(pacote)), (1, {"cmd": "X"}))
        self.assertIsNone(d.montar_atividade({"estado": "fora"}))
        a = d.montar_atividade({"estado": "trabalhando", "app": "ZBrush", "verbo": "esculpindo o high poly",
                                "foco_hoje_seg": 3900, "inicio": 100, "fila": 2})
        self.assertEqual(a["details"], "Esculpindo o high poly no ZBrush")
        self.assertEqual(a["state"], "1h05 de foco hoje · 2 na fila")
        self.assertEqual(a["assets"]["large_image"], "radeon")

    def test_thread_manda_so_quando_muda_e_limpa_no_fim(self):
        import time as _t
        import discord_rpc as d
        d.MIN_INTERVALO = 0

        class Falsa:
            f = None
            enviados = []

            def conectar(self):
                self.f = True
                return "eu"

            def atividade(self, act):
                self.enviados.append(act)

            def fechar(self):
                self.f = None
        con = Falsa()
        p = d.Presenca("123", conexao=con)
        p.iniciar()
        info = {"estado": "trabalhando", "app": "Blender", "verbo": "modelando", "foco_hoje_seg": 0}
        for _ in range(3):
            p.atualizar(info)
        _t.sleep(1.5)
        p.atualizar({**info, "app": "Substance Painter", "verbo": "pintando"})
        _t.sleep(1.5)
        p.parar()
        p._thread.join(3)
        self.assertEqual([x and x["details"] for x in con.enviados],
                         ["Modelando no Blender", "Pintando no Substance Painter", None])
        self.assertEqual(p.usuario, "eu")

    def test_log_que_quebra_nao_mata_a_thread(self):
        """Bug real: o log mexia no Tk fora da thread principal, dava erro e o status nunca aparecia."""
        import time as _t
        import discord_rpc as d
        d.MIN_INTERVALO = 0

        class Falsa:
            f = None

            def __init__(self):
                self.enviados = []

            def conectar(self):
                self.f = True
                return "eu"

            def atividade(self, act):
                self.enviados.append(act)

            def fechar(self):
                self.f = None

        def log_quebrado(msg):
            raise RuntimeError("main thread is not in main loop")
        con = Falsa()
        p = d.Presenca("123", log=log_quebrado, conexao=con)
        p.iniciar()
        p.atualizar({"estado": "parado", "foco_hoje_seg": 0})
        _t.sleep(1.5)
        p.parar()
        p._thread.join(3)
        self.assertEqual([x and x["details"] for x in con.enviados], ["Planejando as comissões", None])


def _montar_antigo(info, botao_url=""):
    """Copia do montar_atividade antes dos campos de projeto (referencia de compatibilidade)."""
    est = info.get("estado")
    if est == "trabalhando":
        verbo = (info.get("verbo") or "trabalhando").strip()
        details = f"{verbo[:1].upper()}{verbo[1:]} no {info.get('app') or 'Blender'}"
    elif est == "distraido":
        details = "Procrastinando 👀 (volta pro trabalho!)"
    elif est == "parado":
        details = "Planejando as comissões"
    else:
        return None
    partes = []
    foco = int(info.get("foco_hoje_seg") or 0)
    if foco >= 60:
        h, m = divmod(foco // 60, 60)
        partes.append(f"{h}h{m:02d} de foco hoje" if h else f"{m} min de foco hoje")
    fila = info.get("fila")
    if fila:
        partes.append(f"{fila} na fila")
    act = {"details": details[:128], "assets": {"large_image": "radeon", "large_text": "RADEON · foco no 3D"}}
    if partes:
        act["state"] = " · ".join(partes)[:128]
    if est == "trabalhando" and info.get("inicio"):
        act["timestamps"] = {"start": int(info["inicio"])}
    if botao_url.startswith("https://"):
        act["buttons"] = [{"label": "Ranking do RADEON", "url": botao_url}]
    return act


class TestDiscordProjeto(unittest.TestCase):
    BASE = {"estado": "trabalhando", "app": "Blender", "verbo": "esculpindo", "inicio": 1700000000,
            "foco_hoje_seg": 3900, "fila": 2}

    def test_fmt_tris(self):
        from discord_rpc import fmt_tris
        self.assertEqual(fmt_tris(0), "")
        self.assertEqual(fmt_tris(None), "")
        self.assertEqual(fmt_tris(-5), "")
        self.assertEqual(fmt_tris(True), "")
        self.assertEqual(fmt_tris("123"), "")
        self.assertEqual(fmt_tris(1), "1 tris")
        self.assertEqual(fmt_tris(950), "950 tris")
        self.assertEqual(fmt_tris(999), "999 tris")
        self.assertEqual(fmt_tris(1000), "1k tris")
        self.assertEqual(fmt_tris(12_345), "12,3k tris")
        self.assertEqual(fmt_tris(845_000), "845k tris")
        self.assertEqual(fmt_tris(999_950), "1M tris")
        self.assertEqual(fmt_tris(1_234_567), "1,2M tris")
        self.assertEqual(fmt_tris(25_000_000), "25M tris")

    def test_fmt_horas(self):
        from discord_rpc import fmt_horas
        self.assertEqual(fmt_horas(0), "")
        self.assertEqual(fmt_horas(None), "")
        self.assertEqual(fmt_horas(59), "")
        self.assertEqual(fmt_horas(60), "1 min")
        self.assertEqual(fmt_horas(45 * 60), "45 min")
        self.assertEqual(fmt_horas(3900), "1h05")
        self.assertEqual(fmt_horas(45_000), "12h30")

    def test_comissao_com_tudo(self):
        from discord_rpc import montar_atividade
        a = montar_atividade({**self.BASE, "projeto": "dragao_final", "tris": 1_234_567,
                              "projeto_seg": 45_000, "comissao": True}, "https://x.com/r")
        self.assertEqual(a["details"], "Esculpindo dragao_final")
        self.assertEqual(a["state"], "💼 Comissão · 1,2M tris · 12h30 no projeto")
        self.assertEqual(a["assets"], {"large_image": "radeon", "large_text": "Blender · RADEON"})
        self.assertEqual(a["timestamps"], {"start": 1700000000})
        self.assertEqual(a["buttons"], [{"label": "Ranking do RADEON", "url": "https://x.com/r"}])

    def test_pessoal_sem_tris(self):
        from discord_rpc import montar_atividade
        a = montar_atividade({**self.BASE, "projeto": "estudo_maos", "tris": None,
                              "projeto_seg": 2700, "comissao": False})
        self.assertEqual(a["state"], "🎨 Projeto pessoal · 45 min no projeto")
        a = montar_atividade({**self.BASE, "projeto": "estudo_maos", "tris": 0, "projeto_seg": 30, "comissao": False})
        self.assertEqual(a["state"], "🎨 Projeto pessoal")

    def test_sem_projeto_mas_com_tris(self):
        from discord_rpc import montar_atividade
        a = montar_atividade({**self.BASE, "projeto": "", "tris": 845_000})
        self.assertEqual(a["details"], "Esculpindo no Blender")
        self.assertEqual(a["state"], "845k tris")
        self.assertEqual(a["assets"]["large_text"], "RADEON · foco no 3D")

    def test_projeto_sem_extras_cai_no_estado_antigo(self):
        from discord_rpc import montar_atividade
        a = montar_atividade({**self.BASE, "projeto": "cena", "projeto_seg": 10})
        self.assertEqual(a["details"], "Esculpindo cena")
        self.assertEqual(a["state"], "1h05 de foco hoje · 2 na fila")
        self.assertEqual(a["assets"]["large_text"], "Blender · RADEON")

    def test_distraido_e_parado_nao_vazam_projeto(self):
        from discord_rpc import montar_atividade
        extra = {"projeto": "segredo_cliente", "tris": 5000, "projeto_seg": 9000, "comissao": True}
        for est in ("distraido", "parado"):
            info = {**self.BASE, "estado": est}
            a = montar_atividade({**info, **extra})
            self.assertEqual(a, _montar_antigo(info))
            self.assertNotIn("segredo", str(a))

    def test_limites_de_tamanho(self):
        from discord_rpc import montar_atividade
        a = montar_atividade({**self.BASE, "projeto": "x" * 300, "comissao": True, "tris": 10**9,
                              "projeto_seg": 10**9})
        self.assertLessEqual(len(a["details"]), 128)
        self.assertLessEqual(len(a["state"]), 128)
        a = montar_atividade({"estado": "trabalhando", "verbo": "x" * 300})
        self.assertEqual(len(a["details"]), 128)
        self.assertNotIn("state", a)
        a = montar_atividade({"estado": "trabalhando", "verbo": " ", "projeto": "a"})
        self.assertGreaterEqual(len(a["details"]), 2)
        for info in ({"estado": "trabalhando", "fila": 1}, {"estado": "parado", "fila": 3}):
            st = montar_atividade(info).get("state")
            self.assertTrue(st is None or 2 <= len(st) <= 128)

    def test_info_antigo_igual_a_antes(self):
        from discord_rpc import montar_atividade
        casos = [
            {"estado": "fora"},
            {"estado": "trabalhando", "app": "ZBrush", "verbo": "esculpindo o high poly",
             "foco_hoje_seg": 3900, "inicio": 100, "fila": 2},
            {"estado": "trabalhando"},
            {"estado": "trabalhando", "app": "Substance Painter", "verbo": "pintando", "foco_hoje_seg": 59},
            {"estado": "trabalhando", "verbo": "x" * 200, "foco_hoje_seg": 120, "inicio": 0},
            {"estado": "distraido", "foco_hoje_seg": 7200, "fila": 0, "inicio": 5},
            {"estado": "parado", "fila": 4},
        ]
        for info in casos:
            for url in ("", "https://radeon-ranking.onrender.com", "http://inseguro"):
                self.assertEqual(montar_atividade(info, url), _montar_antigo(info, url), info)


if __name__ == "__main__":
    unittest.main(verbosity=2)
