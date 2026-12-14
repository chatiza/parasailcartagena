import { useEffect, useState } from 'react'
import { Moon, RotateCcw, Van } from 'lucide-react'
import { api } from '../api'
import { useAction } from '../hooks'
import { addDays, stamp, todayIso } from '../format'
import { Badge, Button, Card, Notice, Segmented, TextArea } from '../ui'
import { PRODUCTS, productLabel } from '../availability/model'
import { MESSAGE_FIELDS, MESSAGE_LABEL, exampleMessage, messageFor, type DriverBooking, type MessageKind } from '../driver/model'
import { WaPreview } from '../driver/pages'

/**
 * Configuración → Conductores → «Mensajes de WhatsApp»: el administrador edita el texto de los 2 avisos de cada producto. Cada uno trae un
 * EJEMPLO; si se guarda vacío (o con «Volver al ejemplo») se usa el ejemplo. Los datos del cliente se ponen solos con las marcas {…}.
 */

interface Saved { experience_id: string; kind: MessageKind; body: string; updated_at: string }
const KINDS: MessageKind[] = ['night', 'onway']
/** Ícono de cada aviso (los mismos de la pantalla del conductor, en vez de emojis): la noche anterior y en camino. */
const KIND_ICON: Record<MessageKind, typeof Moon> = { night: Moon, onway: Van }

/** Cliente de muestra para la vista previa. */
const sampleFor = (experienceId: string, kind: MessageKind): DriverBooking => ({
  id: 'ejemplo', date: kind === 'night' ? addDays(todayIso(), 1) : todayIso(), experience_id: experienceId, slot_id: '', start_time: '05:30', turn: '05:30',
  plan_name: null, holder_name: 'Ana Pérez', holder_phone: '', lodging: 'Hotel Sol Caribe', adults: 2, children: 0, infants: 0, pax: 2,
  booking_status: 'confirmed', pickup_status: 'pending', pickup_time: null, pickup_status_at: null, messaged_at: null, onway_at: null,
})
const SAMPLE_DRIVER = { full_name: 'Jhon Ramírez', vehicle: 'Van blanca', plate: 'ABC123' }

export default function DriverMessages() {
  const [product, setProduct] = useState<string>(PRODUCTS[0])
  const [saved, setSaved] = useState<Saved[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () => {
    api.rpc<Saved[]>('driver_message_templates', {})
      .then((r) => { setSaved(Array.isArray(r.result) ? r.result : []); setError(null) })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'No se pudieron cargar los mensajes'))
  }
  useEffect(load, [])
  return (
    <Card title="Mensajes de WhatsApp del conductor">
      <div className="space-y-4">
        <p className="text-sm text-slate-700">
          El conductor los envía desde su WhatsApp con un botón. Cada producto trae un <b>ejemplo</b>: cámbialo y guárdalo. Los datos del cliente se ponen solos con estas marcas:
        </p>
        <ul className="flex flex-wrap gap-1.5 text-xs">
          {MESSAGE_FIELDS.map((f) => (
            <li key={f.tag} className="rounded-full bg-sand/70 px-2.5 py-1"><code className="font-bold text-navy">{f.tag}</code> <span className="text-slate-600">{f.hint}</span></li>
          ))}
        </ul>
        <p className="text-xs font-medium text-slate-600">Para negrita en WhatsApp usa asteriscos: <code>*así*</code>.</p>
        <Segmented<string> label="Producto" className="w-fit" options={PRODUCTS.map((p) => ({ id: p, label: productLabel(p) }))} value={product} onChange={setProduct} />
        {error && <Notice tone="danger">{error}</Notice>}
        {saved && KINDS.map((k, i) => (
          <MessageEditor key={`${product}|${k}`} index={i + 1} product={product} kind={k} saved={saved.find((s) => s.experience_id === product && s.kind === k) ?? null} onDone={load} />
        ))}
      </div>
    </Card>
  )
}

function MessageEditor({ index, product, kind, saved, onDone }: { index: number; product: string; kind: MessageKind; saved: Saved | null; onDone: () => void }) {
  const example = exampleMessage(product, kind)
  const current = saved?.body ?? example
  const [text, setText] = useState(current)
  const save = useAction(async (body: string) => {
    await api.rpc('admin_save_driver_message', { p_experience: product, p_kind: kind, p_body: body })
    onDone()
  })
  const changed = text.trim() !== current.trim()
  const preview = messageFor(kind, sampleFor(product, kind), { ...SAMPLE_DRIVER, templates: { [`${product}|${kind}`]: text } })
  const Icon = KIND_ICON[kind]
  return (
    <section className="space-y-2 rounded-2xl bg-white p-3 ring-2 ring-navy/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex flex-wrap items-center gap-1.5 font-extrabold text-navy">
          <span aria-hidden className="grid size-7 place-items-center rounded-full bg-sand text-navy"><Icon className="size-4" /></span>
          {index}. {MESSAGE_LABEL[kind]} <span className="text-sm font-semibold text-slate-600">· {productLabel(product)}</span>
        </h3>
        {saved ? <Badge tone="info">Editado · {stamp(saved.updated_at)}</Badge> : <Badge>Ejemplo</Badge>}
      </div>
      <p className="text-xs font-medium text-slate-600">{kind === 'night' ? 'Se envía la noche anterior para confirmar la recogida.' : 'Se envía al salir hacia el hotel del cliente (sin hora).'}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block">
          <span className="sr-only">Texto de «{MESSAGE_LABEL[kind]}» para {productLabel(product)}</span>
          <TextArea value={text} onChange={(e) => setText(e.target.value)} rows={9} maxLength={1000} className="font-mono text-[13px]" />
        </label>
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wide text-navy/60">Así le llega al cliente</p>
          <WaPreview text={preview} />
        </div>
      </div>
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" small busy={save.busy} disabled={!changed || !text.trim()} onClick={() => void save.run(text)}>Guardar</Button>
        {changed && <Button small onClick={() => setText(current)}>Deshacer cambios</Button>}
        {saved && <Button small onClick={() => { setText(example); void save.run('') }}><RotateCcw className="size-4" aria-hidden /> Volver al ejemplo</Button>}
      </div>
    </section>
  )
}
