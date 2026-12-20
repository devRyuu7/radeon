"""Add-on do Blender que avisa o app "Comissoes 3D".

Escreve um evento .json numa pasta compartilhada quando:
  - um render termina (F12 / Ctrl+F12)            -> tipo "render"
  - voce exporta (FBX, glTF, OBJ, USD, STL...)     -> tipo "export"
  - voce clica em "Marcar como entregue"           -> tipo "entregue" (conclui na hora)
  - voce clica em "Testar conexao"                 -> tipo "teste"

O app le a pasta e decide (perguntar / concluir sozinho / ignorar).
Tambem publica a cada 10 s o que esta aberto (projeto, triangulos, modo) em
%APPDATA%\\Comissoes3D\\blender_status.json, para o Discord Rich Presence do app.
Instalar: Edit > Preferences > Add-ons > (seta no canto) > Install from Disk... > este arquivo.
"""

bl_info = {
    "name": "RADEON (conector)",
    "author": "RADEON",
    "version": (1, 3, 1),
    "blender": (3, 0, 0),
    "location": "Vista 3D > barra lateral (N) > aba RADEON",
    "description": "Avisa o app RADEON quando um render termina, quando algo é exportado "
                   "ou quando você marca a comissão como entregue",
    "category": "System",
}

import json
import os
import re
import time
import types
import uuid

import bpy
from bpy.app.handlers import persistent
from bpy.props import BoolProperty, StringProperty


def default_dir():
    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    return os.path.join(base, "Comissoes3D", "eventos")


# ------------------------------------------------------------------ preferencias
class C3D_Preferences(bpy.types.AddonPreferences):
    bl_idname = __name__

    pasta: StringProperty(
        name="Pasta de eventos",
        description="Mesma pasta configurada no app (vazio = %APPDATA%\\Comissoes3D\\eventos)",
        subtype="DIR_PATH", default="")
    no_render: BoolProperty(name="Avisar quando o render terminar", default=True)
    no_export: BoolProperty(name="Avisar quando exportar", default=True)
    abrir_app: BoolProperty(name="Abrir o RADEON junto com o Blender", default=True,
                            description="Quando o Blender abre, o RADEON abre (ou aparece na frente) sozinho")

    def draw(self, context):
        col = self.layout.column()
        col.prop(self, "pasta")
        col.label(text="Pasta em uso: " + events_dir())
        col.prop(self, "no_render")
        col.prop(self, "no_export")
        col.prop(self, "abrir_app")
        col.operator("comissoes.abrir_app", icon="WINDOW")
        col.operator("comissoes.testar", icon="PLUGIN")


def prefs():
    try:
        a = bpy.context.preferences.addons.get(__name__)
        return a.preferences if a else None
    except Exception:
        return None


def events_dir():
    p = prefs()
    if p and p.pasta.strip():
        return bpy.path.abspath(p.pasta.strip())
    return default_dir()


