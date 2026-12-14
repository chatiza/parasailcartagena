import { Logo } from "@/components/brand/Logo";
import { HeaderShell, type NavItem } from "./HeaderShell";

export const homeNav: NavItem[] = [
  { href: "/#experiencia", label: "La experiencia" },
  { href: "/#cartagena", label: "Desde el cielo" },
  { href: "/#como-se-vive", label: "Cómo se vive" },
  { href: "/#galeria", label: "Galería" },
  { href: "/#ubicacion", label: "Ubicación" },
];

export function Header({ nav = homeNav }: { nav?: NavItem[] }) {
  return <HeaderShell nav={nav} logo={<Logo variant="negativo" height={44} priority />} />;
}
