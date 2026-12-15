import Image from "next/image";
import { getLogoAsset, getLogoFile, type LogoVariant } from "@/lib/assets";

/**
 * Logo oficial de Parasail Cartagena.
 * Usa SIEMPRE los archivos oficiales de /public/brand/logo/ (logo nuevo, diciembre de 2026).
 * Si un archivo faltara, muestra el nombre de la marca en texto
 * (no es un logo alternativo: es un marcador temporal).
 */
export function Logo({
  variant = "positivo",
  className = "",
  height = 48,
  priority = false,
}: {
  variant?: LogoVariant;
  className?: string;
  height?: number;
  priority?: boolean;
}) {
  const asset = getLogoAsset(variant);
  if (asset) {
    const width = Math.round((height * asset.width) / asset.height);
    return (
      <Image
        src={asset.src}
        alt="Parasail Cartagena"
        width={width}
        height={height}
        priority={priority}
        className={`object-contain ${className}`}
        style={{ height, width }}
        unoptimized={asset.src.endsWith(".svg")}
      />
    );
  }
  const dark = variant === "negativo" || variant === "mono-blanco" || variant === "simbolo-negativo";
  return (
    <span
      className={`inline-flex flex-col leading-none ${dark ? "text-espuma" : "text-marino"} ${className}`}
      style={{ height }}
      aria-label="Parasail Cartagena"
      data-logo-placeholder
      title="Logo oficial pendiente: agregar archivos en /public/brand/logo/"
    >
      <span className="display display-black" style={{ fontSize: height * 0.52, letterSpacing: "-0.02em" }}>
        Parasail
      </span>
      <span className="label" style={{ fontSize: Math.max(8, height * 0.2), letterSpacing: "0.42em", marginTop: height * 0.06 }}>
        Cartagena
      </span>
    </span>
  );
}

export function hasOfficialLogo(variant: LogoVariant = "positivo") {
  return getLogoFile(variant) !== null;
}

/**
 * Logo escalable: ocupa el 100% del ancho de su contenedor.
 * Pensado para mockups y plantillas que se escalan con el contenedor.
 * Con archivo oficial → <img>. Sin archivo → marcador de texto en SVG (no es un logo alternativo).
 */
export function LogoFluid({ variant = "positivo", className = "" }: { variant?: LogoVariant; className?: string }) {
  const asset = getLogoAsset(variant);
  if (asset) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={asset.src} width={asset.width} height={asset.height} alt="Parasail Cartagena" className={`block h-auto w-full object-contain ${className}`} />;
  }
  const dark = variant === "negativo" || variant === "mono-blanco" || variant === "simbolo-negativo";
  const fill = dark ? "#FFFFFF" : "#2E3257";
  return (
    <svg viewBox="0 0 260 62" className={`block h-auto w-full ${className}`} role="img" aria-label="Parasail Cartagena" data-logo-placeholder>
      <title>Logo oficial pendiente: agregar archivos en /public/brand/logo/</title>
      <text x="0" y="34" textLength="258" lengthAdjust="spacingAndGlyphs" fill={fill} style={{ font: "900 40px var(--font-archivo)", fontStretch: "125%" }}>
        PARASAIL
      </text>
      <text x="2" y="58" textLength="150" lengthAdjust="spacing" fill={fill} style={{ font: "500 12px var(--font-plex-mono)" }}>
        CARTAGENA
      </text>
    </svg>
  );
}
