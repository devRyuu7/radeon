// Voz do RADEON: fala realista (Fish Audio, pelo servidor do RADEON ou chave propria) e, sem isso, a voz do Windows.
// Mesmas vozes, mesmo voz.json e mesmo cache do app antigo (voz.py). O audio toca na janela do painel.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const core = require('./core');

const FISH_URL = 'https://api.fish.audio/v1/tts';
const TAXA = 24000;
// Vozes genericas em PT-BR da biblioteca do Fish (sem imitacao de pessoas reais ou personagens).
const VOZES = {
  F: [['0e26d2df0d0848e3b34099bfb55fd6ea', 'Beatriz'], ['302d4d27c9344460a815ee46efdd5cf0', 'Mulher'],
    ['2d37e2c0457740079ed9eb1ddcaf0630', 'Menina do grupo'], ['148da69cf74b4530b1c41d5c1e87c688', 'Mulher comum'],
    ['5b5a485751824c1993e210602cee16cb', 'Voz feminina'], ['eb81775a43bc469dafda02de59d13cb7', 'Julia'],
    ['85a38b8e90444d358329dd156d650a4b', 'Myra'], ['ceaf7f569bef42c7bd322d88e3a356b7', 'Clara'],
    ['5661bf8cb97740fcb10d2f756abf7779', 'Isabela (suave)'],
    ['1d8cb595b6284ff7aa7e8fec7b93249d', 'Animada'],
    ['ca0326921a254a7295650b2cf85fe098', 'Calma'],
    ['d84c7e351cde4d81ad5ed1d88ec1453c', 'Locutora'],
    ['85f238551f0b4f059f033be868c01158', 'Vinheta'],
    ['74f28613269e48d19d001f0c39e901dc', 'Senhora'],
    ['2c0cfb2f5c5e4e55806d48c97b8e512f', 'Alegre'],
    ['4e018643336e468d8ee0f6240d728db1', 'Blogueira'],
    ['f10700a1a6fb400880df70b9d176ccb2', 'Jovem']],
  M: [['0ffee1af32254090b3630823baade12b', 'Rafael'], ['7344de0f70a84483975a5163f2a21837', 'Caio'],
    ['d8178b2723e845d2a3995fe99112faa5', 'Narrador'], ['0ba1afd27db44eb2b4cb27fd331b93aa', 'Bruno'],
    ['a7f67c4e2d94440aad9c5a82365d9d92', 'Alex'],
    ['df1fa6d2ae194b3ebcbae60df48fde35', 'Locutor'],
    ['f105557f5588463993a92c2dab364544', 'Impacto'],
    ['4d72497e3ceb4c75a7c5563900975afd', 'Sombrio'],
    ['b59c8403f2354d46ba0003589b947316', 'Voz grossa'],
    ['7ce2f29bf73549d1a4d0bcfd7a72fc19', 'Misterioso'],
    ['3cd7afcc61e34d6c8aef448350d9e94e', 'Profissional'],
    ['c9d3da0bdf61417d929dc67966e4befe', 'Narrador grave'],
    ['a4cda660acdf45bea5125cd239095354', 'Sereno']],
};
const PADRAO = { voz_nome: '', voz_genero: null, ligada: true, fish_key: '', fish_modelo: 's3-pro', genero_voz: 'auto', voz_id: '', frequencia: 'normal',
  ia_key: '', ia_ligada: false };

// ---------------- nome -> genero (igual ao voz.py)
const FEM_SEM_A = new Set(('raquel isabel mabel beatriz ines rute ruth carmen ester esther liz alice lais thais tais iris miriam agnes gisele ' +
  'michele nicole simone denise elaine aline rachel sophie emily kelly nathaly nataly evelyn jennifer karen lauren megan pietra yasmin ' +
  'jasmin ingrid suellen ellen helen hellen irene lourdes mercedes dolores lucy nancy betty sabrina joyce rose ivy noemi abigail zoe ' +
  'chloe eloise manu babi bel lu mel dani gabi isa bia duda nath carol cris lari vivi ju rafa').split(' '));
