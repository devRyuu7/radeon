// Emblemas do rank competitivo (desenho proprio do RADEON). Cada elo fica mais elaborado que o anterior:
// Ferro (placa) > Bronze (escudo) > Prata (escudo com laminas) > Ouro (coroa) > Platina (crista) > Diamante (gema)
// > Lendario (louros) > Mitico (asas) > RADEON (o globo do logo em explosao de luz). Divisao = 1 a 3 barrinhas.
'use strict';

(() => {
  const ELOS = [
    { id: 'ferro', nome: 'Ferro', cor: '#7d8591', clara: '#c3c9d1' },
    { id: 'bronze', nome: 'Bronze', cor: '#b0683a', clara: '#f0a874' },
    { id: 'prata', nome: 'Prata', cor: '#9fb1c4', clara: '#eef4fb' },
    { id: 'ouro', nome: 'Ouro', cor: '#e2a822', clara: '#ffe38a' },
    { id: 'platina', nome: 'Platina', cor: '#21b5a8', clara: '#9ff5e9' },
    { id: 'diamante', nome: 'Diamante', cor: '#a86bff', clara: '#e3ccff' },
    { id: 'lendario', nome: 'Lendário', cor: '#2fd16a', clara: '#b8ffcf' },
    { id: 'mitico', nome: 'Mítico', cor: '#ff3b55', clara: '#ffb3bf' },
    { id: 'radeon', nome: 'RADEON', cor: '#ff6a1a', clara: '#ffe2a8' },
  ];
  const RR_DIV = 100, TOPO = ELOS.length - 1, RR_TOPO = TOPO * 3 * RR_DIV;
  R.ELOS = ELOS;

  R.eloDe = (rr) => {
    rr = Math.max(0, Math.floor(rr || 0));
    if (rr >= RR_TOPO) return { indice: TOPO, ...ELOS[TOPO], div: null, rrDiv: rr - RR_TOPO, prox: null, rr };
    const indice = Math.floor(rr / (3 * RR_DIV));
    return { indice, ...ELOS[indice], div: Math.floor((rr % (3 * RR_DIV)) / RR_DIV) + 1, rrDiv: rr % RR_DIV, prox: RR_DIV - (rr % RR_DIV), rr };
  };
  R.nomeElo = (e) => (e.div ? `${e.nome} ${e.div}` : e.nome);

  // corpo de cada emblema (viewBox 0 0 100 100); G = gradiente principal, L = brilho, E = escuro
  const CORPO = [
    // 0 Ferro: placa hexagonal com rebites
    () => `<path d="M50 12 82 30v40L50 88 18 70V30z" fill="url(#G)" stroke="url(#E)" stroke-width="3"/>
      <path d="M50 24 72 36v28L50 76 28 64V36z" fill="none" stroke="url(#L)" stroke-width="2" opacity=".6"/>
      ${[[50, 18], [77, 33], [77, 67], [50, 82], [23, 67], [23, 33]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.2" fill="url(#L)"/>`).join('')}`,
    // 1 Bronze: escudo com chevron
    () => `<path d="M50 10 80 20v26c0 20-13 34-30 42C33 80 20 66 20 46V20z" fill="url(#G)" stroke="url(#E)" stroke-width="3"/>
      <path d="M33 44 50 56 67 44" fill="none" stroke="url(#L)" stroke-width="6" stroke-linejoin="round"/>
      <path d="M50 16 74 24v21c0 16-10 28-24 35" fill="none" stroke="url(#L)" stroke-width="2" opacity=".45"/>`,
    // 2 Prata: escudo com laminas dos lados
    () => `<path d="M20 30 6 22l6 26 10 6zM80 30l14-8-6 26-10 6z" fill="url(#G)" stroke="url(#E)" stroke-width="2"/>
      <path d="M50 10 78 20v26c0 20-12 33-28 41C34 79 22 66 22 46V20z" fill="url(#G)" stroke="url(#E)" stroke-width="3"/>
      <path d="M35 40 50 50 65 40M35 52 50 62 65 52" fill="none" stroke="url(#L)" stroke-width="5" stroke-linejoin="round"/>`,
    // 3 Ouro: escudo coroado
    () => `<path d="M26 26 32 8l9 10 9-14 9 14 9-10 6 18z" fill="url(#G)" stroke="url(#E)" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M50 22 80 30v20c0 19-13 31-30 40C33 81 20 69 20 50V30z" fill="url(#G)" stroke="url(#E)" stroke-width="3"/>
      <path d="M50 34 56 46l13 2-9 9 2 13-12-6-12 6 2-13-9-9 13-2z" fill="url(#L)"/>`,
    // 4 Platina: crista em losango com aletas
    () => `<path d="M14 50 30 34v32zM86 50 70 34v32z" fill="url(#G)" stroke="url(#E)" stroke-width="2"/>
      <path d="M50 6 80 50 50 94 20 50z" fill="url(#G)" stroke="url(#E)" stroke-width="3" stroke-linejoin="round"/>
      <path d="M50 20 70 50 50 80 30 50z" fill="none" stroke="url(#L)" stroke-width="2.5"/>
      <path d="M38 46 50 56 62 46M38 36 50 46 62 36" fill="none" stroke="url(#L)" stroke-width="4" stroke-linejoin="round"/>`,
    // 5 Diamante: gema lapidada com brilho
    () => `<path d="M28 18h44l18 22-40 50-40-50z" fill="url(#G)" stroke="url(#E)" stroke-width="3" stroke-linejoin="round"/>
      <path d="M10 40h80M28 18l12 22 10-22 10 22 12-22M40 40l10 50 10-50" fill="none" stroke="url(#L)" stroke-width="2" opacity=".8"/>
      <path d="M50 24l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#fff" opacity=".9"/>
      <path d="M84 12l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z" fill="url(#L)"/>`,
    // 6 Lendario: gema dentro de louros
    () => `<path d="M30 84C14 74 8 56 12 36M70 84c16-10 22-28 18-48" fill="none" stroke="url(#G)" stroke-width="4" stroke-linecap="round"/>
      ${[[13, 44, -50], [15, 58, -35], [21, 70, -20], [87, 44, 50], [85, 58, 35], [79, 70, 20]].map(([x, y, r]) => `<ellipse cx="${x}" cy="${y}" rx="4" ry="8" transform="rotate(${r} ${x} ${y})" fill="url(#G)" stroke="url(#E)" stroke-width="1.2"/>`).join('')}
      <path d="M50 12 74 30 66 72 50 86 34 72 26 30z" fill="url(#G)" stroke="url(#E)" stroke-width="3" stroke-linejoin="round"/>
      <path d="M50 12v74M26 30l24 14 24-14M34 72l16-28 16 28" fill="none" stroke="url(#L)" stroke-width="2" opacity=".75"/>
      <circle cx="50" cy="44" r="6" fill="#fff" opacity=".85"/>`,
    // 7 Mitico: asas abertas + gema com chifres
    () => `<path d="M42 50C30 30 14 26 2 30c8 4 12 8 14 14-6 0-10 2-12 6 8 0 14 2 18 8-4 2-6 4-6 8 10-4 18-6 26-6z" fill="url(#G)" stroke="url(#E)" stroke-width="2" stroke-linejoin="round"/>
      <path d="M58 50c12-20 28-24 40-20-8 4-12 8-14 14 6 0 10 2 12 6-8 0-14 2-18 8 4 2 6 4 6 8-10-4-18-6-26-6z" fill="url(#G)" stroke="url(#E)" stroke-width="2" stroke-linejoin="round"/>
      <path d="M38 22 32 6l12 12M62 22l6-16-12 12" fill="url(#G)" stroke="url(#E)" stroke-width="2" stroke-linejoin="round"/>
      <path d="M50 14 68 30v26L50 88 32 56V30z" fill="url(#G)" stroke="url(#E)" stroke-width="3" stroke-linejoin="round"/>
      <path d="M50 22 62 34v18L50 74 38 52V34z" fill="none" stroke="url(#L)" stroke-width="2"/>
      <circle cx="50" cy="42" r="5.5" fill="#fff" opacity=".9"/>`,
    // 8 RADEON: o globo do logo numa explosao de luz
    () => `<g opacity=".9">${Array.from({ length: 16 }, (_, i) => {
        const a = (i * Math.PI) / 8, r1 = 30, r2 = i % 2 ? 44 : 49;
        const p = (r, d) => `${(50 + r * Math.cos(a + d)).toFixed(1)} ${(50 + r * Math.sin(a + d)).toFixed(1)}`;
        return `<path d="M${p(r1, -0.12)} L${p(r2, 0)} L${p(r1, 0.12)}z" fill="url(#G)"/>`;
      }).join('')}</g>
      <circle cx="50" cy="50" r="30" fill="url(#E)" stroke="url(#G)" stroke-width="3"/>
      <circle cx="50" cy="50" r="20" fill="none" stroke="url(#L)" stroke-width="3"/>
      <ellipse cx="50" cy="50" rx="9" ry="20" fill="none" stroke="url(#L)" stroke-width="3"/>
      <path d="M30 50h40" stroke="url(#L)" stroke-width="3"/>
      <circle cx="50" cy="50" r="27" fill="none" stroke="#fff" stroke-width="1" opacity=".35"/>`,
  ];

  let nEmb = 0;
  /** SVG do emblema. elo: indice (0-8) ou objeto de R.eloDe. tam em px. */
  R.emblema = (elo, tam = 48, div = null) => {
    const e = typeof elo === 'number' ? { indice: elo, ...ELOS[elo], div } : elo;
    const id = `em${++nEmb}`;
    const d = e.div == null ? '' : Array.from({ length: 3 }, (_, i) => {
      const on = i < e.div;
      return `<rect x="${37 + i * 9.5}" y="94" width="7" height="5" rx="1" fill="${on ? e.clara : '#ffffff'}" opacity="${on ? 1 : 0.15}"/>`;
    }).join('');
    const corpo = CORPO[e.indice]().replace(/url\(#([GLE])\)/g, `url(#${id}$1)`);
    return `<svg class="emblema e-${e.id}" width="${tam}" height="${tam}" viewBox="0 -2 100 104" aria-label="${R.esc(R.nomeElo(e))}">
      <defs>
        <linearGradient id="${id}G" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${e.clara}"/><stop offset=".55" stop-color="${e.cor}"/><stop offset="1" stop-color="${e.cor}" stop-opacity=".75"/></linearGradient>
        <linearGradient id="${id}L" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="${e.clara}"/></linearGradient>
        <linearGradient id="${id}E" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${e.cor}"/><stop offset="1" stop-color="#14090a"/></linearGradient>
      </defs>
      <g style="filter:drop-shadow(0 0 ${e.indice >= 5 ? 5 : 2}px ${e.cor}88)">${corpo}</g>${d}</svg>`;
  };
})();
