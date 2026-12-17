// Endereco gratis do Vertex no Cloudflare (vertex3d.pages.dev): fica na frente do servidor do Render.
// Tudo passa por aqui -> protecao do Cloudflare (DDoS, HTTPS) e os arquivos do site (js, css, imagens)
// ficam guardados no Cloudflare perto de quem acessa (Sao Paulo pro Brasil), entao o site abre bem mais rapido.
// A API e as paginas continuam vindo do servidor (nada e guardado de conta/ranking).
const SERVIDOR = 'https://vertexinc.fly.dev';      // era o Render (suspenso por limite de trafego)
const ESTATICO = /^\/(assets|elos)\/|\.(js|css|png|jpg|jpeg|webp|svg|ico|gif|woff2?)$/i;

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const h = new Headers();
    for (const [k, v] of req.headers) if (!/^(cf-|x-forwarded-|x-real-ip|x-vertex-|host$|cdn-loop)/i.test(k)) h.set(k, v);
    h.set('X-Forwarded-For', req.headers.get('CF-Connecting-IP') || '');
    // IP de quem acessou + segredo combinado com o servidor (PROXY_SEGREDO no Cloudflare e no Render):
    // assim o servidor sabe o IP certo e ninguem consegue inventar esse cabecalho chamando o Render direto
    if (env && env.PROXY_SEGREDO) {
      h.set('X-Vertex-Proxy', env.PROXY_SEGREDO);
      h.set('X-Vertex-IP', req.headers.get('CF-Connecting-IP') || '');
    }
    h.set('X-Forwarded-Host', u.host);
    const estatico = req.method === 'GET' && ESTATICO.test(u.pathname) && !u.pathname.startsWith('/api/');
    const hash = u.pathname.startsWith('/assets/');           // nome com hash: pode guardar por muito tempo
    const pedir = () => fetch(SERVIDOR + u.pathname + u.search, {
      method: req.method, headers: h, redirect: 'manual',
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body,
      // so guarda resposta boa: um erro passageiro do Render nao fica preso no cache por 30 dias
      cf: estatico ? { cacheEverything: true, cacheTtlByStatus: { '200-299': hash ? 2592000 : 600, '404': 30, '400-599': 0 } }
        : { cacheTtl: 0, cacheEverything: false },
    });
    let r = await pedir();
    // o Render as vezes recusa a conexao (522/520): tenta de novo (so leitura, pra nao repetir envio)
    for (let i = 0; i < 2 && r.status >= 520 && r.status <= 526 && ['GET', 'HEAD'].includes(req.method); i++) {
      await new Promise((ok) => setTimeout(ok, 250));
      r = await pedir();
    }
    const resp = new Response(r.body, r);
    resp.headers.set('X-Content-Type-Options', 'nosniff');
    resp.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    resp.headers.set('Strict-Transport-Security', 'max-age=31536000');
    resp.headers.set('X-Frame-Options', 'DENY');              // ninguem abre o site escondido dentro de outro
    return resp;
  },
};
