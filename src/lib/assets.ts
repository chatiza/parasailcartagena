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

/**
 * Versiones oficiales (hoja de logos entregada por la marca):
 * positivo (color sobre claro), negativo (color con texto blanco sobre oscuro),
 * mono-blanco, mono-negro, mono-gris, símbolo y símbolo negativo.
 */
export type LogoVariant = "positivo" | "negativo" | "mono-blanco" | "mono-negro" | "mono-gris" | "simbolo" | "simbolo-negativo";

const LOGO_BASENAME: Record<LogoVariant, string> = {
  positivo: "parasail-cartagena-positivo",
  negativo: "parasail-cartagena-negativo",
  "mono-blanco": "parasail-cartagena-mono-blanco",
  "mono-negro": "parasail-cartagena-mono-negro",
  "mono-gris": "parasail-cartagena-mono-gris",
  simbolo: "parasail-cartagena-simbolo",
  "simbolo-negativo": "parasail-cartagena-simbolo-negativo",
};

const FALLBACK: Partial<Record<LogoVariant, LogoVariant>> = {
  "simbolo-negativo": "simbolo",
  "mono-gris": "mono-negro",
};

function findLogo(variant: LogoVariant): string | null {
  for (const ext of ["svg", "png", "webp"]) {
    const p = `/brand/logo/${LOGO_BASENAME[variant]}.${ext}`;
    if (hasPublicFile(p)) return p;
  }
  return null;
}

/** Busca el archivo oficial del logo (SVG preferido, luego PNG/WebP). */
export function getLogoFile(variant: LogoVariant): string | null {
  const f = findLogo(variant);
  if (f) return f;
  const fb = FALLBACK[variant];
  return fb ? findLogo(fb) : null;
}

/** Dimensiones intrínsecas del archivo (PNG: cabecera IHDR · SVG: viewBox). */
function readSize(publicPath: string): { width: number; height: number } | null {
  try {
    const abs = path.join(PUBLIC_DIR, publicPath);
    if (publicPath.endsWith(".png")) {
      const b = fs.readFileSync(abs);
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    }
    if (publicPath.endsWith(".svg")) {
      const t = fs.readFileSync(abs, "utf8");
      const vb = t.match(/viewBox="([\d.\s-]+)"/);
      if (vb) {
        const [, , w, h] = vb[1].trim().split(/\s+/).map(Number);
        return { width: w, height: h };
      }
    }
  } catch {}
  return null;
}

export function getLogoAsset(variant: LogoVariant): { src: string; width: number; height: number } | null {
  const src = getLogoFile(variant);
  if (!src) return null;
  const size = readSize(src) ?? { width: 1650, height: 1000 };
  return { src, ...size };
}

export const logoExpectedFiles = Object.values(LOGO_BASENAME).map((b) => `/public/brand/logo/${b}.svg`);
