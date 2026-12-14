import { Footer } from "@/components/layout/Footer";
import { WhatsAppFloat } from "@/components/layout/WhatsAppFloat";
import { site } from "@/config/site";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  // En modo "espera" la página es una sola pantalla: sin footer ni botón flotante.
  if (site.mode === "espera") return <>{children}</>;
  return (
    <>
      {children}
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
