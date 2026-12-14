import type { ReactNode } from "react";
import { Coordinate } from "@/components/brand/graphics";

/** Encabezado de sección: etiqueta técnica + titular expandido + bajada. */
export function SectionHeading({
  index,
  eyebrow,
  title,
  intro,
  align = "left",
  tone = "light",
  className = "",
  as: Tag = "h2",
  size = "lg",
}: {
  index?: string;
  eyebrow: string;
  title: ReactNode;
  intro?: ReactNode;
  align?: "left" | "center";
  tone?: "light" | "dark";
  className?: string;
  as?: "h1" | "h2" | "h3";
  size?: "lg" | "md";
}) {
  const dark = tone === "dark";
  return (
    <header className={`${align === "center" ? "mx-auto text-center" : ""} max-w-4xl ${className}`}>
      <Coordinate className={dark ? "text-espuma/70" : "text-azul"}>
        {index && <span className={dark ? "text-sol" : "text-marino"}>{index}</span>}
        {index && <span aria-hidden>—</span>}
        {eyebrow}
      </Coordinate>
      <Tag className={`display mt-5 ${size === "lg" ? "text-[clamp(2.1rem,5.4vw,4.6rem)]" : "text-[clamp(1.9rem,3.7vw,3.3rem)]"} ${dark ? "text-espuma" : "text-marino"}`}>{title}</Tag>
      {intro && (
        <div className={`mt-6 max-w-2xl text-lg leading-relaxed ${align === "center" ? "mx-auto" : ""} ${dark ? "text-espuma/80" : "text-tinta/75"}`}>
          {intro}
        </div>
      )}
    </header>
  );
}
