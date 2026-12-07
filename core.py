"""Logica do Comissoes 3D (sem interface): dados, timer, metas, eventos, entregas.

Tudo aqui pode ser testado sem abrir janela (veja teste_core.py).
"""

import datetime as dt
import json
import os
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import uuid

MOEDAS = ("BRL", "USD", "ROBUX")
MOEDA_TXT = {"BRL": "R$", "USD": "US$", "ROBUX": "Robux"}
# quanto 1 unidade vale em reais (o app atualiza com as taxas do servidor do ranking)
TAXAS_BRL = {"BRL": 1.0, "USD": 5.40, "ROBUX": 0.0189}
TIPOS = ["modelo", "rig", "textura", "render", "animação", "cenário", "personagem", "outro"]
MODOS = ["perguntar", "auto", "ignorar"]


def default_events_dir():
    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    return os.path.join(base, "Comissoes3D", "eventos")


DEFAULT_CFG = {
    "overlay_pos": None,          # [x, y]; None = canto superior direito
    "overlay_visivel": True,
    "janela_pos": None,
    "ocio_seg": 120,              # depois disso sem mexer mouse/teclado = pausa
    "exigir_processo_blender": True,   # so conta se a janela for do blender.exe (nao uma aba "Blender" do navegador)
    "meta_minima_h": 0.0,         # meta diaria minima (h), mesmo se os prazos pedirem menos
    "horas_max_dia": 8.0,         # acima disso o app avisa "risco de atraso"
    "dias_trabalho": [0, 1, 2, 3, 4, 5],   # 0 = segunda ... 6 = domingo
    "pasta_eventos": "",          # vazio = %APPDATA%\Comissoes3D\eventos (mesma do add-on)
    "pasta_entregas": "",
    "ao_renderizar": "perguntar",
    "ao_exportar": "perguntar",
    "ao_entregar_pasta": "auto",
    "notificacao_windows": True,
    "sons": True,
    "volume_sons": "médio",
    "webhook_url": "",
    "discord_ao_concluir": True,
    "n8n_url": "",                # webhook do n8n que recebe os eventos do app
    "n8n_segredo": "",            # vai no cabecalho X-RADEON-Segredo (o n8n confere)
    "taxas_brl": dict(TAXAS_BRL),
    "vigiar_procrastinacao": True,     # bronca quando abre outra coisa no meio do trabalho
    "procrastinacao_min": 3,           # minutos fora do trabalho ate a primeira bronca
    "apps_liberados": "discord",       # separados por virgula (exe ou titulo da janela/site)
    "apps_trabalho_extra": "",         # outros programas que contam como trabalho
    "x_minimiza": False,
    "avisar_amigo_online": True,       # pop-up quando um amigo fica online
    "discord_presence": True,          # "Jogando RADEON" no perfil do Discord (Rich Presence)
    "discord_procrastinacao": True,    # mostrar "Procrastinando" no Discord quando sair do trabalho
    "discord_mostrar_projeto": True,   # nome do .blend e triangulos no Discord
    "discord_app_id": "",              # vazio = o do atualizacao.json (app RADEON oficial)               # True = o X da janela so minimiza (padrao: fecha de verdade)
    "presenca_modo": "auto",           # auto | online | ausente | ocupado | invisivel
    "mostrar_atividade": True,         # amigos veem "Modelando no Blender"
    "compartilhar_tela": False,        # previa da tela pros amigos (so em app de trabalho)
    "tema_cor": "",                    # cor de destaque (#rrggbb); vazio = vermelho RADEON
    "fundo_imagem": "",                # imagem de fundo/banner
    "fundo_modo": "banner",            # banner | fundo | os_dois
    "fundo_intensidade": 35,           # 0-100 (fundo: % de opacidade da imagem por cima)
    "janela_opacidade": 100,           # 60-100
}


# ------------------------------------------------------------------ util
def atomic_write_json(path, data):
    tmp = f"{path}.{uuid.uuid4().hex[:6]}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, path)


def load_json(path, default):
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def load_cfg(path):
    cfg = dict(DEFAULT_CFG)
    try:
        data = load_json(path, {})
        for k in DEFAULT_CFG:
            if k in data:
                cfg[k] = data[k]
    except Exception:
        pass
    return cfg


def save_cfg(path, cfg):
    atomic_write_json(path, cfg)


def events_dir(cfg):
    return cfg.get("pasta_eventos") or default_events_dir()


def today():
    return dt.date.today()


def day_key(d=None):
    return (d or today()).isoformat()


def fmt_hm(sec):
    sec = int(max(0, sec))
    h, m = sec // 3600, (sec % 3600) // 60
    return f"{h}h{m:02d}"


def fmt_hms(sec):
    sec = int(max(0, sec))
    h, m, s = sec // 3600, (sec % 3600) // 60, sec % 60
    return f"{h}h{m:02d}m{s:02d}s" if h else f"{m}m{s:02d}s"


def fmt_dur(sec):
    """Duracao legivel: 45s, 12min, 3h05."""
    sec = int(max(0, sec))
    if sec < 60:
        return f"{sec}s"
    if sec < 3600:
        return f"{sec // 60}min"
    return fmt_hm(sec)


def fmt_money(v):
    s = f"{float(v or 0):,.2f}"
    return "R$ " + s.replace(",", "X").replace(".", ",").replace("X", ".")


def fmt_valor(v, moeda="BRL"):
    """850 -> 'R$ 850,00' · 'US$ 49,99' · '10.000 Robux'."""
    moeda = moeda if moeda in MOEDAS else "BRL"
    if moeda == "ROBUX":
        return f"{int(round(float(v or 0))):,}".replace(",", ".") + " Robux"
    s = fmt_money(v)
    return s if moeda == "BRL" else "US$ " + s[3:]


def valor_c(c):
    return fmt_valor(c.get("valor"), c.get("moeda") or "BRL")