const MASC_COM_A = new Set('luca lucca nicola joshua mustafa andrea sasha misha nikita jonah elisha noa juca zeca tuca dudu kaka jota costa batista garcia'.split(' '));
const AMBOS = new Set('rafa dani cris gabi lu ju isa'.split(' '));
const FEM_FINAIS = ['ane', 'ine', 'elle', 'ele', 'ise', 'ice', 'iane', 'ene', 'ly', 'lyn', 'ynn', 'ah', 'ete', 'ette'];

const plano = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
function primeiroNome(nome) {
  for (const parte of plano(nome).replace(/[_.]/g, ' ').split(/\s+/)) {
    const p = [...parte].filter((c) => /\p{L}/u.test(c)).join('');
    if (p.length >= 2) return p;
  }
  return '';
}
function generoDoNome(nome) {
  const n = primeiroNome(nome);
  if (!n || AMBOS.has(n)) return null;
  if (FEM_SEM_A.has(n)) return 'F';
  if (MASC_COM_A.has(n)) return 'M';
  if (n.endsWith('a') || FEM_FINAIS.some((f) => n.endsWith(f))) return 'F';
  return n.length >= 3 ? 'M' : null;
}
/** Sorteio fixo: a mesma pessoa sempre cai na mesma voz. */
function escolherVoz(usuario, genero) {
  const pool = VOZES[genero] || [...VOZES.F, ...VOZES.M];
  const h = BigInt('0x' + crypto.createHash('sha1').update('radeon:' + String(usuario || '').toLowerCase()).digest('hex'));
  return pool[Number(h % BigInt(pool.length))];
}
function nomeDaVoz(vid) {
  for (const [g, lst] of Object.entries(VOZES)) for (const [i, n] of lst) if (i === vid) return [n, g];
  return ['personalizada', null];
}

function pcmParaWav(pcm, taxa = TAXA) {
  const cab = Buffer.alloc(44);
  cab.write('RIFF', 0); cab.writeUInt32LE(36 + pcm.length, 4); cab.write('WAVE', 8); cab.write('fmt ', 12);
  cab.writeUInt32LE(16, 16); cab.writeUInt16LE(1, 20); cab.writeUInt16LE(1, 22); cab.writeUInt32LE(taxa, 24);
  cab.writeUInt32LE(taxa * 2, 28); cab.writeUInt16LE(2, 32); cab.writeUInt16LE(16, 34); cab.write('data', 36); cab.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([cab, pcm]);
}

