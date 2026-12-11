// Icones do painel inteiro (SVG de traco, desenhados aqui; cor = currentColor).
// R.ic(nome) devolve o <svg>. Um observador coloca icone sozinho em: menu, titulos das paginas, titulos dos cartoes,
// rotulos dos blocos de numero e botoes - pelo texto deles. Assim toda tela nova ja nasce com icone.
'use strict';

(() => {
  const P = {
    foco: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2h5M12 2v3"/>',
    fila: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
    alvo: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    historico: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
    trofeu: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M16 5h3v2a3 3 0 0 1-3 3M8 5H5v2a3 3 0 0 0 3 3M12 13v4M8 21h8M9 17h6"/>',
    amigos: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
    usuario: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    ajustes: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    mais: '<path d="M12 5v14M5 12h14"/>',
    lapis: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
    lixo: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    salvar: '<path d="M5 3h11l4 4v14H4V4a1 1 0 0 1 1-1z"/><path d="M8 3v5h7V3M7 21v-7h10v7"/>',
    atualizar: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    imagem: '<rect x="3" y="4" width="18" height="16" rx="1"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
    sair: '<path d="M15 4h4v16h-4M10 17l5-5-5-5M15 12H3"/>',
    chave: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L20 3M16 7l3 3M14 9l2 2"/>',
    escudo: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    email: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 7l9 6 9-6"/>',
    play: '<path d="M7 4l13 8-13 8z"/>',
    pausa: '<path d="M8 5v14M16 5v14"/>',
    pular: '<path d="M5 5l10 7-10 7zM19 5v14"/>',
    enviar: '<path d="M21 3L3 10.5l7 3 3 7.5z"/><path d="M21 3L10 13.5"/>',
    copiar: '<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/>',
    baixar: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
    link: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
    doc: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
    discord: '<path d="M8 7c2.7-.8 5.3-.8 8 0l1.5-1.5C19.5 7 21 10 21 15c-1.6 1.5-3.5 2.3-5 2.5l-1-2c-2 .5-4 .5-6 0l-1 2c-1.5-.2-3.4-1-5-2.5 0-5 1.5-8 3.5-9.5z"/><circle cx="9.5" cy="12" r="1"/><circle cx="14.5" cy="12" r="1"/>',
    conversa: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    mudo: '<path d="M4 9h4l5-4v14l-5-4H4zM17 9l4 6M21 9l-4 6"/>',
    som: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
    sino: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
    camadas: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    cubo: '<path d="M12 2.5l8.5 4.75v9.5L12 21.5l-8.5-4.75v-9.5z"/><path d="M3.5 7.25L12 12l8.5-4.75M12 12v9.5"/>',
    raio: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    paleta: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.5-.8 1.5-1.5 0-1.6-1.5-1.8-1.5-3.2 0-1 .8-1.8 1.8-1.8H16a5 5 0 0 0 5-5C21 6 17 3 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
    transmitir: '<path d="M3 16a5 5 0 0 1 5 5M3 12a9 9 0 0 1 9 9"/><path d="M3 7V5h18v14h-5"/><circle cx="3.5" cy="20.5" r=".5"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M8 8a5.5 5.5 0 0 0 0 8M16 8a5.5 5.5 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
    dinheiro: '<rect x="2.5" y="6" width="19" height="12" rx="1"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v.01M18 15v.01"/>',
    grafico: '<path d="M3 20h18M6 16l4-5 4 3 6-8"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
    fogo: '<path d="M12 21c4 0 7-2.7 7-6.5 0-3.5-2.5-5.5-3.5-8.5-1.5 1.5-2 3-2 4.5C12 8 10.5 5 8.5 3c0 4-3.5 6-3.5 11 0 4 3 7 7 7z"/>',
    calendario: '<rect x="3" y="5" width="18" height="16" rx="1"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    voltar: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    busca: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
    controle: '<path d="M6 8h12a4 4 0 0 1 3.9 4.8l-.9 4.5a2 2 0 0 1-3.4.9L15 15H9l-2.6 3.2a2 2 0 0 1-3.4-.9l-.9-4.5A4 4 0 0 1 6 8z"/><path d="M7 11v3M5.5 12.5h3M15.5 12h.01M17.5 13.5h.01"/>',
    estrela: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    pasta: '<path d="M3 6h6l2 2h10v11H3z"/>',
    servidor: '<rect x="3" y="4" width="18" height="7" rx="1"/><rect x="3" y="13" width="18" height="7" rx="1"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    dica: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    entrar: '<path d="M9 4H5v16h4M14 17l5-5-5-5M19 12H8"/>',
    seta: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  };

  R.ic = (nome, cls = '') => (P[nome]
    ? `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[nome]}</svg>` : '');

  // pagina -> icone (menu e titulos)
  const ABA = { foco: 'foco', fila: 'fila', hoje: 'alvo', analise: 'grafico', hist: 'historico', rank: 'trofeu', amigos: 'amigos', comunidade: 'chat', perfil: 'usuario', ajustes: 'ajustes' };

  // texto -> icone (o primeiro que bater vale). Ordem importa: o mais especifico primeiro.
  const REGRAS = [
    [/steam/, 'controle'], [/discord/, 'discord'], [/n8n/, 'raio'], [/add-?on|blender/, 'cubo'],
    [/transmi|minha sala|compartilhar tela/, 'transmitir'], [/presen|online/, 'radio'],
    [/e-?mail/, 'email'], [/seguran|2 etapas/, 'escudo'], [/senha/, 'chave'], [/sess[aã]o|sair/, 'sair'],
    [/excluir|apagar|remover|lixo|^✕$/, 'lixo'], [/^tirar/, 'x'],
    [/entreg|concluir|confirmar|^ok$/, 'check'],
    [/comiss[aã]o que j[aá] fiz|nova comiss|adicionar|^\+|^nova|^novo/, 'mais'],
    [/editar|^renomear/, 'lapis'], [/salvar/, 'salvar'], [/atualiz|recarreg|^↻/, 'atualizar'],
    [/foto|📷/, 'camera'], [/capa|imagem|fundo|🖼/, 'imagem'], [/apar[eê]ncia|cor do perfil|tema/, 'paleta'],
    [/testar som|^som|sons/, 'som'], [/calar|silenciar/, 'mudo'], [/voz|falar/, 'mic'], [/convers/, 'conversa'],
    [/pop-?up|aviso|notifica/, 'sino'], [/overlay|mini timer/, 'camadas'],
    [/instalar|baixar|download/, 'baixar'], [/leia-me|guia|ajuda|doc/, 'doc'], [/abrir|^ver /, 'link'],
    [/copiar/, 'copiar'], [/enviar|mandar/, 'enviar'], [/testar|^iniciar|^come[cç]ar|retomar/, 'play'],
    [/pausar|pausa/, 'pausa'], [/pular|pr[oó]xim/, 'pular'], [/voltar/, 'voltar'], [/buscar|procurar/, 'busca'],
    [/ranking|posi[cç]/, 'trofeu'], [/amig|pedido/, 'amigos'], [/perfil|usu[aá]rio|conta\b/, 'usuario'],
    [/meta|estimativa/, 'alvo'], [/sequ[eê]ncia|streak|dias seguidos/, 'fogo'],
    [/fatur|valor|recebeu|r\$|por hora|dinheiro|moeda/, 'dinheiro'], [/hora|tempo|foco/, 'relogio'],
    [/hist[oó]ric|entregues/, 'historico'], [/fila|pr[oó]ximas/, 'fila'], [/hoje|semana|m[eê]s|calend|prazo/, 'calendario'],
    [/servidor/, 'servidor'], [/pasta|arquivo/, 'pasta'], [/entrar|login/, 'entrar'], [/gr[aá]fico|evolu/, 'grafico'],
    [/ajuste|config|prefer/, 'ajustes'],
  ];
  const ESCOLHER = (txt) => {
    const t = String(txt || '').trim().toLowerCase();
    if (!t) return '';
    for (const [re, nome] of REGRAS) if (re.test(t)) return nome;
    return '';
  };
  const EMOJI_INICIO = /^[\s✔✓✕✛+↻↑⬆📷🖼📡▶⏸⏭🔊🔇🎙💬⬇]+(?=\S)/u;
  const SO_SIMBOLO = /^[\s✔✓✕✛+↻↑⬆📷🖼📡▶⏸⏭🔊🔇🎙💬⬇]+$/u;

  function poeIcone(el, nome, antes = null) {
    if (!nome || el.querySelector(':scope > svg.ic')) return;
    // tira o emoji do comeco do texto (o icone entra no lugar)
    for (const n of el.childNodes) {
      if (n.nodeType === 3 && n.textContent.trim()) {
        n.textContent = SO_SIMBOLO.test(n.textContent) ? '' : n.textContent.replace(EMOJI_INICIO, '');
        break;
      }
    }
    const tmp = document.createElement('span');
    tmp.innerHTML = R.ic(nome);
    el.insertBefore(tmp.firstChild, antes || el.firstChild);
    el.classList.add('com-ic');
  }

  function decorar(raiz) {
    if (!raiz || !raiz.querySelectorAll) return;
    // menu
    raiz.querySelectorAll('.menu a[data-aba]').forEach((a) => poeIcone(a, ABA[a.dataset.aba]));
    // titulos das paginas: <h1><small>..</small>Titulo</h1>
    raiz.querySelectorAll('.pagina .cab h1').forEach((h) => {
      if (h.querySelector(':scope > svg.ic')) return;
      const pg = h.closest('.pagina');
      const nome = pg && ABA[pg.id.replace('pg-', '')];
      const small = h.querySelector(':scope > small');
      poeIcone(h, nome, small ? small.nextSibling : null);
    });
    // titulos dos cartoes e rotulos dos blocos de numero
    raiz.querySelectorAll('.kick, .tile > small').forEach((k) => {
      if (k.querySelector(':scope > svg.ic')) return;
      poeIcone(k, ESCOLHER(k.textContent));
    });
    // botoes (so os que tem texto; botoes de icone/cor ficam como estao)
    raiz.querySelectorAll('button.btn, .btn').forEach((b) => {
      if (b.querySelector(':scope > svg.ic') || b.closest('.cores') || b.classList.contains('sem-ic')) return;
      const t = b.textContent.trim();
      if (!t || t.length > 40) return;
      // "✕" de fechar (painel, gaveta) e X, nao lixeira: so o ✕ de remover vira lixeira
      poeIcone(b, /^fechar/i.test(b.title || '') ? 'x' : ESCOLHER(t));
    });
  }
  R.decorarIcones = decorar;

  let pendente = false;
  const obs = new MutationObserver(() => {
    if (pendente) return;
    pendente = true;
    requestAnimationFrame(() => { pendente = false; obs.disconnect(); decorar(document.body); ligar(); });
  });
  const ligar = () => obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener('DOMContentLoaded', () => { decorar(document.body); ligar(); });
  if (document.readyState !== 'loading') { decorar(document.body); ligar(); }
})();