def em_reais(v, moeda="BRL", taxas=None):
    moeda = moeda if moeda in MOEDAS else "BRL"
    t = taxas or TAXAS_BRL
    return float(v or 0) * float(t.get(moeda) or TAXAS_BRL[moeda])


def fmt_date(iso):
    try:
        return dt.date.fromisoformat(iso).strftime("%d/%m/%Y")
    except Exception:
        return ""


def parse_date(text, ref=None):
    """Aceita dd/mm/aaaa, dd/mm, aaaa-mm-dd, '+N' (daqui N dias), 'hoje', 'amanha'. Retorna ISO ou ''."""
    t = (text or "").strip().lower()
    ref = ref or today()
    if not t:
        return ""
    if t in ("hoje",):
        return ref.isoformat()
    if t in ("amanha", "amanhã"):
        return (ref + dt.timedelta(days=1)).isoformat()
    m = re.fullmatch(r"\+\s*(\d+)\s*d?", t)
    if m:
        return (ref + dt.timedelta(days=int(m.group(1)))).isoformat()
    try:
        return dt.date.fromisoformat(t).isoformat()
    except ValueError:
        pass
    m = re.fullmatch(r"(\d{1,2})[/.\-](\d{1,2})(?:[/.\-](\d{2,4}))?", t)
    if not m:
        raise ValueError("Prazo inválido. Use dd/mm/aaaa, dd/mm ou +N (dias).")
    d, mo, y = int(m.group(1)), int(m.group(2)), m.group(3)
    if y:
        y = int(y)
        if y < 100:
            y += 2000
        return dt.date(y, mo, d).isoformat()
    cand = dt.date(ref.year, mo, d)
    if cand < ref - dt.timedelta(days=30):
        cand = dt.date(ref.year + 1, mo, d)
    return cand.isoformat()


def parse_money(text):
    t = (text or "").strip().replace("R$", "").replace(" ", "")
    if not t:
        return 0.0
    if "," in t:
        t = t.replace(".", "").replace(",", ".")
    return float(t)


def parse_hours(text):
    """'5', '5,5', '5.5', '5h30', '90m', '1:30' -> horas (float)."""
    t = (text or "").strip().lower().replace(" ", "")
    if not t:
        return 0.0
    m = re.fullmatch(r"(\d+)h(\d{1,2})?m?", t)
    if m:
        return int(m.group(1)) + int(m.group(2) or 0) / 60
    m = re.fullmatch(r"(\d+):(\d{1,2})", t)
    if m:
        return int(m.group(1)) + int(m.group(2)) / 60
    m = re.fullmatch(r"(\d+)min?", t)
    if m:
        return int(m.group(1)) / 60
    return float(t.rstrip("h").replace(",", "."))


def norm(text):
    """minusculo, sem acento, sem espaco/_/-/. -> pra comparar apelido com nome de arquivo."""
    t = unicodedata.normalize("NFKD", text or "")
    t = "".join(ch for ch in t if not unicodedata.combining(ch)).lower()
    return re.sub(r"[\s_\-.]+", "", t)


def match_commission(text, comissoes):
    """Acha a comissao cujo apelido aparece no titulo do Blender / caminho do .blend.
    Retorna a de apelido mais comprido (mais especifico) ou None."""
    if not text:
        return None
    t = re.sub(r"blender\s*[\d.]*", " ", text, flags=re.I)   # tira "Blender 4.5" do titulo
    t = norm(t)
    best = None
    for c in comissoes:
        ap = norm(c.get("apelido", ""))
        if len(ap) >= 2 and ap in t and (best is None or len(ap) > len(norm(best["apelido"]))):
            best = c
    return best


# ------------------------------------------------------------------ qual app esta em foco
# (trechos do nome do .exe, nome bonito, fase do trabalho, o que a pessoa esta fazendo)
APPS_TRABALHO = (
    (("blender",), "Blender", "modelagem", "modelando"),
    (("substance 3d painter", "substance painter", "substancepainter"), "Substance Painter", "pintura", "pintando"),
    (("substance 3d designer", "substance designer"), "Substance Designer", "materiais", "criando materiais"),
    (("substance 3d sampler", "substance sampler"), "Substance Sampler", "materiais", "criando materiais"),
    (("zbrush",), "ZBrush", "escultura", "esculpindo o high poly"),
    (("mudbox",), "Mudbox", "escultura", "esculpindo"),
    (("toolbag", "marmoset"), "Marmoset Toolbag", "render", "renderizando"),
    (("rizomuv",), "RizomUV", "uv", "abrindo as UVs"),
    (("pureref",), "PureRef", "referencias", "olhando as referências"),
    (("robloxstudio",), "Roblox Studio", "teste", "testando no Roblox Studio"),
    (("maya",), "Maya", "modelagem", "modelando"),
    (("3dsmax",), "3ds Max", "modelagem", "modelando"),
    (("houdini", "houdinifx"), "Houdini", "modelagem", "modelando"),
    (("photoshop",), "Photoshop", "textura", "editando as texturas"),
)
FASES = {"modelagem": "Modelagem", "pintura": "Pintura", "materiais": "Materiais", "escultura": "Escultura",
         "render": "Render", "uv": "UV", "referencias": "Referências", "teste": "Teste", "textura": "Textura",
         "outro": "Outro"}
APPS_SISTEMA = {"explorer", "applicationframehost", "shellexperiencehost", "searchhost", "searchapp",
                "startmenuexperiencehost", "lockapp", "taskmgr", "textinputhost", "systemsettings", "openwith",
                "rundll32", "dllhost", "consent", "pickerhost", "snippingtool", "screenclippinghost",
                "shellhost", "radeon", "desinstalar radeon", "radeon-instalador", "python", "pythonw"}
NAVEGADORES = {"brave": "Brave", "chrome": "Chrome", "msedge": "Edge", "firefox": "Firefox", "opera": "Opera",
               "opera_gx": "Opera GX", "vivaldi": "Vivaldi", "arc": "Arc", "iexplore": "Internet Explorer"}
