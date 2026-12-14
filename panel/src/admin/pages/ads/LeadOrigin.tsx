import { useId, useState } from 'react'
import { X } from 'lucide-react'
import { api } from '../../api'
import { useAction, useQuery } from '../../hooks'
import { ERRORS } from '../../labels'
import { Button, Notice, SearchInput, Skeleton } from '../../ui'

/** Lo que responde GET /api/admin/ads-sale-lead/<venta>. */
export interface LeadOrigin {
  attribute: { id: string; name: string }
  /** Las opciones del atributo en Superchat, tal como se ven allá. */
  options: string[]
  /** ¿El cliente está en Superchat? (por el celular de la venta) */
  contact: boolean
  selected: string[]
  /** Si la función está frenada (Superchat borró datos en un intento anterior), por qué. */
  paused: string | null
}
type Saved = { ok: true; selected: string[]; origin: string; ad_code: string | null; label?: string | null; linked: boolean }

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000')
const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const BOX = 'space-y-2.5 rounded-2xl bg-sea-50/60 p-3 ring-1 ring-inset ring-navy/10'

/**
 * El «Origen del Lead» del cliente de una venta, en Superchat (selección múltiple): se ve lo que tiene marcado y se cambia aquí mismo. Al
 * guardar se escribe en su contacto de Superchat y el panel lo toma de inmediato (si la venta está en «Automático», cuenta para ese anuncio).
 */
export function LeadOriginEditor({ bookingId, manual, onSaved }: { bookingId: string; manual?: boolean; onSaved?: () => void }) {
  const titleId = useId()
  const q = useQuery<LeadOrigin>(`ads-sale-lead/${bookingId}`)
  const d = q.data
  const title = (
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <h3 id={titleId} className="text-sm font-extrabold text-navy">Origen del Lead en Superchat</h3>
      <span className="text-xs font-semibold text-slate-500">Selección múltiple</span>
    </div>
  )
  if (q.loading) return <section aria-labelledby={titleId} className={BOX}>{title}<Skeleton className="h-16" /></section>
  if (!d)
    return (
      <section aria-labelledby={titleId} className={BOX}>
        {title}
        <Notice tone="warning">
          {q.error?.message ?? 'No se pudo leer Superchat.'}{' '}
          <button type="button" onClick={q.reload} className="font-bold underline">Reintentar</button>
        </Notice>
      </section>
    )
  if (!d.contact)
    return (
      <section aria-labelledby={titleId} className={BOX}>
        {title}
        <p className="text-sm text-slate-600">Este cliente no está en Superchat (o su celular no coincide): su origen no se puede cambiar desde aquí.</p>
      </section>
    )
  return (
    <section aria-labelledby={titleId} className={BOX}>
      {title}
      <Picker data={d} bookingId={bookingId} manual={manual} onSaved={onSaved} />
    </section>
  )
}

function Picker({ data, bookingId, manual, onSaved }: { data: LeadOrigin; bookingId: string; manual?: boolean; onSaved?: () => void }) {
  const [base, setBase] = useState(data.selected)
  const [sel, setSel] = useState(data.selected)
  const [filter, setFilter] = useState('')
  const [saved, setSaved] = useState<Saved | null>(null)
  const changed = !sameSet(sel, base)
  const toggle = (v: string) => setSel((s) => (s.includes(v) ? s.filter((x) => x !== v) : [...s, v]))
  const save = useAction(async () => {
    const r = await api.post<Saved>(`ads-sale-lead/${bookingId}`, { values: sel })
    setBase(r.selected)
    setSel(r.selected)
    setSaved(r)
    onSaved?.()
  })
  const shown = data.options.filter((o) => !filter.trim() || norm(o).includes(norm(filter.trim())))
  return (
    <>
      {data.paused && <Notice tone="warning">Cambiar el origen desde el panel está frenado: {data.paused}. Cámbialo directamente en Superchat.</Notice>}
      <div className="flex flex-wrap items-center gap-1.5" aria-live="polite">
        {sel.length === 0 && <span className="text-sm text-slate-500">Sin origen anotado.</span>}
        {sel.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => toggle(v)}
            aria-label={`Quitar ${v}`}
            className="inline-flex min-h-8 items-center gap-1 rounded-full bg-deep px-3 text-sm font-bold text-white hover:bg-blue-800"
          >
            {v}
            {!data.options.includes(v) && <span className="font-medium opacity-80">(ya no existe)</span>}
            <X className="size-3.5" aria-hidden />
          </button>
        ))}
      </div>
      {data.options.length > 8 && <SearchInput label="Buscar un origen" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Buscar (p. ej. AD212 o Web)" />}
      <fieldset>
        <legend className="sr-only">Opciones del Origen del Lead</legend>
        <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto p-0.5">
          {shown.map((o) => {
            const on = sel.includes(o)
            return (
              <label
                key={o}
                className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-bold ring-1 ring-inset ${on ? 'bg-sky-100 text-navy ring-deep/40' : 'bg-white text-slate-700 ring-navy/15 hover:ring-navy/40'}`}
              >
                <input type="checkbox" checked={on} onChange={() => toggle(o)} className="size-4 accent-deep" />
                {o}
              </label>
            )
          })}
          {shown.length === 0 && <p className="text-sm text-slate-500">Ninguna opción coincide con «{filter.trim()}».</p>}
        </div>
      </fieldset>
      {save.error && <Notice tone="danger">{ERRORS[save.error] ?? save.error}</Notice>}
      {saved && !changed && (
        <Notice tone="success">
          Guardado en Superchat. En Anuncios este cliente cuenta como <b>{saved.ad_code ?? saved.label ?? saved.origin}</b>.
          {!saved.linked && ' Aún no estaba sincronizado: el panel lo toma en la próxima sincronización.'}
          {manual && ' Esta venta tiene el origen puesto a mano: para que siga este origen, elige «Automático» abajo.'}
        </Notice>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-slate-500">
          {!changed && !saved && sel.length > 0 ? 'Así está guardado hoy en Superchat. Marca o quita opciones para cambiarlo.' : 'Se guarda en el contacto del cliente en Superchat.'}
        </p>
        <Button small variant="primary" busy={save.busy} disabled={!changed || sel.length === 0 || !!data.paused} onClick={() => void save.run()}>
          Guardar en Superchat
        </Button>
      </div>
      {changed && sel.length === 0 && <p className="text-xs font-bold text-coral-strong">Elige al menos un origen.</p>}
    </>
  )
}
