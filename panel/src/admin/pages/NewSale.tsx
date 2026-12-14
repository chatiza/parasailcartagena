import { useEffect, useState } from 'react'
import { LodgingPicker } from '../lodgings/LodgingsPage'
import { DateField } from '../../components/DateField'
import { AlertTriangle, CheckCircle2, FileText, MessageCircle, Phone } from 'lucide-react'
import { api, type Page } from '../api'
import { useAdmin } from '../context'
import { CopyReportButton } from '../CopyReport'
import { useAction, useQuery } from '../hooks'
import { QuoteBuilder } from '../quotes/QuoteBuilder'
import { ERRORS, PAY_METHODS } from '../labels'
import { receiverOptions, type Receiver, receiverLayout } from '../receivedBy'
import { day, money, normalizeDocument, peopleText, timeLabel, todayIso } from '../format'
import { PeopleFields } from '../PeopleFields'
import { ProspectBanner, takeSalePrefill } from '../prospectSale'
import { CustomerSearch, PhoneMatch } from '../customers/CustomerSearch'
import { customerFill, type CustomerRow } from '../customers/model'
import { saveStayUntil, StayUntilField } from '../customers/StayFields'
import { seatText, turnLabel, type AdminSlot, type Board } from '../availability/model'
import { ReferralField, referralDiscount, type ReferralInfo } from '../referrals/ReferralField'
import { AltDoneNotice, AltOperatorFields, altPayload, altReady, emptyAlt, regularName, useFulfillmentOptions, type AltForm } from '../AltOperator'
import { DateInWords, Button, Card, Field, Notice, Page as PageLayout, PageTitle, Select, TextArea, TextInput, cx } from '../ui'

type Channel = 'whatsapp' | 'call'

export interface Product { id: string; name: string; price_cop: number; duration_min: number | null; times: string[]; experience_id: string | null; active: boolean; photo_url?: string | null; sort?: number }

const empty = () => ({ first: '', last: '', phone: '', document: '', productId: '', plan: '', date: '', time: '', saleDate: todayIso(), hotel: '', adults: 1, children: 0, infants: 0, price: '', discount: '', deposit: '', method: 'transferencia', receivedBy: 'us' as Receiver, notes: '', stayUntil: '' })
type Form = ReturnType<typeof empty>

const digits = (s: string): number => Number(s.replace(/\D/g, '')) || 0
const fmt = (s: string): string => (digits(s) ? new Intl.NumberFormat('es-CO').format(digits(s)) : '')

/** Botones de opción excluyentes, grandes para tocar con el pulgar. */
function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { v: T; label: string; icon: typeof Phone }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2">
      {options.map(({ v, label: l, icon: Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cx('flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-2xl border-2 px-3 text-sm font-bold transition', value === v ? 'border-deep bg-deep text-white shadow' : 'border-sea/40 bg-white text-ink hover:border-deep')}
        >
          <Icon className="size-4" aria-hidden /> {l}
        </button>
      ))}
    </div>
  )
}

/**
 * Horario de la actividad: lista con los horarios fijos del producto y «Otra hora…»; si el producto no tiene horarios, una hora libre.
 */
export function TimeField({ times, value, onChange }: { times: string[]; value: string; onChange: (v: string) => void }) {
  const [other, setOther] = useState(false)
  const fixed = times.length > 0
  const selected = other ? '__other' : times.includes(value) ? value : ''
  if (!fixed) return <Field label="Horario">{(id) => <TextInput id={id} type="time" value={value} onChange={(e) => onChange(e.target.value)} />}</Field>
  return (
    <div className="space-y-2">
      <Field label="Horario">
        {(id) => (
          <Select id={id} value={selected} onChange={(e) => { const v = e.target.value; if (v === '__other') { setOther(true); onChange('') } else { setOther(false); onChange(v) } }}>
            <option value="">Elige el horario</option>
            {times.map((t) => <option key={t} value={t}>{timeLabel(t)}</option>)}
            <option value="__other">Otra hora…</option>
          </Select>
        )}
      </Field>
      {other && <TextInput aria-label="Horario: otra hora" type="time" value={value} onChange={(e) => onChange(e.target.value)} />}
    </div>
  )
}

/**
 * Cupos libres del producto ese día (inventario único: web, asesores, proveedores y panel de disponibilidad). Solo informa: la base
 * rechaza al guardar una venta que no cabe (sold_out) o, si el producto tiene cupos por horario, una venta sin horario válido.
 */
