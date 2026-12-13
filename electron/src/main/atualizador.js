// Atualizacao automatica do RADEON (Electron). Igual ao atualizador.py: pergunta ao servidor do RADEON qual versao
// esta publicada (/api/v1/app/versao), baixa o pacote (/api/v1/app/pacote, o mesmo ZIP do app antigo) e troca SO o
// codigo do app (electron/src e o add-on). Os dados de quem usa ficam em %APPDATA%\RADEON e nunca sao tocados.
// Se as dependencias (package.json) mudarem, nao troca nada: avisa para baixar o instalador novo.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { conferirPacote } = require('./assinatura_att');
const CHAVE_PUBLICA = require('./chave_atualizacao');

const UA = 'RADEON-Atualizador/2.0';

function lerJson(p, def = {}) { try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch (_) { return def; } }

/**
 * @param {{pastaApp: string, pastaAddon: string, servidor: () => string, log}} o
 *   pastaApp: a pasta do app empacotado (resources/app) com package.json, src/ e versao.json
 */
function criarAtualizador(o) {
  const arqVersao = path.join(o.pastaApp, 'versao.json');
  const versaoLocal = () => String(lerJson(arqVersao).sha || '');
  const podeAtualizar = () => fs.existsSync(path.join(o.pastaApp, 'package.json')) && !/\.asar$/i.test(o.pastaApp);

  async function versaoPublicada() {
    const s = o.servidor();
    let r;
    try { r = await fetch(`${s}/api/v1/app/versao`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(55000) }); }
    catch (_) { throw new Error('servidor fora do ar ou sem internet'); }
    if (r.status >= 400) throw new Error(`o servidor respondeu ${r.status}`);
    const sha = String((await r.json()).sha || '');
    if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new Error('o servidor ainda não sabe a versão');
    return sha;
  }

  /** {nova: bool, sha, local} */
  async function verificar() {
    const sha = await versaoPublicada();
    const local = versaoLocal();
    return { nova: !!local && sha !== local, sha, local };
  }

  const tar = (args, cwd) => new Promise((ok, falha) => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), args,
    { cwd, windowsHide: true, timeout: 120000 }, (e, _o, err) => (e ? falha(new Error(err || e.message)) : ok())));

  function copiarPasta(de, para) {
    fs.mkdirSync(para, { recursive: true });
    for (const n of fs.readdirSync(de)) {
      const a = path.join(de, n), b = path.join(para, n);
      if (fs.statSync(a).isDirectory()) copiarPasta(a, b); else fs.copyFileSync(a, b);
    }
  }

  /** Baixa e aplica. Devolve {ok, msg, reiniciar}. prog(p 0-100, texto) mostra o andamento. */
  async function atualizar(sha, prog = () => {}) {
    if (!podeAtualizar()) return { ok: false, msg: 'Esta cópia não se atualiza sozinha (rodando do código).' };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'radeon-att-'));
    try {
      prog(5, 'Conectando ao servidor…');
      const r = await fetch(`${o.servidor()}/api/v1/app/pacote`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
      if (r.status >= 400) throw new Error(`o servidor respondeu ${r.status}`);
      const zip = path.join(tmp, 'pacote.zip');
      const total = Number(r.headers.get('content-length')) || 0;
      const partes = [];
      let veio = 0;
      if (r.body && r.body.getReader) {
        const leitor = r.body.getReader();
        for (;;) {
          const { done, value } = await leitor.read();
          if (done) break;
          partes.push(Buffer.from(value)); veio += value.length;
          const mb = (veio / 1048576).toFixed(1);
          prog(total ? 8 + (veio / total) * 70 : Math.min(75, 8 + veio / 40000), `Baixando a versão nova… ${mb} MB${total ? ` de ${(total / 1048576).toFixed(1)} MB` : ''}`);
        }
      } else partes.push(Buffer.from(await r.arrayBuffer()));
      fs.writeFileSync(zip, Buffer.concat(partes));
      prog(80, 'Abrindo o pacote…');
      const saida = path.join(tmp, 'x');
      fs.mkdirSync(saida);
      await tar(['-xf', zip, '-C', saida], tmp);
      const topo = fs.readdirSync(saida).map((n) => path.join(saida, n)).find((p) => fs.existsSync(path.join(p, 'electron', 'package.json')));
      if (!topo) throw new Error('o pacote não tem o app novo');
      // so instala o que o dono assinou no PC dele (servidor/GitHub invadido nao entrega codigo pra ninguem)
      prog(84, 'Conferindo a assinatura…');
      let assinado;
      try { assinado = conferirPacote(topo, o.chavePublica || CHAVE_PUBLICA, String(lerJson(arqVersao).assinado_em || '')); }
      catch (e) { o.log(`Atualização recusada: ${e.message}`); throw new Error(`atualização recusada: ${e.message}`); }
      const novoPkg = lerJson(path.join(topo, 'electron', 'package.json'));
      const velhoPkg = lerJson(path.join(o.pastaApp, 'package.json'));
      if (JSON.stringify(novoPkg.dependencies || {}) !== JSON.stringify(velhoPkg.dependencies || {})) {
        return { ok: false, instalador: true, msg: 'Esta versão precisa do instalador novo (mudou uma peça do app).' };
      }
      // confere se o codigo novo esta inteiro antes de trocar
      const srcNovo = path.join(topo, 'electron', 'src');
      for (const f of ['main/main.js', 'main/preload.js', 'renderer/index.html']) {
        if (!fs.existsSync(path.join(srcNovo, f))) throw new Error(`pacote incompleto (${f})`);
      }
      prog(90, 'Instalando…');
      const srcVelho = path.join(o.pastaApp, 'src');
      const backup = path.join(o.pastaApp, '_versao_anterior');
      fs.rmSync(backup, { recursive: true, force: true });
      fs.renameSync(srcVelho, backup);
      try {
        copiarPasta(srcNovo, srcVelho);
        const pkgFinal = { ...velhoPkg, version: novoPkg.version || velhoPkg.version };
        fs.writeFileSync(path.join(o.pastaApp, 'package.json'), JSON.stringify(pkgFinal, null, 2));
        const addon = path.join(topo, 'comissoes_addon.py');
        if (fs.existsSync(addon) && o.pastaAddon) { fs.mkdirSync(o.pastaAddon, { recursive: true }); fs.copyFileSync(addon, path.join(o.pastaAddon, 'comissoes_addon.py')); }
      } catch (e) {
        fs.rmSync(srcVelho, { recursive: true, force: true });
        fs.renameSync(backup, srcVelho);                 // volta como estava
        throw e;
      }
      fs.writeFileSync(arqVersao, JSON.stringify({ sha, quando: new Date().toISOString(), assinado_em: assinado.em }));
      o.log(`Atualização ${sha.slice(0, 7)} instalada.`);
      prog(100, 'Pronto! Reiniciando o Vertex…');
      return { ok: true, reiniciar: true, msg: 'Versão nova instalada. Reinicie o Vertex para usar.' };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  return { verificar, atualizar, versaoLocal, podeAtualizar };
}

module.exports = { criarAtualizador };
