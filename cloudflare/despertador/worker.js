// Despertador do Vertex (Cloudflare Worker, plano gratis): a cada 10 min cutuca o servidor do Render pra ele
// nunca dormir (o Render gratis dorme depois de 15 min parado e leva ~1 min pra acordar).
// Tambem responde em /  com o estado da ultima cutucada, pra conferir que esta rodando.
const ALVO = 'https://radeon-ranking.onrender.com/api/v1/status';

async function cutucar() {
  const t0 = Date.now();
  try {
    const r = await fetch(ALVO, { headers: { 'User-Agent': 'Vertex-despertador' }, cf: { cacheTtl: 0 } });
    return { ok: r.ok, status: r.status, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, erro: String(e), ms: Date.now() - t0 };
  }
}

export default {
  async scheduled(_ev, _env, ctx) { ctx.waitUntil(cutucar()); },
  async fetch() {
    const r = await cutucar();
    return new Response(JSON.stringify({ alvo: ALVO, ...r }), { headers: { 'content-type': 'application/json' } });
  },
};
