import { useEffect, useState } from 'react'
import { MessageCircle, Repeat, Undo2 } from 'lucide-react'
import { api } from './api'
import { useAction } from './hooks'
import { day, money, stamp, timeLabel } from './format'
import { Badge, Button, Field, Modal, Notice, Select, TextInput, cx } from './ui'

/**
 * OPERADOR ALTERNATIVO (venta por fuera de la capacidad habitual). Ejemplo: Marine Parasail (operador del parasail) no tiene cupos y el asesor
 * consigue otro barco. La reserva va con ese operador SIN cambiar el producto: no ocupa los cupos de Marine Parasail, ni Marine Parasail ni el contacto del proveedor (la
 * dueña del parasail, que sigue los avisos) reciben el aviso, y el valor que se le paga al operador queda fijo en la reserva. Lo usan Nueva venta (la venta nace alternativa) y la ficha de la reserva (cambiarla o
 * devolverla a la capacidad habitual). El asesor y el administrador pueden hacer todo; la base revisa que sea su venta.
 */

export interface ProviderOpt { id: string; name: string; contact_name: string | null; phone: string | null }
export interface RegularOpt { provider_id: string; provider_name: string; operator_id: string; operator_name: string }
export interface FulfillmentOptions {
  providers: ProviderOpt[]
  /** Por experiencia (parasail): proveedor y operador habituales. */
  regular: Record<string, RegularOpt>
  /** Solo para el administrador: a qué proveedor está ligado cada número de «Avisos WhatsApp» (con su nombre, aunque esté desactivado). */
  recipients: { id: string; provider_id: string | null; provider_name?: string | null }[]
}

/** Una fila del historial (booking_assignments). */
export interface Assignment {
  id: string; mode: 'regular' | 'alternative'; assigned_at: string; reason: string
  regular_provider_name: string | null; regular_operator_name: string | null
  provider_name: string | null; operator_name: string | null; contact_name: string | null; contact_phone: string | null
  sale_value_cop: number; cost_cop: number | null; margin_cop: number | null; advisor_name: string | null; assigned_by_name?: string | null
  /** Cuándo se le envió la confirmación al operador alternativo (botón «Confirmar al operador»). */
  operator_notified_at?: string | null
}

/** Lo que el servidor avisó al cambiar el operador (ver api/_lib/fulfillmentNotify.ts). */
export interface ChangeNotice { gained: number; lost: number; manual: { name: string; phone: string }[]; message: string | null }

/** Los datos de la actividad para el mensaje al operador. */
export interface Trip { holder: string; plan: string; date: string; time: string | null; people: string; lodging: string | null }

