// Motor do RADEON (processo principal): timer, metas, eventos do Blender, pasta de entregas, entregar/desfazer.
// E o que o App do app.py fazia fora da interface. A interface so recebe "estado" e manda "acoes".
'use strict';

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const core = require('./core');

const MODO_TXT = { perguntar: 'perguntar', auto: 'concluir sozinho', ignorar: 'ignorar' };

class Motor extends EventEmitter {
  /**
   * @param {string} pasta  pasta dos dados (dados.json, config.json, projetos.json)
   * @param {{janela: () => {titulo, exe}, ocio: () => number}} fontes
   */
  constructor(pasta, fontes) {
    super();
    this.pasta = pasta;
    this.fontes = fontes;
    this.cfgPath = path.join(pasta, 'config.json');
    this.cfg = core.loadCfg(this.cfgPath);
    this.store = new core.Store(path.join(pasta, 'dados.json'));
    this.tracker = new core.Tracker(this.store, this.cfg);
    this.vigia = new core.Vigia(this.cfg);
    this.watcher = new core.FolderWatcher();
    this.metas = core.calcMetas(this.store, this.cfg);
    this.streak = core.sequencia(this.store, this.cfg);
    this.prevEstado = null;
    this.metaDia = null;
    this.ultimoSalvo = Date.now();
    this.lastIdle = 0;
    this.logs = [];
    this.snack = null;            // {msg, ate, snap}
    this.pausado = false;         // sem conta: nao conta tempo
    this.pausa = null;            // pausa que a pessoa pediu: { desde: ms }
    this.projetos = new core.Projetos(path.join(pasta, 'projetos.json'));
    this.blenderStatusPath = fontes.blenderStatus || path.join(path.dirname(core.defaultEventsDir()), 'blender_status.json');
    this.bst = null; this.bstLido = 0;
    this.projLast = null;
    this.discordInicio = null;
  }

  log(...partes) {
    const msg = partes.join(' ');
    const linha = { hora: new Date().toTimeString().slice(0, 8), msg };
    this.logs.push(linha);
    if (this.logs.length > 200) this.logs.shift();
    this.emit('log', linha);
  }

  salvarCfg() { core.atomicWriteJson(this.cfgPath, this.cfg); }

  setCfg(k, v) {
    this.cfg[k] = v;
    this.salvarCfg();
    this.recalcular();
  }

  salvar() {
    if (this.store.dirty) { this.store.save(); this.ultimoSalvo = Date.now(); }
  }

  recalcular() {
    this.metas = core.calcMetas(this.store, this.cfg);
    this.streak = core.sequencia(this.store, this.cfg);
    this.emit('mudou');
  }

  n8n(evento, dados) {
    const url = this.cfg.n8n_url;
    if (!core.validN8n(url)) return;
    core.sendN8n(url, evento, dados, this.cfg.n8n_segredo || '', this.usuario || '')
      .then((m) => this.log('n8n:', m));
  }

  cj(c) { return core.comissaoJson(c, this.cfg.taxas_brl); }

  // ---------------- timer (1x por segundo)
  pausar() {
    if (this.pausa) return;
    this.pausa = { desde: Date.now() };
    this.tracker.last = null;
    this.log('⏸ Pausa: o timer parou de contar.');
    this.emit('pausa', true); this.emit('mudou');
  }
  retomar() {
    if (!this.pausa) return;
    const seg = Math.round((Date.now() - this.pausa.desde) / 1000);
    this.pausa = null;
    this.tracker.last = null;
    this.log(`▶ Voltou da pausa (${core.fmtDur(seg)}).`);
    this.emit('pausa', false); this.emit('mudou');
  }
  alternarPausa() { if (this.pausa) this.retomar(); else this.pausar(); return !!this.pausa; }

