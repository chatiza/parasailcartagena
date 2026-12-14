/**
 * Capa de medición unificada (Meta Pixel + GA4).
 * Si las variables NEXT_PUBLIC_META_PIXEL_ID / NEXT_PUBLIC_GA4_ID no existen,
 * las llamadas no hacen nada.
 */

type Params = Record<string, string | number | boolean | undefined>;

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

export const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID || "";
export const GA4_ID = process.env.NEXT_PUBLIC_GA4_ID || "";

/** Clic hacia WhatsApp = lead principal del negocio */
export function trackWhatsApp(placement: string) {
  if (typeof window === "undefined") return;
  window.fbq?.("track", "Contact", { content_name: placement, contact_channel: "whatsapp" });
  window.gtag?.("event", "generate_lead", { method: "whatsapp", placement });
}

export function trackEvent(name: string, params: Params = {}) {
  if (typeof window === "undefined") return;
  window.gtag?.("event", name, params);
  window.fbq?.("trackCustom", name, params);
}