SITES = (("youtube", "YouTube"), ("tiktok", "TikTok"), ("instagram", "Instagram"), ("twitter", "X (Twitter)"),
         ("netflix", "Netflix"), ("twitch", "Twitch"), ("reddit", "Reddit"), ("facebook", "Facebook"),
         ("whatsapp", "WhatsApp"), ("kwai", "Kwai"), ("prime video", "Prime Video"), ("disney+", "Disney+"),
         ("shopee", "Shopee"), ("mercado livre", "Mercado Livre"), ("roblox", "Roblox"))
APPS_CONHECIDOS = {"whatsapp": "WhatsApp", "tiktok": "TikTok", "instagram": "Instagram", "spotify": "Spotify",
                   "steam": "Steam", "steamwebhelper": "Steam", "telegram": "Telegram", "netflix": "Netflix",
                   "epicgameslauncher": "Epic Games", "robloxplayerbeta": "Roblox", "valorant": "Valorant",
                   "leagueclient": "League of Legends", "fortniteclient-win64-shipping": "Fortnite",
                   "minecraft": "Minecraft", "javaw": "Minecraft"}


def _lista(txt):
    return [x.strip().lower() for x in re.split(r"[,;\n]", txt or "") if x.strip()]


def classificar(titulo, exe, cfg=None):
    """O que esta em foco: {"tipo": trabalho|liberado|sistema|distracao|nada, "nome", "fase", "verbo"}."""
    cfg = cfg or {}
    t = (titulo or "").strip()
    tl = t.lower()
    base = os.path.splitext(os.path.basename(exe or ""))[0].lower()
    if not base and not t:
        return {"tipo": "nada", "nome": "", "fase": "", "verbo": ""}
    for trechos, nome, fase, verbo in APPS_TRABALHO:
        if base and any(x in base for x in trechos):
            return {"tipo": "trabalho", "nome": nome, "fase": fase, "verbo": verbo}
    for x in _lista(cfg.get("apps_trabalho_extra")):
        if x in base or (x and x in tl):
            return {"tipo": "trabalho", "nome": x.title(), "fase": "outro", "verbo": "trabalhando"}
    if is_blender(t, exe, cfg.get("exigir_processo_blender", True)):      # aba "Blender" liberada nos ajustes
        return {"tipo": "trabalho", "nome": "Blender", "fase": "modelagem", "verbo": "modelando"}
    for x in _lista(cfg.get("apps_liberados", "discord")):
        if x in base or x in tl:
            return {"tipo": "liberado", "nome": x.title() if x not in base else (t or base).split(" - ")[-1][:30],
                    "fase": "", "verbo": ""}
    if base in APPS_SISTEMA and base != "applicationframehost":
        return {"tipo": "sistema", "nome": "", "fase": "", "verbo": ""}
    if base in NAVEGADORES or base == "applicationframehost" or base in APPS_CONHECIDOS:
        site = next((nome for trecho, nome in SITES if trecho in tl), "")
        if base == "applicationframehost" and not site:
            return {"tipo": "sistema", "nome": "", "fase": "", "verbo": ""}
        nome = site or NAVEGADORES.get(base) or APPS_CONHECIDOS.get(base) or base
        return {"tipo": "distracao", "nome": nome, "fase": "", "verbo": ""}
    if not base:
        return {"tipo": "nada", "nome": "", "fase": "", "verbo": ""}
    site = next((nome for trecho, nome in SITES if trecho in tl), "")
    return {"tipo": "distracao", "nome": site or (t.split(" - ")[-1].strip()[:30] if t else base.title()),
            "fase": "", "verbo": ""}


class Vigia:
    """Conta o tempo em app que nao e trabalho NO MEIO de uma sessao (tem comissao na fila e trabalhou ha pouco).
    Discord (e o que estiver em 'apps_liberados') e coisas do Windows nao contam nem zeram."""

    SESSAO = 45 * 60          # trabalhou nos ultimos 45 min = esta numa sessao
    REPETIR = 5 * 60          # bronca de novo a cada 5 min

    def __init__(self, cfg):
        self.cfg = cfg
        self.seg = 0.0            # segundos seguidos procrastinando
        self.onde = ""
        self.avisos = 0
        self.ultimo_aviso = None
        self.ultimo_trabalho = None
        self.last = None
        self.distraido = False

    def tick(self, now, classe, idle, tem_fila):
        """Devolve None, ("procrastinando", onde, seg, n_aviso) ou ("voltou", onde, seg)."""
        dt_ = 0.0 if self.last is None else max(0.0, min(now - self.last, 5.0))
        self.last = now
        tipo = classe.get("tipo")
        if tipo == "trabalho":
            ev = ("voltou", self.onde, self.seg) if self.avisos else None
            self.ultimo_trabalho, self.seg, self.avisos, self.ultimo_aviso, self.distraido = now, 0.0, 0, None, False
            return ev
        if not self.cfg.get("vigiar_procrastinacao", True):
            self.distraido = False
            return None
        em_sessao = tem_fila and self.ultimo_trabalho is not None and now - self.ultimo_trabalho < self.SESSAO
        if not em_sessao:
            self.seg, self.avisos, self.distraido = 0.0, 0, False
            return None
        if tipo != "distracao" or idle >= float(self.cfg.get("ocio_seg", 120)):
            self.distraido = False
            return None
        self.seg += dt_
        self.onde = classe.get("nome") or "outra coisa"
        self.distraido = self.seg >= 20
        limite = max(0.5, float(self.cfg.get("procrastinacao_min", 3) or 3)) * 60
        if self.seg >= limite and (self.ultimo_aviso is None or now - self.ultimo_aviso >= self.REPETIR):
            self.avisos += 1
            self.ultimo_aviso = now
            return ("procrastinando", self.onde, self.seg, self.avisos)
        return None


