import { SunDot } from "@/components/brand/graphics";
import { cityCoordinates } from "@/config/site";

const ITEMS = ["Cartagena se vive desde el cielo", cityCoordinates, "Caribe colombiano", "Parasail Cartagena", "Aventura · Libertad · Caribe"];

/** Cinta en movimiento: el horizonte que pasa. */
export function Marquee({ tone = "marino" }: { tone?: "marino" | "sol" }) {
  const bg = tone === "sol" ? "bg-sol text-marino" : "bg-marino text-espuma";
  const row = [...ITEMS, ...ITEMS];
  return (
    <div className={`relative overflow-hidden py-5 ${bg}`} aria-hidden>
      <div className="flex w-max animate-deriva gap-10 whitespace-nowrap">
        {[...row, ...row].map((t, i) => (
          <span key={i} className="label inline-flex items-center gap-10 text-[0.8rem]">
            {t}
            <SunDot size={18} />
          </span>
        ))}
      </div>
    </div>
  );
}