async function fishTts(texto, chave, vozId, modelo = 's3-pro') {
  const body = { text: texto, format: 'pcm', sample_rate: TAXA, latency: 'normal', normalize: true };
  if (vozId) body.reference_id = vozId;
  for (let tent = 0; tent < 4; tent++) {
    let r;
    try {
      r = await fetch(FISH_URL, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(40000),
        headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json', model: modelo || 's3-pro' } });
    } catch (_) { throw new Error('sem conexão com o Fish'); }
    if (r.status === 429 && tent < 3) { await new Promise((ok) => setTimeout(ok, 1500 * (tent + 1))); continue; }
    if (r.status === 401 || r.status === 403) throw new Error('chave do Fish inválida');
    if (r.status === 402) throw new Error('sem crédito no Fish');
    if (r.status >= 400) throw new Error(`o Fish respondeu erro ${r.status}`);
    const pcm = Buffer.from(await r.arrayBuffer());
    if (pcm.length < 400) throw new Error('o Fish devolveu um áudio vazio');
    return pcmParaWav(pcm);
  }
  throw new Error('o Fish está ocupado (muitas falas seguidas)');
}

const PS_FALA = `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::$env:RADEON_GEN, [System.Speech.Synthesis.VoiceAge]::Adult, 0, [Globalization.CultureInfo]'pt-BR') } catch {}
$s.Rate = 1
$s.Speak($env:RADEON_TXT)
`;

class Voz {
  /**
   * @param {string} pasta  dados (voz.json, voz_cache/)
   * @param {{tocar: (wav: Buffer, gen: number) => Promise<void>, calar: () => void, servidor: (texto, vid) => Promise<Buffer>|null, log}} io
   */
  constructor(pasta, io) {
    this.path = path.join(pasta, 'voz.json');
    this.cache = path.join(pasta, 'voz_cache');
    this.io = io;
    this.cfg = { ...PADRAO };
    try { Object.assign(this.cfg, core.loadJson(this.path, {})); } catch (_) { /* padrao */ }
    this.usuario = ''; this.generoDono = null;
    this.fila = []; this.falando = false; this.ultimoErro = ''; this.motor = '';
    this.gen = 0; this.ps = null;
  }
  salvar() { core.atomicWriteJson(this.path, this.cfg); }
  definirDono(usuario, nome) { this.usuario = usuario || ''; this.generoDono = generoDoNome(nome) || generoDoNome(usuario); }
  generoVoz() {
    const g = this.cfg.genero_voz || 'auto';
    return g === 'masculina' ? 'M' : g === 'feminina' ? 'F' : this.generoDono;
  }
  /** [id, nome, genero] */
  vozAtual() {
    if (this.cfg.voz_id) {
      const [n, g] = nomeDaVoz(this.cfg.voz_id);
      return [this.cfg.voz_id, g ? n : (this.cfg.voz_nome || n), g || this.cfg.voz_genero || null];
    }
    const [vid, n] = escolherVoz(this.usuario, this.generoVoz());
    return [vid, n, nomeDaVoz(vid)[1]];
  }
  realista() { return !!(this.io.servidor() || String(this.cfg.fish_key || '').trim()); }

  falar(texto, forcar = false) {
    texto = String(texto || '').split(/\s+/).join(' ').trim().slice(0, 600);
    if (!texto || (!this.cfg.ligada && !forcar)) return false;
    this.fila.push([this.gen, texto]);
    this.rodar();
    return true;
  }
  calar() {
    this.gen++;
    this.fila = [];
    this.io.calar();
    if (this.ps) { try { this.ps.kill(); } catch (_) { /* ok */ } this.ps = null; }
  }

  async rodar() {
    if (this.falando) return;
    while (this.fila.length) {
      const [gen, texto] = this.fila.shift();
      if (gen !== this.gen) continue;
      this.falando = true;
      try { await this.tocar(texto, gen); } catch (e) { this.ultimoErro = e.message; }
      this.falando = false;
    }
  }

  arquivo(vid, texto) {
    fs.mkdirSync(this.cache, { recursive: true });
    const h = crypto.createHash('sha1').update(`${vid}|${this.cfg.fish_modelo}|${texto}`).digest('hex').slice(0, 20);
    return path.join(this.cache, `${h}.wav`);
  }
  limparCache(maximo = 250) {
    try {
      const arqs = fs.readdirSync(this.cache).filter((f) => f.endsWith('.wav')).map((f) => path.join(this.cache, f))
        .map((f) => [f, fs.statSync(f).mtimeMs]).sort((a, b) => a[1] - b[1]);
      for (const [f] of arqs.slice(0, Math.max(0, arqs.length - maximo))) fs.unlinkSync(f);
    } catch (_) { /* ok */ }
  }
  async gerar(texto, vid) {
    const chave = String(this.cfg.fish_key || '').trim();
    if (chave) return fishTts(texto, chave, vid, this.cfg.fish_modelo);
    const fn = this.io.servidor();
    if (!fn) throw new Error('entre na sua conta do RADEON para usar a voz realista');
    return fn(texto.slice(0, 400), vid);
  }
  async tocar(texto, gen) {
    const [vid, , g] = this.vozAtual();
    if (this.realista()) {
      const arq = this.arquivo(vid, texto);
      try {
        let wav;
        if (!fs.existsSync(arq)) {
          wav = await this.gerar(texto, vid);
          fs.writeFileSync(`${arq}.tmp`, wav); fs.renameSync(`${arq}.tmp`, arq);
          this.limparCache();
        } else { wav = fs.readFileSync(arq); const t = new Date(); fs.utimesSync(arq, t, t); }
        this.motor = 'fish'; this.ultimoErro = '';
        if (gen === this.gen) await this.io.tocar(wav, gen);
        return;
      } catch (e) {
        this.ultimoErro = e.message;
        this.io.log(`voz: ${e.message} — usando a voz do Windows`);
      }
    }
    if (gen !== this.gen) return;
    this.motor = 'windows';
    await this.falaWindows(texto, g || this.generoDono);
  }
  falaWindows(texto, genero) {
    return new Promise((ok) => {
      const env = { ...process.env, RADEON_TXT: texto, RADEON_GEN: genero === 'F' ? 'Female' : 'Male' };
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_FALA],
        { env, windowsHide: true, stdio: 'ignore' });
      this.ps = p;
      const t = setTimeout(() => { try { p.kill(); } catch (_) { /* ok */ } }, 90000);
      p.on('exit', () => { clearTimeout(t); if (this.ps === p) this.ps = null; ok(); });
      p.on('error', () => { clearTimeout(t); ok(); });
    });
  }
  info() {
    const [vid, nome, g] = this.vozAtual();
    return { cfg: { ...this.cfg, fish_key: this.cfg.fish_key ? '•••' : '', ia_key: this.cfg.ia_key ? '•••' : '' },
      temFish: !!this.cfg.fish_key, temIa: !!this.cfg.ia_key, vozId: vid, vozNome: nome, genero: g,
      realista: this.realista(), ultimoErro: this.ultimoErro, falando: this.falando,
      vozes: Object.entries(VOZES).flatMap(([gg, l]) => l.map(([id, n]) => ({ id, nome: n, genero: gg }))) };
  }
  /** usa uma voz qualquer da biblioteca do Fish */
  usarVoz(v) {
    const id = String((v && v.id) || '');
    if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('voz inválida');
    this.cfg.voz_id = id;
    this.cfg.voz_nome = String(v.nome || 'personalizada').slice(0, 60);
    this.cfg.voz_genero = v.genero === 'F' || v.genero === 'M' ? v.genero : null;
    this.salvar();
  }
}

