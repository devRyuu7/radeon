// Tabela de acoes que a interface pode pedir via `R.acao(nome, ...)`, extraida do main.js.
'use strict';

const { app, dialog, shell, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('./core');
const instalador = require('./instalador');
const competitivo = require('./competitivo');
const importar = require('./core/importar');

function normalizar(c) {
  const out = { ...c };
  if ('valor' in out) out.valor = typeof out.valor === 'number' ? out.valor : core.parseMoney(String(out.valor));
  if ('horas_est' in out) out.horas_est = typeof out.horas_est === 'number' ? out.horas_est : core.parseHours(String(out.horas_est));
  if ('prazo' in out && out.prazo && !core.fromIso(out.prazo)) out.prazo = core.parseDate(out.prazo);
  if ('segundos' in out) out.segundos = Math.max(0, Number(out.segundos) || 0);
  if (!out.apelido && out.descricao) out.apelido = core.norm(String(out.descricao).split(/\s+/)[0]).replace(/[^a-z0-9]/g, '');
  return out;
}

/** Le o arquivo da planilha como texto (UTF-8 ou, se nao for, Windows-1252 do "CSV" antigo do Excel). */
function lerArquivoPlanilha(p) {
  const ext = path.extname(p).toLowerCase();
  const excel = 'Esse arquivo é do Excel/planilha, não CSV. No Excel: Arquivo > Salvar como > "CSV UTF-8 (delimitado por vírgulas)" e importe o .csv. (No Google Planilhas: Arquivo > Fazer download > CSV.)';
  if (['.xlsx', '.xls', '.xlsm', '.xlsb', '.ods', '.numbers'].includes(ext)) throw new Error(excel);
  const st = fs.statSync(p);
  if (st.size > 5 * 1024 * 1024) throw new Error('Planilha grande demais (mais de 5 MB).');
  const buf = fs.readFileSync(p);
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) throw new Error(excel);   // zip = xlsx renomeado
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    return new TextDecoder(buf[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(buf);       // "Texto Unicode" do Excel
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) { /* nao e UTF-8 */ }
  try { return new TextDecoder('windows-1252').decode(buf); } catch (_) { return buf.toString('latin1'); }
}

/**
 * `ctx` dá acesso ao estado mutável do main.js (janela, motor, social, mini, discord, voz, comp, atualizador)
 * e às funções auxiliares que ele define (mostrar, abrirConversa, instalarAddon, ...), sem copiar nada: cada
 * getter lê o valor atual da variável do main.js no momento em que a ação é de fato chamada pela interface.
 */
// ajustes que nenhuma tela muda pelo setCfg generico (tem acao propria, ou nao mudam nunca)
const CFG_TRAVADA = new Set(['pasta_eventos', 'n8n_segredo']);
// ajustes com lista fechada de valores (uma tela comprometida nao liga "aceitar tela sem perguntar")
const CFG_OPCOES = { tela_pedidos: ['perguntar', 'negar'] };
let ultimaPastaEscolhida = null;

function criarAcoes(ctx) {
  // ultima previa de planilha: a interface so devolve o token e os numeros das linhas escolhidas,
  // e o que entra na fila e sempre o que o main validou (nunca campos vindos da interface)
  let previa = null;
  const previaPlanilha = (texto, arquivo) => {
    const r = importar.analisarPlanilha(texto);
    const naFila = new Set(ctx.motor.store.fila().map((c) => `${core.norm(c.cliente)}|${core.norm(c.descricao)}`));
    for (const l of r.linhas) {
      l.duplicada = !l.erro && naFila.has(`${core.norm(l.campos.cliente)}|${core.norm(l.campos.descricao)}`);
      if (l.duplicada) l.avisos.push('parece que já está na fila');
      delete l.bruto;
    }
    previa = { token: crypto.randomBytes(8).toString('hex'), linhas: r.linhas };
    return { ...r, token: previa.token, arquivo };
  };
  return {
    // janela / sistema
    abrirPainel: () => ctx.mostrar(),
    abrirConversa: () => ctx.abrirConversa(),
    reiniciar: () => { app.relaunch(); ctx.sair(); },
    copiar: (t) => { clipboard.writeText(String(t || '')); return true; },
    abrirDoc: (nome) => { if (['LEIA-ME.md', 'N8N.md'].includes(nome)) return shell.openPath(path.join(ctx.DOCS, nome)); return ''; },
    testarPopup: () => { ctx.mini.popup('Pop-up do Vertex funcionando', 'É assim que os avisos aparecem no canto da tela.', 'info', { seg: 8 }); return true; },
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
      // so a copia que o app fez na propria pasta (fundo.ext): nunca le um arquivo qualquer do disco
      if (!p || path.dirname(path.resolve(p)) !== path.resolve(ctx.motor.pasta) || !/^fundo\.\w+$/.test(path.basename(p))) return '';
      if (!fs.existsSync(p)) return '';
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
      return core.sendWebhook(url, '📊 Resumo — Vertex', [['Hoje', `${core.fmtHm(ctx.motor.store.dia().total)} / meta ${core.fmtHm(m.meta)}`],
        ['Sequência', `${ctx.motor.streak} dias`], ['Na fila', String(ctx.motor.store.fila().length)], ['Atual', core.labelOf(ctx.motor.store.atual(), 60)],
        ['Entregues', String(s.qtd)], ['R$/hora médio', s.rph ? core.fmtMoney(s.rph) : '—']]);
    },
    discordInfo: () => {
      const cid = String(ctx.motor.cfg.discord_app_id || ctx.ATT.discord_app_id || '');
      if (!/^\d+$/.test(cid)) return { txt: 'falta o Application ID do app Vertex no Discord', cor: 'laranja' };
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
      if (!['ligada', 'genero_voz', 'voz_id', 'frequencia', 'ia_ligada', 'fish_modelo', 'personalidade', 'nome_ia'].includes(k)) throw new Error('ajuste desconhecido');
      if (k === 'personalidade') v = require('./personalidades').valida(v);
      if (k === 'nome_ia') {                 // nome que a pessoa deu pro assistente que fala
        v = String(v || '').replace(/\s+/g, ' ').trim();
        if (!/^[\p{L}\p{N}][\p{L}\p{N} '-]{0,15}$/u.test(v)) throw new Error('Nome: de 1 a 16 letras ou números.');
      }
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
    testarVoz: () => { ctx.voz.calar(); ctx.voz.falar(ctx.comp.f('teste_voz'), true); return true; },
    apresentarNome: () => { ctx.voz.calar(); ctx.voz.falar(ctx.comp.f('novo_nome'), true); return true; },
    personalidades: () => ({ escolhida: 'auto', lista: require('./personalidades').lista() }),   // automatica: nao pergunta mais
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
    // importar servicos de uma planilha (CSV): base -> previa -> importar so as linhas validas escolhidas
    planilhaBase: async () => {
      const r = await dialog.showSaveDialog(ctx.janela, { title: 'Salvar planilha base',
        defaultPath: path.join(app.getPath('documents'), 'Vertex-servicos.csv'),
        filters: [{ name: 'Planilha CSV', extensions: ['csv'] }] });
      if (r.canceled || !r.filePath) return '';
      fs.writeFileSync(r.filePath, importar.planilhaBase(), 'utf-8');
      shell.showItemInFolder(r.filePath);
      return r.filePath;
    },
    planilhaAbrir: async () => {
      const r = await dialog.showOpenDialog(ctx.janela, { title: 'Importar planilha de serviços', properties: ['openFile'],
        filters: [{ name: 'Planilha CSV', extensions: ['csv', 'txt', 'tsv'] }, { name: 'Todos os arquivos', extensions: ['*'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      return previaPlanilha(lerArquivoPlanilha(r.filePaths[0]), path.basename(r.filePaths[0]));
    },
    planilhaTexto: (texto) => previaPlanilha(String(texto || '').slice(0, 2 * 1024 * 1024), 'texto colado'),
    planilhaImportar: (token, numeros) => {
      if (!previa || previa.token !== token) throw new Error('A prévia expirou. Abra a planilha de novo.');
      const quero = new Set((Array.isArray(numeros) ? numeros : []).map(Number));
      const novas = [];
      for (const l of previa.linhas) {
        if (l.erro || !quero.has(l.n)) continue;
        novas.push(ctx.motor.adicionar(normalizar(l.campos), 'planilha'));
      }
      previa = null;
      return { importadas: novas.length };
    },
    planilhaPrompt: () => { clipboard.writeText(importar.promptIa()); return true; },
    // teste: RADEON_IMPORTAR_TESTE=arquivo.csv abre a previa sem o dialogo (e RADEON_IMPORTAR_TESTE_OK=1 ja importa)
    planilhaTeste: () => {
      const p = process.env.RADEON_IMPORTAR_TESTE;
      if (!p) return null;
      return { ...previaPlanilha(lerArquivoPlanilha(p), path.basename(p)), auto: process.env.RADEON_IMPORTAR_TESTE_OK === '1' };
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
    setCfg: (k, v) => {
      if (!Object.hasOwn(core.DEFAULT_CFG, k) || Object.hasOwn(core.CFG_FIXA, k)) return ctx.motor.cfg;
      // ajustes sensiveis: so com valor conferido (uma tela comprometida nao aponta o app pra onde quiser)
      if (CFG_TRAVADA.has(k)) throw new Error('esse ajuste não pode ser mudado assim');
      if (Object.hasOwn(CFG_OPCOES, k) && !CFG_OPCOES[k].includes(v)) throw new Error('valor inválido');
      const pad = core.DEFAULT_CFG[k];                // nada de objeto gigante num ajuste que e texto/numero
      if (v !== null && typeof v === 'object' && (pad === null || typeof pad !== 'object')) throw new Error('valor inválido');
      if (typeof v === 'string' && v.length > 2000) throw new Error('valor grande demais');
      if (k === 'fundo_imagem' && v !== '') throw new Error('use o botão de escolher imagem');
      if (k === 'webhook_url' && v && !core.validWebhook(String(v))) throw new Error('isso não parece um webhook do Discord');
      if (k === 'n8n_url' && v && !core.validN8n(String(v))) throw new Error('URL do n8n inválida');
      if (k === 'pasta_entregas' && v && v !== ultimaPastaEscolhida) throw new Error('escolha a pasta pelo botão');
      ctx.motor.setCfg(k, v);
      return ctx.motor.cfg;
    },
    dados: () => ctx.motor.dados(),
    escolherPasta: async () => {
      const r = await dialog.showOpenDialog(ctx.janela, { properties: ['openDirectory'] });
      if (!r.canceled) ultimaPastaEscolhida = r.filePaths[0];
      return r.canceled ? '' : r.filePaths[0];
    },
    // so abre a pasta de dados do app (antes aceitava qualquer caminho, e o Windows executa .exe/.lnk)
    abrirPasta: () => shell.openPath(ctx.motor.pasta),
    abrirLink: (u) => { if (typeof u === 'string' && /^https:\/\/[^\s]+$/i.test(u)) shell.openExternal(u); },
    testarWebhook: () => core.validWebhook(ctx.motor.cfg.webhook_url)
      ? core.sendWebhook(ctx.motor.cfg.webhook_url, '🔔 Teste do Vertex', [['Status', 'funcionando']]) : 'webhook inválido',
    testarN8n: () => core.validN8n(ctx.motor.cfg.n8n_url)
      ? core.sendN8n(ctx.motor.cfg.n8n_url, 'teste', { msg: 'teste do Vertex' }, ctx.motor.cfg.n8n_segredo) : 'URL inválida',
    sair: () => ctx.sair(),
  };
}

module.exports = { criarAcoes, normalizar, lerArquivoPlanilha };