def is_blender(title, exe, exigir_processo=True):
    if "blender" not in (title or "").lower():
        return False
    if exe:
        return "blender" in os.path.basename(exe).lower() or not exigir_processo
    return True


# ------------------------------------------------------------------ adicionar rapido
_DIAS = {"seg": 0, "segunda": 0, "ter": 1, "terca": 1, "qua": 2, "quarta": 2, "qui": 3, "quinta": 3,
         "sex": 4, "sexta": 4, "sab": 5, "sabado": 5, "dom": 6, "domingo": 6}
_TIPO_ALIAS = {"modelo": "modelo", "modelagem": "modelo", "rig": "rig", "rigging": "rig", "textura": "textura",
               "texturizacao": "textura", "render": "render", "animacao": "animação", "anim": "animação",
               "cenario": "cenário", "personagem": "personagem", "char": "personagem"}


_MOEDA_ALIAS = {"usd": "USD", "dolar": "USD", "dolares": "USD", "us$": "USD", "u$": "USD", "$": "USD",
                "robux": "ROBUX", "rbx": "ROBUX", "reais": "BRL", "real": "BRL", "brl": "BRL", "r$": "BRL"}


def _plain(w):
    t = unicodedata.normalize("NFKD", w.lower())
    return "".join(ch for ch in t if not unicodedata.combining(ch)).strip(".,;")


def parse_quick(text, ref=None):
    """'Ana dragao 850 sexta 12h' -> dict da comissao.

    1a palavra = cliente; R$/numero grande = valor; '12h' / '3h30' = horas; 'sexta', 'amanha', '15/12', '+3' = prazo;
    'rig', 'render'... = tipo; o resto = descricao. Apelido = 1a palavra da descricao.
    """
    ref = ref or today()
    words = (text or "").split()
    if not words:
        raise ValueError("Escreva algo como: Ana dragão 850 sexta 12h")
    out = {"cliente": words[0].strip(",;"), "descricao": "", "tipo": "modelo", "valor": 0.0, "prazo": "",
           "horas_est": 0.0, "apelido": ""}
    out["moeda"] = "BRL"
    desc, tipo_set = [], False
    resto = words[1:]
    for i, w in enumerate(resto):
        p = _plain(w)
        if not p:
            continue
        if p in _MOEDA_ALIAS:                       # "usd", "dolar", "robux", "reais" soltos
            out["moeda"] = _MOEDA_ALIAS[p]
            continue
        mm = re.fullmatch(r"(us\$|u\$|\$|r\$)?([\d.,]*\d)(usd|dolar(?:es)?|robux|rbx|reais|brl)?", p)
        nxt = _plain(resto[i + 1]) if i + 1 < len(resto) else ""
        if mm and not out["valor"] and (mm.group(1) or mm.group(3) or nxt in _MOEDA_ALIAS):
            moeda = _MOEDA_ALIAS.get(mm.group(1) or mm.group(3) or nxt, "BRL")
            try:
                v = float(re.sub(r"[.,]", "", mm.group(2))) if moeda == "ROBUX" else parse_money(mm.group(2))
            except ValueError:
                v = 0
            if v > 0:
                out["valor"], out["moeda"] = v, moeda
                continue
        if re.fullmatch(r"r\$\s*[\d.,]+|[\d.]+,\d{2}|\d{2,}(?:[.,]\d+)?", p) and not out["valor"] \
                and not re.fullmatch(r"\d{1,2}[/.\-]\d{1,2}([/.\-]\d{2,4})?", p):
            v = parse_money(p.replace("r$", ""))
            if v >= 30 or p.startswith("r$"):
                out["valor"] = v
                continue
        if re.fullmatch(r"\d+([.,]\d+)?h(\d{1,2})?(min|m)?|\d+min", p):
            out["horas_est"] = parse_hours(p.replace(",", "."))
            continue
        if p in _DIAS:
            n = (_DIAS[p] - ref.weekday()) % 7 or 7
            out["prazo"] = (ref + dt.timedelta(days=n)).isoformat()
            continue
        if p in ("hoje", "amanha") or re.fullmatch(r"\+\d+d?|\d{1,2}/\d{1,2}(/\d{2,4})?", p):
            out["prazo"] = parse_date(p, ref)
            continue
        if p in _TIPO_ALIAS and not tipo_set:
            out["tipo"], tipo_set = _TIPO_ALIAS[p], True
            if not desc:
                desc.append(w)      # "rig" tambem descreve o servico
            continue
        if re.fullmatch(r"\d+([.,]\d+)?", p) and not out["horas_est"]:
            out["horas_est"] = float(p.replace(",", "."))   # numero pequeno solto = horas
            continue
        desc.append(w)
    out["descricao"] = " ".join(desc)
    if desc:
        out["apelido"] = re.sub(r"[^a-z0-9]", "", _plain(desc[0] if not tipo_set or len(desc) == 1 else desc[-1]))
    return out


