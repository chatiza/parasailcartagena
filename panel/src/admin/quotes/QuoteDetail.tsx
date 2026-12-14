import { useEffect, useState, type ReactNode } from 'react'
import { AlarmClock, ArrowLeft, AtSign, Ban, BellRing, CalendarDays, CheckCircle2, Circle, Copy, Eye, FileDown, Gift, Globe, Link2, Loader2, MessageCircle, Pencil, Phone, RotateCcw, Send, Trash2, UserPlus, UserRound, Users, Wallet, XCircle } from 'lucide-react'
import { DateField } from '../../components/DateField'
import { PAY_PLAN_LABEL, payPlanOf } from '../../lib/payPlans'
import { DEFAULT_VALID_DAYS, QUOTE_WA_STEPS, adminState, peopleLine, priceLine, quoteCode, whenLine } from '../../lib/quotes'
import { api } from '../api'
import { AiSuggestBox } from '../ai/AiSuggest'
import { CopyReportButton } from '../CopyReport'
import { useAdmin } from '../context'
import { useAction, useQuery } from '../hooks'
import { addDays, day, longDay, money, stamp, todayIso } from '../format'
import { BOOKING_STATUS, PAY_METHODS, PAYMENT_STATUS, QUOTE_STATE } from '../labels'
import { Badge, Button, DateInWords, ErrorState, Field, LINK_BTN_MD, Loading, Modal, Notice, Page, PageTitle, Select, StatusBadge, TextArea, TextInput, cx } from '../ui'
import { digits, firstActivity, fmtMoneyInput, fromDetail, setQuotePrefill, type QuoteDetailData, type QuoteItemRow } from './model'
import { QuoteBuilder } from './QuoteBuilder'
import { useConfirmSend } from '../ConfirmSend'
import { CancelWithNotice } from '../CancelNotice'
import { STEP_FAILED, STEP_LABEL, STEP_SENDING, doneSteps, failMessage, forgetPdfSend, forgetSend, resumeLive, resumeOf, startPdfSend, startSend, usePdfRun, useSendRun, type StepState } from './send'
import { hasOwner, receiverOptions, type Receiver } from '../receivedBy'
import { AltDoneNotice, AltOperatorFields, altPayload, altReady, emptyAlt, regularName, useFulfillmentOptions, type AltForm } from '../AltOperator'

/** A quién se le envía, para la reconfirmación: «Ana Ruiz · 3001112233» (o su usuario de WhatsApp). */
const whoOf = (q: QuoteDetailData['quote']): string => [`${q.first_name} ${q.last_name}`.trim(), q.phone.trim() || (q.wa_username ? `@${q.wa_username}` : '')].filter(Boolean).join(' · ')

/** Por qué un pago en línea no se convirtió solo en venta (`convert_error`), en palabras del asesor. */
const CONVERT_ERROR: Record<string, string> = {
  sold_out: 'ya no había cupo',
  quote_cancelled: 'la habían anulado mientras el cliente pagaba',
  amount_mismatch: 'pagó un valor distinto al del link vigente (se cambió el abono después de que abrió el pago)',
  quote_item_date_required: 'hay productos sin fecha',
  period_closed: 'el mes está cerrado',
}

/**
 * «El cliente pagó»: convierte la cotización en venta (una reserva por producto) con el abono que el asesor registra.
 * «¿Quién opera?»: si el operador habitual no tiene cupo (p. ej. Marine Parasail en el parasail) y se consiguió otro, UN producto de la cotización
 * nace con operador alternativo (convert_quote_alternative): no ocupa cupos del habitual y el aviso de venta no le llega a su contacto
 * (contacto → proveedor). Los demás productos siguen con su capacidad habitual.
 */
function ConvertModal({ data, onClose, onDone }: { data: QuoteDetailData; onClose: () => void; onDone: () => void }) {
  const { me } = useAdmin()
  const q = data.quote
  const online = q.online_paid_cop
  const [amount, setAmount] = useState(String(q.deposit_cop))
  const [method, setMethod] = useState('transferencia')
  const [receivedBy, setReceivedBy] = useState<Receiver>('us')
  const [saleDate, setSaleDate] = useState(todayIso())
  // Los productos del catálogo (parasail…) pueden ir con otro operador; un hotel u otro plan escrito a mano, no.
  const operable = data.items.filter((i) => !!i.experience_id)
  const [alt, setAlt] = useState(false)
  const [altF, setAltF] = useState<AltForm>(emptyAlt)
  const [altItemId, setAltItemId] = useState(() => (operable.find((i) => i.experience_id === 'parasail') ?? operable[0])?.id ?? '')
  const [done, setDone] = useState<{ operator: string; regular: string | null; date: string } | null>(null)
  const fopts = useFulfillmentOptions()
  const target = operable.find((i) => i.id === altItemId) ?? null
  const altItem = alt ? target : null
  const regular = regularName(fopts.data, target?.experience_id)
  // Con operador alternativo, «el proveedor» de una cotización de un solo producto es a quien se le paga en esta venta (no Marine Parasail).
  const altPayee = !altItem ? null : altF.operator === '__new' ? altF.newName.trim() : fopts.data?.providers.find((p) => p.id === (altF.payTo || altF.operator))?.name ?? null
  // Solo parasail (todos los productos): Parasail Cartagena · Marine Parasail · el dueño. El pago se reparte entre las reservas y el dueño solo recibe del parasail;
  // si el parasail va con operador alternativo, el dueño no lo opera: no pudo recibir el abono.
  const receivers = receiverOptions(data.items.length > 0 && data.items.every((i) => hasOwner(i.experience_id)) ? 'parasail' : null,
    altItem && data.items.length === 1 ? altPayee || 'El operador alterno' : null)
    .filter(([v]) => !(altItem && hasOwner(altItem.experience_id) && v === 'owner'))
  const recv: Receiver = receivers.some(([v]) => v === receivedBy) ? receivedBy : 'us'
  const paid = online ?? digits(amount)
  const tooMuch = paid > q.total_cop
  const missingDate = data.items.some((i) => !i.date)
  const run = useAction(async () => {
    const base = { p_id: q.id, p_amount: paid, p_method: paid > 0 && !online ? method : null, p_received_by: recv, p_sale_date: saleDate }
    if (!altItem) {
      await api.rpc('convert_quote', base)
      onDone()
      return
    }
    await api.rpc('convert_quote_alternative', { ...base, p_item: altItem.id, p_data: altPayload(altF) })
    const operator = altF.operator === '__new' ? altF.newName.trim() : fopts.data?.providers.find((p) => p.id === altF.operator)?.name ?? 'el operador alterno'
    setDone({ operator, regular, date: altItem.date ?? '' })
  })
  if (done) {
    return (
      <Modal title="Venta confirmada" onClose={onDone}>
        <div className="space-y-4">
          <AltDoneNotice operator={done.operator} regular={done.regular} date={done.date} />
          <Button variant="primary" onClick={onDone} className="min-h-12 w-full">Listo</Button>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title="Confirmar venta" onClose={onClose} wide={alt}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run.run() }}>
        <p className="text-sm text-slate-700">
          Crea {data.items.length === 1 ? 'la reserva' : `${data.items.length} reservas`} y le confirma al cliente por WhatsApp.
        </p>
        {missingDate && <Notice tone="warning">Hay productos sin fecha: edítala primero.</Notice>}
        {!q.phone.trim() && <Notice tone="warning">El cliente solo dejó su usuario de WhatsApp{q.wa_username ? ` (@${q.wa_username})` : ''}: la reserva queda sin celular. Pídeselo y agrégalo en la reserva.</Notice>}
        {q.convert_error === 'sold_out' && !alt && <Notice tone="warning">El operador habitual ya no tenía cupo. Si conseguiste otro, elige «Operador alternativo» abajo.</Notice>}
        {online ? (
          <Notice tone="success">Pagó <b>{money(online)}</b> en línea (Bold). Se usa ese pago.</Notice>
        ) : (
          <>
            <Field label="¿Cuánto pagó? (COP)" hint={`Total ${money(q.total_cop)} · ${PAY_PLAN_LABEL[payPlanOf(q.pay_plan)]}: ${payPlanOf(q.pay_plan) === 'onsite' ? 'no paga nada hoy' : `para confirmar ${money(q.deposit_cop)}`}. Si aún no paga nada, deja 0: el resto lo cobra el guía del operador.`}>
              {(id) => <TextInput id={id} inputMode="numeric" value={fmtMoneyInput(amount)} onChange={(e) => setAmount(e.target.value)} placeholder="0" aria-invalid={tooMuch} />}
            </Field>
            {tooMuch && <p role="alert" className="-mt-2 text-xs font-semibold text-red-700">El pago no puede superar el total.</p>}
            {paid > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Medio de pago">
                  {(id) => <Select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>{['transferencia', 'nequi', 'efectivo', 'datafono', 'otro'].map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>}
                </Field>
                <Field label="¿Quién lo recibió?">
                  {(id) => <Select id={id} value={recv} onChange={(e) => setReceivedBy(e.target.value as Receiver)}>{receivers.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>}
                </Field>
              </div>
            )}
            <Field label="Fecha de la venta" hint="Hoy por defecto.">
              {(id) => <><DateField id={id} value={saleDate} max={todayIso()} onChange={(v) => setSaleDate(v)} required placeholder="Elige la fecha" /><DateInWords iso={saleDate} /></>}
            </Field>
            {paid > 0 && me.role !== 'admin' && <Notice>El pago queda «por verificar» hasta que el administrador lo apruebe.</Notice>}
            {paid > 0 && data.items.length > 1 && <p className="text-xs text-slate-500">El pago se reparte entre las reservas según el valor de cada producto.</p>}
          </>
        )}
        {operable.length > 0 && (
          <section aria-label="Quién opera" className="space-y-3 rounded-2xl bg-sky-50/60 p-3 ring-1 ring-sea/30">
            <h3 className="text-sm font-extrabold text-navy">¿Quién opera?</h3>
            <div role="radiogroup" aria-label="Quién opera la actividad" className="grid grid-cols-2 gap-2">
              {([[false, regular ? `Capacidad habitual (${regular})` : 'Capacidad habitual'], [true, 'Operador alternativo']] as const).map(([v, l]) => (
                <button key={String(v)} type="button" role="radio" aria-checked={alt === v} onClick={() => setAlt(v)}
                  className={cx('min-h-12 rounded-2xl border-2 px-3 text-sm font-bold transition', alt === v ? 'border-deep bg-deep text-white shadow' : 'border-sea/40 bg-white text-ink hover:border-deep')}>{l}</button>
              ))}
            </div>
            {!alt && <p className="text-xs font-medium text-slate-600">Lo de siempre. Si el habitual no tiene cupos y consigues otro operador, elige «Operador alternativo».</p>}
            {alt && operable.length > 1 && (
              <Field label="¿Qué producto va con otro operador?" hint="Los demás siguen con su capacidad habitual.">
                {(id) => (
                  <Select id={id} value={altItemId} onChange={(e) => { setAltItemId(e.target.value); setAltF({ ...altF, operator: '', payTo: '' }) }}>
                    {operable.map((i) => <option key={i.id} value={i.id}>{[i.name, i.date ? day(i.date, false) : null].filter(Boolean).join(' · ')}</option>)}
                  </Select>
                )}
              </Field>
            )}
            {alt && fopts.error && <Notice tone="danger">{fopts.error}</Notice>}
            {altItem && <AltOperatorFields f={altF} onChange={setAltF} opts={fopts.data} experience={altItem.experience_id} saleValue={altItem.total_cop} />}
          </section>
        )}
        {run.error && <Notice tone="danger">{run.error}</Notice>}
        <Button type="submit" variant="primary" busy={run.busy} disabled={tooMuch || missingDate || !saleDate || (!!altItem && !altReady(altF))} className="min-h-12 w-full">Confirmar venta</Button>
      </form>
    </Modal>
  )
}

