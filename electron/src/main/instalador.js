// Instala o add-on do RADEON no Blender com um clique (igual ao instalador.py): copia comissoes_addon.py para
// %APPDATA%\Blender Foundation\Blender\<versao>\scripts\addons\ e um script em startup\ que liga o add-on sozinho.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ADDON_NAME = 'comissoes_addon';
const STARTUP_NAME = 'comissoes_3d_ativar.py';
const STARTUP_CODE = `# Criado pelo app Comissoes 3D: liga o add-on "Comissoes 3D (conector)" sozinho ao abrir o Blender.
# Para tirar: botao "Remover do Blender" no app (ou apague este arquivo e o comissoes_addon.py).
import bpy


def _ativar():
    try:
        import addon_utils
        if "comissoes_addon" not in bpy.context.preferences.addons:
            addon_utils.enable("comissoes_addon", default_set=True, persistent=True)
            print("[Comissoes 3D] add-on ligado")
    except Exception as e:
        print("[Comissoes 3D] nao consegui ligar o add-on:", e)
    return None


def register():
    bpy.app.timers.register(_ativar, first_interval=0.5, persistent=True)


def unregister():
    pass
`;

const configRoot = () => path.join(process.env.APPDATA || require('os').homedir(), 'Blender Foundation', 'Blender');
const num = (v) => v.split('.').map(Number);
const cmpV = (a, b) => { const [x, y] = [num(a), num(b)]; return x[0] - y[0] || x[1] - y[1]; };

function versoes(root = configRoot()) {
  try {
    return fs.readdirSync(root).filter((d) => /^\d+\.\d+$/.test(d) && fs.statSync(path.join(root, d)).isDirectory())
      .filter((v) => cmpV(v, '2.93') >= 0).sort(cmpV);
  } catch (_) { return []; }
}
function caminhos(root, v) {
  const s = path.join(root, v, 'scripts');
  return [path.join(s, 'addons', `${ADDON_NAME}.py`), path.join(s, 'startup', STARTUP_NAME)];
}
const instaladoEm = (root = configRoot()) => versoes(root).filter((v) => caminhos(root, v).every((p) => fs.existsSync(p)));

function instalar(addonSrc, root = configRoot()) {
  const feitas = [];
  for (const v of versoes(root)) {
    const [a, s] = caminhos(root, v);
    fs.mkdirSync(path.dirname(a), { recursive: true });
    fs.mkdirSync(path.dirname(s), { recursive: true });
    fs.copyFileSync(addonSrc, a);
    fs.writeFileSync(s, STARTUP_CODE, 'utf-8');
    feitas.push(v);
  }
  return feitas;
}
/** Instala numa versao so (para a barra de progresso). */
function instalarEm(addonSrc, v, root = configRoot()) {
  const [a, s] = caminhos(root, v);
  fs.mkdirSync(path.dirname(a), { recursive: true });
  fs.mkdirSync(path.dirname(s), { recursive: true });
  fs.copyFileSync(addonSrc, a);
  fs.writeFileSync(s, STARTUP_CODE, 'utf-8');
}
function remover(root = configRoot()) {
  const feitas = new Set();
  for (const v of versoes(root)) for (const p of caminhos(root, v)) if (fs.existsSync(p)) { fs.unlinkSync(p); feitas.add(v); }
  return [...feitas].sort(cmpV);
}
/** Versoes onde o add-on instalado e diferente do arquivo atual do app. */
function desatualizado(addonSrc, root = configRoot()) {
  let novo;
  try { novo = fs.readFileSync(addonSrc); } catch (_) { return []; }
  return instaladoEm(root).filter((v) => { try { return !fs.readFileSync(caminhos(root, v)[0]).equals(novo); } catch (_) { return false; } });
}
function blenderAberto() {
  return new Promise((ok) => execFile('tasklist', ['/FI', 'IMAGENAME eq blender.exe', '/NH'], { windowsHide: true, timeout: 10000 },
    (err, out) => ok(!err && /blender\.exe/i.test(out || ''))));
}

module.exports = { versoes, instaladoEm, instalar, instalarEm, remover, desatualizado, blenderAberto, configRoot };
