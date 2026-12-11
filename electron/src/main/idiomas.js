// Idiomas do app. pt e o original; en/es sao traduzidos a mao (scripts/i18n_app.tsv); o resto vem do
// scripts/traduzir_auto.js (Google Tradutor). As falas do Vertex sao traduzidas automaticamente em todos (menos pt).
// sigla = o que aparece no quadradinho do seletor · ia = como a IA da conversa chama o idioma
// (a lista do seletor no renderer fica em src/renderer/js/i18n.js; o teste confere que as duas batem)
'use strict';
const IDIOMAS = {
  pt: { nome: 'Português (Brasil)', sigla: 'BR', ia: 'português do Brasil' },
  'pt-PT': { nome: 'Português (Portugal)', sigla: 'PT', google: 'pt-PT', ia: 'português de Portugal' },
  en: { nome: 'English', sigla: 'EN', google: 'en', manual: true, ia: 'inglês (English)' },
  es: { nome: 'Español', sigla: 'ES', google: 'es', manual: true, ia: 'espanhol (español)' },
  fr: { nome: 'Français', sigla: 'FR', google: 'fr', ia: 'francês (français)' },
  it: { nome: 'Italiano', sigla: 'IT', google: 'it', ia: 'italiano' },
  de: { nome: 'Deutsch', sigla: 'DE', google: 'de', ia: 'alemão (Deutsch)' },
};
// na fila: o tradutor ja conhece, mas so entram no seletor (IDIOMAS + i18n.js) quando a traducao terminar
const IDIOMAS_FILA = {
  nl: { nome: 'Nederlands', sigla: 'NL', google: 'nl', ia: 'holandês (Nederlands)' },
  pl: { nome: 'Polski', sigla: 'PL', google: 'pl', ia: 'polonês (polski)' },
  ru: { nome: 'Русский', sigla: 'RU', google: 'ru', ia: 'russo (русский)' },
  uk: { nome: 'Українська', sigla: 'UA', google: 'uk', ia: 'ucraniano (українська)' },
  tr: { nome: 'Türkçe', sigla: 'TR', google: 'tr', ia: 'turco (Türkçe)' },
  ar: { nome: 'العربية', sigla: 'AR', google: 'ar', ia: 'árabe (العربية)' },
  hi: { nome: 'हिन्दी', sigla: 'IN', google: 'hi', ia: 'hindi (हिन्दी)' },
  id: { nome: 'Bahasa Indonesia', sigla: 'ID', google: 'id', ia: 'indonésio (Bahasa Indonesia)' },
  vi: { nome: 'Tiếng Việt', sigla: 'VN', google: 'vi', ia: 'vietnamita (Tiếng Việt)' },
  th: { nome: 'ไทย', sigla: 'TH', google: 'th', ia: 'tailandês (ไทย)' },
  ja: { nome: '日本語', sigla: 'JP', google: 'ja', ia: 'japonês (日本語)' },
  ko: { nome: '한국어', sigla: 'KR', google: 'ko', ia: 'coreano (한국어)' },
  zh: { nome: '中文', sigla: 'CN', google: 'zh-CN', ia: 'chinês simplificado (中文)' },
};
/** os que o tradutor automatico cuida (tudo menos o portugues do Brasil) e o gerador publica */
const IDIOMAS_AUTO = Object.fromEntries(Object.entries(IDIOMAS).filter(([l]) => l !== 'pt'));
const IDIOMAS_TRADUZIR = { ...IDIOMAS_AUTO, ...IDIOMAS_FILA };
module.exports = { IDIOMAS, IDIOMAS_AUTO, IDIOMAS_FILA, IDIOMAS_TRADUZIR };
