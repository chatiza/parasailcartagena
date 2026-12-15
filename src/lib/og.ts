import { site } from "@/config/site";

/** Imagen de vista previa para WhatsApp y redes (ver src/app/og/parasail-v2.jpg/route.tsx). */
export const ogImage = {
  url: "/og/parasail-v2.jpg",
  width: 1200,
  height: 630,
  type: "image/jpeg",
  alt: "Parasail Cartagena — Cartagena está a punto de verse diferente",
};

/** Textos de la vista previa según el modo de publicación. */
export const shareText =
  site.mode === "espera"
    ? {
        title: "Parasail Cartagena · Muy pronto",
        description: "Cartagena está a punto de verse diferente. Llega una nueva forma de vivir el Caribe colombiano, desde el cielo.",
      }
    : {
        title: "Parasail Cartagena — Cartagena se vive desde el cielo",
        description: site.description,
      };
