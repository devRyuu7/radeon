// Assina a versao que vai ser publicada (roda SO no PC do dono, onde fica a chave privada).
//
//   node scripts/assinar.js gerar     -> cria a chave (uma vez so) e grava a parte publica no app
//   node scripts/assinar.js           -> assina o codigo do ultimo commit e grava electron/atualizacao.sig.json
//
// Depois de assinar: commitar o atualizacao.sig.json e publicar. O app so instala o que tiver essa assinatura.
// A chave privada fica em %USERPROFILE%\.vertex-chave\atualizacao_privada.pem (ou na variavel VERTEX_CHAVE_ATT).
// GUARDE UMA COPIA dela (pendrive). Sem ela nao da pra publicar atualizacao; quem tiver ela publica no seu lugar.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { ARQ_ASSINATURA, mensagem, sha256 } = require('../src/main/assinatura_att');

const PASTA_APP = path.join(__dirname, '..');
const RAIZ = path.join(PASTA_APP, '..');
const ARQ_CHAVE = process.env.VERTEX_CHAVE_ATT || path.join(os.homedir(), '.vertex-chave', 'atualizacao_privada.pem');
const ARQ_PUBLICA = path.join(PASTA_APP, 'src', 'main', 'chave_atualizacao.js');

// mesmas regras do servidor/pacote.py: o que nao vai no pacote tambem nao entra na assinatura
const PASTAS_FORA = new Set(['.git', '.github', '.venv', 'venv', 'env', 'node_modules', '__pycache__', '.pytest_cache',
  '_versao_anterior', '_atualizando', 'voz_cache', 'saida', 'build', 'dist']);
const ARQUIVOS_FORA = new Set(['dados.json', 'config.json', 'conta.json', 'voz.json', 'memoria.json', 'projetos.json',
  'erro.log', '.radeon_versao.json', '.env']);
const EXTENSOES_FORA = ['.pyc', '.pyo', '.db', '.db-journal', '.db-wal', '.sqlite', '.log', '.tmp', '.zip', '.exe', '.pem', '.key'];
function foraDoPacote(rel) {
  const partes = rel.split('/');
  const nome = partes[partes.length - 1];
  return partes.slice(0, -1).some((p) => PASTAS_FORA.has(p)) || ARQUIVOS_FORA.has(nome) || nome.startsWith('.env')
    || EXTENSOES_FORA.some((e) => nome.toLowerCase().endsWith(e));
}

const git = (args, opts = {}) => execFileSync('git', ['-C', RAIZ, ...args], { maxBuffer: 256 * 1024 * 1024, ...opts });

function gerar() {
  if (fs.existsSync(ARQ_CHAVE)) {
    console.error(`Já existe uma chave em ${ARQ_CHAVE}. Não criei outra (trocar a chave obriga todo mundo a reinstalar).`);
    process.exit(1);
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(ARQ_CHAVE), { recursive: true });
  fs.writeFileSync(ARQ_CHAVE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).trim();
  fs.writeFileSync(ARQ_PUBLICA, `// Chave PUBLICA das atualizacoes (pode ficar no codigo: so serve pra conferir). A privada fica so no PC do dono.\n'use strict';\nmodule.exports = ${JSON.stringify(pub + '\n')};\n`);
  console.log(`Chave criada em ${ARQ_CHAVE}`);
  console.log(`Parte pública gravada em ${path.relative(RAIZ, ARQ_PUBLICA)}`);
  console.log('Faça uma cópia da chave privada num pendrive. Nunca mande ela pra ninguém nem coloque no GitHub.');
}

function assinar() {
  if (!fs.existsSync(ARQ_CHAVE)) { console.error(`Sem chave em ${ARQ_CHAVE}. Rode: node scripts/assinar.js gerar`); process.exit(1); }
  const caminhos = ['electron/src', 'electron/package.json', 'addon/comissoes_addon.py'];
  // assina o que esta COMMITADO: nada pendente nesses arquivos (senao o pacote do servidor seria outro)
  const sujo = git(['status', '--porcelain', '--', ...caminhos], { encoding: 'utf-8' }).trim();
  if (sujo) { console.error('Tem mudança sem commit no app. Commite antes de assinar:\n' + sujo); process.exit(1); }
  const linhas = git(['ls-tree', '-r', '-z', 'HEAD', '--', ...caminhos], { encoding: 'utf-8' }).split('\0').filter(Boolean);
  const arquivos = [];
  for (const l of linhas) {
    const [info, rel] = l.split('\t');
    const [modo, tipo, obj] = info.split(' ');
    if (tipo !== 'blob') continue;
    if (modo === '120000') { console.error(`Atalho (symlink) no app não é aceito: ${rel}`); process.exit(1); }
    if (foraDoPacote(rel)) continue;
    const noPacote = rel.startsWith('addon/') ? rel.slice('addon/'.length) : rel;
    arquivos.push([noPacote, sha256(git(['cat-file', 'blob', obj]))]);
  }
  arquivos.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const m = { v: 1, em: new Date().toISOString(), arquivos };
  const chave = crypto.createPrivateKey(fs.readFileSync(ARQ_CHAVE));
  m.assinatura = crypto.sign(null, mensagem(m), chave).toString('base64');
  // confere com a chave publica que vai no app (chave errada = ninguem conseguiria atualizar)
  const pub = require(ARQ_PUBLICA);
  if (!crypto.verify(null, mensagem(m), crypto.createPublicKey(pub), Buffer.from(m.assinatura, 'base64'))) {
    console.error('A chave privada não combina com a chave pública do app. Nada foi gravado.');
    process.exit(1);
  }
  fs.writeFileSync(path.join(PASTA_APP, ARQ_ASSINATURA), JSON.stringify(m, null, 1) + '\n');
  const sha = git(['rev-parse', '--short', 'HEAD'], { encoding: 'utf-8' }).trim();
  console.log(`Assinado: ${arquivos.length} arquivos do commit ${sha} (${m.em}). Agora commite electron/${ARQ_ASSINATURA} e publique.`);
}

if (process.argv[2] === 'gerar') gerar(); else assinar();