  tick(agora = Date.now() / 1000) {
    if (this.pausado) return;
    if (this.pausa) { this.tracker.last = null; return; }
    const { titulo, exe } = this.fontes.janela();
    let idle = this.fontes.ocio();
    const sus = this.fontes.seguranca ? this.fontes.seguranca(agora, idle) : null;
    if (sus) idle = Math.max(idle, 1e6);            // automacao/autoclicker: o tempo nao conta
    else if (this.semOcio) idle = 0;                 // ocio desligado pelo admin (so o dono): parado continua contando
    if ((sus && sus.motivo) !== (this.suspeita && this.suspeita.motivo)) {
      if (sus) { this.log(`🛡 Foco travado: ${sus.texto}`); this.emit('suspeita', sus); }
      else if (this.suspeita) this.emit('suspeitaFim', this.suspeita);
    }
    this.suspeita = sus;
    this.lastIdle = idle;
    this.tracker.tick(agora, titulo, exe, idle);
    const antes = this.vigia.last;
    const ev = this.vigia.tick(agora, this.tracker.classe, idle, !!this.store.atual());
    if (this.vigia.distraido && antes !== null) {
      const r = this.store.dia(null, true);
      r.procrastinacao = (r.procrastinacao || 0) + Math.min(5, agora - antes);
      this.store.dirty = true;
    }
    if (ev && ev[0] === 'procrastinando') {
      this.log(`📵 Procrastinando: ${ev[1]} há ${core.fmtDur(ev[2])}`);
      this.emit('procrastinando', { onde: ev[1], seg: ev[2], aviso: ev[3] });
      this.n8n('procrastinando', { onde: ev[1], minutos: Math.round(ev[2] / 6) / 10, aviso: ev[3] });
    } else if (ev && ev[0] === 'voltou') {
      this.emit('voltou', { onde: ev[1], seg: ev[2], app: this.tracker.appNome });
    }
    // foco e tempo perdido por hora do dia (grafico analitico do overlay); fica salvo no dia
    const dtH = this._tickAnt ? Math.min(5, agora - this._tickAnt) : 0;
    this._tickAnt = agora;
    if (dtH > 0 && (sus || this.vigia.distraido || this.tracker.estado === 'ativo')) {
      const r = this.store.dia(null, true);
      if (!r.horas || !Array.isArray(r.horas.f)) r.horas = { f: Array(24).fill(0), p: Array(24).fill(0) };
      const h = new Date(agora * 1000).getHours();
      if (sus || this.vigia.distraido) r.horas.p[h] = Math.round((r.horas.p[h] + dtH) * 10) / 10;
      else r.horas.f[h] = Math.round((r.horas.f[h] + dtH) * 10) / 10;
      this.store.dirty = true;
    }
    const fase = this.tracker.estado === 'ativo' ? this.tracker.fase : '';
    if (fase && fase !== this.faseAntes && this.tracker.cid) this.emit('fase', { classe: this.tracker.classe, c: this.store.get(this.tracker.cid) });
    if (fase) this.faseAntes = fase;
    this.metas = core.calcMetas(this.store, this.cfg);
    const rec = this.store.dia(null, true);
    if (Math.abs((rec.meta || 0) - this.metas.meta) > 1) { rec.meta = this.metas.meta; this.store.dirty = true; }
    this.streak = core.sequencia(this.store, this.cfg);
    const est = this.tracker.estado;
    if (this.prevEstado === 'ocioso' && est === 'ativo') this.emit('som', 'voltou');
    else if (this.prevEstado === 'ativo' && est === 'ocioso') this.emit('som', 'pausa');
    this.prevEstado = est;
    const hojeK = core.dayKey();
    const feito = rec.total + this.tracker.pendingTotal();
    const bateu = this.metas.meta > 0 && feito >= this.metas.meta;
    if (this.metaDia === null) this.metaDia = bateu ? hojeK : '';
    else if (bateu && this.metaDia !== hojeK) {
      this.metaDia = hojeK;
      this.log('🔥 Meta do dia batida!');
      this.emit('som', 'meta');
      this.emit('meta');
      this.n8n('meta_batida', { dia: hojeK, meta_horas: Math.round(this.metas.meta / 36) / 100,
        feito_horas: Math.round(feito / 36) / 100, sequencia_dias: this.streak });
    }
    this.contarProjeto(agora);
    if (this.store.dirty && Date.now() - this.ultimoSalvo > 30000) this.salvar();
  }

  /** O que o add-on diz do .blend aberto (lido no maximo a cada 5 s). */
  blenderStatus() {
    if (Date.now() - this.bstLido >= 5000) { this.bstLido = Date.now(); this.bst = core.lerBlenderStatus(this.blenderStatusPath); }
    return this.bst;
  }

