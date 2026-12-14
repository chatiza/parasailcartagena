import { useEffect, useState } from 'react'
import { ArrowRightLeft, CloudRain, Ban as BanIcon, Truck, UserX, Wrench, HelpCircle, type LucideIcon } from 'lucide-react'
import { api } from './api'
import { CancelWithNotice } from './CancelNotice'
import { useAction } from './hooks'
import { useProviders, ModalFooter } from './Actions'
import { CANCEL_CATEGORY, CANCEL_CATEGORY_SHORT, expLabel } from './labels'
import { day, money, stamp } from './format'
import { Button, Field, Loading, Modal, Notice, Select, TextArea, TextInput, cx } from './ui'

/**
 * Cancelaciones con motivo y traslados de saldo entre actividades (migración 20270220000000).
 *
 *  · Cada actividad que no se realiza queda registrada con su motivo (clima, operador, cliente, operativo/logístico u otro) y su operador.
 *    Nunca desaparece de los reportes: sale como «no realizada» por la fecha de la actividad y su venta original sigue contada.
 *  · Si el cliente usa ese dinero en otra actividad, se TRASLADA: no es un pago ni una venta nueva (el recaudo no cambia), pero el saldo
 *    de las dos reservas sí. Queda el historial (quién, cuándo, por qué) y se puede anular con motivo.
 */

export type CancelCategory = 'weather' | 'operator' | 'client' | 'logistics' | 'other'
const CATEGORIES: { id: CancelCategory; icon: LucideIcon }[] = [
  { id: 'weather', icon: CloudRain },
  { id: 'operator', icon: Truck },
  { id: 'client', icon: UserX },
  { id: 'logistics', icon: Wrench },
  { id: 'other', icon: HelpCircle },
]

/** El motivo elegido y el operador; `ready` = se puede enviar. El detalle es obligatorio solo en «Otro motivo». */
export function useCancelCategory(providerId: string | null, initial?: string | null) {
  const [category, setCategory] = useState<CancelCategory | ''>((initial as CancelCategory) || '')
  const [provider, setProvider] = useState(providerId ?? '')
  const ready = category !== '' && (category !== 'operator' || provider !== '')
  const minDetail = category === 'other' ? 5 : 0
  return { category, setCategory, provider, setProvider, ready, minDetail }
}

/** Botones de motivo + operador (el de la reserva por defecto). */
export function CancelCategoryFields({ state }: { state: ReturnType<typeof useCancelCategory> }) {
  const providers = useProviders()
  const options = (providers.data?.rows ?? []).filter((p) => p.active || p.id === state.provider)
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-1 block text-xs font-extrabold text-navy">¿Por qué no se realiza?</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {CATEGORIES.map(({ id, icon: Icon }) => (
            <label key={id} className={cx('flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl px-3 py-2 text-sm font-bold ring-2 transition',
              state.category === id ? 'bg-navy text-white ring-navy' : 'bg-white text-navy ring-navy/15 hover:ring-navy/40')}>
              <input type="radio" name="cancel-category" className="sr-only" value={id} checked={state.category === id} onChange={() => state.setCategory(id)} />
              <Icon className="size-4 shrink-0" aria-hidden /> {CANCEL_CATEGORY_SHORT[id]}
            </label>
          ))}
        </div>
        {state.category && <p className="mt-1 text-xs font-medium text-slate-600">Queda como «{CANCEL_CATEGORY[state.category]?.label}».</p>}
      </fieldset>
      <Field label={state.category === 'operator' ? 'Operador que canceló' : 'Operador de la actividad'} hint="Para saber qué operador o qué condición ocasionó la cancelación.">
        {(id) => (
          <Select id={id} value={state.provider} onChange={(e) => state.setProvider(e.target.value)} required={state.category === 'operator'}>
            <option value="">{state.category === 'operator' ? 'Elige…' : 'Sin operador'}</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        )}
      </Field>
    </div>
  )
}

