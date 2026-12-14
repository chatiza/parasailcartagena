import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import { AltitudeRule, Feston, SunHorizon } from "@/components/brand/graphics";
import { IconInstagram, IconMail, IconPhone, IconWhatsApp } from "@/components/ui/icons";
import { WhatsAppLink } from "@/components/ui/WhatsAppLink";
import { cityCoordinates, mailto, site, tel } from "@/config/site";

export function Footer() {
  const year = new Date().getFullYear();
  const ig = site.social.instagram;
  return (
    <footer className="relative bg-abismo text-espuma">
      <Feston color="#001F35" flip={false} className="-mt-[23px]" />
      <div className="container-pc pb-10 pt-20">
        <div className="grid gap-14 lg:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <Logo variant="negativo" height={84} />
            <p className="display mt-8 max-w-md text-[clamp(1.6rem,3vw,2.4rem)] text-espuma">
              Cartagena se vive <span className="text-gradient-caribe">desde el cielo.</span>
            </p>
            <SunHorizon className="mt-8 h-10 w-24 text-espuma/30" />
          </div>

          <div>
            <p className="label text-sol">Reservas</p>
            <ul className="mt-6 space-y-4 text-espuma/85">
              <li>
                <WhatsAppLink placement="footer" className="inline-flex items-center gap-3 hover:text-sol">
                  <IconWhatsApp size={20} /> WhatsApp {site.contact.phoneDisplay}
                </WhatsAppLink>
              </li>
              <li>
                <a href={tel()} className="inline-flex items-center gap-3 hover:text-sol">
                  <IconPhone size={20} /> {site.contact.phoneDisplay}
                </a>
              </li>
              <li>
                <a href={mailto()} className="inline-flex items-center gap-3 break-all hover:text-sol">
                  <IconMail size={20} /> {site.contact.email}
                </a>
              </li>
              {ig && (
                <li>
                  <a href={ig.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-3 hover:text-sol">
                    <IconInstagram size={20} /> {ig.handle}
                  </a>
                </li>
              )}
            </ul>
          </div>

          <div>
            <p className="label text-sol">Explora</p>
            <ul className="mt-6 space-y-3 text-espuma/85">
              <li><Link href="/#experiencia" className="hover:text-sol">La experiencia</Link></li>
              <li><Link href="/#como-se-vive" className="hover:text-sol">Cómo se vive</Link></li>
              <li><Link href="/#galeria" className="hover:text-sol">Galería</Link></li>
              <li><Link href="/#ubicacion" className="hover:text-sol">Ubicación</Link></li>
              <li><Link href="/lanzamiento" className="hover:text-sol">Lanzamiento</Link></li>
            </ul>
          </div>
        </div>

        <AltitudeRule className="mt-16 h-5 w-full text-espuma/25" ticks={60} />
        <div className="mt-6 flex flex-col gap-3 text-sm text-espuma/55 md:flex-row md:items-center md:justify-between">
          <p>
            © {year} {site.legalName ?? site.name}. {site.location.city}, Colombia.
            {site.legal.rnt && <span> · RNT {site.legal.rnt}</span>}
          </p>
          <p className="label text-espuma/45">{cityCoordinates} · Caribe colombiano</p>
        </div>
      </div>
    </footer>
  );
}
