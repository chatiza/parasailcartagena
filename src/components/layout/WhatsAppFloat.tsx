"use client";

import { useEffect, useState } from "react";
import { IconWhatsApp } from "@/components/ui/icons";
import { WhatsAppLink } from "@/components/ui/WhatsAppLink";

/** Botón flotante de WhatsApp. Aparece después del hero para no competir con el CTA principal. */
export function WhatsAppFloat({ label = "Reserva por WhatsApp" }: { label?: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const onScroll = () => setShow(window.scrollY > window.innerHeight * 0.6);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div
      className={`no-print fixed bottom-5 right-5 z-40 transition-all duration-500 sm:bottom-7 sm:right-7 ${
        show ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-6 opacity-0"
      }`}
    >
      <WhatsAppLink
        placement="flotante"
        context="floating"
        ariaLabel={label}
        className="group flex items-center gap-3 rounded-full bg-[#25D366] p-4 text-white shadow-[0_18px_40px_-12px_rgba(6,17,43,.55)] ring-4 ring-espuma/70 transition-transform hover:scale-105 sm:pr-6"
      >
        <IconWhatsApp size={26} />
        <span className="hidden text-sm font-semibold sm:inline">{label}</span>
      </WhatsAppLink>
    </div>
  );
}
