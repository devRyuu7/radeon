'use strict';

const MOEDAS = ['BRL', 'USD', 'ROBUX'];
const MOEDA_TXT = { BRL: 'R$', USD: 'US$', ROBUX: 'Robux' };
const TAXAS_BRL = { BRL: 1.0, USD: 5.40, ROBUX: 0.0189 };
const TIPOS = ['modelo', 'rig', 'textura', 'render', 'animação', 'cenário', 'personagem', 'outro'];
const MODOS = ['perguntar', 'auto', 'ignorar'];

const DEFAULT_CFG = {
  overlay_pos: null, overlay_visivel: true, overlay_estilo: 'topo', overlay_ancora: 'meio', overlay_tamanho: 'm',   // ancora: inicio/meio/fim ao longo da borda; tamanho p/m/g; 'topo'/'baixo'/'esquerda'/'direita' = ilha presa na borda; 'flutuante' = a antiga
  janela_pos: null,
  idioma_ui: 'pt',                            // idioma do app (o renderer manda): as falas e a IA do Vertex seguem ele
  ocio_seg: 120, exigir_processo_blender: true, meta_minima_h: 0.0, horas_max_dia: 8.0,
  dias_trabalho: [0, 1, 2, 3, 4, 5],          // 0 = segunda ... 6 = domingo
  pasta_eventos: '', pasta_entregas: '',
  ao_renderizar: 'perguntar', ao_exportar: 'perguntar', ao_entregar_pasta: 'auto',
  notificacao_windows: true, sons: true, volume_sons: 'médio',
  webhook_url: '', discord_ao_concluir: true, n8n_url: '', n8n_segredo: '',
  taxas_brl: { ...TAXAS_BRL },
  vigiar_procrastinacao: true, procrastinacao_min: 3, trazer_blender: true, apps_liberados: 'discord', apps_trabalho_extra: '',
  x_minimiza: false, avisar_amigo_online: true, iniciar_com_windows: true,
  discord_presence: true, discord_procrastinacao: true, discord_mostrar_projeto: false, discord_app_id: '',
  presenca_modo: 'auto', mostrar_atividade: true, compartilhar_tela: false, tela_pedidos: 'perguntar', tela_qualidade: '720p60', tela_som: true, tela_rota: 'auto',
  tema_cor: '', tema_modo: 'noite', fundo_noite: '', fundo_dia: '', fundo_imagem: '', fundo_modo: 'banner', fundo_intensidade: 35, janela_opacidade: 100,
  // DMs do Discord enquanto trabalha (le os toasts do Discord no Windows; desligado por padrao)
  dm_ativo: false, dm_posicao: 'auto', dm_animacao: 'deslizar', dm_duracao_s: 6,
};

// fixos no sistema: ninguem troca pelos Ajustes (nem editando o config.json), senao da pra roubar no foco e nas metas
const CFG_FIXA = { ocio_seg: 50, meta_minima_h: 0, horas_max_dia: 8,
  // musica, chamada e driver da mesa digitalizadora: nao contam hora, mas tambem nao sao procrastinar
  apps_liberados: 'discord, spotify, wacom, huion, pentablet, xppen, xp-pen, gaomon, veikk, opentabletdriver' };

module.exports = { MOEDAS, MOEDA_TXT, TAXAS_BRL, TIPOS, MODOS, DEFAULT_CFG, CFG_FIXA };