def write_event(tipo, **extra):
    """Grava o evento de forma atomica (.tmp -> .json) pro app nao ler arquivo pela metade."""
    folder = events_dir()
    os.makedirs(folder, exist_ok=True)
    arquivo = bpy.data.filepath
    ev = {
        "versao": 1,
        "tipo": tipo,
        "arquivo": arquivo,
        "nome_blend": os.path.basename(arquivo),
        "quando": time.time(),
        "blender": bpy.app.version_string,
    }
    ev.update(extra)
    name = f"{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}_{tipo}.json"
    tmp = os.path.join(folder, name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(ev, f, ensure_ascii=False, indent=1)
    os.replace(tmp, os.path.join(folder, name))
    print(f"[Comissoes 3D] evento '{tipo}' -> {name}")
    return os.path.join(folder, name)


# ------------------------------------------------------------------ render
@persistent
def on_render_complete(scene, *args):
    p = prefs()
    if p and not p.no_render:
        return
    try:
        write_event("render",
                    saida=bpy.path.abspath(scene.render.filepath),
                    frame=scene.frame_current,
                    frames=[scene.frame_start, scene.frame_end],
                    cena=scene.name)
    except Exception as e:
        print("[Comissoes 3D] erro no evento de render:", e)


# ------------------------------------------------------------------ export
# O Blender nao tem um "handler de export". Entao:
#  1) exportadores feitos em Python (FBX, glTF, ...): embrulhamos o execute() deles;
#  2) exportadores em C (OBJ, USD, STL, PLY, Alembic...): olhamos o historico de operadores.
_wrapped = {}           # nome da classe -> execute original
_seen_ops = set()
_last_export = [None, 0.0]


def _formato(idname):
    s = idname.lower()
    for key, nome in (("fbx", "FBX"), ("gltf", "glTF"), ("obj", "OBJ"), ("usd", "USD"), ("stl", "STL"),
                      ("ply", "PLY"), ("abc", "Alembic"), ("alembic", "Alembic"), ("x3d", "X3D"),
                      ("svg", "SVG"), ("collada", "DAE"), ("dae", "DAE")):
        if key in s:
            return nome
    return idname


def _on_export(idname, filepath=""):
    p = prefs()
    if p and not p.no_export:
        return
    key = filepath or idname
    if _last_export[0] == key and time.time() - _last_export[1] < 3:
        return
    _last_export[:] = [key, time.time()]
    try:
        write_event("export", operador=idname, formato=_formato(idname), saida=filepath or "")
    except Exception as e:
        print("[Comissoes 3D] erro no evento de export:", e)


def _make_execute(orig, idname):
    def execute(self, context):
        res = orig(self, context)
        try:
            if "FINISHED" in res:
                _on_export(idname, getattr(self, "filepath", "") or "")
        except Exception:
            pass
        return res
    execute._c3d_orig = orig
    return execute


# exportadores que nao sao "entrega" (atalhos, layout de UV, keying sets...)
_SKIP = ("PREFERENCES_OT", "ANIM_OT_keying_set", "UV_OT_export_layout", "WM_OT_collection_export_all")


def wrap_python_exporters():
    for name in dir(bpy.types):
        if "_OT_" not in name or "export" not in name.lower() or name in _wrapped or name.startswith(_SKIP):
            continue
        cls = getattr(bpy.types, name, None)
        ex = getattr(cls, "execute", None) if cls else None
        if not isinstance(ex, types.FunctionType) or getattr(ex, "_c3d_orig", None):
            continue      # operador em C (sem execute em Python) ou ja embrulhado
        own = "execute" in cls.__dict__
        try:
            cls.execute = _make_execute(ex, name)
            _wrapped[name] = (cls, ex if own else None)
        except Exception:
            pass


def unwrap_python_exporters():
    for name, (cls, ex) in list(_wrapped.items()):
        try:
            if ex:
                cls.execute = ex
            else:
                del cls.execute     # era herdado da classe base: volta a usar o dela
        except Exception:
            pass
    _wrapped.clear()


def check_operator_history():
    try:
        wm = bpy.context.window_manager
        ops = list(wm.operators) if wm else []
    except Exception:
        return
    for op in ops:
        ptr = op.as_pointer()
        if ptr in _seen_ops:
            continue
        _seen_ops.add(ptr)
        idname = op.bl_idname
        if "export" in idname.lower() and idname not in _wrapped:
            try:
                fp = getattr(op.properties, "filepath", "") or ""
            except Exception:
                fp = ""
            _on_export(idname, fp)


# exportadores em C (wm.obj_export, wm.stl_export...): o Blender guarda o ultimo arquivo usado
_c_last = {}
_start = [time.time()]


def _c_export_ops():
    try:
        return [f"wm.{n}" for n in dir(bpy.ops.wm) if "export" in n and n != "collection_export_all"]
    except Exception:
        return []


def _last_file(opid):
    try:
        props = bpy.context.window_manager.operator_properties_last(opid)
        fp = bpy.path.abspath(getattr(props, "filepath", "") or "") if props else ""
    except Exception:
        return None
    if not fp:
        return None
    try:
        return (fp, os.path.getmtime(fp))
    except OSError:
        return (fp, 0.0)


def snapshot_c_exports():
    _start[0] = time.time()
    for op in _c_export_ops():
        _c_last[op] = _last_file(op)


def check_c_exports():
    for op in _c_export_ops():
        cur = _last_file(op)
        if cur and cur[1] and cur != _c_last.get(op) and cur[1] >= _start[0] - 1:
            _on_export(op, cur[0])
        _c_last[op] = cur


def _mark_history_seen():
    try:
        for op in bpy.context.window_manager.operators:
            _seen_ops.add(op.as_pointer())
    except Exception:
        pass


def _timer():
    wrap_python_exporters()     # pega exportadores de add-ons ligados depois
    check_operator_history()
    check_c_exports()
    return 2.0


# ---- carregamento de arquivo: scene.statistics() le a malha de edicao, que ainda nao existe dentro do load_post.
# Num arquivo salvo em Edit Mode isso fechava o Blender (access violation, que o try/except nao pega).
ESPERA_CARREGAR = 0.65             # s depois do load_post ate poder usar scene.statistics()
ESPERA_FALHOU = 10.0               # se a abertura falhar (sem load_post), libera sozinho depois disso
_pronto_em = [0.0]                 # time.monotonic() a partir do qual a cena pode ser lida


def _carregando():
    return time.monotonic() < _pronto_em[0]


def _cancelar_status_adiado():
    if bpy.app.timers.is_registered(_status_apos_carregar):
        bpy.app.timers.unregister(_status_apos_carregar)


def _status_apos_carregar():
    """Roda uma vez, com a cena ja pronta. O timer e unico: abrir outro arquivo recomeca a espera."""
    try:
        _pronto_em[0] = 0.0
        if getattr(bpy.context, "scene", None) is not None:
            escrever_status(forcar=True)
    except Exception as e:
        print("[RADEON] nao consegui atualizar o status:", e)
    return None


@persistent
def on_load_pre(*args):
    _pronto_em[0] = time.monotonic() + ESPERA_FALHOU
    _cancelar_status_adiado()


@persistent
def on_load_post(*args):
    _pronto_em[0] = time.monotonic() + ESPERA_CARREGAR
    _seen_ops.clear()
    _mark_history_seen()
    snapshot_c_exports()
    if not bpy.app.background:
        _cancelar_status_adiado()
        bpy.app.timers.register(_status_apos_carregar, first_interval=ESPERA_CARREGAR)


@persistent
def on_save_post(*args):
    if not bpy.app.background:
        escrever_status(forcar=True)


# ------------------------------------------------------------------ painel
class COMISSOES_OT_entregue(bpy.types.Operator):
    bl_idname = "comissoes.entregue"
    bl_label = "Marcar como entregue"
    bl_description = "Avisa o app RADEON que esta comissão foi entregue (conclui e avança a fila)"

    def execute(self, context):
        try:
            write_event("entregue")
        except Exception as e:
            self.report({"ERROR"}, f"Não consegui avisar o app: {e}")
            return {"CANCELLED"}
        self.report({"INFO"}, "RADEON: entregue! Veja o próximo serviço no overlay.")
        return {"FINISHED"}


class COMISSOES_OT_testar(bpy.types.Operator):
    bl_idname = "comissoes.testar"
    bl_label = "Testar conexão"
    bl_description = "Manda um evento de teste para o app RADEON"

    def execute(self, context):
        try:
            write_event("teste")
        except Exception as e:
            self.report({"ERROR"}, f"Erro: {e}")
            return {"CANCELLED"}
        self.report({"INFO"}, "Evento de teste enviado — deve aparecer no overlay em ~2 s.")
        return {"FINISHED"}


# ------------------------------------------------------------------ abrir o app junto com o Blender
MUTEX_APP = "Local\\Comissoes3D_single_instance"


def _pasta_app():
    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    return os.path.join(base, "Comissoes3D")


def radeon_aberto():
    if os.name != "nt":
        return False
    import ctypes
    k = ctypes.windll.kernel32
    h = k.OpenMutexW(0x00100000, False, MUTEX_APP)        # SYNCHRONIZE
    if h:
        k.CloseHandle(h)
        return True
    return False


def _como_abrir():
    """Como abrir o RADEON. Ordem: o RADEON.exe que o proprio app registrou (radeon_app.json) -> o RADEON
    instalado no lugar padrao do instalador -> qualquer outro comando registrado (copia de desenvolvimento)."""
    reg = None
    try:
        with open(os.path.join(_pasta_app(), "radeon_app.json"), encoding="utf-8") as f:
            info = json.load(f)
        cmd = info.get("cmd")
        # so aceita o proprio app: o exe do RADEON/Vertex sozinho, ou o electron.exe de desenvolvimento.
        # (um comando qualquer escrito nesse arquivo rodaria toda vez que o Blender abrisse)
        nome = os.path.basename(str(cmd[0])).lower() if isinstance(cmd, list) and cmd else ""
        ok = (len(cmd) == 1 and nome in ("radeon.exe", "vertex.exe")) or (len(cmd) == 2 and nome == "electron.exe") \
            if nome else False
        if ok and all(isinstance(x, str) for x in cmd) and os.path.exists(cmd[0]):
            reg = (cmd, info.get("pasta") or os.path.dirname(cmd[0]))
    except (OSError, ValueError, AttributeError):
        pass
    if reg and reg[0][0].lower().endswith("radeon.exe"):
        return reg
    exe = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "RADEON", "RADEON.exe")
    if os.path.exists(exe):
        return [exe], os.path.dirname(exe)
    return reg or (None, None)


