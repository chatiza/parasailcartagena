import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

/**
 * La web y el panel de reservas comparten este proyecto de Vercel.
 * Las rutas del panel (/admin, /cot/…, /pagar/…, /reseña, /api/…) se definen UNA vez en panel/vercel.json, que el panel
 * también usa en sus pruebas; aquí se leen de ahí para no tener dos copias que se desalineen.
 */
type Header = { key: string; value: string };
type PanelRoutes = {
  rewrites: { source: string; destination: string }[];
  headers: { source: string; headers: Header[] }[];
};
const panel = JSON.parse(readFileSync(join(process.cwd(), "panel", "vercel.json"), "utf8")) as PanelRoutes;

// Las cabeceras de seguridad del panel (CSP estricta incluida) van solo a sus páginas y a su API, nunca a la web.
const panelSecurity = panel.headers.find((h) => h.source === "/(.*)")?.headers ?? [];
const panelAssets = panel.headers.find((h) => h.source === "/assets/(.*)")?.headers ?? [];
if (panelSecurity.length === 0 || panelAssets.length === 0) {
  throw new Error("panel/vercel.json: faltan las cabeceras del panel");
}
const panelPaths = [
  ...panel.rewrites.map((r) => r.source),
  "/admin.html",
  "/cotizacion.html",
  "/reporte.html",
  "/opina.html",
  "/resena.html",
  "/admin.webmanifest",
  "/api/:path*",
];

const nextConfig: NextConfig = {
  images: {
    formats: ["image/avif", "image/webp"],
  },
  poweredByHeader: false,
  // El código del panel importa sus archivos .ts con la extensión .js (estilo Node). Turbopack no lo resuelve; webpack sí,
  // con este alias: por eso los scripts usan `next dev --webpack` y `next build --webpack`.
  webpack(config: { resolve: { extensionAlias?: Record<string, string[]> } }) {
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"] };
    return config;
  },
  async rewrites() {
    return panel.rewrites;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      ...panelPaths.map((source) => ({ source, headers: panelSecurity })),
      { source: "/assets/:path*", headers: [...panelSecurity, ...panelAssets] },
    ];
  },
};

export default nextConfig;