function CancelModal({ q, onClose, onDone }: { q: QuoteDetailData['quote']; onClose: () => void; onDone: () => void }) {
  // Sin pago en línea y con a quién escribirle: al anular se le avisa por WhatsApp que su reserva fue cancelada (reserva_cancelada).
  const reachable = !!q.phone.trim() || !!q.wa_handle_id || !!q.prospect_id
  return (
    <CancelWithNotice title="Anular cotización" confirm="Anular" hint="Ej. el cliente eligió otra agencia, no le alcanzó el presupuesto." onClose={onClose} onDone={onDone}
      notify={!q.online_paid_cop && reachable ? { name: q.first_name.trim().split(/\s+/)[0] || q.first_name, path: `quotes/${q.id}/cancel-notice` } : null}
      onCancel={(reason) => api.rpc('cancel_quote', { p_id: q.id, p_reason: reason })} />
  )
}

/** Ícono de un mensaje del envío: listo, saliendo, no salió o pendiente. */
function StepIcon({ state }: { state: StepState }) {
  if (state === 'done') return <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden />
  if (state === 'active') return <Loader2 className="size-4 shrink-0 animate-spin text-sky-600" aria-hidden />
  if (state === 'failed') return <XCircle className="size-4 shrink-0 text-red-600" aria-hidden />
  return <Circle className="size-4 shrink-0 text-slate-300" aria-hidden />
}

/**
 * Progreso del envío por WhatsApp: los 4 mensajes con su estado y, arriba, qué está pasando («Enviando PDF…», «Envío completado»).
 * Si se detuvo, dice qué mensaje no salió y por qué. Discreto: una casilla del mismo estilo que «Envío» y «Apertura».
 */
function SendProgress({ steps, status, message, confirmed }: { steps: StepState[]; status: 'running' | 'failed' | 'done'; message?: string; confirmed: boolean }) {
  const active = steps.indexOf('active')
  const failed = steps.indexOf('failed')
  const title = status === 'done' ? 'Envío completado'
    : status === 'running' ? STEP_SENDING[active >= 0 ? active : 0]
    : failed >= 0 ? STEP_FAILED[failed]! : 'Envío incompleto'
  return (
    <div role="status" aria-live="polite" aria-label="Progreso del envío"
      className={cx('rounded-2xl px-3 py-2.5 ring-1 ring-inset', status === 'done' ? 'bg-emerald-50 ring-emerald-200' : status === 'running' ? 'bg-sky-50 ring-sky-200' : 'bg-red-50 ring-red-200')}>
      <p className={cx('text-sm font-bold', status === 'done' ? 'text-emerald-800' : status === 'running' ? 'text-navy' : 'text-red-800')}>{title}</p>
      <ol className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1">
        {STEP_LABEL.map((label, i) => (
          <li key={label} className="flex min-w-0 items-center gap-1.5 text-xs font-semibold leading-snug">
            <StepIcon state={steps[i]!} />
            <span className={cx(steps[i] === 'pending' ? 'text-slate-500' : steps[i] === 'failed' ? 'text-red-800' : 'text-navy')}>{label}</span>
          </li>
        ))}
      </ol>
      {message && <p className="mt-2 text-xs font-semibold leading-snug text-red-700">{message}</p>}
      {status === 'done' && !confirmed && <p className="mt-2 text-xs font-semibold leading-snug text-slate-600">WhatsApp aún no confirma la entrega de todos.</p>}
    </div>
  )
}

/** Por qué no salió el recordatorio de confirmación (lo que responde /confirm-reminder con ok: false). */
const CONFIRM_FAIL: Record<string, string> = {
  template_not_configured: 'Falta la plantilla «Recordatorio de confirmación» (Comunicación → WhatsApp → Plantillas).',
  template_pending: 'La plantilla «confirma_tu_reserva» aún no está aprobada por Meta.',
  opted_out: 'El cliente pidió no recibir mensajes (lista «no contactar»).',
  rate_limited: 'Superchat está ocupado. Reintenta en un minuto.',
  network_error: 'Sin conexión con Superchat. Reintenta.',
  rejected: 'Superchat no lo aceptó. Revisa el número.',
}

/**
 * «Recordar confirmación»: plantilla de Marketing con urgencia (los cupos se asignan en orden de confirmación), el abono y el botón
 * «Confirmar mi reserva» al enlace de la cotización. Manual, con reconfirmación; dice cuándo se le recordó por última vez.
 */
