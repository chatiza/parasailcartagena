import type { Metadata } from "next";
import { LaunchHero } from "@/components/launch/LaunchHero";
import { FotoStrip, LaunchCTA, LaunchVideo, Manifiesto, Pilares } from "@/components/launch/LaunchSections";
import { Header } from "@/components/layout/Header";
import { Marquee } from "@/components/home/Marquee";

export const metadata: Metadata = {
  title: "Lanzamiento — Cartagena está a punto de verse diferente",
  description: "Llega Parasail Cartagena: una nueva forma de vivir el Caribe colombiano, desde el cielo. Reserva tu vuelo por WhatsApp.",
  alternates: { canonical: "/lanzamiento" },
  openGraph: {
    title: "Cartagena está a punto de verse diferente · Parasail Cartagena",
    description: "Llega Parasail Cartagena: una nueva forma de vivir el Caribe colombiano, desde el cielo.",
    url: "/lanzamiento",
  },
};

const launchNav = [
  { href: "#manifiesto", label: "Manifiesto" },
  { href: "#video", label: "Video" },
  { href: "#fotos", label: "Fotos" },
  { href: "#reservar", label: "Reservar" },
];

export default function LanzamientoPage() {
  return (
    <>
      <Header nav={launchNav} heroLogo />
      <main id="contenido">
        <LaunchHero />
        <Manifiesto />
        <Pilares />
        <LaunchVideo />
        <Marquee tone="sol" />
        <FotoStrip />
        <LaunchCTA />
      </main>
    </>
  );
}
