import { Mascot } from '../../../components/brand/Mascot'
import { Badge } from '../../ui'
import type { AdsTab } from './tabs'

/** Una sección que todavía no está construida: dice qué va a hacer, con la palmera de la marca esperando. */
export default function EnConstruccion({ tab }: { tab: AdsTab }) {
  return (
    <section className="relative overflow-hidden rounded-[1.75rem] bg-cream p-5 shadow-card ring-2 ring-navy/10 sm:p-8">
      <Mascot name="sol" motion="sway" className="absolute -bottom-2 right-2 w-24 opacity-90 sm:right-8 sm:w-36" />
      <div className="max-w-[calc(100%-6rem)] sm:max-w-xl">
        <h2 className="flex flex-wrap items-center gap-2 font-brand text-2xl text-navy">
          <tab.icon className="size-6 text-crab-strong" aria-hidden /> {tab.label} <span className="font-sans"><Badge tone="info">En construcción</Badge></span>
        </h2>
        <p className="mt-2 text-sm font-extrabold text-navy">Esta sección todavía no está lista</p>
        <p className="mt-1 text-sm text-slate-700">{tab.about}</p>
      </div>
    </section>
  )
}
