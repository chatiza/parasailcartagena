import { useMemo, useState, type ReactNode } from 'react'
import { Check, ImageIcon, RefreshCw } from 'lucide-react'
import { CATEGORY_LABEL, normKey, templateWarning } from '../../lib/campaigns'
import { Badge, Button, Notice, SearchInput, cx } from '../ui'
import type { TemplateView } from './types'

type Cat = 'all' | 'marketing' | 'utility'

/** «3 comodines», «1 comodín», «Sin comodines». */
const wildcards = (n: number): string => (n === 0 ? 'Sin comodines' : `${n} ${n === 1 ? 'comodín' : 'comodines'}`)
/** «3 comodines · imagen» */
const meta = (t: TemplateView): string => [wildcards(t.positions.total), t.header === 'image' ? 'imagen' : t.header ? `encabezado ${t.header}` : ''].filter(Boolean).join(' · ')

const catTone = (t: TemplateView) => (t.group === 'utility' ? 'warning' : 'info')

/**
 * Paso «Plantilla de WhatsApp», compacto: buscador y filtro por categoría sobre una lista de una fila por plantilla (con su propio scroll),
 * y al elegir una, la lista se pliega y queda solo la elegida con su texto completo. Lo poco usado (buscar por ID, las que no sirven) va plegado.
 */
export function TemplatePicker({ usable, blocked, selected, onPick, idForm }: {
  usable: TemplateView[]
  blocked: TemplateView[]
  selected: TemplateView | null
  onPick: (t: TemplateView) => void
  /** El formulario «usar una plantilla por su ID». */
  idForm: ReactNode
}) {
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<Cat>('all')
  const [browsing, setBrowsing] = useState(false)
  const counts = useMemo(() => ({ all: usable.length, marketing: usable.filter((t) => t.group === 'marketing').length, utility: usable.filter((t) => t.group === 'utility').length }), [usable])
  const q = normKey(query)
  const list = usable.filter((t) => (cat === 'all' || t.group === cat) && (!q || normKey(`${t.name} ${t.body}`).includes(q)))
  const showList = !selected || browsing

  if (!showList && selected) {
    const warning = templateWarning(selected)
    return (
      <div className="space-y-2">
        <div className="rounded-2xl border-2 border-navy bg-sea-50 p-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-2">
              <Check className="size-4 shrink-0 text-emerald-600" aria-hidden />
              <b className="truncate text-navy">{selected.name}</b>
              <Badge tone={catTone(selected)}>{CATEGORY_LABEL[selected.group]}</Badge>
            </p>
            <Button small onClick={() => setBrowsing(true)}><RefreshCw className="size-4" aria-hidden /> Cambiar plantilla</Button>
          </div>
          <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{selected.body}</p>
          <p className="mt-1 text-xs font-bold text-navy/60">{meta(selected)} · <span className="font-mono">{selected.id}</span></p>
        </div>
        {warning && <Notice tone="warning">{warning}</Notice>}
      </div>
    )
  }

  const chip = (id: Cat, label: string) => (
    <button key={id} type="button" aria-pressed={cat === id} onClick={() => setCat(id)}
      className={cx('min-h-9 rounded-full px-3 text-xs font-extrabold ring-1 ring-inset transition', cat === id ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')}>
      {label} <span className={cat === id ? 'text-white/75' : 'text-navy/45'}>{counts[id]}</span>
    </button>
  )

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput label="Buscar plantilla" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar plantilla…" className="min-w-48 flex-1" />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categoría">
          {chip('all', 'Todas')}
          {chip('marketing', 'Marketing')}
          {chip('utility', 'Utilidad')}
        </div>
        {selected && <Button small variant="ghost" title={`Seguir con «${selected.name}»`} onClick={() => setBrowsing(false)}>Volver</Button>}
      </div>

      {usable.length === 0 ? (
        <Notice tone="warning">Ninguna plantilla aprobada. Créala en Superchat y espera la aprobación de Meta.</Notice>
      ) : (
        <ul aria-label="Plantillas disponibles" className="max-h-80 divide-y divide-navy/5 overflow-y-auto rounded-2xl bg-white ring-2 ring-navy/10">
          {list.map((t) => {
            const on = t.id === selected?.id
            return (
              <li key={t.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => { onPick(t); setBrowsing(false) }}
                  className={cx('flex w-full items-center gap-3 px-3 py-2.5 text-left transition', on ? 'bg-sea-50' : 'hover:bg-cream/60')}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <b className="truncate text-sm text-navy">{t.name}</b>
                      <Badge tone={catTone(t)}>{CATEGORY_LABEL[t.group]}</Badge>
                    </span>
                    <span className="mt-0.5 block truncate text-xs font-medium text-slate-600">{t.body}</span>
                  </span>
                  <span className="hidden shrink-0 items-center gap-1 text-xs font-bold text-navy/60 sm:flex">
                    {t.header === 'image' && <ImageIcon className="size-3.5" aria-hidden />}
                    {wildcards(t.positions.total)}
                  </span>
                </button>
              </li>
            )
          })}
          {list.length === 0 && <li className="px-3 py-4 text-center text-sm font-bold text-navy/55">Ninguna plantilla coincide.</li>}
        </ul>
      )}

      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
        <details className="group">
          <summary className="cursor-pointer font-extrabold text-navy/65 hover:text-navy">¿No aparece? Usar una plantilla por su ID</summary>
          <div className="mt-2">{idForm}</div>
        </details>
        {blocked.length > 0 && (
          <details>
            <summary className="cursor-pointer font-extrabold text-navy/65 hover:text-navy">{blocked.length} que no sirven para campañas</summary>
            <ul className="mt-2 space-y-1">
              {blocked.map((t) => <li key={t.id} className="text-slate-600"><b>{t.name}</b> — {t.blocker}</li>)}
            </ul>
          </details>
        )}
      </div>
    </div>
  )
}
