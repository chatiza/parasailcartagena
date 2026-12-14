import { useState } from 'react'
import { History, Plus, RefreshCw } from 'lucide-react'
import { api } from '../../api'
import { useAction, useQuery, useRefreshOn } from '../../hooks'
import { num, shortDay } from '../../format'
import { Badge, Button, Empty, ErrorState, Field, Loading, Notice, Segmented, TextArea, TextInput, cx } from '../../ui'
import { periodParams, type Period } from './period'
import { COMPARABLE, dayOf, KIND_NAME, plural, type ChangeRow, type Changelog } from './types'
import { Panel } from './kit'

/** Opción «Todos» del filtro por tipo (ningún tipo de cambio se llama así). */
const ALL = '__todos'

const time = (iso: string): string => new Date(Date.parse(iso) - 5 * 3_600_000).toISOString().slice(11, 16)

/** «2026-11-09T14:30» (hora de Colombia, la del campo) → instante con zona. */
const bogota = (local: string): string => `${local}:00-05:00`

/** Cambios de Meta (automáticos, solo lectura) y notas del equipo, del más reciente al más viejo. Solo agrega: nada se edita ni se borra. */
export default function Bitacora({ period, signal, onCompare }: { period: Period; signal: number; onCompare: (c: ChangeRow) => void }) {
  const q = useQuery<Changelog>('changelog', periodParams(period), { refreshMs: 300_000 })
  useRefreshOn(signal, q.reload)
  const [kind, setKind] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [when, setWhen] = useState('')
  const [synced, setSynced] = useState<{ read: number; added: number } | null>(null)
  const sync = useAction(async () => {
    setSynced(await api.post<{ read: number; added: number }>('changelog/sync'))
    q.reload()
  })
  const note = useAction(async () => {
    await api.rpc('ads_add_note', { p_text: text.trim(), ...(when ? { p_at: bogota(when) } : {}) })
    setText('')
    setWhen('')
    setAdding(false)
    q.reload()
  })
  const d = q.data
  const rows = (d?.rows ?? []).filter((r) => !kind || r.kind === kind)
  const kinds = [...new Set((d?.rows ?? []).map((r) => r.kind))]
  const days = [...new Set(rows.map((r) => dayOf(r.at)))]
  const tooShort = text.trim().length < 3

  return (
    <section aria-label="Bitácora de cambios" className="space-y-3">
      <Panel
        title="Bitácora de cambios"
        icon={History}
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button small onClick={() => { setSynced(null); void sync.run() }} busy={sync.busy}><RefreshCw className="size-4" aria-hidden /> Actualizar desde Meta</Button>
            <Button small variant="primary" onClick={() => setAdding((v) => !v)} aria-expanded={adding}><Plus className="size-4" aria-hidden /> Agregar nota</Button>
          </div>
        }
      >
        <p className="text-sm text-slate-700">
          Los cambios de Meta (presupuesto, estado, público, creativos…) llegan solos cada hora o con «Actualizar desde Meta»; las notas las escribe el equipo.{' '}
          <b>Solo se agrega</b>: nada se edita ni se borra (si algo estaba mal, se agrega otra nota). No se guarda quién hizo cada cambio en Meta.
        </p>
        {sync.error && <div className="mt-2"><Notice tone="danger">{sync.error}</Notice></div>}
        {synced && <p role="status" className="mt-2 text-xs font-semibold text-deep">Listo: {plural(synced.added, 'cambio nuevo', 'cambios nuevos')} ({num(synced.read)} leídos de Meta).</p>}
        {adding && (
          <form className="mt-3 space-y-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10" onSubmit={(e) => { e.preventDefault(); if (!tooShort) void note.run() }}>
            <Field label="Nota del equipo" hint={`${text.trim().length} de 400 letras. Ej.: «Subimos el presupuesto porque AD111 vende».`}>
              {(id) => <TextArea id={id} value={text} onChange={(e) => setText(e.target.value)} maxLength={400} placeholder="Qué se cambió o qué pasó" />}
            </Field>
            <Field label="Cuándo ocurrió (opcional, hora de Colombia)" hint="Sin fecha, es de ahora.">
              {(id) => <TextInput id={id} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />}
            </Field>
            {note.error && <Notice tone="danger">{note.error}</Notice>}
            <div className="flex justify-end gap-2">
              <Button onClick={() => setAdding(false)}>Cancelar</Button>
              <Button type="submit" variant="primary" busy={note.busy} disabled={tooShort}>Guardar nota</Button>
            </div>
          </form>
        )}
      </Panel>

      {q.loading && <Panel pad={false}><Loading rows={4} /></Panel>}
      {q.error && !d && <Panel><ErrorState message={q.error.message} onRetry={q.reload} /></Panel>}
      {d && (
        <>
          {kinds.length > 1 && (
            <Segmented
              label="Tipo de cambio"
              className="w-fit"
              options={[{ id: ALL, label: 'Todos' }, ...kinds.map((k) => ({ id: k, label: KIND_NAME[k] ?? k }))]}
              value={kind ?? ALL}
              onChange={(v) => setKind(v === ALL ? null : v)}
            />
          )}
          {d.rows.length === 0 ? (
            <Panel><Empty title="No hay cambios en este periodo" hint="Si Meta está conectada, «Actualizar desde Meta» trae los cambios de la cuenta; también puedes agregar una nota." /></Panel>
          ) : (
            <Panel pad={false}>
              <ol className="divide-y-2 divide-navy/5" aria-label="Cambios por día">
                {days.map((day) => (
                  <li key={day} className="px-3 py-2.5">
                    <h3 className="inline-block rounded-full bg-sand/60 px-2.5 py-0.5 font-sans text-xs font-extrabold uppercase tracking-wide text-navy">{shortDay(day)}</h3>
                    <ul className="mt-1 space-y-1.5">
                      {rows.filter((r) => dayOf(r.at) === day).map((r) => (
                        <li key={r.id} className="-mx-1.5 flex flex-wrap items-start gap-x-3 gap-y-1 rounded-xl px-1.5 py-1 text-sm transition-colors hover:bg-sea-50/70">
                          <span className="w-12 shrink-0 font-semibold tabular-nums text-slate-600">{time(r.at)}</span>
                          <Badge tone={r.source === 'note' ? 'info' : 'neutral'}>{KIND_NAME[r.kind] ?? r.kind}</Badge>
                          <span className="min-w-[12rem] flex-1">
                            <span className="break-words text-ink">{r.description}</span>
                            {r.affected && <span className="block break-words text-xs text-slate-500">{r.affected}</span>}
                          </span>
                          {COMPARABLE.has(r.kind) && <Button small onClick={() => onCompare(r)} aria-label={`Comparar antes y después: ${r.description}`}>Comparar</Button>}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
              {d.total > d.rows.length && <p className="px-3 py-2 text-xs text-slate-500">Se muestran los {num(d.rows.length)} más recientes de {num(d.total)}.</p>}
            </Panel>
          )}
        </>
      )}
      <p className={cx('text-xs text-slate-500', !d && 'hidden')}>Para comparar el antes y el después de un cambio, pulsa «Comparar» o abre la sección «Comparador de cambios».</p>
    </section>
  )
}
