/**
 * Iconografía Parasail Cartagena
 * Estilo "línea de vuelo": trazo 1.75 px, extremos redondeados, esquinas suaves,
 * retícula 24 × 24. El acento opcional es el medio sol amarillo.
 */
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

const base = (size = 24) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

export const IconWhatsApp = ({ size = 24, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}>
    <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.23 8.23 0 0 1-1.26-4.38c0-4.54 3.7-8.23 8.25-8.23a8.2 8.2 0 0 1 8.23 8.24c0 4.54-3.7 8.23-8.23 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.16.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48a.92.92 0 0 0-.67.31c-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.08.15-1.18-.06-.11-.23-.17-.48-.29Z" />
  </svg>
);

export const IconInstagram = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <rect x="3" y="3" width="18" height="18" rx="5" />
    <circle cx="12" cy="12" r="4.2" />
    <circle cx="17.4" cy="6.6" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

export const IconArrow = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 12h15M13 6l6 6-6 6" />
  </svg>
);

export const IconArrowUpRight = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M7 17 17 7M8 7h9v9" />
  </svg>
);

export const IconMail = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="m4 7 8 6 8-6" />
  </svg>
);

export const IconPhone = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M5 4h3.5l1.6 4-2.2 1.4a11 11 0 0 0 6.7 6.7l1.4-2.2 4 1.6V19a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" />
  </svg>
);

export const IconPin = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </svg>
);

export const IconMenu = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 8h16M4 16h10" />
  </svg>
);

export const IconClose = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

export const IconPlay = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="12" cy="12" r="9.5" />
    <path d="M10 8.5v7l6-3.5-6-3.5Z" fill="currentColor" />
  </svg>
);

/* Iconos de experiencia (pictogramas de marca) */
export const IconParasail = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 10a9 7 0 0 1 18 0" />
    <path d="M3 10c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0 3 1 4.5 0" />
    <path d="M5 11l7 8 7-8M12 11v8" strokeWidth="1.25" />
    <circle cx="12" cy="20.5" r="1.3" fill="currentColor" stroke="none" />
  </svg>
);

export const IconBoat = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 15h18l-2.5 4H5.5L3 15Z" />
    <path d="M8 15v-4h6l2 4" />
    <path d="M2 21c2 0 2-1 4-1s2 1 4 1 2-1 4-1 2 1 4 1 2-1 4-1" strokeWidth="1.25" />
  </svg>
);

export const IconVest = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M8 3h2l2 3 2-3h2l3 4v12a2 2 0 0 1-2 2h-3V11l-2-2-2 2v10H7a2 2 0 0 1-2-2V7l3-4Z" />
    <path d="M7 14h3M14 14h3" />
  </svg>
);

export const IconSun = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M5 17a7 7 0 0 1 14 0" fill="#F7C304" stroke="none" />
    <path d="M2 17h20M12 4v3M5.2 7.2l2 2M18.8 7.2l-2 2" />
  </svg>
);

export const IconCamera = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <rect x="3" y="7" width="18" height="13" rx="3" />
    <path d="M8.5 7 10 4.5h4L15.5 7" />
    <circle cx="12" cy="13.5" r="3.5" />
  </svg>
);

export const IconShield = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6L12 3Z" />
    <path d="m8.8 12 2.3 2.3 4.2-4.3" />
  </svg>
);

export const IconChat = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z" />
    <path d="M8.5 11h7M8.5 14h4" />
  </svg>
);

export const IconUsers = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
    <circle cx="17" cy="9" r="2.4" />
    <path d="M16 14.2c2.8.3 5 2.6 5 5.8" />
  </svg>
);

export const IconCompass = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
  </svg>
);

export const IconWind = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h7" />
  </svg>
);

export const IconClock = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.2 2" />
  </svg>
);

export const IconCopy = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <rect x="8.5" y="8.5" width="12" height="12" rx="2.5" />
    <path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5" />
  </svg>
);

export const IconCheck = ({ size = 24, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m4.5 12.5 4.8 4.8L19.5 7" />
  </svg>
);

export const iconSet = {
  IconParasail, IconBoat, IconVest, IconSun, IconCamera, IconShield, IconChat, IconUsers, IconCompass, IconWind, IconPin, IconWhatsApp, IconInstagram, IconMail, IconPhone, IconArrow, IconPlay, IconClock, IconCopy, IconCheck,
};