# ------------------------------------------------------------------ dados
class Store:
    """dados.json: comissoes (fila + feitas), comissao atual e horas por dia."""

    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()
        self.data = {"versao": 1, "comissoes": [], "atual_id": None, "dias": {}}
        if os.path.exists(path):
            loaded = load_json(path, {})
            self.data.update(loaded)
        self.dirty = False

    def save(self):
        with self.lock:
            atomic_write_json(self.path, self.data)
            self.dirty = False

    # ---- consultas
    @property
    def comissoes(self):
        return self.data["comissoes"]

    def get(self, cid):
        for c in self.comissoes:
            if c["id"] == cid:
                return c
        return None

    def fila(self):
        return [c for c in self.comissoes if c.get("status") == "fila"]

    def feitas(self):
        done = [c for c in self.comissoes if c.get("status") == "feito"]
        return sorted(done, key=lambda c: c.get("concluido") or "", reverse=True)

    def atual(self):
        c = self.get(self.data.get("atual_id"))
        if c and c.get("status") == "fila":
            return c
        fila = self.fila()
        self.data["atual_id"] = fila[0]["id"] if fila else None
        return fila[0] if fila else None

    def proximo(self, depois_de=None):
        a = depois_de or self.atual()
        for c in self.fila():
            if a is None or c["id"] != a["id"]:
                return c
        return None

    def dia(self, d=None, create=False):
        k = day_key(d) if not isinstance(d, str) else d
        dias = self.data["dias"]
        if k not in dias:
            if not create:
                return {"total": 0, "por": {}, "meta": 0}
            dias[k] = {"total": 0, "por": {}, "meta": 0}
        return dias[k]

    # ---- alteracoes
    def add(self, **fields):
        with self.lock:
            c = {"id": uuid.uuid4().hex[:10], "cliente": "", "descricao": "", "tipo": "modelo", "valor": 0.0,
                 "moeda": "BRL", "prazo": "", "horas_est": 0.0, "apelido": "", "status": "fila", "segundos": 0.0,
                 "criado": dt.datetime.now().isoformat(timespec="seconds"), "concluido": None, "origem": None}
            c.update(fields)
            self.comissoes.append(c)
            if not self.data.get("atual_id"):
                self.data["atual_id"] = c["id"]
            self.dirty = True
            return c

    def update(self, cid, **fields):
        with self.lock:
            c = self.get(cid)
            if c:
                c.update(fields)
                self.dirty = True
            return c

    def remove(self, cid):
        with self.lock:
            self.data["comissoes"] = [c for c in self.comissoes if c["id"] != cid]
            if self.data.get("atual_id") == cid:
                self.data["atual_id"] = None
                self.atual()
            self.dirty = True

    def move(self, cid, delta):
        """Sobe (-1) ou desce (+1) na fila."""
        with self.lock:
            fila = self.fila()
            ids = [c["id"] for c in fila]
            if cid not in ids:
                return False
            i = ids.index(cid)
            j = i + delta
            if not 0 <= j < len(fila):
                return False
            lst = self.comissoes
            a, b = lst.index(fila[i]), lst.index(fila[j])
            lst[a], lst[b] = lst[b], lst[a]
            self.dirty = True
            return True

    def set_atual(self, cid):
        with self.lock:
            c = self.get(cid)
            if c and c.get("status") == "fila":
                self.data["atual_id"] = cid
                self.dirty = True

    def add_time(self, cid, sec, d=None, fase=""):
        if sec <= 0:
            return
        with self.lock:
            c = self.get(cid)
            if not c:
                return
            c["segundos"] = c.get("segundos", 0) + sec
            rec = self.dia(d, create=True)
            rec["total"] += sec
            rec["por"][cid] = rec["por"].get(cid, 0) + sec
            if fase:
                rec.setdefault("fases", {})[fase] = rec.get("fases", {}).get(fase, 0) + sec
            self.dirty = True

    def concluir(self, cid, origem="manual"):
        """Marca feito e avanca a fila. Retorna um 'snapshot' pra desfazer."""
        with self.lock:
            c = self.get(cid)
            if not c or c.get("status") != "fila":
                return None
            snap = {"cid": cid, "atual_id": self.data.get("atual_id"), "pos": self.comissoes.index(c)}
            c["status"] = "feito"
            c["concluido"] = dt.datetime.now().isoformat(timespec="seconds")
            c["origem"] = origem
            if self.data.get("atual_id") == cid:
                self.data["atual_id"] = None
            self.atual()
            self.dirty = True
            return snap

    def desfazer(self, snap):
        with self.lock:
            c = self.get(snap["cid"])
            if not c:
                return False
            c["status"], c["concluido"], c["origem"] = "fila", None, None
            self.data["atual_id"] = snap["atual_id"]
            self.dirty = True
            return True

    def reabrir(self, cid):
        with self.lock:
            c = self.get(cid)
            if c:
                c["status"], c["concluido"], c["origem"] = "fila", None, None
                self.dirty = True


# ------------------------------------------------------------------ timer automatico
class Tracker:
    """Conta tempo so com um app de trabalho em foco (Blender, Substance, ZBrush...) e sem ocio.

    Segundos com 'ocio curto' (sem input ha mais de COMMIT_IDLE s) ficam pendentes:
    se a pessoa voltar a mexer antes do limite, contam (estava pensando/olhando o modelo);
    se passar do limite de ocio, sao descartados (saiu do PC).
    """

    COMMIT_IDLE = 5.0
    MAX_DT = 5.0

    def __init__(self, store, cfg):
        self.store, self.cfg = store, cfg
        self.pending = {}             # (cid, fase) -> segundos
        self.last = None
        self.estado = "fora"          # ativo | ocioso | fora | sem_comissao
        self.cid = None               # comissao contando agora
        self.pelo_arquivo = False     # True se achou pelo nome do arquivo
        self.titulo = ""
        self.classe = {"tipo": "nada", "nome": "", "fase": "", "verbo": ""}
        self.app_nome = "Blender"     # ultimo app de trabalho em foco
        self.fase = "modelagem"
        self.verbo = "modelando"

    def pending_for(self, cid):
        return sum(v for (c, _f), v in self.pending.items() if c == cid)

    def commit(self, d=None):
        for (cid, fase), sec in self.pending.items():
            self.store.add_time(cid, sec, d, fase)
        self.pending.clear()

    def tick(self, now, titulo, exe, idle, d=None):
        dt_ = 0.0 if self.last is None else max(0.0, min(now - self.last, self.MAX_DT))
        self.last = now
        self.titulo = titulo
        limite = float(self.cfg.get("ocio_seg", 120))
        if idle < self.COMMIT_IDLE:
            self.commit(d)
        self.classe = classificar(titulo, exe, self.cfg)
        if self.classe["tipo"] != "trabalho":
            self.estado = "fora"
            return self.estado
        self.app_nome, self.fase, self.verbo = self.classe["nome"], self.classe["fase"], self.classe["verbo"]
        if idle >= limite:
            self.pending.clear()
            self.estado = "ocioso"
            return self.estado
        fila = self.store.fila()
        c = match_commission(titulo, fila)
        self.pelo_arquivo = c is not None
        c = c or self.store.atual()
        if not c:
            self.estado, self.cid = "sem_comissao", None
            return self.estado
        self.estado, self.cid = "ativo", c["id"]
        if idle < self.COMMIT_IDLE:
            self.store.add_time(c["id"], dt_, d, self.fase)
        else:
            k = (c["id"], self.fase)
            self.pending[k] = self.pending.get(k, 0.0) + dt_
        return self.estado


