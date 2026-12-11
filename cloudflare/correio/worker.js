// Carteiro do Vertex (Cloudflare Worker, gratis): o Render gratis bloqueia e-mail (SMTP), entao o servidor
// manda o e-mail pronto pra ca por HTTPS e este Worker entrega no Gmail (smtp.gmail.com:465).
// Segredos (wrangler secret put): GMAIL_USUARIO e GMAIL_SENHA (a senha de app de 16 letras).
// So aceita pedido assinado com a mesma senha de app (HMAC), entao ninguem de fora usa o carteiro.
import { connect } from 'cloudflare:sockets';

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (s) => btoa(String.fromCharCode(...enc.encode(s)));

async function hmacHex(chave, texto) {
  const k = await crypto.subtle.importKey('raw', enc.encode(chave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(texto)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function iguais(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function enviarSmtp(usuario, senha, para, mensagem) {
  const sock = connect({ hostname: 'smtp.gmail.com', port: 465 }, { secureTransport: 'on' });
  const w = sock.writable.getWriter();
  const r = sock.readable.getReader();
  let buf = '';
  const resposta = async () => {
    for (;;) {
      const linhas = buf.split('\r\n');
      for (let i = 0; i < linhas.length - 1; i++) {
        if (/^\d{3} /.test(linhas[i])) {
          const txt = linhas.slice(0, i + 1).join('\n');
          buf = linhas.slice(i + 1).join('\r\n');
          return { cod: +linhas[i].slice(0, 3), txt };
        }
      }
      const { value, done } = await r.read();
      if (done) throw new Error('o Gmail fechou a conexao');
      buf += dec.decode(value, { stream: true });
    }
  };
  const cmd = async (linha, esperado) => {
    if (linha !== null) await w.write(enc.encode(linha + '\r\n'));
    const res = await resposta();
    if (!esperado.includes(res.cod)) throw new Error(`Gmail recusou (${res.cod}): ${res.txt.replace(/\s+/g, ' ').slice(0, 160)}`);
    return res;
  };
  try {
    await cmd(null, [220]);
    await cmd('EHLO vertex.workers.dev', [250]);
    await cmd('AUTH LOGIN', [334]);
    await cmd(b64(usuario), [334]);
    await cmd(b64(senha), [235]);
    await cmd(`MAIL FROM:<${usuario}>`, [250]);
    await cmd(`RCPT TO:<${para}>`, [250, 251]);
    await cmd('DATA', [354]);
    const corpo = mensagem.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    await cmd(corpo + '\r\n.', [250]);
    await cmd('QUIT', [221]).catch(() => {});
  } finally {
    try { await sock.close(); } catch (_) {}
  }
}

export default {
  async fetch(req, env) {
    if (req.method !== 'POST') return new Response('Vertex correio', { status: 200 });
    const usuario = String(env.GMAIL_USUARIO || '').trim();
    const senha = String(env.GMAIL_SENHA || '').replace(/\s+/g, '');
    if (!usuario || !senha) return Response.json({ erro: 'carteiro sem Gmail configurado' }, { status: 503 });
    const corpo = await req.text();
    const ts = req.headers.get('X-Vertex-Ts') || '';
    const assinatura = (req.headers.get('X-Vertex-Assinatura') || '').toLowerCase();
    if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - +ts) > 300) return Response.json({ erro: 'pedido velho' }, { status: 401 });
    if (!iguais(assinatura, await hmacHex(senha, ts + '.' + corpo))) return Response.json({ erro: 'assinatura errada' }, { status: 401 });
    let d;
    try { d = JSON.parse(corpo); } catch (_) { return Response.json({ erro: 'json' }, { status: 400 }); }
    const para = String(d.para || '').trim();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(para)) return Response.json({ erro: 'destino invalido' }, { status: 400 });
    let mensagem;
    try { mensagem = dec.decode(Uint8Array.from(atob(String(d.mensagem || '')), (c) => c.charCodeAt(0))); } catch (_) { return Response.json({ erro: 'mensagem' }, { status: 400 }); }
    try {
      await enviarSmtp(usuario, senha, para, mensagem);
      return Response.json({ ok: true });
    } catch (e) {
      return Response.json({ erro: String(e.message || e) }, { status: 502 });
    }
  },
};
