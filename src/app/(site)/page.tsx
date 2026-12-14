import { CartagenaCielo } from "@/components/home/CartagenaCielo";
import { Cierre } from "@/components/home/Cierre";
import { ComoSeVive } from "@/components/home/ComoSeVive";
import { Compartidas } from "@/components/home/Compartidas";
import { Experiencia } from "@/components/home/Experiencia";
import { Galeria } from "@/components/home/Galeria";
import { Hero } from "@/components/home/Hero";
import { Marquee } from "@/components/home/Marquee";
import { PorQue } from "@/components/home/PorQue";
import { Testimonios } from "@/components/home/Testimonios";
import { Ubicacion } from "@/components/home/Ubicacion";
import { Espera } from "@/components/launch/Espera";
import { Header } from "@/components/layout/Header";
import { site } from "@/config/site";
import { JsonLd, organizationLd } from "@/lib/seo";

export default function HomePage() {
  if (site.mode === "espera") {
    return (
      <>
        <JsonLd data={organizationLd()} />
        <Espera />
      </>
    );
  }
  return (
    <>
      <JsonLd data={organizationLd()} />
      <Header heroLogo />
      <main id="contenido">
        <Hero />
        <Experiencia />
        <Marquee />
        <CartagenaCielo />
        <ComoSeVive />
        <Galeria />
        <PorQue />
        <Compartidas />
        <Testimonios />
        <Ubicacion />
        <Cierre />
      </main>
    </>
  );
}
