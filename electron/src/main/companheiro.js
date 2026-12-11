// O "cerebro" do RADEON: conhece o dono da conta, comenta o progresso, faz perguntas e conversa.
// Porte do companheiro.py: mesma memoria.json, mesmas falas, mesma conversa offline e com IA (Claude) opcional.
'use strict';

const fs = require('fs');
const path = require('path');
const core = require('./core');
const P = require('./personalidades');
const { IDIOMAS } = require('./idiomas');

const MODELO_IA = 'claude-opus-5-5';
// Vercel AI Gateway: chaves "vck_..." falam a mesma API de mensagens, so muda o endereco e o nome do modelo
const GATEWAY_URL = 'https://ai-gateway.vercel.sh';
const MODELO_GATEWAY = 'anthropic/claude-opus-5.5';
const ehGateway = (k) => String(k || '').trim().startsWith('vck_');
const INTERVALO = { pouco: 50 * 60, normal: 25 * 60, bastante: 10 * 60 };     // entre falas espontaneas (s)

const PERGUNTAS = [
  ['apelido', 'Como você prefere que eu te chame?'],
  ['melhorar', 'O que você quer melhorar no seu trabalho esse mês?'],
  ['duvida', 'Tá com alguma dúvida nessa comissão{sobre}? Me conta que eu anoto pra você.'],
  ['gosto', 'Qual tipo de modelo você mais curte fazer?'],
  ['dificuldade', 'Qual parte do Blender mais te trava hoje em dia?'],
  ['meta_fat', 'Quanto você quer faturar esse mês? Me fala um valor que eu acompanho com você.'],
  ['objetivo', 'Qual é o seu grande objetivo com o 3D? Tipo, onde você quer chegar?'],
  ['musica', 'Você curte trabalhar ouvindo o quê?'],
];
const DICAS = [
  'Salva versões com número no nome, tipo espada_v3. Se der ruim, você volta rapidinho.',
  'Antes de detalhar, confere a silhueta de longe. Se ela funciona, o resto fica fácil.',
  'Manda uma prévia pro cliente cedo. Ajuste no começo custa bem menos que no final.',
  'Pausa de cinco minutos a cada hora faz você render mais, sério.',
  'Usa a pasta de entregas: solta o arquivo final lá e eu concluo a comissão sozinho.',
  'Topologia limpa agora economiza horas de dor de cabeça no rig depois.',
  'Ctrl+Enter aqui no app entrega a comissão atual. Atalho é vida.',
  'Cobra pelas horas reais: olha o seu R$ por hora no Histórico antes de passar o próximo orçamento.',
];

const plano = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
const escolha = (l) => l[Math.floor(Math.random() * l.length)];
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
function hm(seg) {
  seg = Math.floor(seg || 0);
  const h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60);
  if (h && m) return `${h} hora${h > 1 ? 's' : ''} e ${m} minuto${m > 1 ? 's' : ''}`;
  if (h) return `${h} hora${h > 1 ? 's' : ''}`;
  return `${m} minuto${m !== 1 ? 's' : ''}`;
}
function oque(c) {
  const d = String(c.descricao || '').trim();
  return d || (c.cliente ? `a comissão do ${c.cliente}` : 'esse modelo');
}
const isoHoje = () => core.isoDate(core.today());
const agoraS = () => Date.now() / 1000;

class Memoria {
  constructor(pasta) {
    this.path = path.join(pasta, 'memoria.json');
    try { this.d = core.loadJson(this.path, {}) || {}; } catch (_) { this.d = {}; }
    for (const [k, v] of [['dono', {}], ['respostas', {}], ['fatos', []], ['conversa', []], ['ultima', {}], ['perguntadas', {}], ['contagem', {}]]) {
      if (this.d[k] === undefined) this.d[k] = v;
    }
  }
  salvar() { try { core.atomicWriteJson(this.path, this.d); } catch (_) { /* ok */ } }
  fato(texto) {
    texto = String(texto).trim().slice(0, 200);
    if (texto && !this.d.fatos.some((f) => f.t === texto)) {
      this.d.fatos.push({ t: texto, quando: isoHoje() });
      this.d.fatos.splice(0, Math.max(0, this.d.fatos.length - 40));
      this.salvar();
    }
  }
}