  /** Soma o tempo do projeto pessoal aberto no Blender (sem comissao na fila, sem ocio, sem distracao). */
  contarProjeto(agora) {
    const t = this.tracker;
    const dt = this.projLast === null ? 0 : Math.max(0, Math.min(agora - this.projLast, core.Tracker.MAX_DT));
    this.projLast = agora;
    if (t.estado === 'sem_comissao' && t.appNome === 'Blender' && !this.vigia.distraido) {
      this.projetos.add(core.chaveProjeto(this.blenderStatus()), dt);
    }
    this.projetos.save(false);
  }

  /** Para o Discord e para os amigos. null = nao mostrar nada. */
  infoDiscord() {
    const cfg = this.cfg;
    if (this.pausado || !cfg.discord_presence || cfg.presenca_modo === 'invisivel') return null;
    const t = this.tracker;
    let estado;
    if (this.vigia.distraido) { if (!cfg.discord_procrastinacao) return null; estado = 'distraido'; }
    else if (t.classe && t.classe.tipo === 'trabalho') estado = 'trabalhando';
    else estado = 'parado';
    if (estado === 'trabalhando') this.discordInicio = this.discordInicio || Date.now() / 1000;
    else if (estado !== 'distraido') this.discordInicio = null;
    const st = estado === 'trabalhando' && t.appNome === 'Blender' ? this.blenderStatus() : null;
    let c = t.cid ? this.store.get(t.cid) : null;
    if (c && c.status !== 'fila') c = null;
    const projSeg = c ? (c.segundos || 0) + t.pendingFor(c.id) : this.projetos.get(core.chaveProjeto(st));
    const mostrar = st !== null && cfg.discord_mostrar_projeto;
    return { estado, app: t.appNome, verbo: t.verbo, inicio: this.discordInicio,
      foco_hoje_seg: this.store.dia().total + t.pendingTotal(), fila: this.store.fila().length,
      projeto: mostrar ? st.projeto : '', tris: mostrar ? st.tris : null, projeto_seg: Math.floor(projSeg), comissao: !!c };
  }

  // ---------------- o que a interface mostra
  estado() {
    const t = this.tracker;
    let c = t.estado === 'ativo' ? this.store.get(t.cid) : null;
    if (c && c.status !== 'fila') c = null;
    c = c || this.store.atual();
    const m = this.metas;
    const alertas = [];
    if (m.atrasados.length) {
      alertas.push(`${m.atrasados.length} atrasada${m.atrasados.length > 1 ? 's' : ''}: ${core.labelOf(m.atrasados[0], 30)}`);
    }
    if (m.risco) alertas.push(`risco de atraso: precisa ${core.fmtHm(m.necessario)}/dia`);
    const hojeRec = this.store.dia();
    return {
      estado: this.pausa ? 'pausa' : this.vigia.distraido ? 'distraido' : t.estado,
      pausaSeg: this.pausa ? Math.floor((Date.now() - this.pausa.desde) / 1000) : 0,
      peloArquivo: t.peloArquivo, titulo: t.titulo, app: t.appNome, verbo: t.verbo, fase: t.fase,
      onde: this.vigia.onde, procSeg: this.vigia.seg, ocio: Math.floor(Math.min(this.lastIdle, 86400)),
      suspeita: this.suspeita ? this.suspeita.texto : '',
      ocioLimite: Number(this.cfg.ocio_seg || 120),
      atual: c ? { ...c, segundos: (c.segundos || 0) + t.pendingFor(c.id) } : null,
      proximo: c ? this.store.proximo(c) : null,
      hoje: hojeRec.total + t.pendingTotal(), hojePor: hojeRec.por, hojeFases: hojeRec.fases || {},
      procrastinacaoHoje: hojeRec.procrastinacao || 0,
      hojeHoras: hojeRec.horas || null,
      meta: m.meta, folga: m.folga, streak: this.streak, alertas,
      snack: this.snack && this.snack.ate > Date.now() ? { msg: this.snack.msg, desfazer: !!this.snack.snap } : null,
    };
  }

