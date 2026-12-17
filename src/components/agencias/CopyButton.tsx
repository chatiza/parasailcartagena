"use client";

import { useState } from "react";
import { IconCheck, IconCopy } from "@/components/ui/icons";
import { trackEvent } from "@/lib/analytics";

/** Copia al portapapeles. Funciona también en el navegador de WhatsApp e Instagram (respaldo con execCommand). */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

export function CopyButton({
  text,
  label,
  copiedLabel = "Copiado",
  event,
  className = "",
}: {
  text: string;
  label: string;
  copiedLabel?: string;
  /** Nombre del evento de analítica */
  event: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        if (!(await copyText(text))) return;
        setCopied(true);
        trackEvent(event);
        window.setTimeout(() => setCopied(false), 2200);
      }}
    >
      {copied ? <IconCheck size={18} /> : <IconCopy size={18} />}
      <span aria-live="polite">{copied ? copiedLabel : label}</span>
    </button>
  );
}