# ------------------------------------------------------------------ projeto aberto no Blender
def ler_blender_status(path, agora=None, max_idade=60.0):
    """blender_status.json (escrito pelo add-on a cada 10 s). None se nao existe, velho ou quebrado."""
    try:
        with open(path, encoding="utf-8") as f:
            st = json.load(f)
        if not isinstance(st, dict):
            return None
        agora = time.time() if agora is None else agora
        if agora - float(st.get("quando") or 0) > max_idade:
            return None
        tris = st.get("tris")
        return {"arquivo": str(st.get("arquivo") or ""), "projeto": str(st.get("projeto") or ""),
                "tris": int(tris) if isinstance(tris, (int, float)) and not isinstance(tris, bool) else None,
                "objetos": int(st.get("objetos") or 0), "modo": str(st.get("modo") or ""),
                "blender": str(st.get("blender") or "")}
    except Exception:
        return None


def chave_projeto(st):
    """Chave do projeto pessoal: caminho do .blend (minusculo) ou o nome. "" = arquivo nao salvo."""
    if not st:
        return ""
    if st.get("arquivo"):
        return os.path.normcase(os.path.abspath(st["arquivo"])).lower()
    return (st.get("projeto") or "").strip().lower()


class Projetos:
    """projetos.json: segundos de foco por projeto pessoal (fora das comissoes)."""

    SALVAR_A_CADA = 60.0

    def __init__(self, path):
        self.path = path
        self.seg = {}
        try:
            d = load_json(path, {})
            if isinstance(d.get("segundos"), dict):
                self.seg = {str(k): float(v) for k, v in d["segundos"].items() if isinstance(v, (int, float))}
        except Exception:
            pass
        self.dirty = False
        self.salvo = time.monotonic()

    def get(self, chave):
        return int(self.seg.get(chave, 0)) if chave else 0

    def add(self, chave, sec):
        if chave and sec > 0:
            self.seg[chave] = self.seg.get(chave, 0.0) + sec
            self.dirty = True

    def save(self, forcar=True, agora=None):
        agora = time.monotonic() if agora is None else agora
        if not self.dirty or (not forcar and agora - self.salvo < self.SALVAR_A_CADA):
            return False
        try:
            atomic_write_json(self.path, {"versao": 1, "segundos": self.seg})
            self.dirty = False
        except OSError:
            pass
        self.salvo = agora
        return True


# ------------------------------------------------------------------ metas
def dias_uteis(inicio, fim, dias_trabalho):
    """Quantos dias de trabalho de inicio ate fim (inclusive)."""
    n, d = 0, inicio
    if fim < inicio:
        return 0
    total = (fim - inicio).days + 1
    if total > 3660:
        total = 3660
    for i in range(total):
        if (inicio + dt.timedelta(days=i)).weekday() in dias_trabalho:
            n += 1
    return n


def calc_metas(store, cfg, hoje=None):
    """Horas por dia necessarias pra cumprir todos os prazos da fila.

    Usa o 'restante no comeco do dia' (soma de volta o que ja foi feito hoje),
    assim a meta de hoje nao fica mudando enquanto voce trabalha.
    """
    hoje = hoje or today()
    dias_trab = set(cfg.get("dias_trabalho") or range(7))
    rec = store.dia(hoje)
    feito_hoje = rec["por"]
    itens, atrasados, sem_prazo = [], [], []
    for c in store.comissoes:
        if c.get("status") != "fila" and not (c.get("status") == "feito" and c["id"] in feito_hoje):
            continue
        est = float(c.get("horas_est") or 0) * 3600
        antes_de_hoje = c.get("segundos", 0) - feito_hoje.get(c["id"], 0)
        resto = max(0.0, est - antes_de_hoje)
        if c.get("status") == "feito":
            # concluida hoje: so o que foi trabalhado hoje conta pra meta de hoje
            resto = min(resto, feito_hoje.get(c["id"], 0))
        try:
            prazo = dt.date.fromisoformat(c.get("prazo") or "")
        except ValueError:
            prazo = None
        if prazo is None:
            sem_prazo.append(c)
            continue
        if prazo < hoje and c.get("status") == "fila":
            atrasados.append(c)
        itens.append((prazo, resto, c))
    itens.sort(key=lambda x: x[0])

    hoje_util = hoje.weekday() in dias_trab
    necessario, acum, critico, linhas = 0.0, 0.0, None, []
    for prazo, resto, c in itens:
        acum += resto
        dias = max(1, dias_uteis(hoje, max(prazo, hoje), dias_trab))
        ritmo = acum / dias
        linhas.append({"c": c, "prazo": prazo, "dias": (prazo - hoje).days, "resto": resto,
                       "dias_uteis": dias, "ritmo": ritmo})
        if ritmo > necessario:
            necessario, critico = ritmo, c

    meta = max(necessario, float(cfg.get("meta_minima_h") or 0) * 3600)
    return {
        "meta": meta if hoje_util else 0.0,
        "necessario": necessario,
        "folga": not hoje_util,
        "atrasados": atrasados,
        "risco": necessario > float(cfg.get("horas_max_dia") or 24) * 3600,
        "critico": critico,
        "linhas": linhas,
        "sem_prazo": sem_prazo,
    }


