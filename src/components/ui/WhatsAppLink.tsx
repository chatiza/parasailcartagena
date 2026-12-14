"use client";

import type { ReactNode } from "react";
import { whatsappUrl, type WhatsAppContext } from "@/config/site";
import { trackWhatsApp } from "@/lib/analytics";

/** Enlace a WhatsApp con mensaje prellenado + evento de conversión. */
export function WhatsAppLink({
  context = "default",
  placement,
  className = "",
  children,
  ariaLabel,
}: {
  context?: WhatsAppContext;
  /** identificador del punto de contacto (atribución en CRM y analítica) */
  placement: string;
  className?: string;
  children: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <a
      href={whatsappUrl(context, `web/${placement}`)}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      aria-label={ariaLabel}
      data-cta="whatsapp"
      data-placement={placement}
      onClick={() => trackWhatsApp(placement)}
    >
      {children}
    </a>
  );
}