function SeatsHint({ experience, date, time, pax }: { experience: string; date: string; time: string; pax: number }) {
  const board = useQuery<Board<AdminSlot>>('availability-board', { from: date, to: date, experience }, { refreshMs: 30_000 })
  const slots = Array.isArray(board.data?.slots) ? board.data!.slots.filter((x) => x.capacity !== null) : []
  if (!slots.length) return null
  const chosen = slots.length === 1 ? slots[0] : slots.find((x) => x.turn === time)
  const short = chosen?.available !== undefined && chosen.available !== null && pax > chosen.available
  return (
    <div className={cx('rounded-xl px-3 py-2 text-sm ring-1 ring-inset', short ? 'bg-rose-50 text-rose-800 ring-rose-200' : 'bg-sea-50 text-deep ring-sea/30')} role="status">
      <b>Cupos libres ese día:</b>{' '}
      {slots.map((x) => `${turnLabel(x.turn)} ${seatText(x.available, x.capacity).toLowerCase()}`).join(' · ')}
      {short && <span className="block font-bold">No alcanza para {pax} personas en ese horario: elige otro horario o fecha.</span>}
      {!chosen && slots.length > 1 && <span className="block text-xs">Elige uno de estos horarios: de esa salida se descuenta el cupo.</span>}
    </div>
  )
}

/** Lo que devuelve /api/admin/sale-duplicates de cada reserva que ya existe (sin nombre, correo ni dinero). */
interface SaleTwin { ref: string; channel: string; paid: boolean; pax: number; time: string | null }
const CHANNEL: Record<string, string> = { web: 'Web', whatsapp: 'WhatsApp', call: 'Llamada' }

/**
 * ¿Este celular ya tiene esta actividad ese día? (pagada en la web, venta manual o cotización; o pagando en la web ahora mismo). Evita
 * registrar dos veces la misma venta: el cliente pagó en la web y luego escribió por WhatsApp, o dos asesores lo atendieron. Solo avisa:
 * se puede guardar igual (puede ser otro grupo con el mismo celular).
 */
export function DuplicateHint({ phone, experience, date, product }: { phone: string; experience: string; date: string; product: string }) {
  const ready = phone.replace(/\D/g, '').length >= 10
  const q = useQuery<{ rows: SaleTwin[] }>(ready ? 'sale-duplicates' : null, { phone: phone.trim(), experience, date })
  const twins = ready && Array.isArray(q.data?.rows) ? q.data!.rows : []
  if (!twins.length) return null
  return (
    <div className="flex gap-2.5 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-900 ring-1 ring-inset ring-rose-200" role="status">
      <AlertTriangle className="mt-0.5 size-5 shrink-0 text-rose-600" aria-hidden />
      <div>
        <b>Este celular ya tiene {product} el {day(date, false)}:</b>
        <ul className="mt-0.5">
          {twins.map((t) => (
            <li key={t.ref}>
              {CHANNEL[t.channel] ?? t.channel} · {t.paid ? 'pagada' : 'pagando en la web ahora mismo'} · {t.pax === 1 ? '1 persona' : `${t.pax} personas`}
              {t.time ? ` · ${timeLabel(t.time)}` : ''} <span className="text-xs text-rose-700">(ref. {t.ref})</span>
            </li>
          ))}
        </ul>
        <span className="mt-1 block text-xs font-semibold">Revisa que no sea la misma venta. Si es otro grupo, guárdala igual.</span>
      </div>
    </div>
  )
}

interface Done {
  id: string; name: string; summary: string; total: number; deposit: number; verified: boolean
  /** Documento del cliente (si se escribió): va en el reporte para el grupo. */
  document?: string | null
  /** Venta hecha desde un potencial: si quedó enlazado (pasó a Vendidos). */
  prospect?: { name: string; linked: boolean }
  /** Venta con código de referido: si quedó registrada como del amigo referido (o por qué no). */
  referral?: { code: string; name: string; ok: boolean; error?: string }
  /** Venta con operador alternativo (por fuera de la capacidad habitual): quién la opera y el habitual al que no se le avisó. */
  alt?: { operator: string; regular: string | null; date: string }
}

