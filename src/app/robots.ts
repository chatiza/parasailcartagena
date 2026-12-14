import type { MetadataRoute } from "next";
import { site } from "@/config/site";

// Rutas del panel de reservas (mismo proyecto): privadas o de un solo cliente, nunca en buscadores.
const panel = [
  "/admin",
  "/api/",
  "/assets/",
  "/c/",
  "/r/",
  "/q/",
  "/cot/",
  "/cotizacion",
  "/pagar/",
  "/opina",
  "/fotos/",
  "/reporte.html",
  "/resena",
  "/rese%C3%B1a",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/marca", ...panel] }],
    sitemap: `${site.url}/sitemap.xml`,
    host: site.url,
  };
}
