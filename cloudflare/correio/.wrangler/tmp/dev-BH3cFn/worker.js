var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
import { connect } from "cloudflare:sockets";
var enc = new TextEncoder();
var dec = new TextDecoder();
var b64 = /* @__PURE__ */ __name((s) => btoa(String.fromCharCode(...enc.encode(s))), "b64");
async function hmacHex(chave, texto) {
  const k = await crypto.subtle.importKey("raw", enc.encode(chave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(texto)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(hmacHex, "hmacHex");
function iguais(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
__name(iguais, "iguais");
async function enviarSmtp(usuario, senha, para, mensagem) {
  const sock = connect({ hostname: "smtp.gmail.com", port: 465 }, { secureTransport: "on" });
  const w = sock.writable.getWriter();
  const r = sock.readable.getReader();
  let buf = "";
  const resposta = /* @__PURE__ */ __name(async () => {
    for (; ; ) {
      const linhas = buf.split("\r\n");
      for (let i = 0; i < linhas.length - 1; i++) {
        if (/^\d{3} /.test(linhas[i])) {
          const txt = linhas.slice(0, i + 1).join("\n");
          buf = linhas.slice(i + 1).join("\r\n");
          return { cod: +linhas[i].slice(0, 3), txt };
        }
      }
      const { value, done } = await r.read();
      if (done) throw new Error("o Gmail fechou a conexao");
      buf += dec.decode(value, { stream: true });
    }
  }, "resposta");
  const cmd = /* @__PURE__ */ __name(async (linha, esperado) => {
    if (linha !== null) await w.write(enc.encode(linha + "\r\n"));
    const res = await resposta();
    if (!esperado.includes(res.cod)) throw new Error(`Gmail recusou (${res.cod}): ${res.txt.replace(/\s+/g, " ").slice(0, 160)}`);
    return res;
  }, "cmd");
  try {
    await cmd(null, [220]);
    await cmd("EHLO vertex.workers.dev", [250]);
    await cmd("AUTH LOGIN", [334]);
    await cmd(b64(usuario), [334]);
    await cmd(b64(senha), [235]);
    await cmd(`MAIL FROM:<${usuario}>`, [250]);
    await cmd(`RCPT TO:<${para}>`, [250, 251]);
    await cmd("DATA", [354]);
    const corpo = mensagem.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
    await cmd(corpo + "\r\n.", [250]);
    await cmd("QUIT", [221]).catch(() => {
    });
  } finally {
    try {
      await sock.close();
    } catch (_) {
    }
  }
}
__name(enviarSmtp, "enviarSmtp");
var worker_default = {
  async fetch(req, env) {
    if (req.method !== "POST") return new Response("Vertex correio", { status: 200 });
    const usuario = String(env.GMAIL_USUARIO || "").trim();
    const senha = String(env.GMAIL_SENHA || "").replace(/\s+/g, "");
    if (!usuario || !senha) return Response.json({ erro: "carteiro sem Gmail configurado" }, { status: 503 });
    const corpo = await req.text();
    const ts = req.headers.get("X-Vertex-Ts") || "";
    const assinatura = (req.headers.get("X-Vertex-Assinatura") || "").toLowerCase();
    if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1e3 - +ts) > 300) return Response.json({ erro: "pedido velho" }, { status: 401 });
    if (!iguais(assinatura, await hmacHex(senha, ts + "." + corpo))) return Response.json({ erro: "assinatura errada" }, { status: 401 });
    let d;
    try {
      d = JSON.parse(corpo);
    } catch (_) {
      return Response.json({ erro: "json" }, { status: 400 });
    }
    const para = String(d.para || "").trim();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(para)) return Response.json({ erro: "destino invalido" }, { status: 400 });
    let mensagem;
    try {
      mensagem = dec.decode(Uint8Array.from(atob(String(d.mensagem || "")), (c) => c.charCodeAt(0)));
    } catch (_) {
      return Response.json({ erro: "mensagem" }, { status: 400 });
    }
    try {
      await enviarSmtp(usuario, senha, para, mensagem);
      return Response.json({ ok: true });
    } catch (e) {
      return Response.json({ erro: String(e.message || e) }, { status: 502 });
    }
  }
};

// ../../../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-6kDhaI/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = worker_default;

// ../../../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-6kDhaI/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=worker.js.map