  dados() {
    const m = this.metas;
    const atualId = this.store.atual()?.id || null;
    const dias = this.store.data.dias;
    const ult = [];
    for (let i = 13; i >= 0; i--) {
      const d = core.addDays(core.today(), -i);
      const r = dias[core.dayKey(d)] || {};
      ult.push({ dia: core.dayKey(d), semana: core.weekday(d), total: r.total || 0, meta: r.meta || 0,
        procrastinacao: r.procrastinacao || 0, trabalha: (this.cfg.dias_trabalho || []).includes(core.weekday(d)) });
    }
    return {
      fila: this.store.fila().map((c) => ({ ...c, segundos: (c.segundos || 0) + this.tracker.pendingFor(c.id),
        prazoTxt: core.prazoTxt(c), atual: c.id === atualId })),
      feitas: this.store.feitas(),
      metas: { meta: m.meta, necessario: m.necessario, folga: m.folga, risco: m.risco,
        atrasados: m.atrasados.map((c) => c.id), critico: m.critico ? m.critico.id : null,
        linhas: m.linhas.map((l) => ({ id: l.c.id, label: core.labelOf(l.c, 40), prazo: l.prazo, dias: l.dias,
          resto: l.resto, dias_uteis: l.dias_uteis, ritmo: l.ritmo })),
        sem_prazo: m.sem_prazo.map((c) => c.id) },
      historico: core.resumoHistorico(this.store, this.cfg.taxas_brl),
      dias: ult, streak: this.streak, cfg: this.cfg, logs: this.logs.slice(-60),
      // foco por dia do ultimo ano (widget de focos: 1 mes, 6 meses ou o ano, conforme o tamanho)
      focoDias: (() => { const o = {}; for (let i = 0; i < 371; i++) { const k = core.dayKey(core.addDays(core.today(), -i)); if (dias[k] && dias[k].total) o[k] = dias[k].total; } return o; })(),
      focoMes: Object.entries(dias).filter(([k]) => k.startsWith(core.dayKey(core.today()).slice(0, 7))).reduce((s, [, r]) => s + (r.total || 0), 0),
    };
  }

  // ---------------- acoes
  adicionarRapido(texto) {
    const campos = core.parseQuick(texto);
    return this.adicionar(campos, 'adicionar rápido');
  }

  adicionar(campos, origem = 'app') {
    const c = this.store.add(campos);
    this.store.save();
    this.log(`+ Nova comissão: ${core.labelOf(c)}`);
    this.n8n('comissao_adicionada', { comissao: this.cj(c), origem });
    this.recalcular();
    return c;
  }

  editar(cid, campos) {
    const c = this.store.update(cid, campos);
    this.store.save();
    this.recalcular();
    return c;
  }

  remover(cid) {
    const c = this.store.get(cid);
    this.store.remove(cid);
    this.store.save();
    if (c) this.log(`Removida: ${core.labelOf(c)}`);
    this.recalcular();
  }

  reordenar(ids) { this.store.reordenar(ids); this.store.save(); this.recalcular(); }
  mover(cid, d) { this.store.move(cid, d); this.store.save(); this.recalcular(); }
  trabalharEm(cid) { this.store.setAtual(cid); this.store.save(); this.recalcular(); }

  pular() {
    const a = this.store.atual();
    const p = a && this.store.proximo(a);
    if (p) this.trabalharEm(p.id);
  }

  reabrir(cid) { this.store.reabrir(cid); this.store.save(); this.recalcular(); }

  concluirAtual(origem = 'manual') {
    const a = this.store.atual();
    if (!a) { this.emit('aviso', 'Fila vazia — nada para concluir.'); return null; }
    return this.concluir(a.id, origem);
  }

  concluir(cid, origem) {
    this.tracker.commit();
    const c = this.store.get(cid);
    const snap = this.store.concluir(cid, origem);
    if (!snap) return null;
    this.store.save();
    const nxt = this.store.atual();
    const real = c.segundos || 0, est = Number(c.horas_est || 0) * 3600;
    const resumo = `${core.fmtDur(real)} de trabalho${est ? ` (estimado ${core.fmtDur(est)})` : ''}`;
    const prox = nxt ? `Próximo: ${core.labelOf(nxt, 40)} — ${core.prazoTxt(nxt)}` : 'Fila vazia — nenhum serviço pendente 🎉';
    this.log(`✔ Entregue (${origem}): ${core.labelOf(c)} · ${resumo}`);
    this.snack = { msg: `Entregue: ${core.labelOf(c, 34)} · ${prox}`, ate: Date.now() + 15000, snap };
    this.emit('som', 'entregue');
    this.emit('entregue', { c, resumo, prox, snap, nxt });
    const url = this.cfg.webhook_url;
    if (this.cfg.discord_ao_concluir && core.validWebhook(url)) {
      const hrs = real / 3600;
      const fields = [['Cliente', c.cliente || '—'], ['Serviço', c.descricao || c.tipo || '—'],
        ['Horas', `${hrs.toFixed(1)}h${est ? ` / ${est / 3600}h est.` : ''}`], ['Valor', core.valorC(c)],
        ['R$/hora', hrs > 0.01 ? core.fmtMoney(core.emReais(c.valor, c.moeda, this.cfg.taxas_brl) / hrs) : '—'],
        ['Próximo', nxt ? core.labelOf(nxt, 60) : 'fila vazia']];
      core.sendWebhook(url, '✔ Comissão entregue', fields).then((m) => this.log('Discord:', m));
    }
    this.n8n('comissao_entregue', { comissao: this.cj(c), origem, proxima: this.cj(nxt),
      na_fila: this.store.fila().length });
    this.recalcular();
    return snap;
  }

