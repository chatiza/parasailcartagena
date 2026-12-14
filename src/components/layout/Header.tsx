import { Logo } from "@/components/brand/Logo";
import { HeaderShell, type NavItem } from "./HeaderShell";

export const homeNav: NavItem[] = [
  { href: "/#experiencia", label: "La experiencia" },
  { href: "/#cartagena", label: "Desde el cielo" },
  { href: "/#como-se-vive", label: "Cómo se vive" },
  { href: "/#galeria", label: "Galería" },
  { href: "/#ubicacion", label: "Ubicación" },
];

export function Header({ nav = homeNav, heroLogo = false }: { nav?: NavItem[]; heroLogo?: boolean }) {
  return <HeaderShell nav={nav} logoAfterScroll={heroLogo} logo={<Logo variant="negativo" height={58} priority />} />;
}