/** Enlace de WhatsApp con el mensaje escrito (sin número, WhatsApp deja elegir el contacto). */
export const waLink = (phone: string | null | undefined, text: string): string => {
  const digits = (phone ?? '').replace(/\D/g, '')
  const to = digits.length === 10 && digits.startsWith('3') ? `57${digits}` : digits
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`
}

/** La confirmación para el operador alternativo: quién, qué, cuándo, cuántos, dónde y el valor acordado. */
export function operatorMessage(a: Pick<Assignment, 'contact_name' | 'operator_name' | 'cost_cop'>, t: Trip): string {
  return [
    `Hola${a.contact_name ? ` ${a.contact_name}` : ''}, te confirmamos una reserva de Parasail Cartagena${a.operator_name ? ` con ${a.operator_name}` : ''}:`,
    `• Cliente: ${t.holder}`,
    `• Plan: ${t.plan}`,
    `• Fecha: ${day(t.date)}${t.time ? ` · ${timeLabel(t.time)}` : ''}`,
    `• Personas: ${t.people}`,
    ...(t.lodging ? [`• Recogida: ${t.lodging}`] : []),
    ...(a.cost_cop !== null ? [`• Valor acordado: ${money(a.cost_cop)}`] : []),
    '¿Nos confirmas, por favor? ¡Gracias!',
  ].join('\n')
}

export const REASONS = ['Operador habitual sin disponibilidad de cupos', 'El cliente pidió otro operador', 'Fecha u horario que el habitual no opera'] as const
const NEW = '__new'

/** Proveedores activos y operador habitual por experiencia. Si falla (p. ej. falta la migración), `null` con el error. */
export function useFulfillmentOptions(): { data: FulfillmentOptions | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<FulfillmentOptions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    let off = false
    api.rpc<FulfillmentOptions>('fulfillment_options', {}).then(
      (r) => { if (!off) { setData(r.result && Array.isArray(r.result.providers) ? r.result : null); setError(null) } },
      (e: unknown) => { if (!off) setError(e instanceof Error ? e.message : 'No se pudieron leer los operadores') },
    )
    return () => { off = true }
  }, [n])
  return { data, error, reload: () => setN((x) => x + 1) }
}

/** El nombre de quien opera por defecto una experiencia: el operador configurado o, si no hay, el proveedor (parasail → Marine Parasail). */
export const regularName = (opts: FulfillmentOptions | null, experience: string | null | undefined): string | null =>
  (experience && opts?.regular[experience]?.operator_name) || null

export interface AltForm {
  /** Id del operador que presta el servicio, o «__new» para crearlo aquí. */
  operator: string
  newName: string
  newContact: string
  newPhone: string
  /** A quién se le paga: '' = al mismo operador; o el id de otro proveedor (p. ej. Marine Parasail que intermedia). */
  payTo: string
  cost: string
  reason: string
}
export const emptyAlt = (): AltForm => ({ operator: '', newName: '', newContact: '', newPhone: '', payTo: '', cost: '', reason: REASONS[0] })

const digits = (s: string): number => Number(s.replace(/\D/g, '')) || 0
const fmt = (s: string): string => (s.replace(/\D/g, '') ? new Intl.NumberFormat('es-CO').format(digits(s)) : '')

/** ¿Está completo? Operador (o el nombre del nuevo), valor a pagar escrito (puede ser 0) y motivo. */
export const altReady = (f: AltForm): boolean =>
  (f.operator === NEW ? f.newName.trim().length >= 2 : !!f.operator) && f.cost.replace(/\D/g, '') !== '' && f.reason.trim().length >= 5

/** Lo que recibe la base (p_data de create_alternative_sale y set_booking_fulfillment). */
export function altPayload(f: AltForm): Record<string, unknown> {
  const base = { mode: 'alternative', cost_cop: digits(f.cost), reason: f.reason.trim() }
  if (f.operator === NEW) {
    return { ...base, new_provider: { name: f.newName.trim(), contact_name: f.newContact.trim() || null, phone: f.newPhone.trim() || null }, contact_name: f.newContact.trim() || null, contact_phone: f.newPhone.trim() || null }
  }
  return f.payTo && f.payTo !== f.operator ? { ...base, provider_id: f.payTo, operator_id: f.operator } : { ...base, provider_id: f.operator }
}

/** Los campos del operador alternativo (Nueva venta y la ventana de la ficha). `saleValue` = lo que paga el cliente, para mostrar la utilidad. */
export function AltOperatorFields({ f, onChange, opts, experience, saleValue }: { f: AltForm; onChange: (f: AltForm) => void; opts: FulfillmentOptions | null; experience: string | null | undefined; saleValue: number }) {
  const reg = experience ? opts?.regular[experience] : undefined
  // El habitual no se ofrece como operador alternativo (la base lo rechaza igual).
  const choices = (opts?.providers ?? []).filter((p) => p.id !== reg?.operator_id)
  const cost = digits(f.cost)
  const hasCost = f.cost.replace(/\D/g, '') !== ''
  const set = (patch: Partial<AltForm>) => onChange({ ...f, ...patch })
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Operador que presta el servicio">
          {(id) => (
            <Select id={id} value={f.operator} onChange={(e) => set({ operator: e.target.value, payTo: '' })} required>
              <option value="">Elige el operador</option>
              {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              <option value={NEW}>Otro operador nuevo…</option>
            </Select>
          )}
        </Field>
      </div>
      {f.operator === NEW && (
        <>
          <div className="sm:col-span-2"><Field label="Nombre del operador" hint="Queda guardado en Proveedores para la próxima vez.">{(id) => <TextInput id={id} value={f.newName} onChange={(e) => set({ newName: e.target.value })} required minLength={2} maxLength={80} autoComplete="off" />}</Field></div>
          <Field label="Contacto (opcional)">{(id) => <TextInput id={id} value={f.newContact} onChange={(e) => set({ newContact: e.target.value })} maxLength={80} autoComplete="off" placeholder="Ej. Pedro" />}</Field>
          <Field label="Celular del contacto (opcional)">{(id) => <TextInput id={id} type="tel" inputMode="tel" value={f.newPhone} onChange={(e) => set({ newPhone: e.target.value })} maxLength={20} autoComplete="off" />}</Field>
        </>
      )}
      {f.operator && f.operator !== NEW && (
        <div className="sm:col-span-2">
          <Field label="¿A quién se le paga?" hint="Normalmente al mismo operador. Si otro proveedor lo consiguió y cobra él, elígelo.">
            {(id) => (
              <Select id={id} value={f.payTo} onChange={(e) => set({ payTo: e.target.value })}>
                <option value="">Al mismo operador</option>
                {(opts?.providers ?? []).filter((p) => p.id !== f.operator).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            )}
          </Field>
        </div>
      )}
      <Field label="Valor a pagar al operador (COP)" hint="Lo que le pagamos por esta reserva. Queda fijo en la reserva.">
        {(id) => <TextInput id={id} inputMode="numeric" value={fmt(f.cost)} onChange={(e) => set({ cost: e.target.value })} required placeholder="0" />}
      </Field>
      <div className={cx('flex min-h-11 items-center justify-between gap-2 self-end rounded-2xl px-4 py-2.5 text-sm', hasCost && cost > saleValue ? 'bg-rose-50 text-rose-800' : 'bg-sky-50 text-ink')}>
        <span className="font-semibold">Utilidad Parasail Cartagena</span>
        <b className="text-lg tabular-nums">{hasCost ? money(saleValue - cost) : '—'}</b>
      </div>
      <div className="sm:col-span-2">
        <Field label="Motivo">{(id) => <TextInput id={id} value={f.reason} onChange={(e) => set({ reason: e.target.value })} required minLength={5} maxLength={200} />}</Field>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {REASONS.filter((r) => r !== f.reason).map((r) => (
            <button key={r} type="button" onClick={() => set({ reason: r })} className="rounded-full bg-white px-3 py-1 text-xs font-bold text-deep ring-1 ring-inset ring-deep/25 hover:bg-sea-50">{r}</button>
          ))}
        </div>
      </div>
      <p className="text-xs font-medium text-slate-600 sm:col-span-2">
        {reg ? <>No ocupa cupos de <b>{reg.operator_name}</b> y a su contacto no le llega el aviso de esta venta. </> : null}
        Al administrador y a finanzas sí les llega, marcada «Operador alterno».
      </p>
    </div>
  )
}

/** Ventana de la ficha: pasar la reserva a un operador alternativo (o cambiarlo) o devolverla a la capacidad habitual. */
function FulfillmentModal({ bookingId, mode, experience, saleValue, regular, onClose, onDone }: { bookingId: string; mode: 'regular' | 'alternative'; experience: string; saleValue: number; regular: string | null; onClose: () => void; onDone: (notice: ChangeNotice | null) => void }) {
  const opts = useFulfillmentOptions()
  const [to, setTo] = useState<'alternative' | 'regular'>('alternative')
  const [f, setF] = useState<AltForm>(emptyAlt)
  const [why, setWhy] = useState('')
  const act = useAction(async () => {
    const r = await api.rpc<{ notice?: ChangeNotice | null }>('set_booking_fulfillment', { p_booking: bookingId, p_data: to === 'alternative' ? altPayload(f) : { mode: 'regular', reason: why.trim() } })
    onDone(r.result?.notice ?? null)
    onClose()
  })
  const ready = to === 'alternative' ? altReady(f) : why.trim().length >= 5
  return (
    <Modal title={mode === 'alternative' ? 'Operador de la reserva' : 'Operador alternativo'} onClose={onClose} wide>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        {mode === 'alternative' && (
          <div role="radiogroup" aria-label="Qué quieres hacer" className="grid gap-2 sm:grid-cols-2">
            {([['alternative', 'Cambiar el operador alterno'], ['regular', `Volver a la capacidad habitual${regular ? ` (${regular})` : ''}`]] as const).map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={to === v} onClick={() => setTo(v)}
                className={cx('min-h-11 rounded-2xl border-2 px-3 text-sm font-bold', to === v ? 'border-deep bg-deep text-white' : 'border-sea/40 bg-white text-ink')}>{l}</button>
            ))}
          </div>
        )}
        {opts.error && <Notice tone="danger">{opts.error}</Notice>}
        {to === 'alternative'
          ? <AltOperatorFields f={f} onChange={setF} opts={opts.data} experience={experience} saleValue={saleValue} />
          : (
            <>
              <Notice>Vuelve a ocupar cupos{regular ? ` de ${regular}` : ''}: si ya no hay cupo, no se puede. El valor a pagar se recalcula con las reglas del proveedor habitual.</Notice>
              <Field label="Motivo">{(id) => <TextInput id={id} value={why} onChange={(e) => setWhy(e.target.value)} required minLength={5} maxLength={200} placeholder="Ej. Marine Parasail liberó cupo" />}</Field>
            </>
          )}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={act.busy} disabled={!ready}>Guardar</Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * La sección «Operador» de la ficha (administrador y asesor): con qué capacidad va la reserva, quién la opera, a quién se le paga, el valor
 * y la utilidad, el motivo y el historial. Con un botón para cambiarlo (si la reserva no está cancelada).
 */
export function FulfillmentSection({ bookingId, experience, saleValue, assignments, cancelled, onChanged, trip }: { bookingId: string; experience: string; saleValue: number; assignments: Assignment[]; cancelled: boolean; onChanged: () => void; trip?: Trip }) {
  const [open, setOpen] = useState(false)
  // Lo que pasó con los avisos del último cambio (a quién se le avisó solo y a quién hay que avisarle a mano).
  const [notice, setNotice] = useState<ChangeNotice | null>(null)
  const confirm = useAction(async () => {
    await api.rpc('mark_operator_notified', { p_booking: bookingId })
    onChanged()
  })
  const last = assignments[0]
  const mode = last?.mode ?? 'regular'
  const regular = last?.regular_operator_name ?? null
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-sea/30" aria-label="Operador">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-brand text-base leading-tight text-navy"><Repeat className="size-4 shrink-0 text-deep" aria-hidden /> Operador</h3>
        {mode === 'alternative' ? <Badge tone="warning">Operador alterno</Badge> : <Badge tone="success">Capacidad habitual</Badge>}
      </div>
      {mode === 'alternative' && last ? (
        <dl className="divide-y divide-slate-100 text-sm">
          {[
            ['Lo opera', last.operator_name ?? '—'],
            ['Se le paga a', last.provider_name ?? '—'],
            ...(last.contact_name || last.contact_phone ? [['Contacto', [last.contact_name, last.contact_phone].filter(Boolean).join(' · ')]] : []),
            ['Habitual', [last.regular_operator_name, last.regular_provider_name && last.regular_provider_name !== last.regular_operator_name ? `vía ${last.regular_provider_name}` : ''].filter(Boolean).join(' ') || '—'],
            ['Valor de la venta', money(last.sale_value_cop)],
            ['A pagar al operador', last.cost_cop === null ? '—' : money(last.cost_cop)],
            ['Utilidad Parasail Cartagena', last.margin_cop === null ? '—' : money(last.margin_cop)],
            ['Motivo', last.reason],
          ].map(([k, v]) => <div key={k} className="flex items-baseline justify-between gap-3 py-1.5"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium text-slate-900">{v}</dd></div>)}
        </dl>
      ) : (
        <p className="text-sm text-slate-700">Va con el operador habitual{regular ? ` (${regular})` : ''}: ocupa sus cupos y su contacto recibe los avisos.</p>
      )}
      {assignments.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-bold text-deep">Historial ({assignments.length})</summary>
          <ul className="mt-1.5 space-y-1.5">
            {assignments.map((a) => (
              <li key={a.id} className="rounded-xl bg-slate-50 px-3 py-2">
                <b>{a.mode === 'alternative' ? `Operador alterno: ${a.operator_name ?? '—'}` : `Capacidad habitual${a.regular_operator_name ? ` (${a.regular_operator_name})` : ''}`}</b>
                {a.mode === 'alternative' && a.cost_cop !== null ? ` · paga ${money(a.cost_cop)}` : ''}
                <span className="block text-xs text-slate-600">{stamp(a.assigned_at)}{a.assigned_by_name ? ` · ${a.assigned_by_name}` : ''} · «{a.reason}»</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {notice && <ChangeNoticeBox notice={notice} />}
      {mode === 'alternative' && last && trip && !cancelled && (
        <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
          {last.operator_notified_at
            ? <p>Confirmación enviada al operador el <b>{stamp(last.operator_notified_at)}</b>.</p>
            : <p><b>Falta confirmarle la reserva al operador.</b> Se abre WhatsApp con el mensaje listo{last.contact_phone ? '' : ' (elige el contacto)'}.</p>}
          <a href={waLink(last.contact_phone, operatorMessage(last, trip))} target="_blank" rel="noreferrer" onClick={() => void confirm.run()}
            className="mt-2 inline-flex min-h-10 items-center gap-1.5 rounded-full bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700">
            <MessageCircle className="size-4" aria-hidden /> {last.operator_notified_at ? 'Enviar otra vez' : 'Confirmar al operador'}
          </a>
          {confirm.error && <p role="alert" className="mt-1 text-xs font-bold text-rose-700">{confirm.error}</p>}
        </div>
      )}
      {!cancelled && (
        <div className="mt-3">
          <Button small onClick={() => setOpen(true)}>
            {mode === 'alternative' ? <><Undo2 className="size-4" aria-hidden /> Cambiar operador</> : <><Repeat className="size-4" aria-hidden /> Operador alternativo</>}
          </Button>
        </div>
      )}
      {open && <FulfillmentModal bookingId={bookingId} mode={mode} experience={experience} saleValue={saleValue} regular={regular} onClose={() => setOpen(false)} onDone={(n) => { setNotice(n); onChanged() }} />}
    </section>
  )
}

/** Tras cambiar el operador: a quién le llegó el aviso solo y a quién hay que avisarle a mano (sin la plantilla aprobada). */
function ChangeNoticeBox({ notice }: { notice: ChangeNotice }) {
  const sent = notice.gained + notice.lost - notice.manual.length
  if (!sent && !notice.manual.length) return null
  return (
    <div className="mt-3 space-y-2" role="status">
      {sent > 0 && <Notice tone="success">Se le avisó por WhatsApp a {sent === 1 ? '1 persona' : `${sent} personas`} del operador.</Notice>}
      {notice.manual.length > 0 && notice.message && (
        <Notice tone="warning">
          <b>Avísales que ya no la operan:</b> el aviso automático necesita la plantilla «aviso_cambio_operador» aprobada.
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            {notice.manual.map((m) => (
              <a key={m.phone} href={waLink(m.phone, notice.message!)} target="_blank" rel="noreferrer"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-white px-3 text-sm font-bold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50">
                <MessageCircle className="size-4" aria-hidden /> Avisarle a {m.name}
              </a>
            ))}
          </span>
        </Notice>
      )}
    </div>
  )
}

/** «Venta registrada» con operador alterno: qué pasó con los avisos y los cupos. */
export function AltDoneNotice({ operator, regular, date }: { operator: string; regular: string | null; date: string }) {
  return (
    <Notice tone="warning">
      Venta con <b>operador alterno: {operator}</b> para el {day(date, false)}.{regular ? <> No ocupó cupos de <b>{regular}</b> y a su contacto no le llegó el aviso.</> : null} Confírmale la reserva al operador.
    </Notice>
  )
}
