import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { Logo } from "@/components/brand/Logo";

export const metadata: Metadata = {
  title: { default: "Brand Book", template: "%s · Brand Book Parasail Cartagena" },
  description: "Manual de identidad visual de Parasail Cartagena.",
  robots: { index: false, follow: false },
};

const tabs = [
  { href: "/marca", label: "Manual" },
  { href: "/marca/aplicaciones", label: "Aplicaciones" },
  { href: "/marca/redes", label: "Instagram" },
];

export default function MarcaLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-arena text-tinta">
      <header className="no-print sticky top-0 z-50 border-b border-marino/10 bg-arena/90 backdrop-blur-xl">
        <div className="container-pc flex h-16 items-center justify-between gap-6">
          <Link href="/marca" className="flex items-center gap-4" aria-label="Brand Book — inicio">
            <Logo variant="positivo" height={44} />
            <span className="label hidden text-grafito sm:inline">Brand Book · v1.0</span>
          </Link>
          <nav aria-label="Secciones del brand book" className="flex items-center gap-1 sm:gap-2">
            {tabs.map((t) => (
              <Link key={t.href} href={t.href} className="label rounded-full px-3 py-2 text-marino hover:bg-marino hover:text-espuma">
                {t.label}
              </Link>
            ))}
            <Link href="/" className="label hidden rounded-full border border-marino/20 px-3 py-2 text-marino hover:bg-sol md:inline-block">
              Ver sitio
            </Link>
          </nav>
        </div>
      </header>
      {children}
      <footer className="border-t border-marino/10 py-10">
        <div className="container-pc flex flex-col justify-between gap-3 text-sm text-grafito md:flex-row">
          <p>Parasail Cartagena · Manual de identidad visual · Uso interno y de proveedores autorizados.</p>
          <p className="label">Cartagena se vive desde el cielo</p>
        </div>
      </footer>
    </div>
  );
}
