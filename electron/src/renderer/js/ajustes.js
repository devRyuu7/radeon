// Aba AJUSTES: trabalho, Blender e entregas, avisos, procrastinacao, Discord/n8n, aparencia e registro.
'use strict';

(() => {
  const pg = R.$('#pg-ajustes');
  const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const MODOS = [['perguntar', 'Perguntar'], ['auto', 'Concluir sozinho'], ['ignorar', 'Ignorar']];
  const CORES = ['#ff4417', '#e0182d', '#ff7a1a', '#e91e8c', '#7c4dff', '#2979ff', '#00b8d4', '#00c26e', '#ffcc33', '#c3c3c3'];

  const linha = (titulo, sub, controle) => `<div class="aj-linha"><div class="txt"><b>${titulo}</b>${sub ? `<small>${sub}</small>` : ''}</div>${controle}</div>`;
  const tog = (k) => `<div class="toggle" data-tog="${k}"></div>`;
  const num = (k, passo = 1) => `<input type="number" data-num="${k}" step="${passo}" min="0">`;
  const segm = (k, ops) => `<div class="segm" data-seg="${k}">${ops.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div>`;

  pg.innerHTML = `
    <div class="cab entra"><h1><small>03 · Conta</small>Ajustes</h1></div>
    <div class="aj-grade">
      <div class="cartao entra"><div class="kick">Trabalho e metas</div>
        ${linha('Dias de trabalho', 'a meta é dividida só por esses dias', `<div class="dias" id="aj-dias">${DIAS.map((d, i) => `<button data-d="${i}">${d}</button>`).join('')}</div>`)}
        ${linha('Pausa por ócio (s)', 'sem mexer mouse/teclado por isso = pausa', num('ocio_seg', 10))}
        ${linha('Meta mínima por dia (h)', 'mesmo se os prazos pedirem menos', num('meta_minima_h', 0.5))}
        ${linha('Máximo por dia (h)', 'acima disso avisa risco de atraso', num('horas_max_dia', 0.5))}
        ${linha('Outros programas de trabalho', 'separados por vírgula (exe ou título)', '<input type="text" data-txt="apps_trabalho_extra">')}
      </div>
      <div class="cartao entra"><div class="kick">Blender e entregas</div>
        ${linha('Ao terminar um render', '', segm('ao_renderizar', MODOS))}
        ${linha('Ao exportar (FBX, glTF…)', '', segm('ao_exportar', MODOS))}
        ${linha('Arquivo novo na pasta de entregas', '', segm('ao_entregar_pasta', MODOS))}
        ${linha('Pasta de entregas', '<span id="aj-pasta">nenhuma</span>', '<button class="btn peq" id="aj-pasta-bt">Escolher</button>')}
        ${linha('Só contar o blender.exe', 'ignora abas “Blender” no navegador', tog('exigir_processo_blender'))}
      </div>
      <div class="cartao entra"><div class="kick">Avisos e procrastinação</div>
        ${linha('Notificações do Windows', '', tog('notificacao_windows'))}
        ${linha('Sons', '', tog('sons'))}
        ${linha('Volume', '', segm('volume_sons', [['baixo', 'Baixo'], ['médio', 'Médio'], ['alto', 'Alto']]))}
        ${linha('Bronca quando procrastinar', 'YouTube, TikTok… no meio do trabalho', tog('vigiar_procrastinacao'))}
        ${linha('Minutos até a bronca', '', num('procrastinacao_min', 1))}
        ${linha('Apps liberados', 'não contam como procrastinação', '<input type="text" data-txt="apps_liberados">')}
        ${linha('O X só minimiza', 'fica na bandeja contando', tog('x_minimiza'))}
      </div>
      <div class="cartao entra"><div class="kick">Discord e automações</div>
        ${linha('Webhook do Discord', 'manda um resumo a cada entrega', '<input type="text" class="largo" data-txt="webhook_url" placeholder="https://discord.com/api/webhooks/…" style="width:220px">')}
        ${linha('Avisar no Discord ao entregar', '', tog('discord_ao_concluir'))}
        ${linha('Testar webhook', '<span id="aj-wh"></span>', '<button class="btn peq" id="aj-wh-bt">Testar</button>')}
        ${linha('Webhook do n8n', 'recebe os eventos do app', '<input type="text" data-txt="n8n_url" placeholder="https://…" style="width:220px">')}
        ${linha('Testar n8n', '<span id="aj-n8n"></span>', '<button class="btn peq" id="aj-n8n-bt">Testar</button>')}
      </div>
      <div class="cartao entra"><div class="kick">Aparência</div>
        ${linha('Cor de destaque', 'muda o laranja do app inteiro', `<div class="cores" id="aj-cores">${CORES.map((c) => `<button style="--c:${c}" data-c="${c}"></button>`).join('')}</div>`)}
      </div>
      <div class="cartao entra"><div class="kick">Registro <span class="dir"><a href="#" id="aj-abrir">abrir pasta dos dados</a></span></div>
        <div class="log" id="aj-log"></div></div>
    </div>`;

  const set = (k, v) => R.acao('setCfg', k, v).then((cfg) => { R.dados.cfg = cfg; pintar(R.dados); }).catch(R.erro);
  R.$$('[data-tog]', pg).forEach((t) => { t.onclick = () => { R.som('clique'); set(t.dataset.tog, !R.dados.cfg[t.dataset.tog]); }; });
  R.$$('[data-num]', pg).forEach((i) => { i.onchange = () => { const v = Number(i.value); if (!Number.isNaN(v) && v >= 0) set(i.dataset.num, v); }; });
  R.$$('[data-txt]', pg).forEach((i) => { i.onchange = () => set(i.dataset.txt, i.value.trim()); });
  R.$$('[data-seg]', pg).forEach((s) => R.$$('button', s).forEach((b) => { b.onclick = () => { R.som('clique'); set(s.dataset.seg, b.dataset.v); }; }));
  R.$$('#aj-dias button').forEach((b) => {
    b.onclick = () => {
      const d = Number(b.dataset.d);
      const atual = new Set(R.dados.cfg.dias_trabalho || []);
      atual.has(d) ? atual.delete(d) : atual.add(d);
      set('dias_trabalho', [...atual].sort());
    };
  });
  R.$$('#aj-cores button').forEach((b) => { b.onclick = () => set('tema_cor', b.dataset.c === '#ff4417' ? '' : b.dataset.c); });
  R.$('#aj-pasta-bt').onclick = async () => { const p = await R.acao('escolherPasta'); if (p) set('pasta_entregas', p); };
  R.$('#aj-wh-bt').onclick = async () => { R.$('#aj-wh').textContent = 'enviando…'; R.$('#aj-wh').textContent = await R.acao('testarWebhook'); };
  R.$('#aj-n8n-bt').onclick = async () => { R.$('#aj-n8n').textContent = 'enviando…'; R.$('#aj-n8n').textContent = await R.acao('testarN8n'); };
  R.$('#aj-abrir').onclick = (e) => { e.preventDefault(); R.acao('abrirPasta'); };

  function pintar(d) {
    const cfg = d.cfg;
    R.$$('[data-tog]', pg).forEach((t) => t.classList.toggle('on', !!cfg[t.dataset.tog]));
    R.$$('[data-num]', pg).forEach((i) => { if (document.activeElement !== i) i.value = cfg[i.dataset.num] ?? ''; });
    R.$$('[data-txt]', pg).forEach((i) => { if (document.activeElement !== i) i.value = cfg[i.dataset.txt] || ''; });
    R.$$('[data-seg]', pg).forEach((s) => R.$$('button', s).forEach((b) => b.classList.toggle('on', cfg[s.dataset.seg] === b.dataset.v)));
    R.$$('#aj-dias button').forEach((b) => b.classList.toggle('on', (cfg.dias_trabalho || []).includes(Number(b.dataset.d))));
    R.$$('#aj-cores button').forEach((b) => b.classList.toggle('on', (cfg.tema_cor || '#ff4417') === b.dataset.c));
    R.$('#aj-pasta').textContent = cfg.pasta_entregas || 'nenhuma';
    R.aplicarTema(cfg.tema_cor);
    R.$('#aj-log').innerHTML = d.logs.slice().reverse().map((l) => `<div><time>${l.hora}</time>${R.esc(l.msg)}</div>`).join('');
  }
  R.paginas.ajustes = { dados: pintar };
  R.logNovo = (l) => {
    const box = R.$('#aj-log');
    box.insertAdjacentHTML('afterbegin', `<div><time>${l.hora}</time>${R.esc(l.msg)}</div>`);
  };

  // cor de destaque no app inteiro
  R.aplicarTema = (cor) => {
    cor = /^#[0-9a-f]{6}$/i.test(cor || '') ? cor : '#ff4417';
    const r = document.documentElement.style;
    const [x, y, z] = [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16));
    const claro = '#' + [x, y, z].map((v) => Math.round(v + (255 - v) * 0.25).toString(16).padStart(2, '0')).join('');
    r.setProperty('--acc', cor);
    r.setProperty('--acc-claro', claro);
    r.setProperty('--acc-fundo', `rgba(${x}, ${y}, ${z}, .12)`);
  };
})();
