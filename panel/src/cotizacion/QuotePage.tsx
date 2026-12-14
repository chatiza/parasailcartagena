import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarCheck, CalendarDays, CheckCircle2, CreditCard, FileDown, Loader2, MessageCircle, RotateCcw, Users } from 'lucide-react'
import { business } from '../config/business'
import { buildWhatsAppUrl } from '../lib/whatsapp'
import { balanceSentence, payPlanOf } from '../lib/payPlans'
import { copMoney, longDate, moneyStatus, peopleLine, priceLine, quotePdfPath, quoteRef, tokenOf, whenLine, type PublicQuote } from '../lib/quotes'

/**
 * La cotización del cliente (https://<dominio>/cot/<código>; los enlaces de antes, /cotizacion/<código> y /q/<enlace>, también abren): los productos, el total, lo que paga para confirmar, el PDF y el botón para
 * pagar en línea (Bold) o, en «Todo en la actividad», el de «Confirmo mi asistencia» (ahí se separan los cupos). Sin usuario ni contraseña: el enlace es la llave. Al volver de Bold (?pago=1) espera unos segundos a que llegue
 * el aviso del pago y muestra la confirmación.
 */

type Quote = PublicQuote & { can_pay: boolean; can_confirm?: boolean }
type State = { status: 'loading' } | { status: 'ok'; quote: Quote } | { status: 'gone' } | { status: 'error' }

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
// Espacio que no se parte: el valor nunca queda con el «$» en una línea y la cifra en otra.
const money = (n: number): string => `$\u00a0${Math.round(n).toLocaleString('es-CO')}`

function Box({ children, color = 'bg-cream', className }: { children: ReactNode; color?: string; className?: string }) {
  return <section className={cx('rounded-[1.75rem] p-4 shadow-card ring-2 ring-navy sm:p-5', color, className)}>{children}</section>
}

const BANNER: Record<Quote['state'], { title: string; text: string; tone: string } | null> = {
  open: null,
  paid: { title: '¡Recibimos tu pago!', text: 'Tu asesor está confirmando tus cupos y te escribe por WhatsApp en breve.', tone: 'bg-palm' },
  sold: { title: '¡Tu reserva está confirmada!', text: 'Te enviamos los detalles por WhatsApp. ¡Nos vemos en Cartagena!', tone: 'bg-palm' },
  expired: { title: 'Esta cotización venció', text: 'Los precios y cupos pueden cambiar. Pide que la actualicemos y la pagas en este mismo enlace.', tone: 'bg-sun' },
  cancelled: { title: 'Esta cotización ya no está activa', text: 'Si quieres retomarla, escríbenos y te ayudamos.', tone: 'bg-white' },
}

/** «Pedir que me la renueven» (cotización vencida): idle → busy → done (su asesor ya tiene el aviso) o error. */
type RenewAsk = 'idle' | 'busy' | 'done' | 'error'