/** Pergunta a IA (Claude pelo SDK oficial; chave "vck_" = Vercel AI Gateway). */
async function perguntarIa(chave, sistema, msgs) {
  const mod = require('@anthropic-ai/sdk');
  const Anthropic = mod.default || mod;
  const gateway = ehGateway(chave);
  const cli = gateway ? new Anthropic({ authToken: chave, apiKey: null, baseURL: GATEWAY_URL, timeout: 60000 })
    : new Anthropic({ apiKey: chave, timeout: 45000 });
  const kw = { model: gateway ? MODELO_GATEWAY : MODELO_IA, max_tokens: 1024, system: sistema, messages: msgs,
    output_config: { effort: 'low' } };
  let r;
  try {
    try { r = await cli.messages.create(kw); } catch (e) {
      if (!(gateway && e instanceof Anthropic.BadRequestError)) throw e;
      delete kw.output_config;            // gateway sem suporte a 'effort': manda sem
      r = await cli.messages.create(kw);
    }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('chave da IA inválida');
    if (e instanceof Anthropic.RateLimitError) throw new Error('IA ocupada (limite de uso), tenta daqui a pouco');
    if (e instanceof Anthropic.PermissionDeniedError) {
      if (gateway && /credit card/i.test(e.message)) throw new Error('a Vercel pede um cartão cadastrado para liberar o crédito do AI Gateway (vercel.com › AI Gateway)');
      throw new Error('a IA recusou a chave (sem permissão)');
    }
    if (e instanceof Anthropic.APIConnectionError) throw new Error('sem conexão com a IA');
    if (e instanceof Anthropic.APIError) throw new Error(`a IA respondeu erro ${e.status}`);
    throw e;
  }
  if (r.stop_reason === 'refusal') return '';
  return r.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

class Companheiro {
  /**
   * @param {{motor, social, voz, ui: {popup, conversaAberta: () => boolean, conversa: (quem, texto) => void, abrirConversa}}} app
   */
  constructor(pasta, app) {
    this.app = app; this.motor = app.motor; this.voz = app.voz;
    this.mem = new Memoria(pasta);
    this.sessaoAtiva = 0; this.foraDesde = null; this.ultimoTick = Date.now();
    this.perguntaAberta = null; this.iaOcupada = false; this.metadeDia = null;
    this.prox = Date.now() + 60000;
    this.perguntarIa = perguntarIa;
  }

  // ---------------- dono
  definirDono(perfil = {}) {
    const d = this.mem.d.dono;
    const novo = perfil.usuario || this.app.social.conta.usuario;
    if (novo && d.usuario && novo !== d.usuario) {       // outra conta neste PC: comeca do zero
      for (const k of ['respostas', 'perguntadas', 'contagem', 'ultima']) this.mem.d[k] = {};
      this.mem.d.fatos = []; this.mem.d.conversa = [];
      for (const k of Object.keys(d)) delete d[k];
    }
    d.usuario = novo || d.usuario || '';
    d.nome = perfil.nome || d.nome || d.usuario;
    this.voz.definirDono(d.usuario, d.nome);
    this.mem.salvar();
  }
  get genero() { return this.voz.generoDono; }
  g(masc, fem) { return this.genero === 'F' ? fem : masc; }
  get nome() {
    const ap = this.mem.d.respostas.apelido;
    if (ap) return ap;
    const d = this.mem.d.dono;
    const n = String(d.nome || d.usuario || '').replace(/_/g, ' ').split(/\s+/).filter(Boolean);
    return n.length && /\p{L}/u.test(n[0]) ? cap(n[0].toLowerCase()) : '';
  }
  get virg() { return this.nome ? `, ${this.nome}` : ''; }
  /** Personalidade: automatica pra todo mundo (mistura os sotaques do Brasil todo; ninguem escolhe). */
  get pers() { return P.AUTO; }
  /** Fala pronta da personalidade, com nome/genero ja preenchidos. */
  /** nome do assistente (a pessoa escolhe; padrao Vertex) */
  get eu() { return String(this.voz.cfg.nome_ia || '').trim() || 'Vertex'; }
  /** Idioma que a pessoa escolheu no app (Ajustes > Idioma ou o do Windows): a IA responde nele. */
  get idioma() { return (this.motor && this.motor.cfg && this.motor.cfg.idioma_ui) || 'pt'; }
  get idiomaIa() {
    const i = IDIOMAS[this.idioma];
    if (!i || this.idioma === 'pt') return '';
    return `\n\nIMPORTANTE: o dono usa o app em ${i.ia}. Responda SEMPRE em ${i.ia}, no mesmo tom e com o mesmo jeito (gíria/zoeira adaptadas pra esse idioma).`;
  }
  f(chave, vars = {}) {
    return P.fala(this.pers, chave, { eu: this.eu, virg: this.virg, genero: this.genero, idioma: this.idioma, mano: this.g('mano', 'mana'), bem: this.g('Bem-vindo', 'Bem-vinda'),
      orgulho: this.g('orgulhoso', 'orgulhosa'), ...vars });
  }
  pode(chave, intervalo) { return agoraS() - (this.mem.d.ultima[chave] || 0) >= intervalo; }
  marcou(chave) { this.mem.d.ultima[chave] = agoraS(); }
  intervalo() { return INTERVALO[this.voz.cfg.frequencia] || INTERVALO.normal; }

  // ---------------- falar
  dizer(texto, { pergunta = null, popup = true, guardar = true } = {}) {
    if (!texto) return;
    if (guardar) this.conversa('radeon', texto);
    if (pergunta) this.perguntaAberta = pergunta;
    this.voz.falar(texto);
    const ui = this.app.ui;
    if (ui.conversaAberta()) ui.conversa('radeon', texto);
    else if (popup && this.voz.cfg.ligada) {
      ui.popup(texto, '', 'voz', { seg: pergunta ? 14 : 9, tag: 'voz', aoClicar: () => ui.abrirConversa(),
        botoes: [[pergunta ? 'Responder' : 'Conversar', 'abrirConversa', [], !!pergunta]] });
    }
    this.marcou('fala');
    this.mem.salvar();
  }
  conversa(quem, texto) {
    const c = this.mem.d.conversa;
    c.push({ q: quem, t: texto, h: new Date().toISOString().slice(0, 19) });
    c.splice(0, Math.max(0, c.length - 40));
  }

  // ---------------- dados do app
  hoje() {
    const m = this.motor;
    return [m.store.dia().total + m.tracker.pendingTotal(), (m.metas || {}).meta || 0];
  }
  mes() { return core.statsMensais(this.motor.store)[isoHoje().slice(0, 7)] || {}; }
  prazoMaisPerto() {
    let melhor = null;
    for (const c of this.motor.store.fila()) {
      const p = core.fromIso(c.prazo || '');
      if (p && (!melhor || p < melhor[1])) melhor = [c, p];
    }
    return melhor ? [melhor[0], core.diffDays(melhor[1], core.today())] : null;
  }

  // ---------------- momentos
  boasVindas() {
    const h = new Date().getHours();
    const nome = this.nome;
    const cumpr = h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : h >= 18 ? 'Boa noite' : 'Madrugada, hein';
    const ult = this.mem.d.ultima.abriu;
    const partes = [];
    if (!this.mem.d.contagem.aberturas) {
      partes.push(this.f('bemvindo_novo'));
    } else {
      const dias = ult ? (agoraS() - ult) / 86400 : 0;
      partes.push(this.f(dias >= 3 ? 'ola_sumiu' : 'ola', { cumpr }));
      // comentario da hora do dia (manha, tarde, noite, madrugada) e do dia da semana (segunda, sexta, fim de semana)
      const periodo = h >= 5 && h < 12 ? 'manha' : h >= 12 && h < 18 ? 'tarde' : h >= 18 ? 'noite' : 'madrugada';
      if (periodo === 'madrugada' || Math.random() < 0.6) partes.push(this.f(`periodo_${periodo}`));
      const dsem = new Date().getDay();
      const dia = dsem === 1 ? 'segunda' : dsem === 5 ? 'sexta' : dsem === 0 || dsem === 6 ? 'fim_de_semana' : '';
      if (dia && this.mem.d.ultima.dia_semana !== isoHoje()) { this.mem.d.ultima.dia_semana = isoHoje(); partes.push(this.f(dia)); }
      const streak = this.motor.streak || 0;
      if (streak >= 2 && this.pers !== 'agil') partes.push(this.f('sequencia', { n: streak }));
      const pz = this.prazoMaisPerto();
      const atual = this.motor.store.atual();
      if (pz && pz[1] < 0) partes.push(this.f('atrasada', { o: oque(pz[0]), O: cap(oque(pz[0])) }));
      else if (pz && pz[1] <= 1) partes.push(this.f('vence', { O: cap(oque(pz[0])), quando: pz[1] === 0 ? 'hoje' : 'amanhã' }));
      else if (atual) partes.push(this.f('foco_hoje', { o: oque(atual) }));
      else partes.push(this.f('fila_vazia'));
      const mel = this.mem.d.respostas.melhorar;
      if (mel && this.pers !== 'agil' && Math.random() < 0.35) partes.push(`E lembra: você queria melhorar ${mel.replace(/\.+$/, '').toLowerCase()}.`);
    }
    this.mem.d.contagem.aberturas = (this.mem.d.contagem.aberturas || 0) + 1;
    this.marcou('abriu');
    this.dizer(partes.join(' '));
  }

  aoEntregar(c, nxt) {
    const seg = Number(c.segundos || 0);
    let t = this.f('entregue', { O: cap(oque(c)) });
    if (this.pers === 'agil') { this.dizer(t + (nxt ? ` Próxima: ${oque(nxt)}.` : ''), { popup: false }); return; }
    if (seg > 600) t += ` Foram ${hm(seg)} de trabalho.`;
    const est = Number(c.horas_est || 0) * 3600;
    if (est && seg && seg <= est) t += ' E dentro da estimativa, hein. Organizado demais.';
    else if (est && seg > est * 1.3) t += ' Passou um pouco da estimativa, então no próximo orçamento vale cobrar mais horas.';
    t += nxt ? ` Agora é ${oque(nxt)}.` : ' A fila zerou, pode respirar.';
    this.dizer(t, { popup: false });
  }
  aoMeta() {
    this.dizer(this.f('meta'));
  }
  aoSubir(subiu) {
    const partes = Object.entries(subiu || {}).map(([k, v]) => `${v.agora}º em ${k}`);
    if (partes.length) this.dizer(this.f('subiu', { pos: partes.join(', ') }), { popup: false });
  }

  async aoProcrastinar(onde, seg, vez) {
    const nome = this.nome;
    const c = this.motor.store.atual();
    const o = c && !oque(c).startsWith('a comissão') ? oque(c) : 'trabalho';     // "pro {o}" / "o {o}" fica natural
    const mins = Math.max(1, Math.floor(seg / 60));
    let texto = this.f(`procrastinar${Math.max(1, Math.min(vez, 3))}`, { mins, onde, o });
    const chave = String(this.voz.cfg.ia_key || '').trim();
    if (this.voz.cfg.ia_ligada && chave && !this.iaOcupada) {
      this.iaOcupada = true;
      const sistema = `Você é ${this.eu} (esse é o seu nome, quem escolheu foi o dono), ` + 'parceiro de trabalho de um artista 3D. Fale português do Brasil, informal, em no máximo 2 frases curtas faladas em voz alta, sem emojis. A pessoa saiu do trabalho para procrastinar: dê uma bronca bem-humorada e firme para ela voltar. Concorde com o gênero '
        + (this.genero === 'F' ? 'feminino' : 'masculino') + '. ' + P.estilo(this.pers) + this.idiomaIa;
      const msg = [{ role: 'user', content: `Nome: ${nome || 'sem nome'}. Está há ${mins} min em: ${onde}. Devia estar fazendo: ${o}. Esta é a bronca número ${vez}.` }];
      try { const r = await this.perguntarIa(chave, sistema, msg); if (r) texto = r.trim(); } catch (_) { /* usa a frase pronta */ }
      this.iaOcupada = false;
    }
    this.bronca(texto);
  }
  bronca(texto) {
    this.conversa('radeon', texto);
    this.voz.falar(texto, true);
    this.app.ui.popup(`📵 ${texto}`, '', 'aviso', { botoes: [['Voltei!', null, [], true]], seg: 12, tag: 'procrastinacao' });
    this.marcou('fala');
    this.mem.salvar();
  }
  aoVoltar(onde, seg, appNome) {
    this.app.ui.fecharPopup('procrastinacao');
    this.dizer(this.f('voltou', { app: appNome }), { popup: false });
  }
  aoMudarFase(classe, c) {
    const fase = classe.fase || '';
    if (!c || !this.pode(`fase:${fase}`, 40 * 60)) return;
    this.marcou(`fase:${fase}`);
    const frases = {
      pintura: `Partiu pintura no ${classe.nome}! O ${oque(c)} vai ganhar cor agora.`,
      escultura: `Hora do high poly no ${classe.nome}. Capricha nos detalhes do ${oque(c)}.`,
      render: 'Render no Marmoset? Já tá na reta final, hein!',
      uv: 'Abrindo as UVs. Paciência que essa parte compensa na textura.',
      teste: 'Testando no Roblox Studio. Vê se ficou daora em jogo!',
    };
    if (frases[fase] && this.voz.cfg.ligada) this.dizer(frases[fase], { popup: false });
  }

  async comentarRanking(forcar = false) {
    const conta = this.app.social.conta;
    if (!conta.logado || (!forcar && !this.pode('rival', 20 * 3600))) return;
    this.marcou('rival');
    let r;
    try { r = await conta.api().ranking(undefined, 'foco', 'BRL', 50); } catch (_) { return; }
    const eu = r.eu, itens = r.itens || [];
    if (!eu) return;
    const acima = itens.filter((i) => i.pos < eu.pos);
    if (eu.pos === 1 && itens.length > 1) {
      const seg = itens[1];
      this.dizer(this.f('primeiro', { nome: seg.nome, tempo: hm(eu.foco_seg - seg.foco_seg) }));
    } else if (acima.length) {
      const alvo = acima[acima.length - 1];
      this.dizer(this.f('perto', { nome: alvo.nome, pos: `${alvo.pos}º`, tempo: hm(alvo.foco_seg - eu.foco_seg) }));
    }
  }

  perguntar(tipo = null) {
    const feitas = this.mem.d.perguntadas;
    let opcoes = PERGUNTAS.filter(([t]) => !(t in this.mem.d.respostas) && agoraS() - (feitas[t] || 0) > 3 * 86400);
    if (tipo) { const f = PERGUNTAS.filter(([t]) => t === tipo); if (f.length) opcoes = f; }
    if (!opcoes.length) return false;
    let [t, p] = tipo ? opcoes[0] : escolha(opcoes);
    const atual = this.motor.store.atual();
    p = p.replace('{sobre}', atual ? ` (${oque(atual)})` : '');
    feitas[t] = agoraS();
    this.marcou('pergunta');
    this.dizer(p, { pergunta: [t, p] });
    return true;
  }

  // ---------------- relogio (a cada segundo)
  tick() {
    const agora = Date.now();
    const dt = Math.min(5, (agora - this.ultimoTick) / 1000);
    this.ultimoTick = agora;
    const est = this.motor.tracker.estado;
    if (est === 'ativo') { this.sessaoAtiva += dt; this.foraDesde = null; }
    else if (this.foraDesde === null) this.foraDesde = agora;
    else if (agora - this.foraDesde > 10 * 60000) this.sessaoAtiva = 0;
    if (agora < this.prox || !this.voz.cfg.ligada || this.voz.falando) return;
    this.prox = agora + 30000;
    if (!this.app.social.conta.logado || this.motor.pausado) return;
    const intervalo = this.intervalo();
    if (!this.pode('fala', intervalo * 0.5)) return;
    const [feito, meta] = this.hoje();
    const hoje = isoHoje();
    if (meta && feito >= meta * 0.5 && feito < meta && this.metadeDia !== hoje && this.mem.d.ultima.metade !== hoje) {
      this.metadeDia = hoje; this.mem.d.ultima.metade = hoje;
      this.dizer(this.f('metade', { falta: hm(meta - feito) }));
      return;
    }
    // trabalhando de madrugada (0h as 5h): manda dormir, no maximo 1 vez a cada 3 horas
    const hora = new Date().getHours();
    if (est === 'ativo' && hora < 5 && this.sessaoAtiva > 10 * 60 && this.pode('madrugada', 3 * 3600)) {
      this.marcou('madrugada');
      this.dizer(this.f('madrugada_trampo'));
      return;
    }
    // meio-dia trabalhando: lembra do almoco, 1 vez por dia
    if (est === 'ativo' && hora === 12 && this.mem.d.ultima.almoco !== hoje) {
      this.mem.d.ultima.almoco = hoje;
      this.dizer(this.f('almoco'));
      return;
    }
    if (this.sessaoAtiva > 100 * 60 && this.pode('pausa', 90 * 60)) {
      this.marcou('pausa');
      this.dizer(this.f('pausa', { tempo: hm(this.sessaoAtiva) }));
      return;
    }
    if (!this.pode('fala', intervalo)) return;
    const t = this.motor.tracker;
    const c = t.cid ? this.motor.store.get(t.cid) : null;
    const sorte = Math.random();
    if (est === 'ativo' && c && this.sessaoAtiva > 15 * 60 && sorte < 0.45) {
      const seg = Number(c.segundos || 0) + t.pendingFor(c.id);
      const o = oque(c);
      this.dizer(Math.random() < 0.2 && this.pers !== 'agil' ? escolha(DICAS) : this.f('ritmo', { o, tempo: hm(seg) }));
    } else if (est === 'ativo' && sorte < 0.65 && this.pode('pergunta', intervalo * 4)) this.perguntar();
    else if (sorte < 0.8) this.comentarRanking();
  }

  // ---------------- conversa
  async responder(texto) {
    texto = String(texto || '').trim();
    if (!texto) return '';
    this.conversa('dono', texto);
    this.aprender(texto);
    const chave = String(this.voz.cfg.ia_key || '').trim();
    let resp = '';
    if (this.voz.cfg.ia_ligada && chave && !this.iaOcupada) {
      this.iaOcupada = true;
      try { const [sistema, msgs] = this.contextoIa(); const r = await this.perguntarIa(chave, sistema, msgs); resp = r ? this.extrairMemoria(r) : ''; }
      catch (e) { this.ultimoErroIa = e.message; }
      this.iaOcupada = false;
    }
    resp = resp || this.offline(texto);
    if (!resp) return '';
    this.conversa('radeon', resp);
    this.mem.salvar();
    this.voz.falar(resp);
    return resp;
  }

  aprender(texto) {
    const p = plano(texto);
    if (this.perguntaAberta) {
      const [tipo] = this.perguntaAberta;
      this.perguntaAberta = null;
      let val = texto.trim().replace(/[.!]+$/, '');
      if (tipo === 'apelido' && val) {
        const m = /(?:me chama de|pode me chamar de|chama de|e|é)\s+(.+)$/i.exec(val);
        val = cap((m ? m[1] : val).trim().split(/\s+/)[0].toLowerCase());
      }
      this.mem.d.respostas[tipo] = val.slice(0, 120);
      this.mem.d._acabou_de_responder = tipo;
      return;
    }
    const m = /(?:me chama de|pode me chamar de|meu apelido e)\s+([a-z0-9 ]{2,20})/.exec(p);
    if (m) { this.mem.d.respostas.apelido = cap(m[1].trim().split(/\s+/)[0]); this.mem.d._acabou_de_responder = 'apelido'; return; }
    if (/\b(eu gosto|eu amo|eu curto|eu quero|meu sonho|minha dificuldade|eu tenho dificuldade|eu odeio|eu prefiro|eu trabalho|eu estudo)\b/.test(p)) {
      this.mem.fato(texto);
      this.mem.d._acabou_de_responder = 'fato';
    }
  }

  /** Respostas sem IA, usando os dados do app. */
  offline(texto) {
    const p = plano(texto);
    const m = this.motor;
    const nome = this.nome;
    const respondeu = this.mem.d._acabou_de_responder;
    delete this.mem.d._acabou_de_responder;
    if (respondeu === 'fato') return this.f('anotado') || escolha(['Guardei isso aqui. Vou lembrar!', `Anotado${this.virg}. Quanto mais você me conta, melhor eu te acompanho.`, 'Boa, agora eu te conheço um pouco mais.']);
    if (respondeu) {
      const r = this.mem.d.respostas[respondeu] || '';
      return {
        apelido: `Fechou, vou te chamar de ${r} daqui pra frente.`,
        melhorar: `Anotado! Vou te lembrar de focar em ${r.toLowerCase()} de vez em quando.`,
        duvida: 'Anotei sua dúvida. Quando você abrir a conversa de novo, ela tá aqui. Se travar, separa o problema em partes menores e testa uma de cada vez.',
        gosto: `Massa! Se curte ${r.toLowerCase()}, vale caçar mais clientes nesse estilo.`,
        dificuldade: `Entendi. ${cap(r)} trava muita gente. Um tutorial curto por dia já muda o jogo, e eu fico de olho no seu progresso.`,
        meta_fat: 'Meta anotada! Vou acompanhar o faturamento do mês com você.',
        objetivo: 'Que objetivo daora. Cada comissão entregue é um passo nessa direção.',
        musica: 'Boa escolha. Trabalho com trilha sonora rende mais.',
      }[respondeu] || 'Anotado!';
    }
    if (/\b(oi|ola|e ai|eai|opa|salve|fala|bom dia|boa tarde|boa noite)\b/.test(p) && p.length < 25) {
      const [feito, meta] = this.hoje();
      return `E aí${nome ? `, ${nome}` : ''}! Hoje você já tem ${hm(feito)} de foco${meta ? ` de ${hm(meta)} da meta.` : '.'} Quer saber da fila, dos prazos ou do ranking?`;
    }
    if (/\b(progresso|como (eu )?(to|estou)|meu dia|hoje|meta)\b/.test(p)) {
      const [feito, meta] = this.hoje();
      const s = m.streak || 0;
      let r = `Hoje: ${hm(feito)} de foco${meta ? `, ${Math.floor((100 * feito) / meta)}% da meta.` : ', e hoje não tem meta.'}`;
      if (s) r += ` Sequência de ${s} dia${s > 1 ? 's' : ''}.`;
      const mes = this.mes();
      return r + ` No mês: ${hm(mes.foco_seg || 0)} e ${mes.entregas || 0} entrega(s).`;
    }
    if (/\b(fila|proxim\w*|falta|pendente\w*|o que (eu )?faco|agora)\b/.test(p)) {
      const fila = m.store.fila();
      if (!fila.length) return 'Sua fila tá vazia. Bom momento pra divulgar seu trabalho ou estudar.';
      const at = m.store.atual();
      const r = at ? `Tem ${fila.length} na fila. Agora é ${oque(at)}` : `Tem ${fila.length} na fila.`;
      const nx = m.store.proximo();
      return r + (nx && at && nx.id !== at.id ? `, depois ${oque(nx)}.` : '.');
    }
    if (/\b(prazo\w*|entrega(r)? quando|atrasad\w*|vence)\b/.test(p)) {
      const pz = this.prazoMaisPerto();
      if (!pz) return 'Nenhuma comissão com prazo na fila agora.';
      const [c, d] = pz;
      const quando = d < 0 ? 'tá atrasada' : d === 0 ? 'vence hoje' : d === 1 ? 'vence amanhã' : `vence em ${d} dias`;
      return `O prazo mais perto: ${oque(c)} ${quando}.`;
    }
    if (/\b(dinheiro|fatur\w*|ganhei|grana|recebi|lucr\w*)\b/.test(p)) {
      const fat = this.mes().faturamento || {};
      const total = Object.entries(fat).reduce((s, [mo, v]) => s + core.emReais(v, mo, m.cfg.taxas_brl), 0);
      const meta = this.mem.d.respostas.meta_fat;
      let r = `Esse mês você faturou ${core.fmtValor(total, 'BRL')}${Object.values(fat).filter(Boolean).length > 1 ? ' (somando tudo em reais).' : '.'}`;
      if (meta) r += ` Sua meta era ${meta}.`;
      return r;
    }
    if (/\b(rank|ranking|rival|alguem|posicao|primeiro|frente)\b/.test(p)) {
      const pos = this.app.social.conta.posicoes || {};
      if (pos.foco) {
        setTimeout(() => this.comentarRanking(true), 1500);
        return `Você tá em ${pos.foco}º no foco, ${pos.entregas || '-'}º em entregas e ${pos.faturamento || '-'}º em faturamento esse mês. Deixa eu ver quem tá perto…`;
      }
      return 'Ainda não tenho sua posição. Assim que o app mandar seus números eu te falo.';
    }
    if (/\b(cansad\w*|exaust\w*|sono|estress\w*|desanim\w*|triste)\b/.test(p)) {
      return this.f('cansado');
    }
    if (/\b(dica|melhorar|ajuda|conselho|como faco)\b/.test(p)) {
      const mel = this.mem.d.respostas.melhorar || this.mem.d.respostas.dificuldade;
      return escolha(DICAS) + (mel ? ` E sobre ${mel.toLowerCase()}: um pouquinho por dia já faz diferença.` : '');
    }
    if (/\b(obrigad\w*|valeu|vlw|tmj)\b/.test(p)) return this.f('obrigado');
    if (/\b(quem (e|é) voce|o que voce faz|seu nome)\b/.test(p)) {
      return `Eu sou ${this.eu}. ` + 'Acompanho seu foco no Blender, suas comissões, prazos e o ranking, e vou aprendendo com você. Com uma chave de IA em Ajustes eu converso sobre qualquer assunto.';
    }
    if (/\b(pergunta|me pergunta|conversa)\b/.test(p) && this.perguntar()) return '';
    return this.f('nao_sei');
  }

  contextoIa() {
    const m = this.motor;
    const [feito, meta] = this.hoje();
    const mes = this.mes();
    const dados = {
      dono: { nome: this.nome, genero: { M: 'masculino', F: 'feminino' }[this.genero] || '?' },
      agora: new Date().toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
      hoje: { foco: hm(feito), meta: meta ? hm(meta) : 'sem meta', sequencia_dias: m.streak },
      mes: { foco: hm(mes.foco_seg || 0), entregas: mes.entregas || 0, faturamento: mes.faturamento },
      ranking: this.app.social.conta.posicoes,
      fila: m.store.fila().slice(0, 6).map((c) => ({ o_que: oque(c), cliente: c.cliente, prazo: c.prazo, valor: core.valorC(c) })),
      no_blender_agora: m.tracker.estado === 'ativo',
      respostas_do_dono: this.mem.d.respostas, coisas_que_o_dono_contou: this.mem.d.fatos.slice(-15).map((f) => f.t),
    };
    const sistema = `Você é ${this.eu} (esse é o seu nome, quem escolheu foi o dono), ` + 'companheiro de trabalho de um artista 3D freelancer que faz comissões no Blender. '
      + "Fala português do Brasil, informal e animado, como um amigo que entende de 3D (pode usar 'daora', 'mano', 'bora' com moderação). "
      + 'Suas respostas são FALADAS em voz alta: responda em no máximo 3 frases curtas, sem listas, sem markdown, sem emojis. '
      + 'Concorde com o gênero do dono ao se dirigir a ele/ela. Use os dados abaixo para falar de progresso, prazos, faturamento e ranking; não invente números. '
      + "Se o dono contar algo pessoal útil pra lembrar depois (gostos, objetivos, dificuldades), termine com uma linha separada no formato 'LEMBRAR: <fato curto>'.\n\nDADOS:\n"
      + JSON.stringify(dados) + '\n\nPERSONALIDADE ESCOLHIDA PELO DONO (siga sempre, ela manda no tom mais que o resto): '
      + P.estilo(this.pers) + this.idiomaIa;
    const msgs = [];
    for (const x of this.mem.d.conversa.slice(-16)) {
      const papel = x.q === 'dono' ? 'user' : 'assistant';
      if (msgs.length && msgs[msgs.length - 1].role === papel) msgs[msgs.length - 1].content += `\n${x.t}`;
      else msgs.push({ role: papel, content: x.t });
    }
    while (msgs.length && msgs[0].role !== 'user') msgs.shift();
    return [sistema, msgs.length ? msgs : [{ role: 'user', content: 'oi' }]];
  }
  extrairMemoria(r) {
    const linhas = [];
    for (const ln of r.split(/\r?\n/)) {
      const mm = /^\s*LEMBRAR:\s*(.+)/.exec(ln);
      if (mm) this.mem.fato(mm[1]); else linhas.push(ln);
    }
    return linhas.join(' ').split(/\s+/).join(' ').trim();
  }
  historico() { return this.mem.d.conversa.slice(-30); }
}

module.exports = { Companheiro, Memoria, perguntarIa, ehGateway, hm, oque };