function ConfirmReminder({ q, expired, busy, onSent }: { q: QuoteDetailData['quote']; expired: boolean; busy: boolean; onSent: () => void }) {
  const confirm = useConfirmSend()
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null)
  const send = useAction(async () => {
    setOutcome(null)
    const r = await api.post<{ ok: boolean; reason?: string; base?: string }>(`quotes/${q.id}/confirm-reminder`, {})
    if (r.ok) onSent()
    setOutcome(r.ok
      ? { ok: true, text: 'Recordatorio enviado.' }
      : { ok: false, text: r.reason === 'button_url_mismatch' ? `El botón de la plantilla apunta a ${r.base ?? 'otra dirección'}: no lleva a la cotización. Corrígelo en Superchat.` : CONFIRM_FAIL[r.reason ?? ''] ?? 'No se pudo enviar. Reintenta.' })
  })
  return (
    <div className="flex flex-col gap-1.5">
      <Button className="w-full" busy={send.busy} disabled={expired || busy || send.busy}
        onClick={() => confirm.ask({ to: whoOf(q), what: 'Recordatorio: su reserva aún no está confirmada, con el abono y el botón para pagar.' }, () => void send.run())}>
        <AlarmClock className="size-4" aria-hidden /> Recordar confirmación
      </Button>
      {q.confirm_reminded_at && !outcome && <p className="text-center text-xs font-medium text-slate-500">Último recordatorio: {stamp(q.confirm_reminded_at)}</p>}
      {send.error && <Notice tone="danger">{send.error}</Notice>}
      {outcome && <Notice tone={outcome.ok ? 'success' : 'danger'}>{outcome.text}</Notice>}
      {confirm.dialog}
    </div>
  )
}

/** Por qué no salió la cotización con plantilla (lo que responde /send-template con ok: false). */
const TEMPLATE_FAIL: Record<string, string> = {
  template_not_configured: 'Falta la plantilla «Cotización con plantilla (PDF)» (Comunicación → WhatsApp → Plantillas).',
  template_pending: 'La plantilla «cotizacion_pdf» aún no está aprobada por Meta.',
  opted_out: 'El cliente pidió no recibir mensajes (lista «no contactar»).',
  upload_failed: 'No se pudo subir el PDF. Reintenta.',
  rate_limited: 'Superchat está ocupado. Reintenta en un minuto.',
  network_error: 'Sin conexión con Superchat. Reintenta.',
  rejected: 'Superchat no lo aceptó. Revisa el número.',
}

/**
 * La cotización con PLANTILLA (PDF de encabezado y botón para verla): para el cliente que no ha escrito en las últimas 24 h, cuando el
 * envío normal no llega. Destacado cuando el envío falló por eso; si no, un enlace discreto bajo los botones.
 */
function SendWithTemplate({ q, onSent, prominent }: { q: QuoteDetailData['quote']; onSent: () => void; prominent?: boolean }) {
  const confirm = useConfirmSend()
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null)
  const send = useAction(async () => {
    setOutcome(null)
    const r = await api.post<{ ok: boolean; reason?: string; base?: string }>(`quotes/${q.id}/send-template`, {})
    if (r.ok) onSent()
    setOutcome(r.ok
      ? { ok: true, text: 'Cotización enviada con plantilla.' }
      : { ok: false, text: r.reason === 'button_url_mismatch' ? `El botón de la plantilla apunta a ${r.base ?? 'otra dirección'}: no lleva a la cotización. Corrígelo en Superchat.` : TEMPLATE_FAIL[r.reason ?? ''] ?? 'No se pudo enviar. Reintenta.' })
  })
  const ask = () => confirm.ask({ to: whoOf(q), what: 'La cotización con plantilla: el PDF, su plan y el botón para verla. Llega aunque no haya escrito en 24 h.' }, () => void send.run())
  return (
    <div className="flex flex-col gap-1.5">
      {prominent ? (
        <Button variant="whatsapp" className="w-full" busy={send.busy} onClick={ask}><FileDown className="size-4" aria-hidden /> Enviar con plantilla (PDF)</Button>
      ) : (
        <button type="button" disabled={send.busy} onClick={ask} className="text-center text-xs font-bold text-deep underline disabled:opacity-50">
          {send.busy ? 'Enviando con plantilla…' : '¿No te ha escrito en 24 h? Enviar con plantilla (PDF)'}
        </button>
      )}
      {send.error && <Notice tone="danger">{send.error}</Notice>}
      {outcome && <Notice tone={outcome.ok ? 'success' : 'danger'}>{outcome.text}</Notice>}
      {confirm.dialog}
    </div>
  )
}

/** Hasta cuándo se ofrece completar un envío que quedó a medias (después, mejor enviarla completa otra vez). */
const RESUME_MS = 12 * 3_600_000

/** Un estado corto (envío, apertura) en una casilla: título arriba, valor abajo. Las dos casillas miden lo mismo. */
function Fact({ icon: Icon, label, ok, children, sub }: { icon: typeof Send; label: string; ok: boolean; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className={cx('min-w-0 rounded-2xl px-3 py-2 ring-1 ring-inset', ok ? 'bg-emerald-50 ring-emerald-200' : 'bg-slate-50 ring-slate-200')}>
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500"><Icon className="size-3.5" aria-hidden /> {label}</p>
      <p className={cx('mt-0.5 text-sm font-bold leading-snug', ok ? 'text-emerald-800' : 'text-slate-700')}>{children}</p>
      {/* El detalle (fecha y hora) en su propia línea: nunca se corta con «…». */}
      {sub && <p className="text-xs font-semibold leading-snug text-slate-600">{sub}</p>}
    </div>
  )
}

/** Acción pequeña con el ícono arriba y el texto abajo: tres iguales en fila (Copiar enlace, PDF, Vista previa). */
const TILE = 'flex min-h-[3.75rem] flex-col items-center justify-center gap-1 rounded-2xl bg-white px-1 text-xs font-bold text-deep ring-2 ring-inset ring-deep/15 transition hover:bg-sea-50 hover:ring-deep/35 active:scale-[0.98] [&_svg]:size-[1.125rem]'

/** Por qué no salió la plantilla de reactivación (lo que responde /reopen con ok: false). */
const REOPEN_FAIL: Record<string, string> = {
  template_not_configured: 'Falta la plantilla de reactivación (Comunicación → WhatsApp → Plantillas, «recordatorio a un potencial»).',
  opted_out: 'El cliente pidió no recibir mensajes (lista «no contactar»).',
  rate_limited: 'Superchat está ocupado. Reintenta en un minuto.',
  network_error: 'Sin conexión con Superchat. Reintenta.',
}

/**
 * La conversación está cerrada (el cliente no escribe hace más de 24 h): WhatsApp solo deja mandar una plantilla aprobada. Se le manda la de
 * reactivación (nombre y plan) y, cuando responda, el asesor completa el envío de la cotización.
 */
function ReopenChat({ id, to }: { id: string; to: string }) {
  const confirm = useConfirmSend()
  const [state, setState] = useState<{ busy?: boolean; sent?: boolean; error?: string }>({})
  const reopen = async () => {
    setState({ busy: true })
    try {
      const r = await api.post<{ ok: boolean; reason?: string }>(`quotes/${id}/reopen`, {})
      setState(r.ok ? { sent: true } : { error: REOPEN_FAIL[r.reason ?? ''] ?? 'Superchat no aceptó la plantilla. Revisa el número.' })
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : 'No se pudo enviar. Reintenta.' })
    }
  }
  if (state.sent) return <Notice tone="success">Plantilla enviada. Cuando el cliente responda, toca «Completar envío».</Notice>
  return (
    <div className="flex flex-col gap-1.5">
      <Button variant="secondary" className="w-full" busy={state.busy} disabled={state.busy} onClick={() => confirm.ask({ to, what: 'Plantilla de reactivación de WhatsApp.' }, () => void reopen())}>
        <RotateCcw className="size-4" aria-hidden /> Reactivar chat con plantilla
      </Button>
      {state.error && <p role="alert" className="text-center text-sm font-semibold text-red-700">{state.error}</p>}
      {confirm.dialog}
    </div>
  )
}

