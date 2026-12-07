"""O "cerebro" do RADEON: conhece o dono da conta, comenta o progresso, faz perguntas e conversa.

- Memoria em memoria.json (so neste PC): apelido, respostas das perguntas, coisas que a pessoa contou.
- Fala "as vezes" (frequencia em Ajustes): boas-vindas, entregas, meta, elogio do modelo, pausa,
  quem esta na sua frente no ranking e perguntas (duvidas, o que melhorar...).
- Conversa: offline (gratis, usa os seus dados) ou com IA do Claude, se tiver uma chave em Ajustes.
"""

import datetime as dt
import json
import os
import random
import re
import threading
import time
import tkinter as tk
import unicodedata

import core

MODELO_IA = "claude-opus-5-5"
# Vercel AI Gateway: chaves "vck_..." falam a mesma API de mensagens do Claude, so muda o endereco e o nome do modelo
GATEWAY_URL = "https://ai-gateway.vercel.sh"
MODELO_GATEWAY = "anthropic/claude-opus-5.5"


def eh_gateway(chave):
    return (chave or "").strip().startswith("vck_")
INTERVALO = {"pouco": 50 * 60, "normal": 25 * 60, "bastante": 10 * 60}   # entre falas espontaneas

PERGUNTAS = [
    ("apelido", "Como você prefere que eu te chame?"),
    ("melhorar", "O que você quer melhorar no seu trabalho esse mês?"),
    ("duvida", "Tá com alguma dúvida nessa comissão{sobre}? Me conta que eu anoto pra você."),
    ("gosto", "Qual tipo de modelo você mais curte fazer?"),
    ("dificuldade", "Qual parte do Blender mais te trava hoje em dia?"),
    ("meta_fat", "Quanto você quer faturar esse mês? Me fala um valor que eu acompanho com você."),
    ("objetivo", "Qual é o seu grande objetivo com o 3D? Tipo, onde você quer chegar?"),
    ("musica", "Você curte trabalhar ouvindo o quê?"),
]

DICAS = [
    "Salva versões com número no nome, tipo espada_v3. Se der ruim, você volta rapidinho.",
    "Antes de detalhar, confere a silhueta de longe. Se ela funciona, o resto fica fácil.",
    "Manda uma prévia pro cliente cedo. Ajuste no começo custa bem menos que no final.",
    "Pausa de cinco minutos a cada hora faz você render mais, sério.",
    "Usa a pasta de entregas: solta o arquivo final lá e eu concluo a comissão sozinho.",
    "Topologia limpa agora economiza horas de dor de cabeça no rig depois.",
    "Ctrl+Enter aqui no app entrega a comissão atual. Atalho é vida.",
    "Cobra pelas horas reais: olha o seu R$ por hora no Histórico antes de passar o próximo orçamento.",
]


def _plano(t):
    t = unicodedata.normalize("NFKD", (t or "").lower())
    return "".join(c for c in t if not unicodedata.combining(c))


def _hm(seg):
    seg = int(seg or 0)
    h, m = seg // 3600, seg % 3600 // 60
    if h and m:
        return f"{h} hora{'s' if h > 1 else ''} e {m} minuto{'s' if m > 1 else ''}"
    if h:
        return f"{h} hora{'s' if h > 1 else ''}"
    return f"{m} minuto{'s' if m != 1 else ''}"


def _oque(c):
    d = (c.get("descricao") or "").strip()
    return d if d else ("a comissão do " + c["cliente"] if c.get("cliente") else "esse modelo")


class Memoria:
    def __init__(self, pasta):
        self.path = os.path.join(pasta, "memoria.json")
        try:
            with open(self.path, encoding="utf-8") as f:
                self.d = json.load(f)
        except (OSError, ValueError):
            self.d = {}
        for k, v in (("dono", {}), ("respostas", {}), ("fatos", []), ("conversa", []), ("ultima", {}),
                     ("perguntadas", {}), ("contagem", {})):
            self.d.setdefault(k, v)

    def salvar(self):
        try:
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.d, f, indent=2, ensure_ascii=False)
            os.replace(tmp, self.path)
        except OSError:
            pass

    def fato(self, texto):
        texto = texto.strip()[:200]
        if texto and texto not in [f["t"] for f in self.d["fatos"]]:
            self.d["fatos"].append({"t": texto, "quando": dt.date.today().isoformat()})
            del self.d["fatos"][:-40]
            self.salvar()