def sequencia(store, cfg, hoje=None):
    """Dias seguidos (de trabalho) batendo a meta. Hoje so conta se ja bateu."""
    hoje = hoje or today()
    dias_trab = set(cfg.get("dias_trabalho") or range(7))
    dias = store.data["dias"]
    if not dias:
        return 0
    primeiro = min(dt.date.fromisoformat(k) for k in dias)
    n = 0
    rec = dias.get(day_key(hoje))
    if rec and rec.get("meta", 0) > 0 and rec["total"] >= rec["meta"]:
        n += 1
    d = hoje - dt.timedelta(days=1)
    while d >= primeiro:
        rec = dias.get(day_key(d))
        if rec and rec.get("meta", 0) > 0:
            if rec["total"] >= rec["meta"]:
                n += 1
            else:
                break
        elif d.weekday() in dias_trab and not rec:
            break      # dia de trabalho sem nada registrado quebra a sequencia
        d -= dt.timedelta(days=1)
    return n


def resumo_historico(store, taxas=None):
    """Totais do historico. 'valor' e R$/hora em reais (US$ e Robux convertidos pelas taxas)."""
    feitas = store.feitas()
    horas = sum(c.get("segundos", 0) for c in feitas) / 3600
    valor = sum(em_reais(c.get("valor"), c.get("moeda"), taxas) for c in feitas)
    com_est = [c for c in feitas if c.get("horas_est")]
    no_prazo_est = sum(1 for c in com_est if c.get("segundos", 0) / 3600 <= float(c["horas_est"]))
    return {
        "qtd": len(feitas),
        "horas": horas,
        "valor": valor,
        "rph": valor / horas if horas > 0.01 else 0.0,
        "dentro_est": (no_prazo_est / len(com_est)) if com_est else None,
    }