/** Por qué no se pudo conectar el chat (lo que responde /chat con ok: false). */
const CHAT_FAIL: Record<string, string> = {
  chat_link_invalid: 'Ese enlace no trae el chat. En Superchat abre su conversación y copia la dirección del navegador.',
  chat_not_found: 'Superchat no encuentra ese chat. Revisa el enlace.',
  chat_other_channel: 'Ese chat no es del WhatsApp de Parasail Cartagena (¿es de Instagram o de otra marca?).',
  no_whatsapp_handle: 'Ese contacto no tiene usuario de WhatsApp ni celular en Superchat.',
  rate_limited: 'Superchat está ocupado. Reintenta en un minuto.',
  network_error: 'Sin conexión con Superchat. Reintenta.',
}

/**
 * Cliente que solo dejó su usuario de WhatsApp y del que aún no se conoce su chat: al enviar, el sistema lo busca en Superchat por su
 * usuario; si no aparece, el asesor pega aquí el enlace de su conversación en Superchat. Desde ahí la cotización, el PDF, las plantillas y la
 * confirmación de la compra salen por ese chat. Si Superchat tiene su celular, también queda en la cotización.
 */
function ConnectChat({ q, onDone, noChat }: { q: QuoteDetailData['quote']; onDone: () => void; noChat?: boolean }) {
  const [link, setLink] = useState('')
  const [fail, setFail] = useState<string | null>(null)
  const connect = useAction(async () => {
    setFail(null)
    const r = await api.post<{ ok: boolean; reason?: string }>(`quotes/${q.id}/chat`, { link: link.trim() })
    if (r.ok) onDone()
    else setFail(CHAT_FAIL[r.reason ?? ''] ?? 'No se pudo conectar. Reintenta.')
  })
  const error = fail ?? connect.error
  return (
    <section aria-labelledby="connect-chat" className="rounded-2xl bg-amber-50 px-4 py-3 ring-1 ring-inset ring-amber-200">
      <h2 id="connect-chat" className="flex items-center gap-1.5 text-sm font-bold text-navy">
        <AtSign className="size-4 shrink-0" aria-hidden />Conecta su chat de Superchat{q.wa_username ? ` (@${q.wa_username})` : ''}
      </h2>
      <p className="mt-0.5 text-xs font-medium leading-snug text-navy/70">
        {noChat
          ? 'El envío no encontró su chat. Abre su conversación con Parasail Cartagena en Superchat, copia la dirección del navegador y pégala aquí: la cotización sale por ese chat.'
          : 'Solo dejó su usuario de WhatsApp. Al enviar lo buscamos en Superchat por su usuario; si no aparece, abre su conversación en Superchat, copia la dirección del navegador y pégala aquí. Pídele también su celular.'}
      </p>
      <form className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); void connect.run() }}>
        <div className="min-w-0 flex-1">
          <Field label="Enlace de su chat en Superchat">
            {(id) => <TextInput id={id} value={link} onChange={(e) => { setLink(e.target.value); setFail(null) }} maxLength={500} autoComplete="off" spellCheck={false} placeholder="https://app.superchat.com/…" />}
          </Field>
        </div>
        <Button type="submit" busy={connect.busy} disabled={!link.trim() || connect.busy}>Conectar</Button>
      </form>
      {error && <p role="alert" className="mt-1.5 text-sm font-semibold text-red-700">{error}</p>}
    </section>
  )
}

/**
 * «Renovar link de pago»: un solo botón, esté vigente o vencida (pedido de Jaider, 9-dic-2026: «renovar el link de pago, fácil»). Le da 3 días
 * más contados desde hoy o desde su vigencia (lo que sea después), sin pasar del día de la actividad. Mismo código, mismo enlace y mismos
 * productos y precios (renew_quote); el link de Bold se crea de nuevo cuando el cliente toca «Pagar». Si el cliente lo pidió desde su enlace,
 * se dice cuándo. Cambiar precios o fechas sigue siendo «Editar».
 */
export function RenewQuote({ q, items, onRenewed }: { q: QuoteDetailData['quote']; items: Pick<QuoteItemRow, 'date'>[]; onRenewed: (until: string) => void }) {
  const today = todayIso()
  const expired = q.valid_until < today
  const first = firstActivity(items.map((i) => ({ date: i.date ?? '' })), today)
  // La fecha de un producto ya pasó: no se renueva tal cual (la base tampoco lo deja), se edita.
  const passed = items.some((i) => !!i.date && i.date < today)
  let until = addDays(expired ? today : q.valid_until, DEFAULT_VALID_DAYS)
  if (first && until > first) until = first
  if (until > addDays(today, 365)) until = addDays(today, 365)
  const can = !passed && until >= today && until > q.valid_until
  const renew = useAction(async () => {
    const r = await api.rpc<string>('renew_quote', { p_id: q.id, p_until: until })
    onRenewed(r.result ?? until)
  })
  // Vigente y sin nada que alargar (ya llega al día de la actividad): no se muestra nada.
  if (!expired && !can) return null
  return (
    <div className={cx('rounded-2xl p-3 ring-1', expired ? 'bg-amber-50 ring-amber-200' : 'bg-slate-50 ring-slate-200')}>
      <p className={cx('text-sm font-extrabold', expired ? 'text-amber-900' : 'text-slate-800')}>
        {expired ? `El link de pago venció el ${day(q.valid_until)}: el cliente ya no puede pagar.` : `Link de pago vigente hasta ${q.valid_until === today ? 'hoy' : `el ${day(q.valid_until)}`}.`}
      </p>
      {q.renew_requested_at && (
        <p className="mt-1 flex items-start gap-1.5 text-sm font-bold text-crab-strong"><RotateCcw className="mt-0.5 size-4 shrink-0" aria-hidden /> El cliente pidió renovarla {stamp(q.renew_requested_at)}.</p>
      )}
      {can ? (
        <>
          <Button className="mt-2 w-full" variant={expired ? 'primary' : 'secondary'} busy={renew.busy} disabled={renew.busy} onClick={() => void renew.run()}>
            <RotateCcw className="size-4" aria-hidden /> Renovar link de pago
          </Button>
          <p className="mt-1 text-center text-xs font-semibold text-slate-600">Queda hasta el {day(until)}. Es el mismo link, con los mismos productos y precios.</p>
        </>
      ) : (
        <p className="mt-2 text-sm font-bold text-amber-900">La fecha de la actividad ya pasó: usa «Editar» para cambiarla.</p>
      )}
      {renew.error && <p role="alert" className="mt-1.5 text-sm font-semibold text-red-700">{renew.error}</p>}
    </div>
  )
}

/**
 * Enviar al cliente: por WhatsApp con la API de Superchat (presentación con el enlace, PDF, pregunta de reserva y abono; un clic, sin
 * plantilla porque la conversación ya está abierta) con su progreso, copiar el enlace, verlo como cliente (no cuenta como visita) y el PDF.
 * Si un envío quedó a medias, el botón lo completa sin repetir lo que ya salió.
 */
