import Link from "next/link";
import type { ReactNode } from "react";
import type { WhatsAppContext } from "@/config/site";
import { WhatsAppLink } from "./WhatsAppLink";
import { IconArrow, IconWhatsApp } from "./icons";

/**
 * Botones de marca
 * - sol:     CTA principal de conversión (amarillo sol + marino)
 * - claro:   secundario sobre fondos oscuros/foto (contorno blanco)
 * - marino:  principal sobre fondos claros
 * - linea:   terciario (texto + flecha)
 */
export type ButtonVariant = "sol" | "claro" | "marino" | "linea";

const styles: Record<ButtonVariant, string> = {
  sol: "bg-sol text-marino hover:bg-espuma shadow-[0_10px_30px_-10px_rgba(248,194,14,.65)]",
  claro: "border border-espuma/70 text-espuma hover:bg-espuma hover:text-marino backdrop-blur-sm",
  marino: "bg-marino text-espuma hover:bg-azul",
  linea: "text-current underline-offset-8 hover:underline px-0!",
};

export const buttonClass = (variant: ButtonVariant = "sol", extra = "") =>
  `group inline-flex min-h-12 items-center justify-center gap-3 rounded-full px-6 py-3 text-[0.8rem] font-semibold uppercase tracking-[0.12em] transition-all duration-300 ease-[var(--ease-vuelo)] focus-visible:outline-sol ${styles[variant]} ${extra}`;

export function ButtonLink({
  href,
  children,
  variant = "sol",
  className = "",
  arrow = true,
}: {
  href: string;
  children: ReactNode;
  variant?: ButtonVariant;
  className?: string;
  arrow?: boolean;
}) {
  return (
    <Link href={href} className={buttonClass(variant, className)}>
      <span>{children}</span>
      {arrow && <IconArrow size={18} className="transition-transform duration-300 group-hover:translate-x-1" />}
    </Link>
  );
}

export function WhatsAppButton({
  children,
  placement,
  context = "default",
  variant = "sol",
  className = "",
  icon = true,
}: {
  children: ReactNode;
  placement: string;
  context?: WhatsAppContext;
  variant?: ButtonVariant;
  className?: string;
  icon?: boolean;
}) {
  return (
    <WhatsAppLink placement={placement} context={context} className={buttonClass(variant, className)}>
      {icon && <IconWhatsApp size={20} />}
      <span>{children}</span>
    </WhatsAppLink>
  );
}
