// Idiomas: o app e escrito em portugues; aqui cada texto que aparece na tela (e os placeholder/title) e trocado pelo
// idioma escolhido. Automatico = o idioma do Windows (se o app tem ele; senao English); da pra escolher na mao em
// Ajustes e na tela de entrar. So o dicionario do idioma escolhido e carregado (js/i18n_<idioma>.js). Textos com numero/@usuario no meio ("3 comissoes", "faltam 2h10")
// casam com a entrada do dicionario que tem # no lugar do numero. Conteudo da galera (chat, nomes) nao e traduzido.
'use strict';

(() => {
  // [nome, sigla do quadradinho] · a mesma lista de src/main/idiomas.js (o teste confere)
  const LISTA = {
    pt: ['Português (Brasil)', 'BR'], 'pt-PT': ['Português (Portugal)', 'PT'], en: ['English', 'EN'], es: ['Español', 'ES'],
    fr: ['Français', 'FR'], it: ['Italiano', 'IT'], de: ['Deutsch', 'DE'],
  };
  const IDIOMAS = Object.fromEntries(Object.entries(LISTA).map(([k, v]) => [k, v[0]]));
  const BASE = (() => { const s = document.currentScript && document.currentScript.src; return s ? s.slice(0, s.lastIndexOf('/') + 1) : 'js/'; })();
  const CHAVE = 'vx-idioma';
  const ATRIBUTOS = ['placeholder', 'title', 'aria-label'];
  const PULAR = 'script,style,textarea,code,pre,[contenteditable="true"],[translate="no"],.notranslate';
  const TOKEN = /@[\w.]+|[+−-]?\d+(?:[.,:]\d+)*/g;

  const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
  const molde = (s) => s.replace(TOKEN, '#');

  // dicionarios: window.VX_DIC_<idioma> = { 'texto em portugues': 'tradução', 'faltam #h': 'left #h' }
  const cache = {};
  function dic(l) {
    if (cache[l]) return cache[l];
    const bruto = window['VX_DIC_' + l];
    if (!bruto) return { exato: new Map(), moldes: new Map() };     // ainda carregando: nao guarda o vazio
    const exato = new Map(), moldes = new Map();
    for (const [k, v] of Object.entries(bruto)) {
      const nk = norm(k);
      exato.set(nk, v);
      if (nk.includes('#') || TOKEN.test(nk)) moldes.set(molde(nk), v);
      TOKEN.lastIndex = 0;
    }
    return (cache[l] = { exato, moldes });
  }

  function detectar() {
    const ls = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'pt']);
    for (const l of ls) {
      const t = String(l || '').toLowerCase(), c = t.slice(0, 2);
      if (c === 'pt') return t === 'pt-pt' || t === 'pt-ao' || t === 'pt-mz' ? 'pt-PT' : 'pt';
      if (IDIOMAS[c]) return c;
    }
    return 'en';
  }
  // carrega o dicionario do idioma: durante o carregamento da pagina vai junto (antes de aparecer); depois, na hora
  const carregando = {};
  function carregar(l, pronto) {
    if (l === 'pt' || window['VX_DIC_' + l]) { if (pronto) pronto(); return; }
    const src = `${BASE}i18n_${l}.js`;
    if (document.readyState === 'loading' && !pronto) { document.write(`<script src="${src}"><\/script>`); return; }
    (carregando[l] = carregando[l] || []).push(pronto || (() => {}));
    if (carregando[l].length > 1) return;
    const sc = document.createElement('script');
    sc.src = src;
    sc.onload = sc.onerror = () => { delete cache[l]; const fs = carregando[l] || []; delete carregando[l]; for (const f of fs) { try { f(); } catch (_) {} } };
    (document.head || document.documentElement).appendChild(sc);
  }
  const escolha = () => { try { return localStorage.getItem(CHAVE) || 'auto'; } catch (_) { return 'auto'; } };
  let idioma = escolha() === 'auto' ? detectar() : escolha();
  if (!IDIOMAS[idioma]) idioma = 'en';
  carregar(idioma);

  /** Traduz um texto (sem mexer nos espacos das pontas). null = nao tem traducao. */
  function traduzir(s, l = idioma) {
    if (l === 'pt' || s == null) return null;
    const n = norm(s);
    if (!n || !/[A-Za-zÀ-ÿ]/.test(n)) return null;
    const d = dic(l);
    let t = d.exato.get(n);
    if (t == null) {
      const toks = n.match(TOKEN);
      if (toks) {
        const m = d.moldes.get(molde(n));
        if (m != null) { let i = 0; t = m.replace(/#/g, () => (i < toks.length ? toks[i++] : '#')); }
      }
    }
    if (t == null) return null;
    const ini = /^\s*/.exec(s)[0], fim = /\s*$/.exec(s)[0];
    return ini + t + fim;
  }

  // ---- aplicar na pagina: guarda o original de cada no pra poder trocar de idioma (e voltar pro portugues)
  const regTexto = new WeakMap();         // no de texto -> { orig, trad }
  const regAttr = new WeakMap();          // elemento -> { attr: { orig, trad } }
  const pular = (el) => !el || (el.closest && el.closest(PULAR));

  function noTexto(no) {
    const v = no.nodeValue;
    if (!v || !v.trim()) return;
    const r = regTexto.get(no);
    let orig = v;
    if (r && (v === r.trad || v === r.orig)) orig = r.orig;
    if (pular(no.parentElement)) return;
    const t = traduzir(orig);
    if (t == null) { if (r && v === r.trad) no.nodeValue = r.orig; regTexto.delete(no); return; }
    regTexto.set(no, { orig, trad: t });
    if (v !== t) no.nodeValue = t;
  }
  function atributos(el) {
    if (!el.getAttribute || pular(el)) return;
    let rs = regAttr.get(el);
    for (const a of ATRIBUTOS) {
      const v = el.getAttribute(a);
      if (v == null) continue;
      const r = rs && rs[a];
      const orig = r && (v === r.trad || v === r.orig) ? r.orig : v;
      const t = traduzir(orig);
      if (t == null) { if (r && v === r.trad) el.setAttribute(a, r.orig); if (r) delete rs[a]; continue; }
      if (!rs) { rs = {}; regAttr.set(el, rs); }
      rs[a] = { orig, trad: t };
      if (v !== t) el.setAttribute(a, t);
    }
  }
  function varrer(raiz) {
    if (!raiz) return;
    if (raiz.nodeType === 3) { noTexto(raiz); return; }
    if (raiz.nodeType !== 1 && raiz.nodeType !== 9 && raiz.nodeType !== 11) return;
    if (raiz.nodeType === 1) { if (pular(raiz)) return; atributos(raiz); }
    const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (n.nodeType === 1 && n.matches(PULAR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) noTexto(n); else atributos(n); }
  }

  let tituloOrig = null;
  function titulo() {
    if (tituloOrig == null || (document.title !== tituloOrig && document.title !== traduzir(tituloOrig))) tituloOrig = document.title;
    const t = traduzir(tituloOrig);
    const alvo = t == null ? tituloOrig : t;
    if (document.title !== alvo) document.title = alvo;
  }

  let pend = new Set(), agendado = false;
  function processar() {
    agendado = false;
    const lista = pend; pend = new Set();
    for (const n of lista) if (n.isConnected) varrer(n);
  }
  const obs = new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === 'characterData') pend.add(m.target);
      else if (m.type === 'attributes') pend.add(m.target);
      else for (const n of m.addedNodes) pend.add(n);
    }
    if (!agendado) { agendado = true; queueMicrotask(processar); }
  });

  function aplicar() {
    document.documentElement.lang = idioma === 'pt' ? 'pt-BR' : idioma;
    if (document.body) varrer(document.body);
    titulo();
  }
  function iniciar() {
    aplicar();
    obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATRIBUTOS });
    const tt = document.querySelector('title');
    if (tt) new MutationObserver(titulo).observe(tt, { childList: true, characterData: true, subtree: true });
  }

  /** Troca o idioma ('auto' | 'pt' | 'en' | 'fr' | ...) e retraduz a pagina na hora (as outras janelas ouvem pelo storage). */
  function definir(esc) {
    if (esc !== 'auto' && !IDIOMAS[esc]) esc = 'auto';
    try { localStorage.setItem(CHAVE, esc); } catch (_) {}
    mudar();
  }
  const ouvintes = [], ouvintesInternos = [];
  function mudar() {
    const novo = escolha() === 'auto' ? detectar() : escolha();
    const l = IDIOMAS[novo] ? novo : 'en';
    carregar(l, () => {
      idioma = l;
      aplicar();
      for (const f of [...ouvintesInternos, ...ouvintes]) { try { f(idioma); } catch (_) {} }
    });
  }
  window.addEventListener('storage', (e) => { if (e.key === CHAVE) mudar(); });

  // seletor (Ajustes e tela de entrar): um botao que abre a grade de quadradinhos, um por idioma
  const NOME_AUTO = { pt: 'Automático', 'pt-PT': 'Automático', en: 'Automatic', es: 'Automático', fr: 'Automatique', it: 'Automatico',
    de: 'Automatisch', nl: 'Automatisch', pl: 'Automatycznie', ru: 'Авто', uk: 'Авто', tr: 'Otomatik', ar: 'تلقائي', hi: 'स्वचालित',
    id: 'Otomatis', vi: 'Tự động', th: 'อัตโนมัติ', ja: '自動', ko: '자동', zh: '自动' };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  function rotulo() {
    const e = escolha(), l = e === 'auto' ? detectar() : (IDIOMAS[e] ? e : 'en');
    const [nome, sig] = LISTA[l] || LISTA.en;
    return `<b class="vxi-sig">${sig}</b><span class="vxi-nome">${esc(nome)}${e === 'auto' ? ` <i>· ${esc(NOME_AUTO[idioma] || 'Auto')}</i>` : ''}</span><span class="vxi-seta">▾</span>`;
  }
  function grade() {
    const e = escolha(), det = detectar();
    const q = (v, sig, nome, sub) => `<button type="button" class="vxi-q${v === e ? ' on' : ''}" data-vxi="${v}"><b>${sig}</b><span>${esc(nome)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
    return q('auto', '⟳', NOME_AUTO[idioma] || 'Auto', LISTA[det] ? LISTA[det][0] : '') + Object.entries(LISTA).map(([k, [nome, sig]]) => q(k, sig, nome)).join('');
  }
  function seletor(id = '') {
    return `<div class="vx-idioma" translate="no"${id ? ` id="${id}"` : ''}><button type="button" class="vxi-bt" title="Idioma · Language">${rotulo()}</button><div class="vxi-grade" hidden></div></div>`;
  }
  const fecharTodos = (menos) => { for (const g of document.querySelectorAll('.vx-idioma .vxi-grade')) if (g !== menos) { g.hidden = true; g.parentElement.classList.remove('aberto'); } };
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    const q = t && t.closest('.vxi-q');
    if (q) { e.preventDefault(); fecharTodos(); definir(q.dataset.vxi); return; }
    const bt = t && t.closest('.vxi-bt');
    if (bt) {
      e.preventDefault();
      const g = bt.parentElement.querySelector('.vxi-grade');
      fecharTodos(g);
      if (g.hidden) { g.innerHTML = grade(); g.hidden = false; bt.parentElement.classList.add('aberto'); } else { g.hidden = true; bt.parentElement.classList.remove('aberto'); }
      return;
    }
    if (!(t && t.closest('.vxi-grade'))) fecharTodos();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharTodos(); });
  ouvintesInternos.push(() => { for (const b of document.querySelectorAll('.vx-idioma .vxi-bt')) b.innerHTML = rotulo(); });

  window.VX_I18N = {
    IDIOMAS, LISTA, detectar, definir, escolha, seletor,
    get idioma() { return idioma; },
    t: (s) => { const r = traduzir(s); return r == null ? s : r; },
    aoMudar: (f) => ouvintes.push(f),
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
