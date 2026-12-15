import { site } from "@/config/site";

/** Datos estructurados schema.org. Solo incluye datos confirmados en site.ts. */
export function organizationLd() {
  const sameAs = [site.social.instagram?.url, site.social.facebook?.url, site.social.tiktok?.url, site.social.youtube?.url].filter(Boolean);
  const geo = site.location.lat !== null && site.location.lng !== null ? { "@type": "GeoCoordinates", latitude: site.location.lat, longitude: site.location.lng } : undefined;
  return {
    "@context": "https://schema.org",
    "@type": ["LocalBusiness", "TouristAttraction"],
    "@id": `${site.url}/#business`,
    name: site.name,
    description: site.description,
    url: site.url,
    telephone: site.contact.phoneE164,
    email: site.contact.email,
    image: `${site.url}/og/parasail-v2.jpg`,
    areaServed: { "@type": "City", name: "Cartagena de Indias" },
    address: {
      "@type": "PostalAddress",
      ...(site.location.address ? { streetAddress: site.location.address } : {}),
      addressLocality: site.location.city,
      addressRegion: site.location.region,
      addressCountry: site.location.country,
    },
    ...(geo ? { geo } : {}),
    ...(sameAs.length ? { sameAs } : {}),
    touristType: ["Parejas", "Amigos", "Familias", "Viajeros"],
    contactPoint: {
      "@type": "ContactPoint",
      telephone: site.contact.phoneE164,
      email: site.contact.email,
      contactType: "reservations",
      availableLanguage: ["es"],
    },
  };
}

export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