function Body({ q, waiting, onPay, paying, payError, onConfirm, confirming, renew, onRenew }: {
  q: Quote; waiting: boolean; onPay: () => void; paying: boolean; payError: string | null; onConfirm: () => void; confirming: boolean
  /** Vencida: el pedido de renovación. Sin `onRenew` (el equipo la ve como cliente) no hay botón. */
  renew: RenewAsk; onRenew?: () => void
}) {
  const plan = payPlanOf(q.pay_plan)
  const onsite = plan === 'onsite'
  const partial = q.deposit_cop < q.total_cop
  const ms = moneyStatus(q)
  // «Todo en la actividad» vendida: separó sus cupos sin pagar; paga al guía. Pagada al 100 %: otro aviso (como el PDF de la reserva).
  const banner = q.state === 'sold' && onsite && ms.balance > 0
    ? { title: '¡Tus cupos están separados!', text: `Gracias por confirmar tu asistencia. ${balanceSentence(plan, ms.balance) ?? ''} Si no puedes ir, avísanos por WhatsApp para liberar el cupo.`, tone: 'bg-palm' }
    : q.state === 'sold' && ms.balance === 0
      ? { title: '¡Tu reserva está pagada!', text: 'Pagaste el 100 %: no tienes saldo pendiente. ¡Nos vemos en Cartagena!', tone: 'bg-palm' }
      : BANNER[q.state]
  // Confirmar la asistencia es en dos pasos: el cliente lee a qué se compromete antes de separar los cupos.
  const [asking, setAsking] = useState(false)
  // Vendida, ya es su reserva: el cliente pregunta por «mi reserva N.º 0013», no por una cotización.
  const wa = buildWhatsAppUrl(business.whatsappNumber, `Hola 🪂 Tengo una pregunta sobre mi ${q.state === 'sold' ? 'reserva' : 'cotización'} ${quoteRef(q.code, q.state)}.`)
  return (
    <>
      {waiting && q.state === 'open' && (
        <Box color="bg-white">
          <p role="status" className="flex items-center gap-2 font-brand text-xl text-navy"><Loader2 className="size-5 animate-spin" aria-hidden /> Confirmando tu pago…</p>
          <p className="mt-1 text-sm font-semibold text-navy/75">Esto toma unos segundos. Si ya pagaste, no vuelvas a pagar: esta página se actualiza sola.</p>
        </Box>
      )}
      {banner && (
        <Box color={banner.tone}>
          <p className="flex items-center gap-2 font-brand text-2xl text-navy">{(q.state === 'paid' || q.state === 'sold') && <CheckCircle2 className="size-6" aria-hidden />}{banner.title}</p>
          <p className="mt-1 text-sm font-bold text-navy/80">{banner.text}</p>
          {q.state === 'expired' && (q.renew_requested || renew === 'done' ? (
            <p role="status" className="mt-3 flex items-start gap-2 rounded-2xl bg-white/70 px-3 py-2 text-sm font-extrabold text-navy ring-2 ring-navy">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden /> Listo: {q.seller ? q.seller.split(/\s+/)[0] : 'tu asesor'} ya tiene tu pedido y te escribe por WhatsApp.
            </p>
          ) : onRenew && (
            <>
              <button type="button" onClick={onRenew} disabled={renew === 'busy'} className="btn-primary mt-3 flex w-full items-center justify-center gap-2 disabled:opacity-60">
                {renew === 'busy' ? <><Loader2 className="size-5 animate-spin" aria-hidden /> Enviando…</> : <><RotateCcw className="size-5" aria-hidden /> Pedir que me la renueven</>}
              </button>
              {renew === 'error' && <p role="alert" className="mt-2 text-sm font-bold text-navy">No pudimos enviar tu pedido. Intenta de nuevo o escríbenos con el botón de WhatsApp.</p>}
            </>
          ))}
        </Box>
      )}

      <Box>
        <p className="font-brand text-2xl text-navy">Hola, {q.first_name} 👋</p>
        <p className="mt-1 text-sm font-semibold text-navy/80">
          {q.state === 'sold'
            ? <>Este es el resumen de tu reserva con Parasail Cartagena{q.seller ? <>. Te atiende <b>{q.seller}</b></> : null}.</>
            : <>Esta es tu propuesta de Parasail Cartagena{q.seller ? <>, preparada por <b>{q.seller}</b></> : null}.</>}
          {q.state === 'open' && <> Vigente hasta el <b>{longDate(q.valid_until).toLowerCase()}</b>.</>}
        </p>
        {q.hotel && <p className="mt-1 text-sm font-semibold text-navy/70">Hospedaje: {q.hotel}</p>}
      </Box>

      <section aria-label="Productos" className="space-y-3">
        {q.items.map((it, i) => (
          <article key={i} className="overflow-hidden rounded-[1.5rem] bg-white ring-2 ring-navy shadow-card">
            <div className="p-4">
              <div className="flex items-start gap-3">
                {/* Foto como miniatura a la izquierda (no como portada): la cotización se lee de un vistazo y no se alarga. */}
                {it.photo ? (
                  <span className="relative shrink-0">
                    <img src={it.photo} alt={it.name} loading={i < 3 ? 'eager' : 'lazy'} className="size-20 rounded-2xl object-cover object-[center_35%] ring-2 ring-navy sm:size-24" />
                    <span className="absolute -left-2 -top-2 grid size-7 place-items-center rounded-full bg-sea font-brand text-sm text-navy ring-2 ring-navy">{i + 1}</span>
                  </span>
                ) : (
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-sea font-brand text-navy ring-2 ring-navy">{i + 1}</span>
                )}
                <div className="min-w-0 flex-1">
                  <h2 className="font-brand text-xl leading-tight text-navy">{it.name}</h2>
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-ink"><CalendarDays className="size-4 shrink-0" aria-hidden /> {whenLine(it)}</p>
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-navy/70"><Users className="size-4 shrink-0" aria-hidden /> {peopleLine(it)}</p>
                  {it.description && <p className="mt-1.5 text-sm text-navy/75">{it.description}</p>}
                </div>
              </div>
              <div className="mt-3 flex items-end justify-between gap-2 border-t-2 border-dashed border-navy/10 pt-2">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs font-bold text-navy/60">
                  {priceLine(it, copMoney)}
                  {/* El descuento en una ficha verde (como el PDF): se nota sin competir con el precio. */}
                  {it.discount_cop > 0 && <span className="whitespace-nowrap rounded-full bg-emerald-700 px-2 py-0.5 text-[0.7rem] font-black uppercase tracking-wide text-white">Ahorras {money(it.discount_cop)}</span>}
                </span>
                <b className="shrink-0 whitespace-nowrap font-brand text-xl tabular-nums text-navy">{money(it.total_cop)}</b>
              </div>
            </div>
          </article>
        ))}
      </section>

      <Box color="bg-navy" className="text-cream">
        <div className="flex items-end justify-between gap-3">
          <span className="text-sm font-extrabold uppercase tracking-wide text-cream/70">{q.state === 'sold' && ms.settled && ms.balance === 0 ? 'Total pagado' : 'Total'}</span>
          <b className="font-brand text-3xl tabular-nums text-white">{money(q.total_cop)}</b>
        </div>
        {ms.settled && !(q.state === 'sold' && onsite && ms.paid === 0) ? (
          // Ya pagó algo (vendida o pagada en línea): lo abonado y lo que falta, en vivo.
          <div className="mt-2 space-y-0.5 border-t border-white/15 pt-2 text-sm font-bold">
            <p className="flex justify-between"><span>Abonado</span><span className="tabular-nums text-palm">{money(ms.paid)}</span></p>
            {ms.balance > 0
              ? <p className="flex justify-between"><span>Saldo pendiente · al guía el día de la actividad</span><span className="tabular-nums text-sun">{money(ms.balance)}</span></p>
              : <p className="text-palm">¡Pagado completo!</p>}
          </div>
        ) : q.state === 'sold' && onsite ? (
          <div className="mt-2 space-y-0.5 border-t border-white/15 pt-2 text-sm font-bold">
            <p className="flex justify-between"><span>Pagas al guía el día de la actividad</span><span className="tabular-nums text-sun">{money(ms.balance || q.total_cop)}</span></p>
          </div>
        ) : onsite ? (
          <div className="mt-2 space-y-0.5 border-t border-white/15 pt-2 text-sm font-bold">
            <p className="flex justify-between"><span>Hoy pagas</span><span className="tabular-nums text-sun">{money(0)}</span></p>
            <p className="flex justify-between text-cream/75"><span>Al guía, el día de la actividad</span><span className="tabular-nums">{money(q.total_cop)}</span></p>
          </div>
        ) : partial && (
          <div className="mt-2 space-y-0.5 border-t border-white/15 pt-2 text-sm font-bold">
            <p className="flex justify-between"><span>Para reservar pagas</span><span className="tabular-nums text-sun">{money(q.deposit_cop)}</span></p>
            <p className="flex justify-between text-cream/75"><span>El resto, al guía el día de la actividad</span><span className="tabular-nums">{money(q.total_cop - q.deposit_cop)}</span></p>
          </div>
        )}
      </Box>

      {q.message && (
        <Box color="bg-white">
          <span className="ribbon ribbon-sun !px-4 !py-0.5 !text-xs">Nota de tu asesor</span>
          <p className="mt-2 whitespace-pre-line text-sm font-semibold text-navy/85">{q.message}</p>
        </Box>
      )}

      <div className="space-y-2.5">
        {q.can_pay && (
          <button type="button" onClick={onPay} disabled={paying || waiting} className="btn-cta flex w-full items-center justify-center gap-2 disabled:opacity-60">
            {paying ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <CreditCard className="size-5" aria-hidden />}
            {partial ? `Pagar abono de ${money(q.deposit_cop)}` : `Pagar ${money(q.deposit_cop)} y confirmar`}
          </button>
        )}
        {q.can_confirm && !asking && (
          <button type="button" onClick={() => setAsking(true)} className="btn-cta flex w-full items-center justify-center gap-2">
            <CalendarCheck className="size-5" aria-hidden /> Confirmo mi asistencia
          </button>
        )}
        {q.can_confirm && asking && (
          <Box color="bg-white">
            <p className="font-brand text-xl text-navy">¿Confirmas que vas a asistir?</p>
            <p className="mt-1 text-sm font-semibold text-navy/80">
              Al confirmar separamos tus cupos para {q.items.length === 1 ? whenLine(q.items[0]!).toLowerCase().replace(/\.$/, '') : 'las fechas de tu cotización'}. Hoy no pagas nada: pagas {money(q.total_cop)} al guía el día de la actividad.
              Si no puedes ir, avísanos por WhatsApp para liberar el cupo a otra persona.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={onConfirm} disabled={confirming} className="btn-cta flex items-center justify-center gap-2 disabled:opacity-60">
                {confirming ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <CheckCircle2 className="size-5" aria-hidden />} Sí, confirmo
              </button>
              <button type="button" onClick={() => setAsking(false)} disabled={confirming} className="flex min-h-12 items-center justify-center rounded-full bg-white px-5 font-extrabold text-navy ring-2 ring-navy">Todavía no</button>
            </div>
          </Box>
        )}
        {payError && <p role="alert" className="rounded-2xl bg-white px-3 py-2 text-center text-sm font-bold text-coral-strong ring-2 ring-coral">{payError}</p>}
        <div className="grid gap-2.5 sm:grid-cols-2">
          <a href={quotePdfPath(q.slug)} target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-5 font-extrabold text-navy ring-2 ring-navy shadow-card transition active:translate-y-0.5"><FileDown className="size-5" aria-hidden /> Descargar PDF</a>
          {wa.ok && <a href={wa.url} target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-5 font-extrabold text-navy ring-2 ring-navy shadow-card transition active:translate-y-0.5"><MessageCircle className="size-5" aria-hidden /> Escribir por WhatsApp</a>}
        </div>
        {q.can_pay && <p className="text-center text-xs font-semibold text-cream">Pago seguro con Bold: tarjeta, PSE, Nequi o Bancolombia.</p>}
      </div>
      <p className="text-center text-xs font-semibold text-cream/85">
        {q.state === 'sold' ? `Reserva ${quoteRef(q.code, q.state)}` : q.code}
        {business.policies.terms && <> · <a className="underline" href={business.policies.terms}>Términos</a></>}
        {business.policies.cancellation && <> · <a className="underline" href={business.policies.cancellation}>Cancelación</a></>}
      </p>
    </>
  )
}

export default function QuotePage() {
  const token = tokenOf(window.location.pathname)
  const search = new URLSearchParams(window.location.search)
  const returned = search.get('pago') === '1'
  // «Ver como cliente» desde el panel (?vista=equipo): se ve igual, pero no cuenta como que el cliente la abrió.
  const staff = search.get('vista') === 'equipo'
  const [state, setState] = useState<State>(() => (token ? { status: 'loading' } : { status: 'gone' }))
  const [tick, setTick] = useState(0)
  const [polls, setPolls] = useState(0)
  const [paying, setPaying] = useState(false)
  const [payError, setPayError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [renew, setRenew] = useState<RenewAsk>('idle')
  // La visita se cuenta UNA vez por página abierta: las recargas mientras se confirma el pago no suman visitas.
  const counted = useRef(false)

  useEffect(() => {
    if (!token) return
    const ctl = new AbortController()
    const track = !staff && !counted.current
    fetch(`/api/quote?t=${token}${track ? '' : '&track=0'}`, { signal: ctl.signal })
      .then(async (res) => {
        if (res.status === 404) return setState({ status: 'gone' })
        if (!res.ok) throw new Error(String(res.status))
        counted.current = true
        setState({ status: 'ok', quote: (await res.json()) as Quote })
      })
      .catch(() => {
        if (!ctl.signal.aborted) setState((s) => (s.status === 'ok' ? s : { status: 'error' }))
      })
    return () => ctl.abort()
  }, [token, tick, staff])

  // Volvió de Bold: el aviso del pago llega en segundos. Se consulta cada 4 s durante 1 minuto.
  const waiting = returned && state.status === 'ok' && state.quote.state === 'open' && polls < 15
  useEffect(() => {
    if (!waiting) return
    const t = setTimeout(() => {
      setPolls((n) => n + 1)
      setTick((n) => n + 1)
    }, 4000)
    return () => clearTimeout(t)
  }, [waiting, tick])

  const pay = useCallback(async () => {
    setPaying(true)
    setPayError(null)
    try {
      const res = await fetch(`/api/quote?t=${token}&action=pay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null
      if (!res.ok || !data?.url) {
        setPayError(data?.error === 'quote_expired' ? 'Esta cotización venció. Escríbenos para actualizarla.' : data?.error === 'quote_closed' ? 'Esta cotización ya no se puede pagar.' : 'No pudimos abrir el pago. Intenta de nuevo o escríbenos por WhatsApp.')
        if (data?.error === 'quote_expired' || data?.error === 'quote_closed') setTick((n) => n + 1)
        return
      }
      window.location.assign(data.url)
    } catch {
      setPayError('No pudimos abrir el pago. Revisa tu conexión e intenta de nuevo.')
    } finally {
      setPaying(false)
    }
  }, [token])

  // «Todo en la actividad»: el cliente confirma su asistencia y la cotización se vuelve su reserva (se separan los cupos).
  const confirmAttendance = useCallback(async () => {
    setConfirming(true)
    setPayError(null)
    try {
      const res = await fetch(`/api/quote?t=${token}&action=confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const data = (await res.json().catch(() => null)) as { status?: string; error?: string } | null
      if (!res.ok) {
        setPayError(data?.error === 'sold_out' ? 'Ya no quedan cupos para esa fecha. Escríbenos por WhatsApp y te ayudamos con otra.'
          : data?.error === 'quote_expired' ? 'Esta cotización venció. Escríbenos para actualizarla.'
            : data?.error === 'quote_closed' ? 'Esta cotización ya no está activa.'
              : 'No pudimos confirmar tu asistencia. Intenta de nuevo o escríbenos por WhatsApp.')
      }
      setTick((n) => n + 1)
    } catch {
      setPayError('No pudimos confirmar tu asistencia. Revisa tu conexión e intenta de nuevo.')
    } finally {
      setConfirming(false)
    }
  }, [token])

  // Vencida: «Pedir que me la renueven» → su asesor recibe el aviso por WhatsApp. Si ya no está vencida (la renovaron) o se cerró, se recarga.
  const askRenewal = useCallback(async () => {
    setRenew('busy')
    try {
      const res = await fetch(`/api/quote?t=${token}&action=renew`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const data = (await res.json().catch(() => null)) as { status?: string; error?: string } | null
      if (res.ok) return setRenew('done')
      if (data?.error === 'not_expired' || data?.error === 'quote_closed') {
        setRenew('idle')
        return setTick((n) => n + 1)
      }
      setRenew('error')
    } catch {
      setRenew('error')
    }
  }, [token])

  const ok = state.status === 'ok' ? state.quote : null
  return (
    <div className="waves waves-ocean min-h-dvh bg-ocean pb-10 text-ink">
      <header className="waves waves-navy relative overflow-hidden bg-navy px-4 pb-8 pt-5 text-cream">
        <div className="mx-auto flex max-w-2xl items-start gap-3">
          <img src="/brand/parasail-cartagena-negativo.webp" alt="Parasail Cartagena" width={640} height={376} className="h-14 w-auto shrink-0 sm:h-16" />
          <div className="min-w-0 flex-1 pr-16">
            <span className="ribbon ribbon-sun !px-5 !py-0.5 !text-xs">{ok ? quoteRef(ok.code, ok.state) : 'Cotización'}</span>
            <h1 className="mt-1.5 font-brand text-2xl leading-tight text-white sm:text-3xl">{ok?.state === 'sold' ? 'Tu reserva' : 'Tu cotización'}</h1>
            {ok && <p className="mt-1 text-sm font-bold text-cream/80">Parasail Cartagena</p>}
          </div>
        </div>
      </header>
      {/* «relative z-10»: el encabezado es posicionado (relative) y sin esto se pinta encima del borde de la primera tarjeta. */}
      <main className="relative z-10 mx-auto -mt-4 max-w-2xl space-y-4 px-3 sm:px-4">
        {state.status === 'loading' && <div role="status" className="rounded-[1.75rem] bg-cream p-8 text-center font-brand text-xl text-navy ring-2 ring-navy">Cargando tu cotización…</div>}
        {state.status === 'gone' && (
          <div role="alert" className="rounded-[1.75rem] bg-cream p-6 text-center ring-2 ring-navy shadow-card">
            <p className="font-brand text-2xl text-navy">No encontramos esta cotización</p>
            <p className="mt-2 text-sm font-semibold text-navy/80">Revisa que el enlace esté completo o pídele uno nuevo a tu asesor de Parasail Cartagena.</p>
          </div>
        )}
        {state.status === 'error' && (
          <div role="alert" className="rounded-[1.75rem] bg-cream p-6 text-center ring-2 ring-navy">
            <p className="font-brand text-2xl text-navy">No pudimos cargar la cotización</p>
            <p className="mt-2 text-sm font-semibold text-navy/80">Revisa tu conexión e inténtalo otra vez.</p>
            <button type="button" onClick={() => setTick((t) => t + 1)} className="btn-primary mt-4">Reintentar</button>
          </div>
        )}
        {ok && <Body q={ok} waiting={waiting} onPay={() => void pay()} paying={paying} payError={payError} onConfirm={() => void confirmAttendance()} confirming={confirming}
          renew={renew} onRenew={staff ? undefined : () => void askRenewal()} />}
      </main>
    </div>
  )
}
