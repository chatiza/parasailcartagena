import { useState } from 'react'
import { Check, Plane } from 'lucide-react'
import { DateField } from '../../components/DateField'
import { api } from '../api'
import { day, todayIso } from '../format'
import { useAction } from '../hooks'
import { Button, DateInWords, Field, Notice } from '../ui'

/**
 * «Se va de Cartagena (opcional)» al vender o cotizar: queda en la ficha del cliente y sirve para ofrecerle otra experiencia antes de que se
 * vaya (grupo «En Cartagena sin plan» y Campañas). No puede ser antes de `min` (la actividad, o hoy).
 */
export function StayUntilField({ value, min, onChange }: { value: string; min: string; onChange: (v: string) => void }) {
  const bad = !!value && value < min
  return (
    <div>
      <Field label="Se va de Cartagena (opcional)" hint="Para ofrecerle otra experiencia antes de que se vaya. Queda en su ficha de cliente.">
        {(id) => <DateField id={id} value={value} min={min} onChange={(v) => onChange(v ?? '')} placeholder="Sin fecha" clearable />}
      </Field>
      {value && !bad && <DateInWords iso={value} />}
      {bad && <p role="alert" className="mt-1 text-xs font-semibold text-red-700">Se va antes de la actividad: revisa la fecha.</p>}
    </div>
  )
}

/** Guarda «Se va de Cartagena» después de vender o cotizar. La venta ya está guardada: si esto falla, no se repite nada. */
export const saveStayUntil = (phone: string, until: string): Promise<void> =>
  until ? api.rpc('set_customer_stay', { p_phone: phone.trim(), p_until: until }).then(() => undefined, () => undefined) : Promise.resolve()

/** «Llega el 20 dic · se va el 26 dic» / «En Cartagena hasta…» / «Sin estadía conocida». */
export function stayText(from: string | null | undefined, until: string | null | undefined): string {
  if (!from && !until) return 'Sin estadía conocida'
  if (from && until) return `Llega el ${day(from, false)} · se va el ${day(until, false)}`
  if (from) return `Llega el ${day(from, false)} · salida sin fecha`
  return `Se va el ${day(until!, false)}`
}

/** Ficha del cliente: ver y corregir su estadía en Cartagena (llegada y salida). */
export function StayEditor({ phone, from, until, onSaved }: { phone: string; from: string | null; until: string | null; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const [f, setF] = useState(from ?? '')
  const [u, setU] = useState(until ?? '')
  const today = todayIso()
  const bad = !!f && !!u && u < f
  const save = useAction(async () => {
    await api.rpc('set_customer_stay', { p_phone: phone, ...(f ? { p_from: f } : {}), ...(u ? { p_until: u } : {}) })
    setEditing(false)
    onSaved()
  })
  if (!editing) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sun/20 px-3 py-2 text-sm ring-1 ring-inset ring-sun/50">
        <span className="inline-flex items-center gap-1.5 font-semibold text-navy"><Plane className="size-4" aria-hidden /> {stayText(from, until)}</span>
        <Button small variant="ghost" onClick={() => { setF(from ?? ''); setU(until ?? ''); setEditing(true) }}>{from || until ? 'Cambiar' : 'Agregar'}</Button>
      </div>
    )
  }
  return (
    <div className="space-y-2.5 rounded-2xl bg-sun/20 p-3 ring-1 ring-inset ring-sun/50">
      <p className="text-sm font-bold text-navy">¿Cuándo está en Cartagena?</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Llega">{(id) => <DateField id={id} value={f} min={addYears(today, -1)} onChange={(v) => setF(v ?? '')} placeholder="Sin fecha" clearable />}</Field>
        <Field label="Se va">{(id) => <DateField id={id} value={u} min={f || addYears(today, -1)} onChange={(v) => setU(v ?? '')} placeholder="Sin fecha" clearable />}</Field>
      </div>
      {bad && <Notice tone="danger">La salida es antes de la llegada.</Notice>}
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button small variant="primary" busy={save.busy} disabled={bad || (!f && !u)} onClick={() => void save.run()}><Check className="size-4" aria-hidden /> Guardar estadía</Button>
        <Button small variant="ghost" onClick={() => setEditing(false)}>Cancelar</Button>
      </div>
    </div>
  )
}

const addYears = (iso: string, n: number): string => `${Number(iso.slice(0, 4)) + n}${iso.slice(4)}`
