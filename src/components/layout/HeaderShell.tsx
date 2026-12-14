"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { IconClose, IconMenu, IconWhatsApp } from "@/components/ui/icons";
import { WhatsAppLink } from "@/components/ui/WhatsAppLink";

export type NavItem = { href: string; label: string };

export function HeaderShell({
  logo,
  nav,
  ctaLabel = "Reservar",
  logoAfterScroll = false,
}: {
  logo: ReactNode;
  nav: NavItem[];
  ctaLabel?: string;
  /** En páginas cuyo hero ya muestra el logo grande, el del header aparece al hacer scroll. */
  logoAfterScroll?: boolean;
}) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.documentElement.style.overflow = open ? "hidden" : "";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-all duration-500 ${
        scrolled || open ? "bg-abismo/85 py-3 shadow-[0_10px_40px_-20px_rgba(0,0,0,.6)] backdrop-blur-xl" : "bg-transparent py-5"
      }`}
    >
      <a href="#contenido" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:rounded-full focus:bg-sol focus:px-4 focus:py-2 focus:text-marino">
        Saltar al contenido
      </a>
      <div className="container-pc flex items-center justify-between gap-6">
        <Link
          href="/"
          aria-label="Parasail Cartagena — inicio"
          className={`shrink-0 transition-opacity duration-500 ${logoAfterScroll && !scrolled && !open ? "pointer-events-none opacity-0" : "opacity-100"}`}
          tabIndex={logoAfterScroll && !scrolled && !open ? -1 : undefined}
          onClick={() => setOpen(false)}
        >
          {logo}
        </Link>

        <nav aria-label="Principal" className="hidden lg:block">
          <ul className="flex items-center gap-8">
            {nav.map((n) => (
              <li key={n.href}>
                <a href={n.href} className="label text-espuma/80 transition-colors hover:text-sol">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex items-center gap-3">
          <WhatsAppLink
            placement="header"
            context="default"
            className="hidden items-center gap-2 rounded-full bg-sol px-5 py-2.5 text-[0.75rem] font-semibold uppercase tracking-[0.12em] text-marino transition-colors hover:bg-espuma sm:inline-flex"
          >
            <IconWhatsApp size={18} />
            {ctaLabel}
          </WhatsAppLink>
          <button
            type="button"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-espuma/30 text-espuma lg:hidden"
            aria-expanded={open}
            aria-controls="menu-movil"
            aria-label={open ? "Cerrar menú" : "Abrir menú"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <IconClose /> : <IconMenu />}
          </button>
        </div>
      </div>

      {/* Menú móvil */}
      <div
        id="menu-movil"
        className={`fixed inset-x-0 bottom-0 top-[68px] bg-abismo transition-[opacity,visibility] duration-500 lg:hidden ${
          open ? "visible opacity-100" : "invisible opacity-0"
        }`}
      >
        <nav aria-label="Menú móvil" className="container-pc flex h-full flex-col justify-between pb-10 pt-8">
          <ul className="space-y-2">
            {nav.map((n, i) => (
              <li key={n.href} style={{ transitionDelay: `${i * 50}ms` }} className={`transition-all duration-500 ${open ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"}`}>
                <a href={n.href} onClick={() => setOpen(false)} className="display block py-2 text-[2rem] text-espuma hover:text-sol">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
          <WhatsAppLink
            placement="menu-movil"
            className="inline-flex min-h-14 items-center justify-center gap-3 rounded-full bg-sol text-sm font-semibold uppercase tracking-[0.12em] text-marino"
          >
            <IconWhatsApp size={20} /> Reservar mi experiencia
          </WhatsAppLink>
        </nav>
      </div>
    </header>
  );
}
