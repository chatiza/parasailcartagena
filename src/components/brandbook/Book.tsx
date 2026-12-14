import type { ReactNode } from "react";
import { SunDot } from "@/components/brand/graphics";

/** Sección editorial del brand book */
export function BookSection({
  id,
  n,
  title,
  lead,
  children,
  tone = "light",
}: {
  id: string;
  n: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
  tone?: "light" | "dark" | "white";
}) {
  const bg = tone === "dark" ? "bg-marino text-espuma" : tone === "white" ? "bg-espuma" : "";
  return (
    <section id={id} aria-labelledby={`${id}-t`} className={`scroll-mt-20 border-t border-marino/10 py-20 sm:py-28 ${bg}`}>
      <div className="container-pc">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[180px_1fr]">
          <p className={`font-display text-[4.5rem] font-black leading-none [font-stretch:125%] ${tone === "dark" ? "text-espuma/15" : "text-marino/10"}`}>{n}</p>
          <div className="min-w-0">
            <h2 id={`${id}-t`} className={`display text-[clamp(1.6rem,4.4vw,3.6rem)] ${tone === "dark" ? "text-espuma" : "text-marino"}`}>
              {title}
            </h2>
            {lead && <div className={`mt-5 max-w-3xl text-lg leading-relaxed ${tone === "dark" ? "text-espuma/80" : "text-tinta/75"}`}>{lead}</div>}
            <div className="mt-12">{children}</div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Spec({ k, v, dark = false }: { k: string; v: ReactNode; dark?: boolean }) {
  return (
    <div className={`border-t pt-4 ${dark ? "border-espuma/20" : "border-marino/15"}`}>
      <p className={`label ${dark ? "text-sol" : "text-azul"}`}>{k}</p>
      <div className={`mt-2 leading-relaxed ${dark ? "text-espuma/85" : "text-tinta/80"}`}>{v}</div>
    </div>
  );
}

export function Do({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-3">
      <span className="mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-lima text-[11px] font-bold text-marino">✓</span>
      <span>{children}</span>
    </p>
  );
}

export function Dont({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-3">
      <span className="mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#E5484D] text-[11px] font-bold text-white">✕</span>
      <span>{children}</span>
    </p>
  );
}

export function Kicker({ children }: { children: ReactNode }) {
  return (
    <p className="label inline-flex items-center gap-2 text-azul">
      <SunDot size={14} /> {children}
    </p>
  );
}
