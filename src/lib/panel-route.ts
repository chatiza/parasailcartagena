import panel from "../../panel/vercel.json";

/**
 * Adaptador de las funciones del panel (panel/api/*.ts) a las rutas de API de Next.
 *
 * En Vercel puro, `/c/573…` se reescribe a `/api/chat?phone=573…` y la función lee `phone` de la URL. En Next, una ruta
 * de API alcanzada por un rewrite ve la URL ORIGINAL (`/c/573…`) y sin los parámetros del destino. Este adaptador
 * vuelve a aplicar las mismas reglas de panel/vercel.json y le entrega a la función la URL que espera. Si la URL ya
 * llega con la forma de destino (llamada directa a /api/…), pasa intacta.
 */
type Handler = (request: Request) => Response | Promise<Response>;
type Rule = { pattern: RegExp; path: string; query: [string, string][] };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** Convierte una fuente de vercel.json (`/cot/:code([A-Za-z0-9]{8,10})\\.pdf`, `/api/admin/:path*`) en expresión regular. */
export function compileSource(source: string): RegExp {
  const token = /\/?:([A-Za-z_]\w*)(\((?:\\.|[^()])*\))?(\*)?/g;
  let out = "";
  let last = 0;
  const literal = (s: string) => s.replace(/\\(.)|([^\\])/g, (_, esc: string | undefined, ch: string | undefined) => escape(esc ?? ch ?? ""));
  for (let m = token.exec(source); m; m = token.exec(source)) {
    out += literal(source.slice(last, m.index));
    const slash = m[0].startsWith("/") ? "/" : "";
    const [, name, group, star] = m;
    if (star) out += `(?:${escape(slash)}(?<${name}>.+))?`;
    else out += `${escape(slash)}(?<${name}>${group ? group.slice(1, -1) : "[^/]+"})`;
    last = m.index + m[0].length;
  }
  out += literal(source.slice(last));
  return new RegExp(`^${out}$`);
}

const rules: Rule[] = panel.rewrites
  .filter((r) => r.destination.startsWith("/api/") && r.destination.includes("?"))
  .map((r) => {
    const [path, search] = r.destination.split("?", 2);
    return { pattern: compileSource(r.source), path, query: [...new URLSearchParams(search)] };
  });

/** La URL que la función del panel esperaría para esta petición, o null si ya llega bien. */
export function panelUrl(url: string): string | null {
  const u = new URL(url);
  for (const rule of rules) {
    if (u.pathname === rule.path) return null; // llamada directa: ya trae sus parámetros
    const m = rule.pattern.exec(u.pathname);
    if (!m) continue;
    const params = m.groups ?? {};
    u.pathname = rule.path;
    for (const [key, value] of rule.query) {
      u.searchParams.set(key, value.replace(/:([A-Za-z_]\w*)\*?/g, (_, name: string) => params[name] ?? ""));
    }
    return u.toString();
  }
  return null;
}

export function panelRoute(handler: Handler): Handler {
  return (request) => {
    const url = panelUrl(request.url);
    if (!url) return handler(request);
    const init: RequestInit & { duplex?: "half" } = { method: request.method, headers: request.headers, signal: request.signal };
    if (request.body) {
      init.body = request.body;
      init.duplex = "half";
    }
    return handler(new Request(url, init));
  };
}