/**
 * Cancelar una reserva activa (o registrarla como no realizada) con su motivo. Si el cliente no pagó nada, sigue ofreciendo el aviso de
 * WhatsApp «cancelada por falta de pago». Los pagos no se tocan: el dinero se traslada a otra actividad o se reembolsa aparte.
 */
export function CancelActivityModal({ bookingId, providerId, notify, onClose, onDone }: { bookingId: string; providerId: string | null; notify: { name: string; path: string } | null; onClose: () => void; onDone: () => void }) {
  const cat = useCancelCategory(providerId)
  return (
    <CancelWithNotice title="Cancelar / no realizada" confirm="Registrar" onClose={onClose} onDone={onDone} notify={notify}
      extra={<CancelCategoryFields state={cat} />} ready={cat.ready} minReason={cat.minDetail}
      reasonLabel={cat.category === 'other' ? 'Describe el motivo' : 'Detalle (opcional)'} hint="Ej. Mar de leva: Capitanía cerró el puerto."
      onCancel={(detail) => api.rpc('cancel_activity', { p_booking: bookingId, p_category: cat.category, p_provider: cat.provider || null, p_detail: detail })} />
  )
}

/** Registrar (o corregir) el motivo de una reserva que ya está cancelada. */
export function ClassifyCancelModal({ bookingId, name, providerId, current, onClose, onDone }: { bookingId: string; name: string; providerId: string | null; current: string | null; onClose: () => void; onDone: () => void }) {
  const state = useCancelCategory(providerId, current)
  const [detail, setDetail] = useState('')
  const save = useAction(async () => {
    await api.rpc('cancel_activity', { p_booking: bookingId, p_category: state.category, p_provider: state.provider || null, p_detail: detail.trim() })
    onDone()
    onClose()
  })
  const ok = state.ready && detail.trim().length >= state.minDetail
  return (
    <Modal title={`Motivo de la cancelación · ${name}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ok) void save.run() }}>
        <CancelCategoryFields state={state} />
        <Field label={state.category === 'other' ? 'Describe el motivo' : 'Detalle (opcional)'} hint="Ej. Mar de leva: Capitanía cerró el puerto.">
          {(id) => <TextArea id={id} rows={2} value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={300} />}
        </Field>
        <Notice>La reserva sigue cancelada. El motivo reemplaza al anterior y el cambio queda en el historial.</Notice>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <ModalFooter><Button onClick={onClose}>Volver</Button><Button type="submit" variant="primary" busy={save.busy} disabled={!ok}>Guardar motivo</Button></ModalFooter>
      </form>
    </Modal>
  )
}

interface Candidate { id: string; holder_name: string; experience_id: string; plan_name: string | null; date: string; pax: number; payable_cop: number; net_paid_cop: number; open_cop: number; commission_status: string; same_purchase: boolean; same_provider?: boolean }
interface Candidates {
  // available = lo que recibió Parasail Cartagena; provider_held = lo que cobró el proveedor (solo pasa a una actividad del mismo proveedor).
  origin: { id: string; status: string; category: string | null; value_cop: number; net_paid: number; available: number; provider_held?: number; provider_name?: string | null }
  candidates: Candidate[]
}
type Mode = 'add_value' | 'pay_balance'

/**
 * Trasladar el dinero de una actividad que no se realizó a otra actividad activa del mismo cliente. Dos formas:
 *  · «Sumar al valor»: el cliente usa el dinero en más servicio (Parasail $150.000 + $100.000 → $250.000).
 *  · «Abonar al saldo»: el valor de la otra actividad no cambia; el traslado paga parte de su saldo.
 * Lo que cobró el proveedor también se traslada si la otra actividad es del MISMO proveedor (migración 20270223000000): el dinero no
 * cambia de manos y se descuenta en su liquidación de la actividad que lo recibe.
 */
export function TransferBalanceModal({ bookingId, name, experience, onClose, onDone }: { bookingId: string; name: string; experience: string; onClose: () => void; onDone: () => void }) {
  const [data, setData] = useState<Candidates | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [to, setTo] = useState('')
  const [mode, setMode] = useState<Mode | ''>('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  useEffect(() => {
    let live = true
    api.rpc<Candidates>('transfer_candidates', { p_booking: bookingId })
      .then((r) => {
        if (!live) return
        setData(r.result)
        const only = r.result.candidates.length === 1 ? r.result.candidates[0]! : null
        setAmount(String(only ? movable(r.result, only) : r.result.origin.available))
        if (only && movable(r.result, only) > 0) setTo(only.id)
      })
      .catch((e: unknown) => { if (live) setLoadError(e instanceof Error ? e.message : 'No se pudo cargar.') })
    return () => { live = false }
  }, [bookingId])
  const dest = data?.candidates.find((c) => c.id === to)
  const n = Number(amount.replace(/\D/g, ''))
  const available = data && dest ? movable(data, dest) : (data?.origin.available ?? 0)
  const providerHeld = data?.origin.provider_held ?? 0
  const providerName = data?.origin.provider_name || 'el proveedor'
  const canProvider = !!data?.candidates.some((c) => c.same_provider)
  // Primero se usa lo que tiene el proveedor (igual que la base).
  const providerPart = dest?.same_provider ? Math.min(n || 0, providerHeld) : 0
  const pick = (c: Candidate) => { setTo(c.id); if (data) setAmount(String(movable(data, c))) }
  const max = mode === 'pay_balance' && dest ? Math.min(available, dest.open_cop) : available
  const valid = !!dest && mode !== '' && Number.isFinite(n) && n > 0 && n <= max && reason.trim().length >= 3
  const save = useAction(async () => {
    await api.rpc('transfer_booking_balance', { p_from: bookingId, p_to: to, p_amount: n, p_mode: mode, p_reason: reason.trim() })
    onDone()
    onClose()
  })
  const after = dest ? dest.payable_cop + (mode === 'add_value' ? n || 0 : 0) : 0
  const balanceAfter = dest ? Math.max(after - dest.net_paid_cop - (n || 0), 0) : 0
  return (
    <Modal title={`Trasladar saldo · ${name}`} onClose={onClose} wide>
      {!data && !loadError && <Loading rows={4} />}
      {loadError && <Notice tone="danger">{loadError}</Notice>}
      {data && (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) void save.run() }}>
          <div className="rounded-2xl bg-sky-50 p-3 text-sm ring-1 ring-sea/40">
            <p className="font-bold text-navy">{experience} · {CANCEL_CATEGORY[data.origin.category ?? 'uncategorized']?.label}</p>
            <p className="text-slate-700">Valor vendido {money(data.origin.value_cop)} · pagado sin usar <b>{money(data.origin.net_paid)}</b>
              {providerHeld > 0 ? <> · de eso lo tiene {providerName} <b>{money(providerHeld)}</b>{data.origin.available > 0 ? <> y Parasail Cartagena <b>{money(data.origin.available)}</b></> : null}</> : null}</p>
            {providerHeld > 0 && <p className="mt-1 text-xs text-slate-600">Lo que tiene {providerName} solo pasa a otra actividad de {providerName}: el dinero no cambia de manos y se descuenta en su liquidación.</p>}
          </div>
          {data.origin.available + providerHeld <= 0 ? (
            <Notice tone="warning">Esta actividad no tiene dinero pagado sin usar para trasladar.</Notice>
          ) : data.origin.available <= 0 && !canProvider && data.candidates.length > 0 ? (
            <Notice tone="warning">El dinero lo tiene {providerName} y el cliente no tiene otra actividad activa de {providerName}. Registra primero la nueva venta con {providerName} y vuelve aquí.</Notice>
          ) : data.candidates.length === 0 ? (
            <Notice tone="warning">El cliente no tiene otra actividad activa (mismo celular o misma compra). Registra primero la nueva venta y vuelve aquí para trasladar el saldo.</Notice>
          ) : (
            <>
              <fieldset>
                <legend className="mb-1 block text-xs font-extrabold text-navy">Actividad que recibe el saldo</legend>
                <div className="space-y-2">
                  {data.candidates.map((c) => {
                    const can = movable(data, c)
                    return (
                      <label key={c.id} className={cx('flex items-start gap-3 rounded-2xl p-3 text-sm ring-2 transition', can <= 0 ? 'cursor-not-allowed bg-slate-50 opacity-60 ring-navy/10' : to === c.id ? 'cursor-pointer bg-sea-50 ring-deep' : 'cursor-pointer bg-white ring-navy/10 hover:ring-navy/30')}>
                        <input type="radio" name="transfer-to" className="mt-1 size-4 shrink-0" checked={to === c.id} disabled={can <= 0} onChange={() => pick(c)} />
                        <span className="min-w-0 flex-1">
                          <span className="block font-bold text-navy">{expLabel(c.experience_id, c.plan_name)} · {day(c.date)}</span>
                          <span className="block text-xs text-slate-600">{c.holder_name} · {c.pax} pers. · valor {money(c.payable_cop)} · pagado {money(c.net_paid_cop)} · saldo {money(c.open_cop)}{c.same_purchase ? ' · misma compra' : ''}{providerHeld > 0 && c.same_provider ? ` · también de ${providerName}` : ''}</span>
                          {providerHeld > 0 && !c.same_provider && <span className="block text-xs font-semibold text-amber-700">{can > 0 ? `Otro proveedor: solo recibe lo de Parasail Cartagena (${money(can)})` : `Otro proveedor: no puede recibir lo que tiene ${providerName}`}</span>}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-1 block text-xs font-extrabold text-navy">¿Cómo se usa el dinero?</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([
                    ['add_value', 'Sumar al valor', 'El cliente usa el dinero en más servicio (más personas, una mejora). El valor de la actividad sube.'],
                    ['pay_balance', 'Abonar al saldo', 'El valor de la actividad no cambia: el traslado paga parte de lo que el cliente debe.'],
                  ] as [Mode, string, string][]).map(([id, label, hint]) => (
                    <label key={id} className={cx('flex cursor-pointer items-start gap-2 rounded-2xl p-3 text-sm ring-2 transition', mode === id ? 'bg-sea-50 ring-deep' : 'bg-white ring-navy/10 hover:ring-navy/30')}>
                      <input type="radio" name="transfer-mode" className="mt-1 size-4 shrink-0" checked={mode === id} onChange={() => setMode(id)} />
                      <span><span className="block font-bold text-navy">{label}</span><span className="block text-xs text-slate-600">{hint}</span></span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Valor a trasladar (COP)" hint={`Máximo ${money(max)}`}>
                  {(id) => <TextInput id={id} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />}
                </Field>
                <Field label="Motivo" hint="Queda en el historial de las dos reservas.">
                  {(id) => <TextInput id={id} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Ej. no se pudo por clima y el cliente sale mañana" />}
                </Field>
              </div>
              {dest && mode && n > 0 && (
                <div className="rounded-2xl bg-white p-3 text-sm ring-1 ring-sea/40">
                  <p className="font-bold text-navy">Así queda</p>
                  <ul className="mt-1 space-y-0.5 text-slate-700">
                    <li>{experience}: venta original {money(data.origin.value_cop)} · {CANCEL_CATEGORY[data.origin.category ?? 'uncategorized']?.label} · trasladado {money(n)}</li>
                    <li>{expLabel(dest.experience_id, dest.plan_name)}: valor original {money(dest.payable_cop)} · valor final {money(after)} · pagado {money(dest.net_paid_cop + n)} · saldo {money(balanceAfter)}</li>
                  </ul>
                  {providerPart > 0 && <p className="mt-1 text-xs font-semibold text-navy">{providerName} ya tiene {money(providerPart)} de este cliente: se descuenta en su liquidación de {expLabel(dest.experience_id, dest.plan_name)}.</p>}
                  <p className="mt-1 text-xs text-slate-500">No es un pago ni una venta nueva: el recaudo del día no cambia y el valor vendido no se cuenta dos veces.</p>
                </div>
              )}
              {n > max && <Notice tone="warning">El máximo es {money(max)}{mode === 'pay_balance' ? ' (el saldo pendiente de la actividad que lo recibe)' : ''}.</Notice>}
            </>
          )}
          {save.error && <Notice tone="danger">{save.error}</Notice>}
          <ModalFooter><Button onClick={onClose}>Volver</Button><Button type="submit" variant="primary" busy={save.busy} disabled={!valid}><ArrowRightLeft className="size-4" aria-hidden /> Trasladar</Button></ModalFooter>
        </form>
      )}
    </Modal>
  )
}

/** Cuánto puede recibir esa actividad: lo de Parasail Cartagena y, si es del mismo proveedor, también lo que él cobró. */
function movable(data: Candidates, c: Candidate) {
  return data.origin.available + (c.same_provider ? data.origin.provider_held ?? 0 : 0)
}

export interface Transfer {
  id: string; direction: 'in' | 'out'; other_id: string; other_holder: string; other_experience: string; other_plan: string | null; other_date: string; other_status: string
  amount_cop: number; mode: Mode; from_value_cop: number; from_category: string | null; to_value_before_cop: number; to_value_after_cop: number
  reason: string; created_at: string; created_by_name: string | null; voided_at: string | null; void_reason: string | null; voided_by_name: string | null
}

/** Los traslados de una reserva en su ficha (también los anulados: nada se borra). */
export function TransfersList({ transfers, onVoid }: { transfers: Transfer[]; onVoid: (t: Transfer) => void }) {
  return (
    <ul className="space-y-2">
      {transfers.map((t) => {
        const other = `${expLabel(t.other_experience, t.other_plan)} · ${day(t.other_date)}`
        return (
          <li key={t.id} className={cx('rounded-xl p-3 text-sm ring-1', t.voided_at ? 'bg-slate-50 text-slate-500 ring-slate-200' : 'bg-sky-50 ring-sea/40')}>
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <b className={t.voided_at ? 'line-through' : 'text-navy'}>{t.direction === 'out' ? `Trasladado a ${other}` : `Recibido de ${other}`}</b>
              <span className="font-bold tabular-nums">{t.direction === 'out' ? '−' : '+'}{money(t.amount_cop)}</span>
            </p>
            <p className="mt-0.5 text-xs">
              {t.direction === 'in'
                ? <>Origen: venta original {money(t.from_value_cop)} · {CANCEL_CATEGORY[t.from_category ?? 'uncategorized']?.label}. </>
                : null}
              Receptora: valor original {money(t.to_value_before_cop)} → {t.mode === 'add_value' ? <>valor final {money(t.to_value_after_cop)} (sumó al valor)</> : <>sin cambio (abonó al saldo)</>} · total aplicado {money(t.to_value_before_cop + t.amount_cop)}
            </p>
            <p className="mt-0.5 text-xs">{stamp(t.created_at)}{t.created_by_name ? ` · ${t.created_by_name}` : ''} · «{t.reason}»</p>
            {t.voided_at
              ? <p className="mt-0.5 text-xs font-bold">Anulado el {stamp(t.voided_at)}{t.voided_by_name ? ` por ${t.voided_by_name}` : ''}: {t.void_reason}</p>
              : <Button small className="mt-2" onClick={() => onVoid(t)}><BanIcon className="size-4" aria-hidden /> Anular traslado</Button>}
          </li>
        )
      })}
    </ul>
  )
}
