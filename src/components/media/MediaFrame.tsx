import Image from "next/image";
import { getMedia, type ResolvedMedia } from "@/lib/assets";
import type { MediaId } from "@/config/media";
import { Scene } from "./Scene";

const SHOW_BRIEFS = process.env.NEXT_PUBLIC_SHOW_MEDIA_BRIEFS === "true";

/**
 * Espacio de foto/video de marca.
 * - Si el archivo real existe en /public → lo muestra (next/image o <video>).
 * - Si no → muestra la escena ilustrada de marca. Con NEXT_PUBLIC_SHOW_MEDIA_BRIEFS=true
 *   también muestra la ficha de producción para el equipo.
 */
export function MediaFrame({
  id,
  className = "",
  sizes = "100vw",
  priority = false,
  treatment = "none",
  rounded = "",
  showBrief,
}: {
  id: MediaId;
  className?: string;
  sizes?: string;
  priority?: boolean;
  /** "aire": monocromo que recupera color en hover/foco (tratamiento de campaña) */
  treatment?: "none" | "aire";
  rounded?: string;
  showBrief?: boolean;
}) {
  const m = getMedia(id);
  const brief = showBrief ?? SHOW_BRIEFS;
  const tone = treatment === "aire" ? "tono-aire group-hover:tono-aire-on group-focus-within:tono-aire-on" : "";

  return (
    <div className={`relative overflow-hidden bg-noche ${rounded} ${className}`} data-media={m.id} data-media-available={m.available}>
      <MediaInner m={m} sizes={sizes} priority={priority} tone={tone} />
      {!m.available && brief && <BriefTag m={m} />}
    </div>
  );
}

function MediaInner({ m, sizes, priority, tone }: { m: ResolvedMedia; sizes: string; priority: boolean; tone: string }) {
  if (m.available && m.kind === "video") {
    return (
      <video
        className={`absolute inset-0 h-full w-full object-cover ${tone}`}
        src={m.src}
        poster={m.posterAvailable ? m.poster : undefined}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        aria-label={m.alt}
      />
    );
  }
  if (m.available) {
    return (
      <Image
        src={m.src}
        alt={m.alt}
        fill
        sizes={sizes}
        priority={priority}
        className={`object-cover ${tone}`}
        style={{ objectPosition: m.focal ?? "50% 50%" }}
      />
    );
  }
  // video ausente pero póster disponible → foto
  if (m.kind === "video" && m.posterAvailable && m.poster) {
    return (
      <Image src={m.poster} alt={m.alt} fill sizes={sizes} priority={priority} className={`object-cover ${tone}`} style={{ objectPosition: m.focal ?? "50% 40%" }} />
    );
  }
  return <Scene {...m.scene} className={`absolute inset-0 h-full w-full ${tone}`} title={m.alt} />;
}

function BriefTag({ m }: { m: ResolvedMedia }) {
  return (
    <div className="absolute inset-x-3 bottom-3 z-20 rounded-xl bg-abismo/85 p-3 text-left text-[11px] leading-snug text-espuma backdrop-blur">
      <p className="label mb-1 text-sol">{m.kind === "video" ? "Video" : "Foto"} real pendiente · {m.src}</p>
      <p>{m.brief.shot}</p>
      <p className="mt-1 text-grafito">
        {m.brief.light}
        {m.brief.lens ? ` · ${m.brief.lens}` : ""}
      </p>
    </div>
  );
}
