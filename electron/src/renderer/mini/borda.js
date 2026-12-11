// Tela inteira transparente que so aparece enquanto arrasta o overlay: acende a borda onde ele vai grudar.
'use strict';
(() => {
  const ids = ['topo', 'baixo', 'esquerda', 'direita'];
  window.radeon.on('borda', (b) => {
    for (const l of ids) document.getElementById('bd-' + l).classList.toggle('on', !!b && b.lado === l);
    const alvo = document.getElementById('bd-alvo');
    alvo.className = b ? `bd-alvo on ${b.lado} ${b.ancora}` : 'bd-alvo';
  });
})();
