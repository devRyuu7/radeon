// Tabela de acoes que a interface pode pedir via `R.acao(nome, ...)`, extraida do main.js.
'use strict';

const { app, dialog, shell, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('./core');
const instalador = require('./instalador');
const competitivo = require('./competitivo');

function normalizar(c) {
  const out = { ...c };
  if ('valor' in out) out.valor = typeof out.valor === 'number' ? out.valor : core.parseMoney(String(out.valor));
  if ('horas_est' in out) out.horas_est = typeof out.horas_est === 'number' ? out.horas_est : core.parseHours(String(out.horas_est));
  if ('prazo' in out && out.prazo && !core.fromIso(out.prazo)) out.prazo = core.parseDate(out.prazo);
  if ('segundos' in out) out.segundos = Math.max(0, Number(out.segundos) || 0);
  if (!out.apelido && out.descricao) out.apelido = core.norm(String(out.descricao).split(/\s+/)[0]).replace(/[^a-z0-9]/g, '');
  return out;
}

/**
 * `ctx` dá acesso ao estado mutável do main.js (janela, motor, social, mini, discord, voz, comp, atualizador)
 * e às funções auxiliares que ele define (mostrar, abrirConversa, instalarAddon, ...), sem copiar nada: cada
 * getter lê o valor atual da variável do main.js no momento em que a ação é de fato chamada pela interface.
 */
function criarAcoes(ctx) {
  return {
    // janela / sistema
    abrirPainel: () => ctx.mostrar(),
    abrirConversa: () => ctx.abrirConversa(),
    reiniciar: () => { app.relaunch(); ctx.sair(); },
    copiar: (t) => { clipboard.writeText(String(t || '')); return true; },
    abrirDoc: (nome) => { if (['LEIA-ME.md', 'N8N.md'].includes(nome)) return shell.openPath(path.join(ctx.DOCS, nome)); return ''; },
    testarPopup: () => { ctx.mini.popup('Pop-up do RADEON funcionando', 'É assim que os avisos aparecem no canto da tela.', 'info', { seg: 8 }); return true; },
    escolherImagem: async () => {
      const r = await dialog.showOpenDialog(ctx.janela, { properties: ['openFile'], filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'bmp', 'avif', 'svg', 'ico', 'apng'] }, { name: 'Todos os arquivos', extensions: ['*'] }] });
      if (r.canceled) return '';
      const dest = path.join(ctx.motor.pasta, `fundo${path.extname(r.filePaths[0]).toLowerCase()}`);
      for (const f of fs.readdirSync(ctx.motor.pasta)) if (/^fundo\.\w+$/.test(f)) { try { fs.unlinkSync(path.join(ctx.motor.pasta, f)); } catch (_) { /* ok */ } }
      fs.copyFileSync(r.filePaths[0], dest);
      ctx.motor.setCfg('fundo_imagem', dest);
      return dest;
    },
    imagemFundo: () => {
      const p = ctx.motor.cfg.fundo_imagem;
      if (!p || !fs.existsSync(p)) return '';
      const ext = path.extname(p).slice(1).toLowerCase();
      const mime = { jpg: 'jpeg', jfif: 'jpeg', svg: 'svg+xml', ico: 'x-icon', apng: 'apng' }[ext] || ext;
      return `data:image/${mime};base64,${fs.readFileSync(p).toString('base64')}`;
    },
    setOpacidade: (v) => { v = Math.max(60, Math.min(100, Number(v) || 100)); ctx.motor.setCfg('janela_opacidade', v); ctx.janela.setOpacity(v / 100); return v; },
    // n8n e Discord
    salvarN8n: (url) => {
      url = String(url || '').trim();
      if (url && !core.validN8n(url)) throw new Error('Isso não parece a URL de um Webhook do n8n (http:// ou https://).');
      ctx.motor.cfg.n8n_url = url;
      if (url && !ctx.motor.cfg.n8n_segredo) ctx.motor.cfg.n8n_segredo = `rdn_${crypto.randomBytes(18).toString('base64url')}`;
      ctx.motor.salvarCfg();
      return { url, temSegredo: !!ctx.motor.cfg.n8n_segredo };
    },
    copiarSegredoN8n: () => {
      if (!ctx.motor.cfg.n8n_segredo) throw new Error('o segredo é criado quando você salva a URL');
      clipboard.writeText(ctx.motor.cfg.n8n_segredo);
      return 'segredo copiado (cabeçalho X-RADEON-Segredo)';
    },
    resumoDiscord: () => {
      const url = ctx.motor.cfg.webhook_url;
      if (!core.validWebhook(url)) throw new Error('Configure o webhook do Discord em AJUSTES.');
      const m = ctx.motor.metas;
      const s = core.resumoHistorico(ctx.motor.store, ctx.motor.cfg.taxas_brl);
      return core.sendWebhook(url, '📊 Resumo — RADEON', [['Hoje', `${core.fmtHm(ctx.motor.store.dia().total)} / meta ${core.fmtHm(m.meta)}`],
        ['Sequência', `${ctx.motor.streak} dias`], ['Na fila', String(ctx.motor.store.fila().length)], ['Atual', core.labelOf(ctx.motor.store.atual(), 60)],
        ['Entregues', String(s.qtd)], ['R$/hora médio', s.rph ? core.fmtMoney(s.rph) : '—']]);
    },
    discordInfo: () => {
      const cid = String(ctx.motor.cfg.discord_app_id || ctx.ATT.discord_app_id || '');
      if (!/^\d+$/.test(cid)) return { txt: 'falta o Application ID do app RADEON no Discord', cor: 'laranja' };
      if (!ctx.motor.cfg.discord_presence) return { txt: 'desligado', cor: '' };
      if (!ctx.discord) return { txt: 'ligando…', cor: '' };
      const i = ctx.discord.info();
      return ({ conectado: { txt: `conectado${i.usuario ? ` como ${i.usuario}` : ''} · aparece no seu perfil`, cor: 'verde' },
        sem_discord: { txt: 'Discord fechado: liga sozinho quando você abrir', cor: '' },
        erro: { txt: i.erro, cor: 'acc' } })[i.estado] || { txt: 'conectando…', cor: '' };
    },
    // voz e conversa
    vozInfo: () => ctx.voz.info(),
    buscarVozes: (busca, idioma, pagina) => require('./voz').buscarVozesFish(busca, idioma, pagina),
    usarVoz: (v) => { ctx.voz.usarVoz(v); ctx.voz.calar(); return ctx.voz.info(); },
    setVoz: (k, v) => {
      if (!['ligada', 'genero_voz', 'voz_id', 'frequencia', 'ia_ligada', 'fish_modelo'].includes(k)) throw new Error('ajuste desconhecido');
      ctx.voz.cfg[k] = v; ctx.voz.salvar();
      if (k === 'ligada' && !v) ctx.voz.calar();
      return ctx.voz.info();
    },
    salvarChaveIa: (k) => {
      k = String(k || '').trim();
      if (k && !/^(sk-ant-|vck_)/.test(k)) throw new Error('isso não parece uma chave do Claude (sk-ant-…) nem do Vercel AI Gateway (vck_…)');
      ctx.voz.cfg.ia_key = k; ctx.voz.cfg.ia_ligada = !!k; ctx.voz.salvar();
      return ctx.voz.info();
    },
    testarVoz: () => { ctx.voz.calar(); const n = ctx.comp.nome; ctx.voz.falar(`Oi${n ? `, ${n}` : ''}! Essa é a minha voz. Bora trabalhar?`, true); return true; },
    calar: () => { ctx.voz.calar(); return true; },
    vozAcabou: (gen) => { const fn = ctx.tocando.get(gen); if (fn) fn(); return true; },
    conversaAberta: (v) => { ctx.setConversaAberta(!!v); return true; },
    conversaHistorico: () => ctx.comp.historico(),
    conversar: (texto) => ctx.comp.responder(texto),
    // add-on
    instalarAddon: () => ctx.instalarAddon(),
    setupInstalar: () => ctx.setupInstalar(),
    setupConferir: () => ctx.setupEstado(),
    removerAddon: () => instalador.remover(),
    addonStatus: () => ctx.addonStatus(),
    // overlay e atualizacao
    verificarAtualizacao: () => ctx.conferirAtualizacao(true),
    forcarReinicioTodos: () => ctx.social.forcarReinicioTodos(),
    trocarSenhaAdmin: (usuario, senha) => ctx.social.trocarSenhaAdmin(usuario, senha),
    versaoApp: () => ({ versao: app.getVersion(), sha: ctx.atualizador ? ctx.atualizador.versaoLocal() : '', empacotado: app.isPackaged }),
    // tela ao vivo
    abrirMinhaSala: () => ctx.social.abrirMinhaSala(false),
    adicionarRapido: (t) => ctx.motor.adicionarRapido(t),
    steamInfo: () => ctx.steamInfo(),
    competitivo: () => ({ ...competitivo.calcular(ctx.motor.store), elos: competitivo.ELOS, rr_div: competitivo.RR_DIV, rr_topo: competitivo.RR_TOPO }),
    steamUsar: (conta, mostrar) => ctx.steamUsar(conta, mostrar),
    steamTirar: () => ctx.steamTirar(),
    previaRapida: (t) => { try { return core.parseQuick(t); } catch (e) { return { erro: e.message }; } },
    adicionar: (campos) => ctx.motor.adicionar(normalizar(campos)),
    // comissao que ja foi feita antes do RADEON: entra direto no historico (e no ranking daquele mes)
    adicionarPassada: (campos) => {
      const c = normalizar(campos);
      const dia = core.fromIso(String(c.concluido || '').slice(0, 10)) || core.fromIso(core.parseDate(String(c.concluido || '')) || '');
      if (!dia) throw new Error('Data de entrega inválida.');
      if (dia > core.today()) throw new Error('A data de entrega não pode ser no futuro.');
      if (!String(c.cliente || '').trim() && !String(c.descricao || '').trim()) throw new Error('Coloque o cliente ou o que foi feito.');
      const horas = Math.max(0, Number(c.horas) || 0);
      delete c.horas;
      const nova = ctx.motor.adicionar({ ...c, status: 'feito', concluido: `${core.isoDate(dia)}T12:00:00`, origem: 'anterior',
        segundos: Math.round(horas * 3600) }, 'comissão anterior');
      if (ctx.social) setTimeout(() => ctx.social.enviarStats(), 1500);
      return nova;
    },
    editar: (cid, campos) => ctx.motor.editar(cid, normalizar(campos)),
    remover: (cid) => ctx.motor.remover(cid),
    reordenar: (ids) => ctx.motor.reordenar(ids),
    mover: (cid, d) => ctx.motor.mover(cid, d),
    trabalharEm: (cid) => ctx.motor.trabalharEm(cid),
    pular: () => ctx.motor.pular(),
    pausar: () => ctx.motor.alternarPausa(),
    concluir: (cid, origem) => !!ctx.motor.concluir(cid, origem || 'manual'),
    concluirAtual: () => !!ctx.motor.concluirAtual('manual'),
    desfazer: () => ctx.motor.desfazer(),
    reabrir: (cid) => ctx.motor.reabrir(cid),
    setCfg: (k, v) => { if (k in core.DEFAULT_CFG) ctx.motor.setCfg(k, v); return ctx.motor.cfg; },
    dados: () => ctx.motor.dados(),
    escolherPasta: async () => {
      const r = await dialog.showOpenDialog(ctx.janela, { properties: ['openDirectory'] });
      return r.canceled ? '' : r.filePaths[0];
    },
    abrirPasta: (p) => shell.openPath(p || ctx.motor.pasta),
    abrirLink: (u) => { if (/^https?:\/\//.test(u)) shell.openExternal(u); },
    testarWebhook: () => core.validWebhook(ctx.motor.cfg.webhook_url)
      ? core.sendWebhook(ctx.motor.cfg.webhook_url, '🔔 Teste do RADEON', [['Status', 'funcionando']]) : 'webhook inválido',
    testarN8n: () => core.validN8n(ctx.motor.cfg.n8n_url)
      ? core.sendN8n(ctx.motor.cfg.n8n_url, 'teste', { msg: 'teste do RADEON' }, ctx.motor.cfg.n8n_segredo) : 'URL inválida',
    sair: () => ctx.sair(),
  };
}

module.exports = { criarAcoes, normalizar };
