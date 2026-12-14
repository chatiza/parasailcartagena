import type { Metadata, Viewport } from "next";
import { Archivo, IBM_Plex_Mono, Instrument_Sans } from "next/font/google";
import { Analytics } from "@/components/analytics/Analytics";
import { site } from "@/config/site";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });
const instrument = Instrument_Sans({ subsets: ["latin"], variable: "--font-instrument", display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: "Parasail Cartagena — Cartagena se vive desde el cielo",
    template: "%s · Parasail Cartagena",
  },
  description: site.description,
  applicationName: site.name,
  keywords: [
    "parasail Cartagena",
    "parasailing Cartagena",
    "parasail Bocagrande",
    "qué hacer en Cartagena",
    "planes en Cartagena",
    "experiencias en Cartagena de Indias",
    "deportes acuáticos Cartagena",
    "volar sobre el mar Caribe",
  ],
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    locale: site.locale,
    url: site.url,
    siteName: site.name,
    title: "Parasail Cartagena — Cartagena se vive desde el cielo",
    description: site.description,
  },
  twitter: {
    card: "summary_large_image",
    title: "Parasail Cartagena — Cartagena se vive desde el cielo",
    description: site.description,
  },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large" } },
  formatDetection: { telephone: true, email: true },
  category: "travel",
};

export const viewport: Viewport = {
  themeColor: "#001F35",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-CO" className={`${archivo.variable} ${instrument.variable} ${plexMono.variable}`}>
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