def abrir_radeon():
    """Abre o RADEON (ou traz a janela pra frente se ja estiver aberto). Devolve uma mensagem."""
    if radeon_aberto():
        try:
            os.makedirs(_pasta_app(), exist_ok=True)
            with open(os.path.join(_pasta_app(), "mostrar.sinal"), "w", encoding="utf-8") as f:
                f.write(str(time.time()))
        except OSError:
            pass
        return "O RADEON já está aberto: trouxe pra frente."
    cmd, pasta = _como_abrir()
    if not cmd:
        return "Não achei o RADEON neste PC. Abra o app uma vez para ele se registrar."
    import subprocess
    flags = 0
    if os.name == "nt":
        flags = 0x00000008 | 0x00000200 | 0x08000000     # DETACHED | NEW_PROCESS_GROUP | NO_WINDOW
    subprocess.Popen(cmd, cwd=pasta, creationflags=flags, close_fds=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return "Abrindo o RADEON…"


def _abrir_ao_iniciar():
    try:
        p = prefs()
        if not bpy.app.background and (p is None or p.abrir_app):
            abrir_radeon()
    except Exception as e:
        print("[RADEON] não consegui abrir o app:", e)
    return None                                            # roda uma vez so


# ------------------------------------------------------------------ status para o Discord (blender_status.json)
STATUS_ARQUIVO = "blender_status.json"
STATUS_INTERVALO = 10.0            # s entre checagens
STATUS_HEARTBEAT = 30.0            # reescreve mesmo sem mudanca, pro app saber que o Blender esta vivo
LIMITE_POLIGONOS = 2_000_000       # acima disso o fallback por poligonos desiste (tris = None)

# numero com separador de milhar opcional: 1234 / 1,234 / 1.234 / 1 234 (espaco normal, nbsp ou fino)
_NUM = r"\d+(?:[.,'   ]\d{3})*"
# campo inteiro (um pedaco entre "|"): "Tris:12", "Tris 1,234", "Tris:12/34" (pega o total, depois da barra);
# traducoes ("Triangulos:", "Triângulos:") so com dois-pontos, pra nao confundir com nome de objeto
_RE_TRIS = re.compile(r"(?:Tris\s*:?|Tri[^\W\d_]*\s*:)\s*(" + _NUM + r")(?:\s*/\s*(" + _NUM + r"))?",
                      re.IGNORECASE)

_status_ultimo = {"conteudo": None, "quando": 0.0}


def _para_int(txt):
    digitos = re.sub(r"\D", "", txt or "")
    return int(digitos) if digitos else None


def tris_do_texto(stats):
    """Extrai o total de triangulos da string de scene.statistics(). None se nao achar."""
    if not stats:
        return None
    # de tras pra frente: os nomes (colecao / objeto ativo) vem no comeco e podem conter "Tris"
    for parte in reversed(str(stats).split("|")):
        m = _RE_TRIS.fullmatch(parte.strip())
        if m:
            return _para_int(m.group(2) or m.group(1))
    return None


def _tris_por_poligonos(scene, view_layer):
    """Fallback barato: por malha, tris = loops - 2*faces (= soma de (lados-2)); len() e O(1).
    Usa a malha original (sem modificadores). None se a cena passar de LIMITE_POLIGONOS faces."""
    total_tris = 0
    total_faces = 0
    for obj in scene.objects:
        if obj.type != "MESH" or obj.data is None:
            continue
        try:
            if view_layer is not None and not obj.visible_get(view_layer=view_layer):
                continue
        except Exception:
            pass
        me = obj.data
        faces = len(me.polygons)
        total_faces += faces
        if total_faces >= LIMITE_POLIGONOS:
            return None
        total_tris += max(0, len(me.loops) - 2 * faces)
    return total_tris


def _pode_usar_statistics(scene):
    """False enquanto o arquivo carrega ou se algum objeto esta em Edit Mode sem a malha de edicao pronta."""
    if _carregando():
        return False
    for obj in scene.objects:
        if obj.mode == "EDIT" and not getattr(obj.data, "is_editmode", True):
            return False
    return True


def contar_tris(context=None):
    ctx = context or bpy.context
    scene = getattr(ctx, "scene", None)
    view_layer = getattr(ctx, "view_layer", None)
    if scene is None:
        return None
    if view_layer is not None:
        try:
            if _pode_usar_statistics(scene):
                tris = tris_do_texto(scene.statistics(view_layer))
                if tris is not None:
                    return tris
        except Exception:
            pass
    try:
        return _tris_por_poligonos(scene, view_layer)
    except Exception:
        return None


def montar_status(context=None):
    """Dicionario do blender_status.json (contrato v1). Funcao pura: nao escreve nada."""
    ctx = context or bpy.context
    arquivo = ""
    try:
        arquivo = bpy.data.filepath or ""
        if arquivo:
            arquivo = os.path.abspath(bpy.path.abspath(arquivo))
    except Exception:
        pass
    projeto = ""
    if arquivo:
        projeto = os.path.splitext(os.path.basename(arquivo))[0]
    scene = getattr(ctx, "scene", None)
    objetos = 0
    try:
        if scene is not None:
            objetos = len(scene.objects)
    except Exception:
        pass
    modo = ""
    try:
        modo = ctx.mode or ""
    except Exception:
        pass
    return {
        "v": 1,
        "quando": time.time(),
        "pid": os.getpid(),
        "blender": bpy.app.version_string,
        "arquivo": arquivo,
        "projeto": projeto,
        "tris": contar_tris(ctx),
        "objetos": objetos,
        "modo": modo,
    }


def escrever_status(destino=None, forcar=False):
    """Grava o status de forma atomica (.tmp + os.replace) se mudou ou se passou o heartbeat.
    destino: caminho do .json (padrao %APPDATA%\\Comissoes3D\\blender_status.json). Nunca levanta."""
    try:
        st = montar_status()
        conteudo = {k: v for k, v in st.items() if k != "quando"}
        agora = time.time()
        if (not forcar and conteudo == _status_ultimo["conteudo"]
                and agora - _status_ultimo["quando"] < STATUS_HEARTBEAT):
            return False
        if destino is None:
            pasta = _pasta_app()
            os.makedirs(pasta, exist_ok=True)
            destino = os.path.join(pasta, STATUS_ARQUIVO)
        tmp = destino + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(st, f, ensure_ascii=False)
        os.replace(tmp, destino)
        _status_ultimo["conteudo"] = conteudo
        _status_ultimo["quando"] = agora
        return True
    except Exception as e:
        print("[RADEON] nao consegui gravar o status:", e)
        return False


def _timer_status():
    try:
        if not bpy.app.background and not _carregando():     # carregando: o _status_apos_carregar cuida
            escrever_status()
    except Exception:
        pass
    return STATUS_INTERVALO


class COMISSOES_OT_abrir_app(bpy.types.Operator):
    bl_idname = "comissoes.abrir_app"
    bl_label = "Abrir o RADEON"
    bl_description = "Abre o app RADEON (ou traz a janela pra frente)"

    def execute(self, context):
        try:
            msg = abrir_radeon()
        except Exception as e:
            self.report({"ERROR"}, f"Erro: {e}")
            return {"CANCELLED"}
        self.report({"INFO"}, msg)
        return {"FINISHED"}


class COMISSOES_PT_painel(bpy.types.Panel):
    bl_label = "RADEON"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "RADEON"

    def draw(self, context):
        lay = self.layout
        nome = os.path.basename(bpy.data.filepath) or "(arquivo não salvo)"
        lay.label(text=nome, icon="FILE_BLEND")
        lay.operator("comissoes.entregue", icon="CHECKMARK")
        lay.operator("comissoes.testar", icon="PLUGIN")
        lay.operator("comissoes.abrir_app", icon="WINDOW")
        p = prefs()
        if p:
            lay.prop(p, "no_render", text="Avisar ao renderizar")
            lay.prop(p, "no_export", text="Avisar ao exportar")


classes = (C3D_Preferences, COMISSOES_OT_entregue, COMISSOES_OT_testar, COMISSOES_OT_abrir_app,
           COMISSOES_PT_painel)


def register():
    for c in classes:
        bpy.utils.register_class(c)
    if on_render_complete not in bpy.app.handlers.render_complete:
        bpy.app.handlers.render_complete.append(on_render_complete)
    if on_load_pre not in bpy.app.handlers.load_pre:
        bpy.app.handlers.load_pre.append(on_load_pre)
    if on_load_post not in bpy.app.handlers.load_post:
        bpy.app.handlers.load_post.append(on_load_post)
    if on_save_post not in bpy.app.handlers.save_post:
        bpy.app.handlers.save_post.append(on_save_post)
    wrap_python_exporters()
    _mark_history_seen()
    snapshot_c_exports()
    if not bpy.app.timers.is_registered(_timer):
        bpy.app.timers.register(_timer, first_interval=2.0, persistent=True)
    if not bpy.app.timers.is_registered(_abrir_ao_iniciar):
        bpy.app.timers.register(_abrir_ao_iniciar, first_interval=3.0)
    if not bpy.app.background and not bpy.app.timers.is_registered(_timer_status):
        bpy.app.timers.register(_timer_status, first_interval=1.0, persistent=True)


def unregister():
    # o blender_status.json fica: o app considera velho depois de 60 s
    for t in (_timer, _abrir_ao_iniciar, _timer_status, _status_apos_carregar):
        if bpy.app.timers.is_registered(t):
            bpy.app.timers.unregister(t)
    for lst, fn in ((bpy.app.handlers.render_complete, on_render_complete),
                    (bpy.app.handlers.load_pre, on_load_pre),
                    (bpy.app.handlers.load_post, on_load_post),
                    (bpy.app.handlers.save_post, on_save_post)):
        if fn in lst:
            lst.remove(fn)
    unwrap_python_exporters()
    for c in reversed(classes):
        bpy.utils.unregister_class(c)


if __name__ == "__main__":
    register()
