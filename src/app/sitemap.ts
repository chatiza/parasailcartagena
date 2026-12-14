import type { MetadataRoute } from "next";
import { site } from "@/config/site";

/** Solo páginas públicas. El brand book (/marca) es interno y no se indexa. */
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const home = { url: `${site.url}/`, lastModified: now, changeFrequency: "weekly" as const, priority: 1 };
  if (site.mode === "espera") return [home];
  return [home, { url: `${site.url}/lanzamiento`, lastModified: now, changeFrequency: "monthly", priority: 0.8 }];
}