/**
 * Procura vozes na biblioteca publica do Fish (a mesma do site). idioma: 'pt', 'en', ... ou '' = todos.
 * Devolve [{id, nome, autor, descricao, tags, genero, usos, curtidas, capa, amostra}]
 */
async function buscarVozesFish(busca, idioma = 'pt', pagina = 1) {
  const p = new URLSearchParams({ page_size: '24', page_number: String(Math.max(1, pagina | 0)), sort_by: 'score' });
  busca = String(busca || '').trim().slice(0, 80);
  // sem texto: abre com as vozes oficiais do Fish (as genericas, sem clone de gente famosa)
  if (busca) p.set('title', busca); else p.set('author_id', 'd8b0991f96b44e489422ca2ddf0bd31d');
  if (idioma) p.set('language', idioma);
  let r;
  try { r = await fetch(`https://api.fish.audio/model?${p}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); }
  catch (_) { throw new Error('sem conexão com o Fish'); }
  if (!r.ok) throw new Error(`o Fish respondeu ${r.status}`);
  const d = await r.json();
  const itens = (d.items || []).filter((m) => m.type === 'tts' && m.state === 'trained' && !m.dmca_taken_down).map((m) => {
    const tags = (m.tags || []).map(String);
    const low = tags.map((t) => t.toLowerCase());
    const s = (m.samples || [])[0];
    return {
      id: m._id, nome: m.title || 'sem nome', autor: (m.author && m.author.nickname) || '', descricao: String(m.description || '').slice(0, 160),
      tags: tags.filter((t) => !['male', 'female'].includes(t.toLowerCase())).slice(0, 4),
      genero: low.includes('female') ? 'F' : low.includes('male') ? 'M' : null,
      idiomas: m.languages || [], usos: m.task_count || 0, curtidas: m.like_count || 0,
      capa: m.cover_image ? `https://public-platform.r2.fish.audio/${m.cover_image}` : '',
      amostra: s && /^https:\/\//.test(s.audio || '') ? s.audio : '',
    };
  });
  return { total: d.total || itens.length, itens };
}

module.exports = { buscarVozesFish, Voz, VOZES, generoDoNome, escolherVoz, nomeDaVoz, primeiroNome, pcmParaWav };