/**
 * Nueva venta: dos caminos. «Registrar venta» (formulario corto: crea la reserva confirmada y su abono; el abono de un asesor queda
 * «por verificar» hasta que el administrador lo apruebe) o «Cotizar» (#/admin/nueva-venta/cotizar: propuesta con uno o varios productos,
 * con enlace y PDF para el cliente; al pagar se convierte en venta).
 */
export default function NewSale() {
  const { route, go } = useAdmin()
  const quoting = route.id === 'cotizar'
  // Centrada y con el título en el mismo ancho que el formulario: todo alineado, sin el título suelto a la izquierda.
  const top = (
    <>
      <PageTitle
        title={quoting ? 'Nueva cotización' : 'Nueva venta'}
        sub={quoting ? 'Propuesta con enlace y PDF. Al pagar, se vuelve venta.' : 'Venta cerrada por WhatsApp o llamada.'}
      />
      <div className="mb-4">
        <Segmented label="Qué vas a hacer" value={quoting ? 'quote' : 'sale'} onChange={(v) => go('nueva-venta', v === 'quote' ? 'cotizar' : undefined)}
          options={[{ v: 'sale', label: 'Registrar venta', icon: CheckCircle2 }, { v: 'quote', label: 'Cotizar', icon: FileText }]} />
      </div>
    </>
  )
  // Cotizar: en el computador, el formulario a la izquierda (con el título encima) y el resumen «Antes de enviar» fijo a la derecha.
  return (
    <PageLayout width="narrow" className={quoting ? 'lg:max-w-5xl' : undefined}>
      {quoting ? <QuoteBuilder header={<div>{top}</div>} onSaved={(id) => go('cotizaciones', id)} /> : <>{top}<SaleForm /></>}
    </PageLayout>
  )
}

/** «Parasail · 2 adultos · sáb, 21 nov 2026 · 5:30 a. m. · recogida en Hotel X»: lo mismo en «Revisa antes de guardar» y en «Venta registrada». */
function saleLine(plan: string, f: Pick<Form, 'adults' | 'children' | 'infants' | 'date' | 'time' | 'hotel'>): string {
  return `${plan} · ${peopleText(f.adults, f.children, f.infants)} · ${day(f.date)}${f.time ? ` · ${timeLabel(f.time)}` : ''}${f.hotel.trim() ? ` · recogida en ${f.hotel.trim()}` : ''}`
}

