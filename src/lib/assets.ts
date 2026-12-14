import "server-only";
import fs from "node:fs";
import path from "node:path";
import { media, type MediaId, type MediaSlot } from "@/config/media";

const PUBLIC_DIR = path.join(process.cwd(), "public");

/** ¿Existe el archivo en /public? Se evalúa en build (páginas estáticas). */
export function hasPublicFile(publicPath: string | undefined | null) {
  if (!publicPath) return false;
  try {
    return fs.statSync(path.join(PUBLIC_DIR, publicPath)).isFile();
  } catch {
    return false;
  }
}

export type ResolvedMedia = MediaSlot & { available: boolean; posterAvailable: boolean };

export function getMedia(id: MediaId): ResolvedMedia {
  const m = media[id] as MediaSlot;
  return { ...m, available: hasPublicFile(m.src), posterAvailable: hasPublicFile(m.poster) };
}

/* ---------------- Logo oficial ---------------- */

export type LogoVariant = "positivo" | "negativo" | "mono-blanco" | "mono-marino" | "simbolo";

const LOGO_BASENAME: Record<LogoVariant, string> = {
  positivo: "parasail-cartagena-positivo",
  negativo: "parasail-cartagena-negativo",
  "mono-blanco": "parasail-cartagena-mono-blanco",
  "mono-marino": "parasail-cartagena-mono-marino",
  simbolo: "parasail-cartagena-simbolo",
};

/** Busca el archivo oficial del logo (SVG preferido, luego PNG/WebP). */
export function getLogoFile(variant: LogoVariant): string | null {
  for (const ext of ["svg", "png", "webp"]) {
    const p = `/brand/logo/${LOGO_BASENAME[variant]}.${ext}`;
    if (hasPublicFile(p)) return p;
  }
  // Fallback razonable entre variantes equivalentes
  if (variant === "mono-blanco") return getLogoFileStrict("negativo");
  if (variant === "negativo") return getLogoFileStrict("mono-blanco");
  return null;
}

function getLogoFileStrict(variant: LogoVariant): string | null {
  for (const ext of ["svg", "png", "webp"]) {
    const p = `/brand/logo/${LOGO_BASENAME[variant]}.${ext}`;
    if (hasPublicFile(p)) return p;
  }
  return null;
}

export const logoExpectedFiles = Object.values(LOGO_BASENAME).map((b) => `/public/brand/logo/${b}.svg`);