class Companheiro:
    def __init__(self, app, voz, ui):
        self.app, self.voz, self.ui = app, voz, ui
        self.mem = Memoria(app.data_dir)
        self.rnd = random.Random()
        self.sessao_ativa = 0.0           # segundos seguidos no Blender
        self.fora_desde = None
        self._ultimo_tick = time.monotonic()
        self._pergunta_aberta = None      # (tipo, texto) esperando resposta
        self.janela = None
        self._ia_ocupada = False
        self._metade_dia = None
        self.ultimo_erro_ia = ""
        self._prox = time.monotonic() + 60

    # ------------------------------------------------------------ dono
    def definir_dono(self, perfil):
        perfil = perfil or {}
        d = self.mem.d["dono"]
        novo = perfil.get("usuario") or self.app.conta.usuario
        if novo and d.get("usuario") and novo != d["usuario"]:
            # outra conta neste PC: começa a conhecer a pessoa do zero
            for k in ("respostas", "perguntadas", "contagem", "ultima"):
                self.mem.d[k] = {}
            self.mem.d["fatos"], self.mem.d["conversa"] = [], []
            d.clear()
        d["usuario"] = novo or d.get("usuario") or ""
        d["nome"] = perfil.get("nome") or d.get("nome") or d["usuario"]
        self.voz.definir_dono(d["usuario"], d["nome"])
        self.mem.salvar()
        if hasattr(self.app, "paint_voz"):
            self.app.paint_voz()

    @property
    def genero(self):
        return self.voz.genero_dono

    def g(self, masc, fem):
        return fem if self.genero == "F" else masc

    @property
    def nome(self):
        d = self.mem.d["dono"]
        ap = self.mem.d["respostas"].get("apelido")
        if ap:
            return ap
        n = (d.get("nome") or d.get("usuario") or "").replace("_", " ").split()
        return n[0].capitalize() if n and any(ch.isalpha() for ch in n[0]) else ""

    def _pode(self, chave, intervalo):
        ult = self.mem.d["ultima"].get(chave, 0)
        return time.time() - ult >= intervalo

    def _marcou(self, chave):
        self.mem.d["ultima"][chave] = time.time()

    def _intervalo(self):
        return INTERVALO.get(self.voz.cfg.get("frequencia", "normal"), INTERVALO["normal"])

    # ------------------------------------------------------------ falar
    def dizer(self, texto, pergunta=None, popup=True, guardar=True):
        if not texto:
            return
        if guardar:
            self._conversa("radeon", texto)
        if pergunta:
            self._pergunta_aberta = pergunta
        self.voz.falar(texto)
        if self.janela is not None:
            self.janela.adicionar("radeon", texto)
        elif popup and hasattr(self.app, "popups") and self.voz.cfg.get("ligada", True):
            bts = [("Responder", self.abrir_conversa, True)] if pergunta else [("Conversar", self.abrir_conversa, False)]
            self.app.popups.mostrar(texto, "", "voz", bts, 14 if pergunta else 9, tag="voz",
                                    ao_clicar=self.abrir_conversa)
        self._marcou("fala")
        self.mem.salvar()

    def _conversa(self, quem, texto):
        c = self.mem.d["conversa"]
        c.append({"q": quem, "t": texto, "h": dt.datetime.now().isoformat(timespec="seconds")})
        del c[:-40]

    # ------------------------------------------------------------ dados do app
    def _hoje(self):
        app = self.app
        rec = app.store.dia() or {}
        feito = rec.get("total", 0) + sum(app.tracker.pending.values())
        meta = (app.metas or {}).get("meta", 0) if app.metas else 0
        return feito, meta

    def _mes(self):
        return core.stats_mensais(self.app.store).get(dt.date.today().strftime("%Y-%m"), {})

    def _prazo_mais_perto(self):
        hoje = dt.date.today()
        melhor = None
        for c in self.app.store.fila():
            try:
                p = dt.date.fromisoformat(c.get("prazo") or "")
            except ValueError:
                continue
            if melhor is None or p < melhor[1]:
                melhor = (c, p)
        if not melhor:
            return None
        return melhor[0], (melhor[1] - hoje).days

    # ------------------------------------------------------------ momentos
    def boas_vindas(self):
        agora = dt.datetime.now()
        h = agora.hour
        nome = self.nome
        cumpr = ("Bom dia" if 5 <= h < 12 else "Boa tarde" if 12 <= h < 18 else "Boa noite" if h < 24 and h >= 18
                 else "Madrugada, hein")
        ult = self.mem.d["ultima"].get("abriu")
        partes = []
        if not self.mem.d["contagem"].get("aberturas"):
            partes.append(f"E aí{', ' + nome if nome else ''}! Eu sou o RADEON. Vou ficar de olho no seu foco, "
                          f"nas suas comissões e no ranking com você. {self.g('Bem-vindo', 'Bem-vinda')}!")
        else:
            dias = (time.time() - ult) / 86400 if ult else 0
            if dias >= 3:
                partes.append(f"{cumpr}{', ' + nome if nome else ''}! Quanto tempo, hein? "
                              f"Que bom te ver de volta.")
            else:
                partes.append(f"{cumpr}{', ' + nome if nome else ''}! {self.g('Bem-vindo', 'Bem-vinda')} de volta.")
            streak = getattr(self.app, "streak", 0) or 0
            if streak >= 2:
                partes.append(f"Você tá numa sequência de {streak} dias batendo a meta. Bora manter!")
            pz = self._prazo_mais_perto()
            atual = self.app.store.atual()
            if pz and pz[1] < 0:
                partes.append(f"Atenção: {_oque(pz[0])} tá atrasada. Que tal começar por ela?")
            elif pz and pz[1] <= 1:
                partes.append(f"{_oque(pz[0]).capitalize()} vence {'hoje' if pz[1] == 0 else 'amanhã'}.")
            elif atual:
                partes.append(f"Hoje o foco é {_oque(atual)}.")
            else:
                partes.append("A fila tá vazia. Hora de caçar cliente novo, ou de estudar alguma coisa nova.")
            mel = self.mem.d["respostas"].get("melhorar")
            if mel and self.rnd.random() < 0.35:
                partes.append(f"E lembra: você queria melhorar {mel.rstrip('.').lower()}.")
        self.mem.d["contagem"]["aberturas"] = self.mem.d["contagem"].get("aberturas", 0) + 1
        self._marcou("abriu")
        self.dizer(" ".join(partes))

    def ao_entregar(self, c, nxt):
        seg = float(c.get("segundos") or 0)
        frases = [f"Boa{', ' + self.nome if self.nome else ''}! {_oque(c).capitalize()} entregue.",
                  f"Mandou bem! {_oque(c).capitalize()} tá entregue.",
                  f"Entregue! Mais uma pra conta{', ' + self.nome if self.nome else ''}."]
        t = self.rnd.choice(frases)
        if seg > 600:
            t += f" Foram {_hm(seg)} de trabalho."
        est = float(c.get("horas_est") or 0) * 3600
        if est and seg and seg <= est:
            t += " E dentro da estimativa, hein. Organizado demais."
        elif est and seg > est * 1.3:
            t += " Passou um pouco da estimativa, então no próximo orçamento vale cobrar mais horas."
        t += f" Agora é {_oque(nxt)}." if nxt else " A fila zerou, pode respirar."
        self.dizer(t, popup=False)

    def ao_meta(self):
        self.dizer(self.rnd.choice([
            f"Meta do dia batida{', ' + self.nome if self.nome else ''}! O que vier agora é lucro.",
            f"É isso! Meta de hoje concluída. {self.g('Orgulhoso', 'Orgulhosa')} de você? Eu tô.",
            "Meta batida! Se quiser parar por hoje, tá mais que merecido."]))

    def ao_subir(self, subiu):
        nomes = {"foco": "foco", "entregas": "entregas", "faturamento": "faturamento"}
        partes = [f"{v['agora']}º em {nomes.get(k, k)}" for k, v in (subiu or {}).items()]
        if partes:
            self.dizer(f"Você subiu no ranking! Agora tá {', '.join(partes)}. Continua assim.", popup=False)

    # ---- procrastinacao e fases do trabalho
    def ao_procrastinar(self, onde, seg, vez):
        """Bronca quando abre outra coisa no meio do trabalho (Discord e liberado)."""
        nome = self.nome
        c = self.app.store.atual()
        oque = _oque(c) if c else "a comissão"
        mins = max(1, int(seg // 60))
        frases = [
            [f"Ei{', ' + nome if nome else ''}, {mins} minutos no {onde}? Bora voltar pro {oque}.",
             f"Opa, {onde} de novo? O {oque} não vai se modelar sozinho."],
            [f"Já são {mins} minutos no {onde}. Você tá procrastinando, {self.g('mano', 'moça')}. Volta pro trabalho!",
             f"{onde} não paga boleto. O {oque} paga. Volta lá!"],
            [f"Sério, {mins} minutos no {onde}. Fecha isso agora e volta pro {oque}, depois você descansa de verdade.",
             "Última chamada: fecha a distração e volta. Eu tô contando, hein."],
        ][min(vez, 3) - 1]
        texto = self.rnd.choice(frases)
        chave = (self.voz.cfg.get("ia_key") or "").strip()
        if self.voz.cfg.get("ia_ligada") and chave and not self._ia_ocupada:
            self._ia_ocupada = True
            sistema = ("Você é o RADEON, parceiro de trabalho de um artista 3D. Fale português do Brasil, informal, "
                       "em no máximo 2 frases curtas faladas em voz alta, sem emojis. A pessoa saiu do trabalho para "
                       "procrastinar: dê uma bronca bem-humorada e firme para ela voltar. Concorde com o gênero "
                       f"{'feminino' if self.genero == 'F' else 'masculino'}.")
            msg = [{"role": "user", "content": f"Nome: {nome or 'sem nome'}. Está há {mins} min em: {onde}. "
                                               f"Devia estar fazendo: {oque}. Esta é a bronca número {vez}."}]

            def ok(r):
                self._ia_ocupada = False
                self._bronca(r.strip() if r else texto)

            def erro(e):
                self._ia_ocupada = False
                self._bronca(texto)
            self.app.rank.asy.run(lambda: perguntar_ia(chave, sistema, msg), ok, erro)
            return
        self._bronca(texto)

    def _bronca(self, texto):
        self._conversa("radeon", texto)
        self.voz.falar(texto, forcar=True)
        if hasattr(self.app, "popups"):
            self.app.popups.mostrar("📵 " + texto, "", "aviso", [("Voltei!", None, True)], 12, tag="procrastinacao")
        self._marcou("fala")
        self.mem.salvar()

    def ao_voltar(self, onde, seg, app_nome):
        if hasattr(self.app, "popups"):
            self.app.popups.fechar("procrastinacao")
        self.dizer(self.rnd.choice([f"Boa, voltou pro {app_nome}! Foco total agora.",
                                    "Isso aí, de volta ao trabalho.", f"Valeu por voltar. Bora terminar isso!"]),
                   popup=False)

    def ao_mudar_fase(self, classe, c):
        """Ex.: exportou do Blender e abriu o Substance -> 'partiu pintura'."""
        if not c or not self._pode("fase:" + classe.get("fase", ""), 40 * 60):
            return
        self._marcou("fase:" + classe.get("fase", ""))
        fase = classe.get("fase")
        frases = {
            "pintura": f"Partiu pintura no {classe['nome']}! O {_oque(c)} vai ganhar cor agora.",
            "escultura": f"Hora do high poly no {classe['nome']}. Capricha nos detalhes do {_oque(c)}.",
            "render": "Render no Marmoset? Já tá na reta final, hein!",
            "uv": "Abrindo as UVs. Paciência que essa parte compensa na textura.",
            "teste": "Testando no Roblox Studio. Vê se ficou daora em jogo!",
        }
        if fase in frases and self.voz.cfg.get("ligada", True):
            self.dizer(frases[fase], popup=False)

    def comentar_ranking(self, forcar=False):
        conta = self.app.conta
        if not conta.logado or (not forcar and not self._pode("rival", 20 * 3600)):
            return
        self._marcou("rival")
        api = conta.api()

        def busca():
            return api.ranking(por="foco", limite=50)

        def ok(r):
            eu = r.get("eu")
            itens = r.get("itens") or []
            if not eu:
                return
            acima = [i for i in itens if i["pos"] < eu["pos"]]
            if eu["pos"] == 1 and len(itens) > 1:
                seg = itens[1]
                dif = eu["foco_seg"] - seg["foco_seg"]
                self.dizer(f"Você tá em primeiro no foco esse mês! O {seg['nome']} tá {_hm(dif)} atrás. "
                           "Não dá mole, hein.")
            elif acima:
                alvo = acima[-1]
                dif = alvo["foco_seg"] - eu["foco_seg"]
                self.dizer(f"Olha só: {alvo['nome']} tá em {alvo['pos']}º no foco, só {_hm(dif)} na sua frente "
                           f"esse mês. Dá pra passar.")
        self.app.rank.asy.run(busca, ok, lambda e: None)

    def perguntar(self, tipo=None):
        feitas = self.mem.d["perguntadas"]
        opcoes = [(t, p) for t, p in PERGUNTAS if t not in self.mem.d["respostas"]
                  and time.time() - feitas.get(t, 0) > 3 * 86400]
        if tipo:
            opcoes = [(t, p) for t, p in PERGUNTAS if t == tipo] or opcoes
        if not opcoes:
            return False
        t, p = opcoes[0] if tipo else self.rnd.choice(opcoes)
        atual = self.app.store.atual()
        p = p.replace("{sobre}", f" ({_oque(atual)})" if atual else "")
        feitas[t] = time.time()
        self._marcou("pergunta")
        self.dizer(p, pergunta=(t, p))
        return True

    # ------------------------------------------------------------ relogio (chamado a cada segundo pelo app)
    def tick(self):
        agora = time.monotonic()
        dt_ = min(5.0, agora - self._ultimo_tick)
        self._ultimo_tick = agora
        est = self.app.tracker.estado
        if est == "ativo":
            self.sessao_ativa += dt_
            self.fora_desde = None
        elif self.fora_desde is None:
            self.fora_desde = agora
        elif agora - self.fora_desde > 10 * 60:
            self.sessao_ativa = 0.0
        if agora < self._prox or not self.voz.cfg.get("ligada", True) or self.voz.falando:
            return
        self._prox = agora + 30
        if not self.app.conta.logado or getattr(self.app, "gate", None) is not None:
            return
        intervalo = self._intervalo()
        if not self._pode("fala", intervalo * 0.5):
            return
        # metade da meta
        feito, meta = self._hoje()
        hoje = dt.date.today().isoformat()
        if meta and meta * 0.5 <= feito < meta and self._metade_dia != hoje and \
                self.mem.d["ultima"].get("metade") != hoje:
            self._metade_dia = hoje
            self.mem.d["ultima"]["metade"] = hoje
            self.dizer(f"Metade da meta de hoje já foi. Faltam {_hm(meta - feito)}.")
            return
        # pausa depois de muito tempo seguido
        if self.sessao_ativa > 100 * 60 and self._pode("pausa", 90 * 60):
            self._marcou("pausa")
            self.dizer(self.rnd.choice([
                f"Você tá há {_hm(self.sessao_ativa)} direto no Blender. Levanta, bebe uma água e volta.",
                "Pausa rápida? Olhar pra longe da tela um pouco ajuda até a ver os erros do modelo."]))
            return
        if not self._pode("fala", intervalo):
            return
        c = self.app.store.get(self.app.tracker.cid) if self.app.tracker.cid else None
        sorte = self.rnd.random()
        if est == "ativo" and c and self.sessao_ativa > 15 * 60 and sorte < 0.45:
            seg = float(c.get("segundos") or 0) + self.app.tracker.pending_for(c["id"])
            o = _oque(c)
            self.dizer(self.rnd.choice([
                f"Tá ficando daora {('esse ' if not o.startswith('a comissão') else '') + o}, hein.",
                f"Curti o ritmo! Já são {_hm(seg)} em {o}.",
                f"Esse {o} tá saindo. Continua nessa pegada.",
                f"Bora{', ' + self.nome if self.nome else ''}! Foco total em {o}.",
                f"{self.rnd.choice(DICAS)}"]))
        elif est == "ativo" and sorte < 0.65 and self._pode("pergunta", intervalo * 4):
            self.perguntar()
        elif sorte < 0.8:
            self.comentar_ranking()

    # ------------------------------------------------------------ conversa
    def abrir_conversa(self):
        if self.janela is not None:
            self.janela.focar()
            return
        self.janela = Conversa(self)

    def responder(self, texto, pronto):
        """pronto(resposta) e chamado na thread da interface."""
        texto = (texto or "").strip()
        if not texto:
            return
        self._conversa("dono", texto)
        self._aprender(texto)
        chave = (self.voz.cfg.get("ia_key") or "").strip()
        if self.voz.cfg.get("ia_ligada") and chave and not self._ia_ocupada:
            self._ia_ocupada = True
            sistema, msgs = self._contexto_ia()

            def ok(r):
                self._ia_ocupada = False
                r = self._extrair_memoria(r) if r else ""
                self._finalizar(r or self._offline(texto), pronto)

            def erro(e):
                self._ia_ocupada = False
                self.ultimo_erro_ia = str(e)
                self._finalizar(self._offline(texto), pronto)
            self.app.rank.asy.run(lambda: perguntar_ia(chave, sistema, msgs), ok, erro)
            return
        self._finalizar(self._offline(texto), pronto)

    def _finalizar(self, resp, pronto):
        if not resp:
            return
        self._conversa("radeon", resp)
        self.mem.salvar()
        self.voz.falar(resp)
        pronto(resp)

    def _aprender(self, texto):
        p = _plano(texto)
        if self._pergunta_aberta:
            tipo, _ = self._pergunta_aberta
            self._pergunta_aberta = None
            val = texto.strip().rstrip(".!")
            if tipo == "apelido":
                m = re.search(r"(?:me chama de|pode me chamar de|chama de|e|é)\s+(.+)$", val, re.I)
                val = (m.group(1) if m else val).strip().split()[0].capitalize() if val else ""
            self.mem.d["respostas"][tipo] = val[:120]
            self.mem.d["_acabou_de_responder"] = tipo
            return
        m = re.search(r"(?:me chama de|pode me chamar de|meu apelido e)\s+([a-z0-9 ]{2,20})", p)
        if m:
            self.mem.d["respostas"]["apelido"] = m.group(1).strip().split()[0].capitalize()
            self.mem.d["_acabou_de_responder"] = "apelido"
            return
        if re.search(r"\b(eu gosto|eu amo|eu curto|eu quero|meu sonho|minha dificuldade|eu tenho dificuldade|"
                     r"eu odeio|eu prefiro|eu trabalho|eu estudo)\b", p):
            self.mem.fato(texto)
            self.mem.d["_acabou_de_responder"] = "fato"

    # ---- respostas sem IA (usa os dados do app)
    def _offline(self, texto):
        p = _plano(texto)
        app = self.app
        nome = self.nome
        respondeu = self.mem.d.pop("_acabou_de_responder", None)
        if respondeu == "fato":
            return self.rnd.choice(["Guardei isso aqui. Vou lembrar!",
                                    f"Anotado{', ' + nome if nome else ''}. Quanto mais você me conta, melhor eu te acompanho.",
                                    "Boa, agora eu te conheço um pouco mais."])
        if respondeu:
            r = self.mem.d["respostas"].get(respondeu, "")
            return {
                "apelido": f"Fechou, vou te chamar de {r} daqui pra frente.",
                "melhorar": f"Anotado! Vou te lembrar de focar em {r.lower()} de vez em quando.",
                "duvida": "Anotei sua dúvida. Quando você abrir a conversa de novo, ela tá aqui. "
                          "Se travar, separa o problema em partes menores e testa uma de cada vez.",
                "gosto": f"Massa! Se curte {r.lower()}, vale caçar mais clientes nesse estilo.",
                "dificuldade": f"Entendi. {r.capitalize()} trava muita gente. Um tutorial curto por dia já muda o "
                               "jogo, e eu fico de olho no seu progresso.",
                "meta_fat": "Meta anotada! Vou acompanhar o faturamento do mês com você.",
                "objetivo": "Que objetivo daora. Cada comissão entregue é um passo nessa direção.",
                "musica": "Boa escolha. Trabalho com trilha sonora rende mais.",
            }.get(respondeu, "Anotado!")
        if re.search(r"\b(oi|ola|e ai|eai|opa|salve|fala|bom dia|boa tarde|boa noite)\b", p) and len(p) < 25:
            feito, meta = self._hoje()
            return (f"E aí{', ' + nome if nome else ''}! Hoje você já tem {_hm(feito)} de foco"
                    + (f" de {_hm(meta)} da meta." if meta else ".") + " Quer saber da fila, dos prazos ou do ranking?")
        if re.search(r"\b(progresso|como (eu )?(to|estou)|meu dia|hoje|meta)\b", p):
            feito, meta = self._hoje()
            s = getattr(app, "streak", 0) or 0
            r = f"Hoje: {_hm(feito)} de foco"
            r += (f", {int(100 * feito / meta)}% da meta." if meta else ", e hoje não tem meta.")
            if s:
                r += f" Sequência de {s} dia{'s' if s > 1 else ''}."
            mes = self._mes()
            r += f" No mês: {_hm(mes.get('foco_seg', 0))} e {mes.get('entregas', 0)} entrega(s)."
            return r
        if re.search(r"\b(fila|proxim\w*|falta|pendente\w*|o que (eu )?faco|agora)\b", p):
            fila = app.store.fila()
            if not fila:
                return "Sua fila tá vazia. Bom momento pra divulgar seu trabalho ou estudar."
            at = app.store.atual()
            r = f"Tem {len(fila)} na fila. Agora é {_oque(at)}" if at else f"Tem {len(fila)} na fila."
            nx = app.store.proximo()
            return r + (f", depois {_oque(nx)}." if nx and at and nx["id"] != at["id"] else ".")
        if re.search(r"\b(prazo\w*|entrega(r)? quando|atrasad\w*|vence)\b", p):
            pz = self._prazo_mais_perto()
            if not pz:
                return "Nenhuma comissão com prazo na fila agora."
            c, d = pz
            quando = "tá atrasada" if d < 0 else "vence hoje" if d == 0 else "vence amanhã" if d == 1 else f"vence em {d} dias"
            return f"O prazo mais perto: {_oque(c)} {quando}."
        if re.search(r"\b(dinheiro|fatur\w*|ganhei|grana|recebi|lucr\w*)\b", p):
            fat = self._mes().get("faturamento") or {}
            total = sum(core.em_reais(v, m, app.cfg.get("taxas_brl")) for m, v in fat.items())
            meta = self.mem.d["respostas"].get("meta_fat")
            r = f"Esse mês você faturou {core.fmt_valor(total, 'BRL')}" + (" (somando tudo em reais)." if len(
                [v for v in fat.values() if v]) > 1 else ".")
            if meta:
                r += f" Sua meta era {meta}."
            return r
        if re.search(r"\b(rank|ranking|rival|alguem|posicao|primeiro|frente)\b", p):
            pos = app.conta.posicoes or {}
            if pos.get("foco"):
                self.app.root.after(1500, lambda: self.comentar_ranking(forcar=True))
                return (f"Você tá em {pos['foco']}º no foco, {pos.get('entregas') or '-'}º em entregas e "
                        f"{pos.get('faturamento') or '-'}º em faturamento esse mês. Deixa eu ver quem tá perto…")
            return "Ainda não tenho sua posição. Assim que o app mandar seus números eu te falo."
        if re.search(r"\b(cansad\w*|exaust\w*|sono|estress\w*|desanim\w*|triste)\b", p):
            return self.rnd.choice([
                f"Respeita o corpo{', ' + nome if nome else ''}. Uma pausa de 10 minutos agora vale mais que uma hora "
                "arrastada depois.",
                "Faz assim: termina só a próxima parte pequena e depois descansa. O ranking espera."])
        if re.search(r"\b(dica|melhorar|ajuda|conselho|como faco)\b", p):
            mel = self.mem.d["respostas"].get("melhorar") or self.mem.d["respostas"].get("dificuldade")
            base = self.rnd.choice(DICAS)
            return base + (f" E sobre {mel.lower()}: um pouquinho por dia já faz diferença." if mel else "")
        if re.search(r"\b(obrigad\w*|valeu|vlw|tmj)\b", p):
            return self.rnd.choice(["Tamo junto!", "Precisando, é só chamar.", "Sempre!"])
        if re.search(r"\b(quem (e|é) voce|o que voce faz|seu nome)\b", p):
            return ("Eu sou o RADEON. Acompanho seu foco no Blender, suas comissões, prazos e o ranking, e vou "
                    "aprendendo com você. Com uma chave de IA em Ajustes eu converso sobre qualquer assunto.")
        if re.search(r"\b(pergunta|me pergunta|conversa)\b", p):
            if self.perguntar():
                return ""
        return self.rnd.choice([
            "Anotado. Posso te falar do seu progresso, da fila, dos prazos, do faturamento ou do ranking.",
            "Hmm, isso eu ainda não sei responder sem a IA ligada. Mas pergunta do seu dia, da fila ou do ranking!"])

    # ---- IA (Claude)
    def _contexto_ia(self):
        app = self.app
        feito, meta = self._hoje()
        mes = self._mes()
        fila = app.store.fila()[:6]
        r = self.mem.d["respostas"]
        fatos = [f["t"] for f in self.mem.d["fatos"][-15:]]
        dados = {
            "dono": {"nome": self.nome, "genero": {"M": "masculino", "F": "feminino"}.get(self.genero, "?")},
            "agora": dt.datetime.now().strftime("%A %d/%m %H:%M"),
            "hoje": {"foco": _hm(feito), "meta": _hm(meta) if meta else "sem meta", "sequencia_dias": app.streak},
            "mes": {"foco": _hm(mes.get("foco_seg", 0)), "entregas": mes.get("entregas", 0),
                    "faturamento": mes.get("faturamento")},
            "ranking": app.conta.posicoes,
            "fila": [{"o_que": _oque(c), "cliente": c.get("cliente"), "prazo": c.get("prazo"),
                      "valor": core.valor_c(c)} for c in fila],
            "no_blender_agora": app.tracker.estado == "ativo",
            "respostas_do_dono": r, "coisas_que_o_dono_contou": fatos,
        }
        sistema = (
            "Você é o RADEON, companheiro de trabalho de um artista 3D freelancer que faz comissões no Blender. "
            "Fala português do Brasil, informal e animado, como um amigo que entende de 3D (pode usar 'daora', "
            "'mano', 'bora' com moderação). Suas respostas são FALADAS em voz alta: responda em no máximo 3 frases "
            "curtas, sem listas, sem markdown, sem emojis. Concorde com o gênero do dono ao se dirigir a ele/ela. "
            "Use os dados abaixo para falar de progresso, prazos, faturamento e ranking; não invente números. "
            "Se o dono contar algo pessoal útil pra lembrar depois (gostos, objetivos, dificuldades), termine com "
            "uma linha separada no formato 'LEMBRAR: <fato curto>'.\n\nDADOS:\n"
            + json.dumps(dados, ensure_ascii=False, default=str))
        msgs = []
        for m in self.mem.d["conversa"][-16:]:
            papel = "user" if m["q"] == "dono" else "assistant"
            if msgs and msgs[-1]["role"] == papel:
                msgs[-1]["content"] += "\n" + m["t"]
            else:
                msgs.append({"role": papel, "content": m["t"]})
        while msgs and msgs[0]["role"] != "user":
            msgs.pop(0)
        return sistema, msgs or [{"role": "user", "content": "oi"}]

    def _extrair_memoria(self, r):
        linhas = []
        for ln in r.splitlines():
            m = re.match(r"\s*LEMBRAR:\s*(.+)", ln)
            if m:
                self.mem.fato(m.group(1))
            else:
                linhas.append(ln)
        return " ".join(" ".join(linhas).split())


def perguntar_ia(chave, sistema, msgs):
    """Roda em thread. Usa o SDK oficial (pip install anthropic)."""
    try:
        import anthropic
    except ImportError as e:
        raise RuntimeError("falta instalar o SDK: pip install anthropic") from e
    gateway = eh_gateway(chave)
    if gateway:      # chave do Vercel AI Gateway (nunca manda uma chave da Anthropic do ambiente pra la)
        cli = anthropic.Anthropic(auth_token=chave, base_url=GATEWAY_URL, timeout=60.0)
    else:
        cli = anthropic.Anthropic(api_key=chave, timeout=45.0) if chave else anthropic.Anthropic(timeout=45.0)
    kw = dict(model=MODELO_GATEWAY if gateway else MODELO_IA, max_tokens=1024, system=sistema, messages=msgs,
              output_config={"effort": "low"})
    try:
        if gateway:
            try:
                r = cli.messages.create(**kw)
            except anthropic.BadRequestError:      # gateway sem suporte a 'effort': manda sem
                kw.pop("output_config")
                r = cli.messages.create(**kw)
        else:
            try:
                r = cli.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kw)
            except TypeError:                    # SDK antigo sem 'fallbacks'
                r = cli.messages.create(**kw)
    except anthropic.AuthenticationError as e:
        raise RuntimeError("chave da IA inválida") from e
    except anthropic.RateLimitError as e:
        raise RuntimeError("IA ocupada (limite de uso), tenta daqui a pouco") from e
    except anthropic.PermissionDeniedError as e:
        if gateway and "credit card" in str(e).lower():
            raise RuntimeError("a Vercel pede um cartão cadastrado para liberar o crédito do AI Gateway "
                               "(vercel.com › AI Gateway)") from e
        raise RuntimeError("a IA recusou a chave (sem permissão)") from e
    except anthropic.APIConnectionError as e:
        raise RuntimeError("sem conexão com a IA") from e
    except anthropic.APIStatusError as e:
        raise RuntimeError(f"a IA respondeu erro {e.status_code}") from e
    if r.stop_reason == "refusal":
        return ""
    return "".join(b.text for b in r.content if b.type == "text").strip()


# ------------------------------------------------------------------ janela de conversa
class Conversa:
    def __init__(self, comp):
        self.comp = comp
        U = self.U = comp.ui
        app = comp.app
        w = self.win = tk.Toplevel(app.root)
        w.title("RADEON · conversa")
        w.configure(bg=U.BG)
        w.geometry(f"430x560+{app.root.winfo_rootx() + 60}+{app.root.winfo_rooty() + 60}")
        w.minsize(360, 380)
        try:
            w.iconphoto(False, app.icon)
            import winapi
            winapi.dark_titlebar(w)
        except Exception:
            pass
        w.protocol("WM_DELETE_WINDOW", self.fechar)
        topo = tk.Frame(w, bg=U.BG)
        topo.pack(fill="x", padx=16, pady=(14, 8))
        tk.Label(topo, text="RADE", bg=U.BG, fg=U.TXT, font=(U.NUM_FONT, 15, "bold"), bd=0, padx=0).pack(side="left")
        tk.Label(topo, text="ON", bg=U.BG, fg=U.RED, font=(U.NUM_FONT, 15, "bold"), bd=0, padx=0).pack(side="left")
        _, nome_voz, _ = comp.voz.voz_atual()
        ia = comp.voz.cfg.get("ia_ligada") and comp.voz.cfg.get("ia_key")
        tk.Label(topo, text=f"  voz: {nome_voz}  ·  {'IA ligada' if ia else 'modo offline'}", bg=U.BG, fg=U.MUTED,
                 font=(U.MONO, 8)).pack(side="left", pady=(4, 0))
        cala = tk.Label(topo, text="🔇 calar", bg=U.BG, fg=U.ACCENT_TXT, font=(U.FONT, 8, "bold"), cursor="hand2")
        cala.pack(side="right")
        cala.bind("<Button-1>", lambda e: comp.voz.calar())
        corpo = tk.Frame(w, bg=U.CARD, highlightthickness=1, highlightbackground=U.LINE)
        corpo.pack(fill="both", expand=True, padx=16)
        self.txt = tk.Text(corpo, bg=U.CARD, fg=U.TXT, relief="flat", wrap="word", font=(U.FONT, 10), padx=12,
                           pady=10, cursor="arrow", spacing1=2, spacing3=8, insertbackground=U.CARD)
        sb = tk.Scrollbar(corpo, command=self.txt.yview)
        self.txt.configure(yscrollcommand=sb.set)
        sb.pack(side="right", fill="y")
        self.txt.pack(fill="both", expand=True)
        self.txt.tag_configure("quem_r", foreground=U.ACCENT_TXT, font=(U.MONO, 8, "bold"))
        self.txt.tag_configure("quem_d", foreground=U.MUTED, font=(U.MONO, 8, "bold"), justify="right")
        self.txt.tag_configure("r", foreground=U.TXT, lmargin1=2, lmargin2=2, rmargin=40)
        self.txt.tag_configure("d", foreground="#cfd2d8", justify="right", lmargin1=60, lmargin2=60)
        self.txt.configure(state="disabled")
        base = tk.Frame(w, bg=U.BG)
        base.pack(fill="x", padx=16, pady=12)
        self.e = U.entry(base, "", 30)
        self.e.pack(side="left", fill="x", expand=True, ipady=6)
        self.e.bind("<Return>", self.enviar)
        U.PillButton(base, "Enviar", self.enviar, font=(U.FONT, 9, "bold"), padx=14, pady=6, radius=9,
                     outer=U.BG).pack(side="left", padx=(8, 0))
        atalhos = tk.Frame(w, bg=U.BG)
        atalhos.pack(fill="x", padx=16, pady=(0, 12))
        for t in ("Como tô hoje?", "Minha fila", "Ranking", "Me dá uma dica", "Me pergunta algo"):
            b = tk.Label(atalhos, text=t, bg=U.CARD2, fg=U.TXT, font=(U.FONT, 8), padx=8, pady=3, cursor="hand2")
            b.pack(side="left", padx=(0, 6))
            b.bind("<Button-1>", lambda e, t=t: self.enviar(texto=t))
        for m in comp.mem.d["conversa"][-12:]:
            self.adicionar("radeon" if m["q"] == "radeon" else "dono", m["t"], falar=False)
        w.after(100, self.e.focus_set)

    def focar(self):
        try:
            self.win.deiconify()
            self.win.lift()
            self.e.focus_set()
        except tk.TclError:
            pass

    def adicionar(self, quem, texto, falar=False):
        if not texto:
            return
        try:
            self.txt.configure(state="normal")
            if quem == "radeon":
                self.txt.insert("end", "RADEON\n", "quem_r")
                self.txt.insert("end", texto + "\n", "r")
            else:
                self.txt.insert("end", "VOCÊ\n", "quem_d")
                self.txt.insert("end", texto + "\n", "d")
            self.txt.configure(state="disabled")
            self.txt.see("end")
        except tk.TclError:
            pass

    def enviar(self, e=None, texto=None):
        t = (texto or self.e.get()).strip()
        if not t:
            return "break"
        self.e.delete(0, "end")
        self.adicionar("dono", t)
        self.comp.responder(t, lambda r: self.adicionar("radeon", r))
        return "break"

    def fechar(self):
        self.comp.janela = None
        try:
            self.win.destroy()
        except tk.TclError:
            pass
