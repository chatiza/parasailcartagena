import { site } from "@/config/site";

/** Imagen de vista previa para WhatsApp y redes (ver src/app/og/parasail-v3.jpg/route.tsx). */
export const ogImage = {
  url: "/og/parasail-v3.jpg",
  width: 1200,
  height: 630,
  type: "image/jpeg",
  alt: "Parasail Cartagena — Ya volamos: reserva por WhatsApp",
};

/** Textos de la vista previa según el modo de publicación. */
export const shareText =
  site.mode === "espera"
    ? {
        title: "Parasail Cartagena · Ya estamos volando",
        description: "Ya estamos operando en Cartagena. Nuestra web está en construcción, pero ya puedes reservar tu vuelo por WhatsApp.",
      }
    : {
        title: "Parasail Cartagena — Cartagena se vive desde el cielo",
        description: site.description,
      };