  desfazer(snap) {
    snap = snap || (this.snack && this.snack.snap);
    if (!snap || !this.store.desfazer(snap)) return false;
    this.store.save();
    this.snack = null;
    this.log(`Desfeito: ${core.labelOf(this.store.get(snap.cid))} voltou pra fila.`);
    this.n8n('comissao_desfeita', { comissao: this.cj(this.store.get(snap.cid)) });
    this.recalcular();
    return true;
  }

  perguntarConcluir(c, motivo) {
    this.emit('som', 'aviso');
    this.n8n('entrega_detectada', { comissao: this.cj(c), motivo });
    this.emit('perguntar', { cid: c.id, label: core.labelOf(c, 46), motivo, origem: motivo.split(' (')[0].toLowerCase() });
  }

  // ---------------- eventos de fora
  eventoAddon(ev) {
    const tipo = ev.tipo || '';
    const arq = ev.arquivo || '';
    const nome = ev.nome_blend || path.win32.basename(arq) || 'arquivo sem nome';
    if (tipo === 'teste') {
      this.log(`Add-on conectado (Blender ${ev.blender || '?'}, ${nome}).`);
      this.emit('aviso', `Add-on do Blender conectado · ${nome}`);
      return;
    }
    const c = core.matchCommission(arq || nome, this.store.fila()) || this.store.atual();
    if (!c) { this.log(`Evento '${tipo}' de ${nome}, mas a fila está vazia.`); return; }
    if (tipo === 'entregue') { this.concluir(c.id, 'add-on'); return; }
    let modo, motivo;
    if (tipo === 'render') { modo = this.cfg.ao_renderizar; motivo = `Render terminado (${nome})`; }
    else if (tipo === 'export') { modo = this.cfg.ao_exportar; motivo = `Exportado ${ev.formato || 'export'} (${nome})`; }
    else { this.log(`Evento desconhecido: ${tipo}`); return; }
    this.log(`${motivo} → ${core.labelOf(c)} [${MODO_TXT[modo] || modo}]`);
    if (modo === 'auto') this.concluir(c.id, tipo);
    else if (modo === 'perguntar') this.perguntarConcluir(c, motivo);
  }

  entregaNaPasta(p) {
    const nome = path.basename(p);
    const base = this.cfg.pasta_entregas || path.dirname(p);
    const c = core.matchCommission(path.relative(base, p), this.store.fila()) || this.store.atual();
    if (!c) { this.log(`Arquivo novo em entregas (${nome}), mas a fila está vazia.`); return; }
    const modo = this.cfg.ao_entregar_pasta || 'auto';
    const motivo = `Arquivo na pasta de entregas (${nome})`;
    this.log(`${motivo} → ${core.labelOf(c)} [${MODO_TXT[modo] || modo}]`);
    if (modo === 'auto') this.concluir(c.id, 'pasta de entregas');
    else if (modo === 'perguntar') this.perguntarConcluir(c, motivo);
  }

  lerEventos() {
    try {
      for (const ev of core.readEvents(core.eventsDir(this.cfg))) this.eventoAddon(ev);
    } catch (e) { this.log('erro lendo eventos:', e.message); }
  }

  olharPasta() {
    try {
      for (const p of this.watcher.scan(this.cfg.pasta_entregas)) this.entregaNaPasta(p);
    } catch (e) { this.log('erro na pasta de entregas:', e.message); }
  }

  fechar() { this.tracker.commit(); this.salvar(); this.projetos.save(true); }
}

module.exports = { Motor, MODO_TXT };