/** Registrar una venta ya cerrada (el formulario de siempre). */
function SaleForm() {
  const { me, go } = useAdmin()
  const isAdmin = me.role === 'admin'
  const [channel, setChannel] = useState<Channel>('whatsapp')
  // Desde un potencial (Reservas → Potenciales → Vender → Registrar venta): sus datos llenan el formulario y la venta queda enlazada a él.
  const [pre] = useState(takeSalePrefill)
  const [prospect, setProspect] = useState(pre?.prospect ?? null)
  const [f, setF] = useState<Form>(() => (pre ? { ...empty(), first: pre.first, last: pre.last, phone: pre.phone, productId: pre.productId, price: pre.price, time: pre.time, adults: pre.adults, hotel: pre.hotel ?? '', stayUntil: pre.stayUntil ?? '' } : empty()))
  // Un cliente del directorio (buscador o «este celular ya es de…»): sus datos llenan el formulario; el hotel solo si no hay uno escrito.
  const fillFromCustomer = (c: CustomerRow) => {
    const x = customerFill(c)
    setF((prev) => ({ ...prev, first: x.first, last: x.last, phone: x.phone, hotel: prev.hotel.trim() ? prev.hotel : x.hotel, stayUntil: prev.stayUntil || x.stayUntil }))
  }
  const [done, setDone] = useState<Done | null>(null)
  const [priceTouched, setPriceTouched] = useState(false)
  // Referidos: el código que trae el cliente (ya revisado por la base) y su descuento, que se pone en «Descuento» (editable).
  const [ref, setRef] = useState<ReferralInfo | null>(null)
  // ¿Quién opera? Capacidad habitual (lo de siempre) u operador alternativo (p. ej. el dueño sin cupos: otro barco).
  const [alt, setAlt] = useState(false)
  const [altF, setAltF] = useState<AltForm>(emptyAlt)
  const fopts = useFulfillmentOptions()
  const sugg = useSuggestions()
  const products = useQuery<Page<Product>>('sale-products', { size: 100 })
  const list = products.data?.rows ?? []
  const product = list.find((p) => p.id === f.productId)
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  /** Cambia producto o personas y, si el valor no se ha tocado a mano, lo recalcula con la tarifa por persona del producto. */
  const update = (patch: Partial<Form>) => {
    const next = { ...f, ...patch }
    const prod = list.find((p) => p.id === next.productId)
    if (patch.productId !== undefined) next.time = prod?.times.length === 1 ? prod.times[0]! : ''
    setF(!priceTouched && prod ? { ...next, price: String(prod.price_cop) } : next)
  }
  // Precio por persona (editable: la base lo propone con el del producto) × personas (adultos + niños) = valor bruto; el descuento lo baja.
  // Los infantes (0-4 años) van gratis y no ocupan cupo: no suman al valor ni a las personas.
  const pax = f.adults + f.children
  const doc = normalizeDocument(f.document)
  const gross = digits(f.price) * pax
  const discount = digits(f.discount)
  const total = Math.max(gross - discount, 0)
  const deposit = digits(f.deposit)
  const balance = Math.max(total - deposit, 0)
  const tooMuch = deposit > total && total > 0
  const badDiscount = discount > 0 && discount >= gross
  // ¿Quién recibió el abono? En el parasail son tres: Parasail Cartagena · Marine Parasail · el dueño (el dueño). Si se cambia a otro producto, el dueño no aplica.
  // Con operador alternativo, el dueño no opera la reserva: no puede haber recibido el abono.
  // «El proveedor» es a quien se le paga en esta venta: con operador alternativo, ese operador (o quien intermedia), no Marine Parasail.
  const altPayee = !alt ? null : altF.operator === '__new' ? altF.newName.trim() : fopts.data?.providers.find((p) => p.id === (altF.payTo || altF.operator))?.name ?? null
  const receivers = receiverOptions(product?.experience_id, altPayee || (alt ? 'El operador alterno' : null)).filter(([v]) => !(alt && v === 'owner'))
  const receivedBy: Receiver = receivers.some(([v]) => v === f.receivedBy) ? f.receivedBy : 'us'
  // Lo que se vende, para el resumen de abajo: el producto de la lista o el que se escribió en «Otro producto o plan…».
  const reviewPlan = product?.name ?? (f.productId === '__other' ? f.plan.trim() : '')

  const regular = regularName(fopts.data, product?.experience_id)
  const act = useAction(async () => {
    const sale = {
      p_channel: channel,
      p_first_name: f.first.trim(),
      p_last_name: f.last.trim(),
      p_phone: f.phone.trim(),
      p_product: product?.id ?? null,
      p_plan: product ? null : f.plan.trim() || null,
      p_date: f.date,
      p_start_time: f.time || null,
      p_sale_date: f.saleDate || null,
      p_hotel: f.hotel.trim() || null,
      p_pax: pax,
      p_adults: f.adults,
      p_children: f.children,
      // Solo viajan si se escribieron: sin documento ni infantes la llamada es idéntica a la de siempre.
      ...(doc.value ? { p_document: doc.value } : {}),
      ...(f.infants > 0 ? { p_infants: f.infants } : {}),
      p_total: gross,
      p_discount: discount,
      p_deposit: deposit,
      p_method: deposit > 0 ? f.method : null,
      p_received_by: receivedBy,
      p_notes: f.notes.trim() || null,
    }
    // Con operador alternativo la venta nace así (no choca con el cupo agotado del habitual ni le avisa a su contacto).
    const r = alt
      ? await api.rpc<string>('create_alternative_sale', { p_sale: sale, p_data: altPayload(altF) })
      : await api.rpc<string>('create_manual_sale', sale)
    const altOperator = altF.operator === '__new' ? altF.newName.trim() : fopts.data?.providers.find((p) => p.id === altF.operator)?.name ?? ''
    const planName = product?.name ?? f.plan.trim()
    // El código de referido va sobre la venta ya guardada: si no se puede aplicar, se avisa (la venta no se repite).
    const referral = ref
      ? await api.rpc('apply_booking_referral', { p_booking: r.result, p_code: ref.code }).then(
          () => ({ code: ref.code, name: ref.name, ok: true }),
          (e: unknown) => ({ code: ref.code, name: ref.name, ok: false, error: e instanceof Error ? e.message : undefined }),
        )
      : null
    // La venta ya está guardada: si el enlace con el potencial falla, se avisa (no se repite la venta).
    const linked = prospect ? await api.rpc('link_prospect', { p_id: prospect.id, p_booking: r.result }).then(() => true, () => false) : null
    // «Se va de Cartagena»: a la ficha del cliente (después de la venta: así la llegada ya es el día de esta actividad).
    await saveStayUntil(f.phone, f.stayUntil)
    setDone({
      ...(prospect && linked !== null ? { prospect: { name: prospect.name, linked } } : {}),
      ...(referral ? { referral } : {}),
      id: r.result,
      document: doc.value,
      name: `${f.first.trim()} ${f.last.trim()}`,
      summary: saleLine(planName, f),
      total,
      deposit,
      verified: isAdmin,
      ...(alt ? { alt: { operator: altOperator, regular, date: f.date } } : {}),
    })
    // Se conserva lo que se repite entre ventas seguidas (tipo, canal, medio); lo demás se limpia (también el potencial: la próxima venta es otra).
    setF({ ...empty(), method: f.method })
    setProspect(null)
    setRef(null)
    setAlt(false)
    setAltF(emptyAlt())
    // Si se creó un operador nuevo, que aparezca en la lista la próxima vez.
    fopts.reload()
    setPriceTouched(false)
    sugg.reload()
  })

  if (done) {
    return (
      <>
        <Card>
          <div className="space-y-4">
            <h2 className="font-brand text-2xl text-navy">Venta registrada</h2>
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 size-7 shrink-0 text-emerald-600" aria-hidden />
              <div>
                <p className="text-lg font-bold text-ink">{done.name}</p>
                <p className="text-sm font-medium text-slate-700">{done.summary}</p>
              </div>
            </div>
            <dl className="grid grid-cols-3 gap-2 text-center">
              {[['Valor', money(done.total)], ['Abonó', money(done.deposit)], ['Por cobrar', money(done.total - done.deposit)]].map(([k, v]) => (
                <div key={k} className="rounded-2xl bg-sky-50 p-3"><dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{k}</dt><dd className="mt-1 text-base font-bold tabular-nums text-ink">{v}</dd></div>
              ))}
            </dl>
            {/* El sistema no le escribe a grupos de WhatsApp: el reporte se copia (sin mostrarlo) y se pega en el grupo del equipo. */}
            <CopyReportButton ids={[done.id]} document={done.document} variant="whatsapp" label="Copiar reporte para el grupo" />
            {done.alt && <AltDoneNotice operator={done.alt.operator} regular={done.alt.regular} date={done.alt.date} />}
            {done.deposit > 0 && !done.verified && <Notice tone="warning">El abono quedó <b>por verificar</b>: cuenta como recaudado cuando el administrador lo apruebe.</Notice>}
            {done.prospect && (done.prospect.linked
              ? <Notice tone="success">El potencial <b>{done.prospect.name}</b> pasó a <b>Vendidos</b> con esta venta.</Notice>
              : <Notice tone="warning">La venta quedó guardada, pero el potencial <b>{done.prospect.name}</b> no se pudo pasar a Vendidos. Márcalo desde su tarjeta en Potenciales.</Notice>)}
            {done.referral && (done.referral.ok
              ? <Notice tone="success">Venta referida por <b>{done.referral.name || done.referral.code}</b> (código {done.referral.code}): su premio se gana cuando el cliente viaje.</Notice>
              : <Notice tone="warning">La venta quedó guardada, pero el código de referido <b>{done.referral.code}</b> no se aplicó{done.referral.error ? `: ${done.referral.error}` : '.'}</Notice>)}
            <div className="grid gap-2 sm:grid-cols-2">
              {done.prospect
                ? <Button variant="primary" className="min-h-12 text-base" onClick={() => go('potenciales')}>Volver a Potenciales</Button>
                : <Button variant="primary" className="min-h-12 text-base" onClick={() => setDone(null)}>Registrar otra venta</Button>}
              <Button className="min-h-12 text-base" onClick={() => go(isAdmin ? 'reservas' : 'consulta', done.id)}>Ver la reserva</Button>
            </div>
          </div>
        </Card>
      </>
    )
  }

  return (
    <>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void act.run()
        }}
      >
        {prospect && <ProspectBanner prospect={prospect} kind="sale" />}
        <Card>
          <div className="space-y-4">
            <Segmented label="Canal de la venta" value={channel} onChange={setChannel} options={[{ v: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }, { v: 'call', label: 'Llamada', icon: Phone }]} />
            <Field label="Fecha de la venta" hint="Hoy por defecto. Cámbiala si se cerró otro día.">{(id) => <><DateField id={id} value={f.saleDate} max={todayIso()} onChange={(v) => set('saleDate')({ target: { value: v } })} required placeholder="Elige la fecha" /><DateInWords iso={f.saleDate} /></>}</Field>
          </div>
        </Card>

        <Card title="Cliente">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2"><CustomerSearch onPick={fillFromCustomer} /></div>
            <Field label="Nombre">{(id) => <TextInput id={id} value={f.first} onChange={set('first')} required maxLength={60} autoComplete="off" autoCapitalize="words" />}</Field>
            <Field label="Apellido">{(id) => <TextInput id={id} value={f.last} onChange={set('last')} required maxLength={60} autoComplete="off" autoCapitalize="words" />}</Field>
            <div className="sm:col-span-2">
              <Field label="Número de celular" hint="Con indicativo si no es de Colombia. Ej. 3001234567.">{(id) => <TextInput id={id} type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} required maxLength={20} autoComplete="off" />}</Field>
              <PhoneMatch phone={f.phone} name={`${f.first} ${f.last}`} onPick={fillFromCustomer} />
            </div>
            <div className="sm:col-span-2">
              <Field label="Número de documento (opcional)" hint="Cédula, pasaporte o NIT.">{(id) => <TextInput id={id} value={f.document} onChange={set('document')} maxLength={30} autoComplete="off" autoCapitalize="characters" aria-invalid={!doc.valid} aria-describedby={doc.valid ? undefined : 'documento-error'} />}</Field>
              {!doc.valid && <p id="documento-error" role="alert" className="mt-1 text-xs font-semibold text-red-700">{ERRORS.invalid_document}</p>}
            </div>
          </div>
        </Card>

        <Card title="Producto">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2 space-y-2">
              <Field label="Producto" hint={product ? `${money(product.price_cop)} por persona${product.duration_min ? ` · ${product.duration_min % 60 === 0 ? `${product.duration_min / 60} h` : `${product.duration_min} min`}` : ''}` : undefined}>
                {(id) => (
                  <Select id={id} required value={f.productId} onChange={(e) => update({ productId: e.target.value, plan: '' })}>
                    <option value="">Elige el producto</option>
                    {list.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price_cop)}</option>)}
                    <option value="__other">Otro producto o plan…</option>
                  </Select>
                )}
              </Field>
              {f.productId === '__other' && <TextInput aria-label="Producto: escribe el nombre" value={f.plan} onChange={set('plan')} required minLength={2} maxLength={120} autoComplete="off" autoFocus placeholder="Escribe el nombre del producto" />}
            </div>
            <div>
              <Field label="Fecha de la actividad">{(id) => <><DateField id={id} value={f.date} onChange={(v) => set('date')({ target: { value: v } })} required placeholder="Elige la fecha" /><DateInWords iso={f.date} /></>}</Field>
              {/* El potencial dijo cuándo LLEGA a Cartagena: no siempre es el día de la actividad, por eso solo se sugiere. */}
              {prospect?.planDate && prospect.planDate >= todayIso() && f.date !== prospect.planDate && (
                <button type="button" onClick={() => setF({ ...f, date: prospect.planDate! })} className="mt-1.5 rounded-full bg-sun/30 px-3 py-1 text-xs font-bold text-navy ring-1 ring-inset ring-sun/60 hover:bg-sun/50">
                  Llega el {day(prospect.planDate, false)} · usar ese día
                </button>
              )}
            </div>
            <TimeField times={product?.times ?? []} value={f.time} onChange={(v) => setF({ ...f, time: v })} />
            {product?.experience_id && f.date && (
              <div className="space-y-2 sm:col-span-2">
                <DuplicateHint phone={f.phone} experience={product.experience_id} date={f.date} product={product.name} />
                {/* Con operador alternativo no se usan los cupos del habitual: no aplica el aviso de cupos. */}
                {!alt && <SeatsHint experience={product.experience_id} date={f.date} time={f.time} pax={f.adults + f.children} />}
              </div>
            )}
            <div className="sm:col-span-2">
              <PeopleFields adults={f.adults} children={f.children} infants={f.infants} onChange={(next) => update(next)} />
            </div>
            <div className="sm:col-span-2">
              <LodgingPicker label="Hotel o alojamiento del cliente" hint="Lugar de recogida (opcional). Si no está en la lista, agrégalo." value={f.hotel} onChange={(v) => update({ hotel: v })} />
            </div>
            <div className="sm:col-span-2">
              <StayUntilField value={f.stayUntil} min={f.date || todayIso()} onChange={(v) => setF({ ...f, stayUntil: v })} />
            </div>
          </div>
        </Card>

        {f.productId && (
          <Card title="¿Quién opera?">
            <div className="space-y-3">
              <div role="radiogroup" aria-label="Quién opera la actividad" className="grid grid-cols-2 gap-2">
                {([[false, regular ? `Capacidad habitual (${regular})` : 'Capacidad habitual'], [true, 'Operador alternativo']] as const).map(([v, l]) => (
                  <button key={l} type="button" role="radio" aria-checked={alt === v} onClick={() => setAlt(v)}
                    className={cx('min-h-12 rounded-2xl border-2 px-3 text-sm font-bold transition', alt === v ? 'border-deep bg-deep text-white shadow' : 'border-sea/40 bg-white text-ink hover:border-deep')}>{l}</button>
                ))}
              </div>
              {!alt && <p className="text-xs font-medium text-slate-600">Lo de siempre. Si el habitual no tiene cupos y consigues otro operador, elige «Operador alternativo».</p>}
              {alt && fopts.error && <Notice tone="danger">{fopts.error}</Notice>}
              {alt && <AltOperatorFields f={altF} onChange={setAltF} opts={fopts.data} experience={product?.experience_id} saleValue={total} />}
            </div>
          </Card>
        )}

        <Card title="Dinero">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Precio por persona (COP)" hint={product ? `Del producto: ${money(product.price_cop)}. Puedes cambiarlo.` : undefined}>{(id) => <TextInput id={id} inputMode="numeric" value={fmt(f.price)} onChange={(e) => { setPriceTouched(true); setF({ ...f, price: e.target.value }) }} required placeholder="0" />}</Field>
            <Field label="Descuento (COP, opcional)" hint="Se resta del valor.">{(id) => <TextInput id={id} inputMode="numeric" value={fmt(f.discount)} onChange={(e) => setF({ ...f, discount: e.target.value })} placeholder="0" />}</Field>
            <div className="sm:col-span-2">
              <ReferralField code={ref?.code ?? ''} info={ref} phone={f.phone}
                onApply={(r) => { setRef(r); const dc = referralDiscount(gross, r.percent); if (dc > 0) setF({ ...f, discount: String(dc) }) }}
                onRemove={() => { if (ref && digits(f.discount) === referralDiscount(gross, ref.percent)) setF({ ...f, discount: '' }); setRef(null) }} />
            </div>
            <div className="sm:col-span-2 rounded-2xl bg-sky-50 px-4 py-3 text-sm">
              <div className="flex items-center justify-between text-slate-600"><span>{pax} persona{pax === 1 ? '' : 's'}{f.children > 0 ? ` (${peopleText(f.adults, f.children)})` : ''} × {money(digits(f.price))}</span><span className="tabular-nums">{money(gross)}</span></div>
              {f.infants > 0 && <div className="mt-1 flex items-center justify-between text-slate-600"><span>{f.infants} infante{f.infants === 1 ? '' : 's'} (0-4 años)</span><span>gratis</span></div>}
              {discount > 0 && <div className="mt-1 flex items-center justify-between text-slate-600"><span>Descuento</span><span className="tabular-nums">− {money(discount)}</span></div>}
              <div className="mt-1.5 flex items-center justify-between border-t border-sea/30 pt-1.5 font-bold text-ink"><span>Valor de la venta</span><b className="text-lg tabular-nums">{money(total)}</b></div>
            </div>
            <Field label="Abonó (COP)">{(id) => <TextInput id={id} inputMode="numeric" value={fmt(f.deposit)} onChange={(e) => setF({ ...f, deposit: e.target.value })} placeholder="0" />}</Field>
            {/* Lo que falta, al lado del abono: se leen juntos y la fila no queda a medias. */}
            <div className={cx('flex min-h-11 items-center justify-between gap-2 self-end rounded-2xl px-4 py-2.5 text-sm', tooMuch ? 'bg-red-50 text-red-800' : 'bg-sky-50 text-ink')}>
              <span className="font-semibold">{tooMuch ? 'El abono supera el valor' : badDiscount ? 'El descuento supera el valor' : 'Por cobrar'}</span>
              <b className="text-lg tabular-nums">{money(balance)}</b>
            </div>
            {deposit > 0 && (
              <div className="sm:col-span-2 space-y-3">
                <fieldset>
                  <legend className="mb-1 text-xs font-bold text-ink">¿Quién recibió el abono?</legend>
                  <div className={cx('grid gap-2', receiverLayout(receivers.length).grid)}>
                    {receivers.map(([v, l]) => (
                      <label key={v} className={cx('flex min-h-11 cursor-pointer rounded-xl border-2 text-sm font-semibold', receiverLayout(receivers.length).label, receivedBy === v ? 'border-deep bg-sea-50 text-deep' : 'border-slate-200 text-slate-700')}>
                        <input type="radio" name="received_by" className="size-4 shrink-0" checked={receivedBy === v} onChange={() => setF({ ...f, receivedBy: v })} /> <span className="min-w-0 break-words">{l}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <Field label="Medio del abono">
                  {(id) => <Select id={id} value={f.method} onChange={set('method')}>{['transferencia', 'nequi', 'efectivo', 'datafono', 'otro'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>}
                </Field>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <Field label="Notas (opcional)">{(id) => <TextArea id={id} value={f.notes} onChange={set('notes')} maxLength={500} placeholder="Ej. llegan en el vuelo de las 3 p. m." />}</Field>
        </Card>

        {/* Revisa antes de guardar: quién, qué, cuándo y la plata, juntos y justo encima del botón (en el celular, lo de arriba ya no se ve). */}
        {reviewPlan && f.date && total > 0 && (
          <section aria-label="Revisa antes de guardar" className="rounded-3xl bg-cream p-4 shadow-md ring-2 ring-navy/10">
            <p className="text-xs font-extrabold uppercase tracking-wide text-navy/70">Revisa antes de guardar</p>
            <p className="mt-1 font-brand text-xl leading-tight text-navy">{`${f.first.trim()} ${f.last.trim()}`.trim() || 'Falta el nombre del cliente'}</p>
            <p className="mt-0.5 text-sm font-bold text-deep">{saleLine(reviewPlan, f)}</p>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              {([['Valor', total], ['Abonó', deposit], ['Por cobrar', balance]] as const).map(([k, v]) => (
                <div key={k} className="rounded-2xl bg-white px-1.5 py-2.5 ring-2 ring-navy/10">
                  <dt className="text-[11px] font-extrabold uppercase tracking-wide text-navy/65">{k}</dt>
                  <dd className={cx('mt-0.5 font-brand text-base leading-tight tabular-nums sm:text-lg', k === 'Por cobrar' && v > 0 ? 'text-amber-800' : 'text-navy')}>{money(v)}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        {!isAdmin && deposit > 0 && <Notice>Tu abono quedará «por verificar» hasta que el administrador lo apruebe.</Notice>}
        {/* El botón dice el valor: la última revisión antes de guardar, sin otra pantalla. */}
        <Button type="submit" variant="primary" busy={act.busy} disabled={(alt && !altReady(altF)) || tooMuch || badDiscount || !doc.valid || total <= 0 || !f.date || !f.productId || (!!f.stayUntil && f.stayUntil < f.date) || (f.productId === '__other' && f.plan.trim().length < 2)} className="min-h-14 w-full text-base">{total > 0 ? `Guardar venta · ${money(total)}` : 'Guardar venta'}</Button>
        <p className="pb-2 text-center text-xs font-semibold text-slate-600">Hoy es {day(todayIso())}.</p>
      </form>
    </>
  )
}

/** Planes y hoteles usados antes (de las ventas manuales), para sugerirlos al escribir. Si falla, el formulario sigue funcionando sin sugerencias. */
function useSuggestions() {
  const [data, setData] = useState<{ plans: string[]; hotels: string[] }>({ plans: [], hotels: [] })
  const [n, setN] = useState(0)
  useEffect(() => {
    let off = false
    api.rpc<{ plans: string[]; hotels: string[] }>('sale_plan_names', {}).then((r) => { if (!off) setData({ plans: r.result?.plans ?? [], hotels: r.result?.hotels ?? [] }) }).catch(() => undefined)
    return () => { off = true }
  }, [n])
  return { ...data, reload: () => setN((x) => x + 1) }
}
