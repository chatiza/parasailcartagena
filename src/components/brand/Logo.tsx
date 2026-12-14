import Image from "next/image";
import { getLogoFile, type LogoVariant } from "@/lib/assets";

/**
 * Logo oficial de Parasail Cartagena.
 * Usa SIEMPRE los archivos oficiales de /public/brand/logo/.
 * Si el archivo aún no está en el repositorio, muestra el nombre de la marca
 * en texto (no es un logo alternativo: es un marcador temporal).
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
  const file = getLogoFile(variant);
  if (file) {
    // Proporción horizontal aproximada del logotipo (se respeta el archivo real con object-contain)
    const ratio = variant === "simbolo" ? 1.2 : 2.6;
    return (
      <Image
        src={file}
        alt="Parasail Cartagena"
        width={Math.round(height * ratio)}
        height={height}
        priority={priority}
        className={`h-auto w-auto object-contain ${className}`}
        style={{ height, width: "auto" }}
        unoptimized={file.endsWith(".svg")}
      />
    );
  }
  const dark = variant === "negativo" || variant === "mono-blanco";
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