function Share({ data, onSent }: { data: QuoteDetailData; onSent: () => void }) {
  const q = data.quote
  const [copied, setCopied] = useState(false)
  // Recién renovada desde aquí: se dice hasta cuándo (la ficha se recarga con la vigencia nueva y los botones de envío se habilitan).
  const [renewed, setRenewed] = useState<string | null>(null)
  const url = data.url
  const live = useSendRun(q.id)
  const pdf = usePdfRun(q.id)
  const confirm = useConfirmSend()
  const last = data.last_send ?? null
  const [openedAt] = useState(() => Date.now())
  // El último envío guardado quedó a medias (falló un mensaje o se cerró la pestaña) y es de hace poco: se ofrece completarlo.
  const stopped = !live && last && !last.done_at && openedAt - Date.parse(last.started_at) < RESUME_MS ? last : null
  const status = live?.status
  // Al terminar (o detenerse) se recarga la ficha: «Enviada», cuándo y cuántas veces. «Envío completado» se ve unos segundos.
  useEffect(() => {
    if (status === 'done' || status === 'failed') onSent()
    if (status !== 'done') return
    const t = setTimeout(() => forgetSend(q.id), 8_000)
    return () => clearTimeout(t)
  }, [status, q.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // «Solo el PDF»: al terminar se recarga la ficha (queda compartida) y el aviso de «PDF enviado» se ve unos segundos.
  useEffect(() => {
    if (pdf?.status === 'done' || pdf?.status === 'failed') onSent()
    if (pdf?.status !== 'done') return
    const t = setTimeout(() => forgetPdfSend(q.id), 8_000)
    return () => clearTimeout(t)
  }, [pdf?.status, q.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const busy = status === 'running' || pdf?.status === 'running'
  const sent = () => {
    if (!q.sent_at) void api.rpc('mark_quote_sent', { p_id: q.id }).catch(() => undefined)
  }
  const copy = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      sent()
    } catch {
      setCopied(false)
    }
  }
  const expired = q.valid_until < todayIso()
  const sends = q.wa_sends ?? 0
  // Completar: retoma el envío detenido (el de esta pestaña o el guardado) sin repetir lo que ya salió. Si ese envío ya no se puede
  // retomar (lo reemplazó otro), se manda completo.
  const resume = live?.status === 'failed' && !['send_replaced', 'send_not_found'].includes(live.reason ?? '') ? resumeLive(live) : stopped ? resumeOf(stopped) : null
  // No salió porque no se encontró su chat (el número no tiene chat con Parasail Cartagena o su usuario no aparece): conectarlo ahí mismo. Si la
  // cotización no tiene ni celular ni chat, la caja ya está abajo de la ficha.
  const failReason = (pdf?.status === 'failed' ? pdf.reason : live ? live.reason : stopped?.failed_reason) ?? ''
  const askChat = ['phone_no_chat', 'no_whatsapp_chat'].includes(failReason) && (!!q.phone.trim() || !!q.wa_handle_id)
  const progress = live
    ? { steps: live.steps, status: live.status, message: live.message, confirmed: live.confirmed }
    : stopped
      ? {
          steps: QUOTE_WA_STEPS.map((n): StepState => (doneSteps(stopped).includes(n) ? 'done' : stopped.failed_step === n ? 'failed' : 'pending')),
          status: 'failed' as const,
          message: stopped.failed_reason ? failMessage(stopped.failed_reason) : 'Se interrumpió. Complétalo para mandar lo que falta.',
          confirmed: true,
        }
      : null
  // El enlace sin «https://», en dos partes (dominio y código) que bajan de línea enteras si no caben: nunca se corta a la mitad.
  const [host, ...rest] = (url?.replace(/^https?:\/\//, '') ?? '').split('/')
  const path = rest.length ? `/${rest.join('/')}` : ''
  return (
    // Misma altura que la tarjeta de productos (las dos se estiran a la fila): el contenido arriba y los tres botones al pie, alineados
    // con las acciones de la otra tarjeta.
    <section className="flex h-full flex-col rounded-[1.5rem] bg-white shadow-card ring-2 ring-navy/10">
      <header className="flex min-h-14 items-center rounded-t-[1.5rem] border-b-2 border-navy/10 bg-cream/60 px-4 py-2.5">
        <h2 className="font-brand text-lg leading-tight text-navy">Enviar al cliente</h2>
      </header>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <Button variant="whatsapp" className="min-h-12 w-full text-base" busy={status === 'running'} disabled={expired || busy || !url}
          onClick={() => confirm.ask({ to: whoOf(q), what: resume ? 'Los mensajes que faltaron del envío.' : 'Cotización completa: mensaje con el enlace, PDF, pregunta y abono.' }, () => { forgetPdfSend(q.id); startSend(q.id, resume ?? undefined) })}>
          {status === 'running' ? 'Enviando…' : <><MessageCircle className="size-5" aria-hidden /> {resume ? 'Completar envío' : 'Enviar cotización'}</>}
        </Button>
        {/* Cliente con quien ya se conversa (p. ej. ya compró): sin los mensajes de presentación, pregunta y abono; el asesor escribe a mano. */}
        <Button variant="secondary" className="-mt-1 w-full" busy={pdf?.status === 'running'} disabled={expired || busy}
          onClick={() => confirm.ask({ to: whoOf(q), what: 'Solo el PDF, sin mensajes.' }, () => { forgetSend(q.id); void startPdfSend(q.id) })}>
          {pdf?.status === 'running' ? 'Enviando PDF…' : <><FileDown className="size-4" aria-hidden /> Enviar solo el PDF</>}
        </Button>
        {!pdf && !progress && <p className="-mt-2 text-center text-xs font-medium text-slate-500">Solo el PDF: para un cliente con quien ya conversas. Tú le escribes el mensaje.</p>}
        <ConfirmReminder q={q} expired={expired} busy={busy} onSent={onSent} />
        {!expired && !busy && progress?.status !== 'failed' && pdf?.status !== 'failed' && <SendWithTemplate q={q} onSent={onSent} />}
        {pdf?.status === 'done' && <Notice tone="success">PDF enviado. Escríbele al cliente lo que quieras decirle.{pdf.confirmed ? '' : ' WhatsApp aún no confirma la entrega.'}</Notice>}
        {pdf?.status === 'failed' && (
          <>
            <Notice tone="danger">No salió el PDF. {pdf.message}</Notice>
            {['window_closed', 'not_delivered'].includes(pdf.reason ?? '') && <><SendWithTemplate q={q} onSent={onSent} prominent /><ReopenChat id={q.id} to={whoOf(q)} /></>}
            {askChat && <ConnectChat q={q} onDone={onSent} noChat />}
          </>
        )}
        {renewed && !expired && <Notice tone="success">Listo: el link de pago sirve hasta el {longDay(renewed)}. Es el mismo link: el cliente no necesita uno nuevo.</Notice>}
        <RenewQuote q={q} items={data.items} onRenewed={(until) => { setRenewed(until); onSent() }} />
        {confirm.dialog}
        {progress ? (
          <>
            <SendProgress {...progress} />
            {progress.status === 'failed' && ['window_closed', 'not_delivered'].includes((live ? live.reason : stopped?.failed_reason) ?? '') && <><SendWithTemplate q={q} onSent={onSent} prominent /><ReopenChat id={q.id} to={whoOf(q)} /></>}
            {progress.status === 'failed' && askChat && pdf?.status !== 'failed' && (
              <>
                <ConnectChat q={q} onDone={onSent} noChat />
                {failReason === 'phone_no_chat' && <SendWithTemplate q={q} onSent={onSent} prominent />}
              </>
            )}
          </>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Fact icon={Send} label="Envío" ok={!!q.wa_sent_at || !!q.sent_at} sub={q.wa_sent_at ? stamp(q.wa_sent_at) : q.sent_at ? stamp(q.sent_at) : 'Por WhatsApp'}>
              {q.wa_sent_at ? (sends > 1 ? `Enviada ${sends}×` : 'Enviada') : q.sent_at ? 'Compartida' : 'Sin enviar'}
            </Fact>
            <Fact icon={Eye} label="Apertura" ok={!!q.first_viewed_at} sub={q.first_viewed_at ? `Última: ${stamp(q.last_viewed_at)}` : 'El cliente aún no la ve'}>
              {q.first_viewed_at ? `${q.views} ${q.views === 1 ? 'vez' : 'veces'}` : 'Sin abrir'}
            </Fact>
          </div>
        )}
        {url ? (
          <p aria-label="Enlace de la cotización" title={url} className="flex min-h-10 items-center gap-2 rounded-2xl border-2 border-navy/10 bg-cream/50 px-3 py-1.5 text-sm text-navy">
            <Link2 className="size-4 shrink-0 text-navy/50" aria-hidden />
            <span className="min-w-0 leading-snug"><span className="inline-block text-navy/60">{host}</span><span className="inline-block font-bold">{path}</span></span>
          </p>
        ) : (
          <Notice tone="warning">Falta SITE_URL en Vercel para armar el enlace. El PDF sí funciona.</Notice>
        )}
        <div className="mt-auto grid grid-cols-3 gap-2">
          <button type="button" className={cx(TILE, !url && 'pointer-events-none opacity-40')} disabled={!url} onClick={() => void copy()}>
            {copied ? <CheckCircle2 aria-hidden /> : <Copy aria-hidden />} {copied ? 'Copiado' : 'Copiar enlace'}
          </button>
          <a href={data.pdf} target="_blank" rel="noreferrer" className={TILE}><FileDown aria-hidden /> PDF</a>
          {/* ?vista=equipo: el asesor la ve igual que el cliente, pero no cuenta como que el cliente la abrió. */}
          {url ? <a href={`${url}?vista=equipo`} target="_blank" rel="noreferrer" className={TILE}><Eye aria-hidden /> Vista previa</a> : <span className={cx(TILE, 'opacity-40')}><Eye aria-hidden /> Vista previa</span>}
        </div>
      </div>
    </section>
  )
}

/** Lo que devuelve /api/admin/sale-duplicates (sin nombre, correo ni dinero). */
interface SaleTwin { ref: string; channel: string; paid: boolean; pax: number }

/**
 * ¿El cliente terminó pagando por la WEB este mismo producto ese día? (mismo celular, misma actividad y fecha). Entonces la cotización ya no
 * hace falta: se avisa y se ofrece eliminarla para que nadie le haga seguimiento ni le cobre dos veces.
 */
/**
 * «Recordarle al cliente un día antes de que venza»: el sistema le escribe por WhatsApp (si no ha pagado) el día antes del vencimiento, una
 * sola vez. Lo activa quien la hizo o el administrador; cambiar la fecha de vencimiento lo vuelve a programar.
 */
function ExpiryReminder({ q, onChanged }: { q: QuoteDetailData['quote']; onChanged: () => void }) {
  const on = !!q.remind_expiry
  const toggle = useAction(async () => {
    await api.rpc('set_quote_expiry_reminder', { p_id: q.id, p_on: !on })
    onChanged()
  })
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-white px-4 py-3 ring-2 ring-navy/10">
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={on} disabled={toggle.busy} onChange={() => void toggle.run()} />
        <span className="min-w-0">
          <span className="block text-sm font-bold text-navy"><BellRing className="mr-1 inline size-4 align-[-3px]" aria-hidden />Recordarle al cliente un día antes de que venza</span>
          <span className="block text-xs text-slate-600">
            {q.expiry_reminded_at
              ? `Se le recordó por WhatsApp ${stamp(q.expiry_reminded_at)}.`
              : on
                ? 'Si no ha pagado, el sistema le escribe por WhatsApp el día antes del vencimiento.'
                : 'Si lo activas y no ha pagado, el sistema le escribe por WhatsApp el día antes del vencimiento.'}
          </span>
        </span>
      </label>
      {toggle.error && <span role="alert" className="w-full text-sm font-semibold text-crab-strong">{toggle.error}</span>}
    </div>
  )
}

function PaidOnWebHint({ phone, item, onDelete }: { phone: string; item: QuoteItemRow; onDelete: (() => void) | null }) {
  const q = useQuery<{ rows: SaleTwin[] }>('sale-duplicates', { phone, experience: item.experience_id ?? '', date: item.date ?? '' })
  const web = (Array.isArray(q.data?.rows) ? q.data!.rows : []).filter((t) => t.channel === 'web' && t.paid)
  if (!web.length) return null
  return (
    <Notice tone="warning">
      <p><Globe className="mr-1 inline size-4" aria-hidden /><b>Ya pagó {item.name} por la web</b> · {day(item.date!, false)} · ref. {web.map((t) => t.ref).join(', ')}</p>
      {onDelete && <Button small className="mt-2" onClick={onDelete}><Trash2 className="size-4" aria-hidden /> Eliminar</Button>}
    </Notice>
  )
}

const DELETE_REASONS = ['El cliente pagó por la web', 'Cotización duplicada', 'Se hizo por error']

/** Eliminar la cotización (no deja rastro en la lista; sí en Auditoría, con el motivo). Solo si no es venta ni tiene pago en línea. */
function DeleteModal({ id, code, onClose, onDone }: { id: string; code: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(DELETE_REASONS[0]!)
  const run = useAction(async () => {
    await api.rpc('delete_quote', { p_id: id, p_reason: reason.trim() })
    onDone()
  })
  return (
    <Modal title={`Eliminar ${code}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run.run() }}>
        <p className="text-sm text-slate-700">Sale de la lista y el enlace deja de abrir. Para conservarla, mejor <b>Anular</b>.</p>
        <div className="flex flex-wrap gap-1.5">
          {DELETE_REASONS.map((r) => (
            <button key={r} type="button" onClick={() => setReason(r)} className={cx('rounded-full px-3 py-1 text-xs font-bold ring-1', reason === r ? 'bg-navy text-white ring-navy' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')}>{r}</button>
          ))}
        </div>
        <Field label="Motivo" hint="Queda en Auditoría.">{(fid) => <TextArea id={fid} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required />}</Field>
        {run.error && <Notice tone="danger">{run.error}</Notice>}
        <Button type="submit" variant="danger" busy={run.busy} disabled={reason.trim().length < 3} className="w-full"><Trash2 className="size-4" aria-hidden /> Eliminar</Button>
      </form>
    </Modal>
  )
}

/**
 * Eliminar una cotización de PRUEBA ya vendida (solo el administrador): borra la cotización con sus reservas y sus pagos, todo o nada
 * (admin_delete_test_quote). Pide motivo y escribir ELIMINAR, y muestra antes qué reservas se van.
 */
function DeleteTestModal({ id, code, bookings, onClose, onDone }: { id: string; code: string; bookings: QuoteDetailData['bookings']; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('Venta de prueba')
  const [confirm, setConfirm] = useState('')
  const run = useAction(async () => {
    await api.post(`quotes/${id}/delete-test`, { reason: reason.trim(), confirm })
    onDone()
  })
  const paid = bookings.reduce((t, b) => t + (b.paid_cop ?? 0), 0)
  return (
    <Modal title={`Eliminar ${code} (prueba)`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run.run() }}>
        <Notice tone="danger">
          Se borran la cotización{bookings.length ? <>, sus <b>{bookings.length} {bookings.length === 1 ? 'reserva' : 'reservas'}</b> y sus pagos{paid > 0 ? <> (<b>{money(paid)}</b> registrados)</> : null}</> : null}. No se puede deshacer: úsalo solo para ventas de prueba.
        </Notice>
        {bookings.length > 0 && (
          <ul className="space-y-1 rounded-xl bg-white p-2 text-sm ring-1 ring-navy/10" aria-label="Reservas que se borran">
            {bookings.map((b) => (
              <li key={b.id} className="flex justify-between gap-2">
                <span className="truncate">{b.plan_name ?? 'Reserva'} · {day(b.date, false)}</span>
                <span className="shrink-0 tabular-nums text-slate-600">{money(b.payable_cop)}</span>
              </li>
            ))}
          </ul>
        )}
        <Field label="Motivo" hint="Queda en Auditoría.">{(fid) => <TextArea id={fid} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required />}</Field>
        <Field label="Escribe ELIMINAR para confirmar">{(fid) => <TextInput id={fid} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" autoCapitalize="characters" />}</Field>
        {run.error && <Notice tone="danger">{run.error}</Notice>}
        <Button type="submit" variant="danger" busy={run.busy} disabled={reason.trim().length < 3 || confirm !== 'ELIMINAR'} className="w-full"><Trash2 className="size-4" aria-hidden /> Eliminar todo</Button>
      </form>
    </Modal>
  )
}

/** Ficha de una cotización: enviar, editar, convertir en venta, anular / reabrir y cotizarle otra cosa al mismo cliente. */
export function QuoteDetail({ id }: { id: string }) {
  const { go, me } = useAdmin()
  const r = useQuery<QuoteDetailData>(`quotes/${id}`)
  const [modal, setModal] = useState<'convert' | 'cancel' | 'delete' | 'delete-test' | null>(null)
  const [editing, setEditing] = useState(false)
  const reopen = useAction(async () => {
    await api.rpc('reopen_quote', { p_id: id })
    r.reload()
  })
  // Vendida: reenviar solo el PDF actualizado al WhatsApp del cliente (opcional, lo decide el asesor).
  const [pdfOutcome, setPdfOutcome] = useState<{ ok: boolean; text: string } | null>(null)
  const confirm = useConfirmSend()
  const pdfSend = useAction(async () => {
    setPdfOutcome(null)
    const res = await api.post<{ ok: boolean; confirmed?: boolean; reason?: string }>(`quotes/${id}/send-pdf`, {})
    setPdfOutcome(res.ok ? { ok: true, text: res.confirmed === false ? 'PDF enviado. WhatsApp aún no confirma la entrega.' : 'PDF actualizado enviado por WhatsApp.' } : { ok: false, text: failMessage(res.reason) })
  })
  if (r.error) return <ErrorState message={r.error.message} onRetry={r.reload} />
  if (!r.data) return <Loading />
  const data = r.data
  const q = data.quote
  const code = quoteCode(q.number)
  const state = adminState(q, todayIso())
  const open = q.status === 'open'
  // Eliminar: el administrador, o el asesor que la creó; nunca una vendida ni una con pago en línea (la base lo vuelve a revisar).
  const canDelete = q.status !== 'sold' && !q.online_paid_cop && (me.role === 'admin' || q.created_by === me.id)
  // Las vendidas (o pagadas en línea) no se eliminan… salvo las de prueba: el administrador las borra con sus reservas y pagos.
  const canDeleteTest = me.role === 'admin' && (q.status === 'sold' || !!q.online_paid_cop)
  const sharing = open && !q.online_paid_cop
  const again = () => {
    setQuotePrefill({ channel: q.channel, first: q.first_name, last: q.last_name, phone: q.phone, waUsername: q.wa_username ?? '', waHandleId: q.wa_handle_id ?? '', document: q.document ?? '', email: q.email ?? '', hotel: q.hotel ?? '' })
    go('nueva-venta', 'cotizar')
  }

  if (editing) {
    return (
      <Page width="narrow" className="lg:max-w-5xl">
        <QuoteBuilder quoteId={q.id} initial={fromDetail(q, data.items)} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); r.reload() }}
          header={<PageTitle title={`Editar ${code}`} sub="El cliente verá la versión nueva en el mismo enlace." />} />
      </Page>
    )
  }

  const delicate = (open && !q.online_paid_cop) || canDelete || canDeleteTest
  const partial = q.deposit_cop < q.total_cop
  const plan = payPlanOf(q.pay_plan)
  const n = data.items.length
  // Vendida: lo que el cliente ya abonó y lo que le falta, de sus reservas (en vivo: abonos posteriores incluidos). Sin ventas, lo cotizado.
  const live = data.bookings.filter((b) => b.booking_status !== 'cancelled')
  const sold = q.status === 'sold' && live.length > 0
  const paidCop = live.reduce((t, b) => t + (b.paid_cop ?? 0), 0)
  const balanceCop = Math.max(live.reduce((t, b) => t + (b.payable_cop ?? 0), 0) - paidCop, 0)
  return (
    // Centrada, con el título en el mismo ancho que el contenido: todo alineado y sin huecos a un lado.
    <Page width={sharing ? 'wide' : 'medium'}>
      {/* Encabezado compacto: código, estado y vigencia en una línea; cliente y quién la creó debajo; volver a la derecha. */}
      <header className="mb-4 flex flex-col gap-3 md:grid md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="font-brand text-2xl leading-tight text-navy sm:text-3xl">Cotización {code}</h1>
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge dict={QUOTE_STATE} value={state} />
              {q.status !== 'sold' && (q.status === 'open' && q.valid_until < todayIso() ? <Badge tone="warning">Venció el {day(q.valid_until)}</Badge> : <Badge tone="neutral">Vigente hasta {day(q.valid_until)}</Badge>)}
              {q.status === 'open' && !q.online_paid_cop && q.valid_until < todayIso() && q.renew_requested_at && <Badge tone="danger">Pide renovar</Badge>}
              {q.cancel_reason && <Badge tone="neutral">Motivo: {q.cancel_reason}</Badge>}
            </div>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-sm font-semibold text-navy/70">
            <span className="inline-flex items-center gap-1.5"><UserRound className="size-4 shrink-0" aria-hidden />{`${q.first_name} ${q.last_name}`.trim()}</span>
            {q.phone.trim() ? (
              <span className="inline-flex items-center gap-1.5 tabular-nums"><Phone className="size-4 shrink-0" aria-hidden />{q.phone}</span>
            ) : q.wa_username ? (
              <span className="inline-flex items-center gap-1.5" title="Escribe sin mostrar su número"><AtSign className="size-4 shrink-0" aria-hidden />{q.wa_username}<span className="sr-only"> (usuario de WhatsApp)</span></span>
            ) : null}
            <span>Creada {stamp(q.created_at)}{q.created_by_name ? ` por ${q.created_by_name}` : ''}</span>
            {q.referral_code && <span className="inline-flex items-center gap-1.5 text-emerald-800"><Gift className="size-4 shrink-0" aria-hidden />Referido · código <span className="font-mono">{q.referral_code}</span></span>}
          </p>
        </div>
        {/* Acciones de la página: cotizarle otra cosa al mismo cliente y volver a la lista. */}
        <div className="flex flex-wrap items-center gap-2">
          <Button small onClick={again}><UserPlus className="size-4" aria-hidden /> Nueva cotización</Button>
          <Button small onClick={() => go('cotizaciones')}><ArrowLeft className="size-4" aria-hidden /> Cotizaciones</Button>
        </div>
      </header>
      <div className="space-y-4">
        {state === 'paid' && (
          <Notice tone="danger">
            <b>Pagó {money(q.online_paid_cop)} en línea</b>{q.online_paid_at ? ` (${stamp(q.online_paid_at)})` : ''} y no se convirtió sola
            {q.convert_error ? <>: {CONVERT_ERROR[q.convert_error] ?? q.convert_error}</> : null}. Conviértela; el pago no se pierde.
          </Notice>
        )}

        {/* Solo dejó su usuario de WhatsApp y aún no se conoce su chat: conectarlo pegando el enlace de Superchat. */}
        {q.status !== 'cancelled' && !q.phone.trim() && !q.wa_handle_id && <ConnectChat q={q} onDone={r.reload} />}

        {open && !q.online_paid_cop && (me.role === 'admin' || q.created_by === me.id) && <ExpiryReminder q={q} onChanged={r.reload} />}

        {/* Paso 10: el siguiente mensaje para este cliente, redactado por la IA con su conversación y la cotización. */}
        {open && <AiSuggestBox kind="quote" id={q.id} phone={q.phone || null} />}

        {/* ¿Terminó pagando por la web? (mismo celular, actividad y fecha): se ofrece eliminar la cotización. */}
        {open && !q.online_paid_cop && !!q.phone.trim() && data.items.filter((it) => it.experience_id && it.date).map((it) => (
          <PaidOnWebHint key={it.id} phone={q.phone} item={it} onDelete={canDelete ? () => setModal('delete') : null} />
        ))}

        {q.status === 'sold' && (
          <Notice tone="success"><CheckCircle2 className="mr-1 inline size-4" aria-hidden />Vendida {stamp(q.sold_at)}: {n === 1 ? 'se creó la reserva' : `se crearon ${n} reservas`}.</Notice>
        )}
        {sold && <CopyReportButton ids={live.map((b) => b.id)} quoteCode={code} variant="whatsapp" label="Copiar reporte para el grupo" />}

        {/*
          Dos tarjetas del mismo alto: productos (con sus acciones al pie) a la izquierda y «Enviar al cliente» a la derecha. En el celular,
          primero el envío (lo que más se usa) y después los productos.
        */}
        <div className={cx('grid gap-4', sharing && 'lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]')}>
          {sharing && (
            // Las dos tarjetas se estiran al alto de la fila: siempre del mismo tamaño, con sus botones al pie.
            <div className="min-w-0 lg:col-start-2 lg:row-start-1">
              <Share data={data} onSent={r.reload} />
            </div>
          )}

          <section className="flex min-w-0 flex-col rounded-[1.5rem] bg-white shadow-card ring-2 ring-navy/10 lg:col-start-1 lg:row-start-1">
            <header className="flex min-h-14 items-center justify-between gap-2 rounded-t-[1.5rem] border-b-2 border-navy/10 bg-cream/60 px-4 py-2.5">
              <h2 className="font-brand text-lg leading-tight text-navy">Productos</h2>
              <span className="text-sm font-bold text-navy/60">{n} {n === 1 ? 'producto' : 'productos'}</span>
            </header>

            <div className="space-y-3 p-4">
              {/* Cada producto: lo que es (nombre, fecha, personas) a la izquierda; cuánto vale (valor y cómo se calcula) a la derecha. */}
              <ul className="divide-y divide-navy/10">
                {data.items.map((it, i) => {
                  const b = data.bookings.find((x) => x.id === it.booking_id)
                  return (
                    <li key={it.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 py-3 first:pt-0 last:pb-0">
                      <span className="mt-0.5 grid size-6 place-items-center rounded-full bg-sea text-xs font-extrabold text-navy">{i + 1}</span>
                      <div className="min-w-0">
                        <p className="font-bold leading-snug text-ink">{it.name}{!it.product_id && <span className="ml-2 rounded-full bg-slate-100 px-1.5 py-0.5 align-middle text-[10px] font-bold uppercase text-slate-600">libre</span>}</p>
                        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-slate-600">
                          <span className={cx('inline-flex items-center gap-1.5', !it.date && 'font-semibold text-amber-700')}><CalendarDays className="size-4 shrink-0 text-navy/50" aria-hidden />{whenLine(it)}</span>
                          <span className="inline-flex items-center gap-1.5"><Users className="size-4 shrink-0 text-navy/50" aria-hidden />{peopleLine(it)}</span>
                        </div>
                        {it.description && <p className="mt-1 text-sm text-slate-600">{it.description}</p>}
                        {b && (
                          <button type="button" onClick={() => go('reservas', b.id)} className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 text-xs font-bold text-deep hover:underline">
                            Ver la reserva <StatusBadge dict={BOOKING_STATUS} value={b.booking_status} /> {b.payment_status && <StatusBadge dict={PAYMENT_STATUS} value={b.payment_status} />}
                          </button>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-base font-extrabold tabular-nums text-navy">{money(it.total_cop)}</p>
                        <p className="whitespace-nowrap text-xs font-semibold tabular-nums text-slate-500">{priceLine(it, money)}</p>
                        {it.discount_cop > 0 && <p className="whitespace-nowrap text-xs font-bold tabular-nums text-emerald-700">− {money(it.discount_cop)} desc.</p>}
                      </div>
                    </li>
                  )
                })}
              </ul>

              {/* Total y lo que paga para confirmar: dos casillas iguales; la que el cliente paga, resaltada. */}
              <dl className="grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-sky-50 px-3.5 py-2.5 ring-1 ring-inset ring-sea/30">
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Total</dt>
                  <dd className="font-brand text-xl leading-tight tabular-nums text-navy sm:text-2xl">{money(q.total_cop)}</dd>
                  <dd className="text-xs font-semibold text-slate-500">{n} {n === 1 ? 'producto' : 'productos'}</dd>
                </div>
                {sold ? (
                  <div className="rounded-2xl bg-navy px-3.5 py-2.5 text-cream">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-cream/75">Abonado</dt>
                    <dd className="font-brand text-xl leading-tight tabular-nums text-white sm:text-2xl">{money(paidCop)}</dd>
                    <dd className="text-xs font-semibold text-cream/75">{balanceCop > 0 ? `Saldo ${money(balanceCop)}` : 'Pagado completo'}</dd>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-navy px-3.5 py-2.5 text-cream">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-cream/75">{PAY_PLAN_LABEL[plan]} · paga hoy</dt>
                    <dd className="font-brand text-xl leading-tight tabular-nums text-white sm:text-2xl">{money(q.deposit_cop)}</dd>
                    <dd className="text-xs font-semibold text-cream/75">{plan === 'onsite' ? `Todo al guía · ${money(q.total_cop)} · confirma su asistencia en el enlace` : partial ? `Resto ${money(q.total_cop - q.deposit_cop)} al guía` : 'Pago completo'}</dd>
                  </div>
                )}
              </dl>

              {(q.hotel || q.message || q.notes) && (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-2xl bg-cream/50 px-3.5 py-2.5 text-sm">
                  {q.hotel && <><dt className="font-bold text-navy">Hotel</dt><dd className="text-slate-700">{q.hotel}</dd></>}
                  {q.message && <><dt className="font-bold text-navy">Para el cliente</dt><dd className="text-slate-700">{q.message}</dd></>}
                  {q.notes && <><dt className="font-bold text-navy">Nota interna</dt><dd className="text-slate-700">{q.notes}</dd></>}
                </dl>
              )}
            </div>

            {/*
              Acciones al pie de la tarjeta: la principal primero, las de uso diario al lado y, separadas por una línea y en rojo, las delicadas
              (Anular, Eliminar). Todas del mismo alto. En el celular, de a dos y ocupando todo el ancho. Vendida: «Enviar PDF» (opcional: el
              PDF actualizado, con lo abonado y el saldo, al WhatsApp del cliente) y «PDF».
            */}
            {(pdfSend.error || pdfOutcome) && (
              <div className="px-4 pb-3">
                {pdfSend.error ? <Notice tone="danger">{pdfSend.error}</Notice> : pdfOutcome && <Notice tone={pdfOutcome.ok ? 'success' : 'danger'}>{pdfOutcome.text}</Notice>}
              </div>
            )}
            <div className="mt-auto flex flex-col gap-2 rounded-b-[1.5rem] border-t-2 border-navy/10 bg-cream/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="grid grid-cols-2 gap-2 sm:flex">
                {open && <Button variant="primary" className={cx(!!q.online_paid_cop && 'col-span-2')} onClick={() => setModal('convert')}><Wallet className="size-4" aria-hidden /> Confirmar venta</Button>}
                {q.status === 'cancelled' && <Button variant="primary" busy={reopen.busy} onClick={() => void reopen.run()}><RotateCcw className="size-4" aria-hidden /> Reabrir</Button>}
                {open && !q.online_paid_cop && <Button onClick={() => setEditing(true)}><Pencil className="size-4" aria-hidden /> Editar</Button>}
                {q.status === 'sold' && (
                  <Button variant="whatsapp" busy={pdfSend.busy} onClick={() => confirm.ask({ to: whoOf(q), what: 'El PDF actualizado (abonado y saldo), sin mensajes.' }, () => void pdfSend.run())}><MessageCircle className="size-4" aria-hidden /> Enviar PDF</Button>
                )}
                {!open && <a href={data.pdf} target="_blank" rel="noreferrer" className={LINK_BTN_MD}><FileDown className="size-4" aria-hidden /> PDF</a>}
              </div>
              {delicate && (
                <div className="grid grid-cols-2 gap-2 border-t-2 border-dashed border-navy/10 pt-2 sm:flex sm:border-t-0 sm:pt-0">
                  {open && !q.online_paid_cop && <Button variant="danger-ghost" onClick={() => setModal('cancel')}><Ban className="size-4" aria-hidden /> Anular</Button>}
                  {canDelete && <Button variant="danger-ghost" onClick={() => setModal('delete')}><Trash2 className="size-4" aria-hidden /> Eliminar</Button>}
                  {canDeleteTest && <Button variant="danger-ghost" onClick={() => setModal('delete-test')}><Trash2 className="size-4" aria-hidden /> Eliminar (prueba)</Button>}
                </div>
              )}
            </div>
          </section>
        </div>
        {reopen.error && <Notice tone="danger">{reopen.error}</Notice>}
      </div>
      {modal === 'convert' && <ConvertModal data={data} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload() }} />}
      {modal === 'cancel' && <CancelModal q={q} onClose={() => setModal(null)} onDone={() => { setModal(null); r.reload() }} />}
      {confirm.dialog}
      {modal === 'delete' && <DeleteModal id={q.id} code={code} onClose={() => setModal(null)} onDone={() => { setModal(null); go('cotizaciones') }} />}
      {modal === 'delete-test' && <DeleteTestModal id={q.id} code={code} bookings={data.bookings} onClose={() => setModal(null)} onDone={() => { setModal(null); go('cotizaciones') }} />}
    </Page>
  )
}
