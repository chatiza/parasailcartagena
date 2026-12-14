import { NextResponse, type NextRequest } from "next/server";

/**
 * Protección del manual de marca (/marca, /marca/aplicaciones, /marca/redes).
 *
 * - Si existe la variable MARCA_CLAVE (Vercel → Settings → Environment Variables):
 *   el navegador pide usuario y contraseña. Usuario: cualquiera. Contraseña: MARCA_CLAVE.
 * - Si no existe, en producción el manual no se publica (404); en local y en las
 *   vistas previas de Vercel (que ya piden inicio de sesión) se ve normal.
 *
 * El repositorio es público: la contraseña nunca va en el código, solo en Vercel.
 */
export function proxy(request: NextRequest) {
  const clave = process.env.MARCA_CLAVE;

  if (!clave) {
    if (process.env.VERCEL_ENV === "production") {
      return NextResponse.rewrite(new URL("/_no-publicado", request.url), { status: 404 });
    }
    return NextResponse.next();
  }

  const auth = request.headers.get("authorization") ?? "";
  if (auth.startsWith("Basic ")) {
    try {
      const decoded = atob(auth.slice(6));
      const pass = decoded.slice(decoded.indexOf(":") + 1);
      if (safeEqual(pass, clave)) {
        const res = NextResponse.next();
        res.headers.set("Cache-Control", "private, no-store");
        return res;
      }
    } catch {
      /* encabezado mal formado: se vuelve a pedir la clave */
    }
  }

  return new NextResponse("Manual de marca de uso interno.", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Manual de marca Parasail Cartagena", charset="UTF-8"',
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

/** Comparación en tiempo constante (no revela cuántos caracteres coinciden). */
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const config = {
  matcher: ["/marca", "/marca/:path*"],
};