def stats_diarios(store, n=371):
    """{'AAAA-MM-DD': segundos de foco} dos ultimos n dias (o mapa de quadradinhos do perfil)."""
    desde = (today() - dt.timedelta(days=n)).isoformat()
    return {k: int(r.get("total") or 0) for k, r in store.data.get("dias", {}).items()
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", k) and k >= desde and r.get("total")}


def stats_mensais(store):
    """Por mes (AAAA-MM): tempo de foco no Blender, comissoes entregues e faturamento por moeda.
    E o que o app manda para o ranking."""
    out = {}

    def mes(k):
        return out.setdefault(k, {"foco_seg": 0, "entregas": 0, "faturamento": {m: 0.0 for m in MOEDAS}})
    for k, rec in store.data.get("dias", {}).items():
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", k) and rec.get("total"):
            mes(k[:7])["foco_seg"] += int(rec["total"])
    for c in store.feitas():
        k = (c.get("concluido") or "")[:7]
        if not re.fullmatch(r"\d{4}-\d{2}", k):
            continue
        r = mes(k)
        r["entregas"] += 1
        moeda = c.get("moeda") if c.get("moeda") in MOEDAS else "BRL"
        r["faturamento"][moeda] = round(r["faturamento"][moeda] + float(c.get("valor") or 0), 2)
    return out


# ------------------------------------------------------------------ eventos do add-on
def read_events(folder):
    """Le e apaga os eventos .json escritos pelo add-on do Blender."""
    out = []
    if not folder or not os.path.isdir(folder):
        return out
    for name in sorted(os.listdir(folder)):
        if not name.lower().endswith(".json"):
            continue
        p = os.path.join(folder, name)
        try:
            with open(p, encoding="utf-8") as f:
                ev = json.load(f)
            os.remove(p)
            if isinstance(ev, dict):
                out.append(ev)
        except (OSError, ValueError):
            try:   # arquivo quebrado: tira do caminho pra nao travar a fila
                if time.time() - os.path.getmtime(p) > 30:
                    os.replace(p, p + ".ruim")
            except OSError:
                pass
    return out


# ------------------------------------------------------------------ pasta de entregas
IGNORAR_EXT = (".tmp", ".part", ".crdownload", ".partial", ".blend1", ".blend@", ".ini", ".db")


class FolderWatcher:
    """Avisa de arquivos NOVOS na pasta de entregas (so depois que o tamanho parar de mudar)."""

    def __init__(self):
        self.folder = None
        self.known = {}      # caminho -> (tamanho, mtime) ja vistos/avisados
        self.growing = {}    # caminho -> tamanho na ultima olhada

    def _list(self, folder):
        files = {}
        base_depth = folder.rstrip("\\/").count(os.sep)
        for root, dirs, names in os.walk(folder):
            if root.count(os.sep) - base_depth >= 2:
                dirs[:] = []
            for n in names:
                if n.startswith(("~", ".")) or n.lower().endswith(IGNORAR_EXT):
                    continue
                p = os.path.join(root, n)
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                files[p] = (st.st_size, st.st_mtime)
        return files

    def scan(self, folder):
        if not folder or not os.path.isdir(folder):
            self.folder = None
            return []
        files = self._list(folder)
        if folder != self.folder:      # primeira olhada: o que ja existe nao conta
            self.folder = folder
            self.known = files
            self.growing = {}
            return []
        novos = []
        for p, (size, mtime) in files.items():
            if p in self.known and self.known[p] == (size, mtime):
                continue
            if self.growing.get(p) == size:
                novos.append(p)
                self.known[p] = (size, mtime)
                self.growing.pop(p, None)
            else:
                self.growing[p] = size
        return novos


# ------------------------------------------------------------------ Discord
def valid_webhook(url):
    return isinstance(url, str) and url.startswith((
        "https://discord.com/api/webhooks/",
        "https://discordapp.com/api/webhooks/",
        "https://ptb.discord.com/api/webhooks/",
        "https://canary.discord.com/api/webhooks/"))


def post_webhook(url, payload, timeout=10):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST", headers={
        "Content-Type": "application/json",
        "User-Agent": "DiscordBot (comissoes_3d, 1.0)",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status


def send_webhook_async(url, title, fields, on_done=None, color=0xE0182D):
    def run():
        payload = {"username": "RADEON", "embeds": [{
            "title": title, "color": color,
            "fields": [{"name": k, "value": v, "inline": True} for k, v in fields],
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z",
        }]}
        msg = "enviado"
        for _ in range(3):
            try:
                post_webhook(url, payload)
                msg = f"enviado {time.strftime('%H:%M')}"
                break
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    time.sleep(2)
                    continue
                msg = f"erro {e.code}"
                break
            except Exception:
                msg = "erro de conexão"
                time.sleep(2)
        if on_done:
            on_done(msg)

    threading.Thread(target=run, daemon=True).start()


# ------------------------------------------------------------------ n8n (automacoes)
N8N_EVENTOS = {
    "teste": "teste do botão em Ajustes",
    "comissao_adicionada": "comissão nova na fila (app, adicionar rápido ou n8n)",
    "comissao_entregue": "comissão entregue",
    "comissao_desfeita": "entrega desfeita (voltou pra fila)",
    "entrega_detectada": "render/export/pasta de entregas pediu confirmação",
    "meta_batida": "meta do dia batida",
    "subiu_ranking": "subiu de posição no ranking",
    "procrastinando": "abriu outra coisa no meio do trabalho (YouTube, WhatsApp...) e levou bronca",
}


def valid_n8n(url):
    p = urllib.parse.urlparse((url or "").strip())
    return p.scheme in ("http", "https") and bool(p.hostname) and not valid_webhook(url)


def comissao_json(c, taxas=None):
    """Comissao em JSON limpo (o que o n8n recebe)."""
    if not c:
        return None
    seg = float(c.get("segundos") or 0)
    valor, moeda = float(c.get("valor") or 0), c.get("moeda") or "BRL"
    brl = em_reais(valor, moeda, taxas)
    return {"id": c.get("id"), "cliente": c.get("cliente") or "", "descricao": c.get("descricao") or "",
            "tipo": c.get("tipo") or "", "valor": valor, "moeda": moeda, "valor_texto": fmt_valor(valor, moeda),
            "valor_brl": round(brl, 2), "prazo": c.get("prazo") or "", "horas_estimadas": float(c.get("horas_est") or 0),
            "horas_trabalhadas": round(seg / 3600, 2),
            "reais_por_hora": round(brl / (seg / 3600), 2) if seg > 36 else None,
            "apelido": c.get("apelido") or "", "status": c.get("status") or "", "criado": c.get("criado"),
            "concluido": c.get("concluido"), "origem": c.get("origem")}


def comissao_de_entrada(d, ref=None):
    """Dados vindos de fora (n8n) -> campos de Store.add. Aceita {"texto": "Ana dragao 850 sexta 12h"} e/ou campos."""
    if not isinstance(d, dict):
        raise ValueError("comissão inválida")
    out = parse_quick(str(d["texto"])[:200], ref) if str(d.get("texto") or "").strip() else {}
    for k in ("cliente", "descricao", "apelido"):
        if str(d.get(k) or "").strip():
            out[k] = str(d[k]).strip()[:120 if k == "descricao" else 60]
    if str(d.get("tipo") or "").strip():
        t = _plain(str(d["tipo"]))
        out["tipo"] = _TIPO_ALIAS.get(t, t if t in TIPOS else "outro")
    if d.get("valor") not in (None, ""):
        v = d["valor"]
        out["valor"] = max(0.0, float(v) if isinstance(v, (int, float)) else parse_money(str(v)))
    if str(d.get("moeda") or "").strip():
        m = str(d["moeda"]).strip()
        out["moeda"] = m.upper() if m.upper() in MOEDAS else _MOEDA_ALIAS.get(_plain(m), "BRL")
    if str(d.get("prazo") or "").strip():
        out["prazo"] = parse_date(str(d["prazo"]).strip()[:10] if re.fullmatch(r"\d{4}-\d\d-\d\dT.*", str(d["prazo"]))
                                  else str(d["prazo"]), ref)
    h = d.get("horas", d.get("horas_est"))
    if h not in (None, ""):
        out["horas_est"] = max(0.0, float(h) if isinstance(h, (int, float)) else parse_hours(str(h)))
    if not (out.get("cliente") or out.get("descricao")):
        raise ValueError("Mande pelo menos cliente ou descricao (ou texto).")
    out.setdefault("cliente", "")
    out.setdefault("descricao", "")
    if not out.get("apelido") and out.get("descricao"):
        out["apelido"] = re.sub(r"[^a-z0-9]", "", _plain(out["descricao"].split()[0]))
    out["moeda"] = out.get("moeda") if out.get("moeda") in MOEDAS else "BRL"
    return out


def send_n8n_async(url, evento, dados, segredo="", usuario="", on_done=None):
    """POST JSON pro webhook do n8n (em thread). on_done(msg)."""
    corpo = {"app": "RADEON", "versao": 1, "evento": evento,
             "quando": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
             "usuario": usuario or "", "dados": dados or {}}

    def run():
        h = {"Content-Type": "application/json", "User-Agent": "RADEON-App/1.0"}
        if segredo:
            h["X-RADEON-Segredo"] = segredo
        msg = "erro de conexão"
        for tent in range(3):
            try:
                req = urllib.request.Request(url, data=json.dumps(corpo, ensure_ascii=False).encode("utf-8"),
                                             method="POST", headers=h)
                with urllib.request.urlopen(req, timeout=10) as r:
                    msg = f"{evento} enviado {time.strftime('%H:%M')} (HTTP {r.status})"
                break
            except urllib.error.HTTPError as e:
                with e:
                    msg = f"{evento}: o n8n respondeu erro {e.code}" + (
                        " (o fluxo está ativo? em teste use a URL de teste e clique Listen)" if e.code == 404 else "")
                if e.code < 500:
                    break
            except Exception:
                msg = f"{evento}: não consegui falar com o n8n"
            time.sleep(1.5 * (tent + 1))
        if on_done:
            on_done(msg)

    threading.Thread(target=run, daemon=True).start()

