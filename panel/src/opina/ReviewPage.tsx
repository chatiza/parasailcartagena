import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Check, Copy, Gift, Loader2, MessageCircle, Star } from 'lucide-react'
import { business } from '../config/business'
import { buildWhatsAppUrl } from '../lib/whatsapp'
import { copMoney, longDate } from '../lib/quotes'
import { percentText, referralMessage, referralShareUrl } from '../lib/referrals'

/**
 * La encuesta después de la experiencia (https://<dominio>/opina/<código>): el cliente califica de 1 a 5 estrellas y, si quiere, deja un
 * comentario. Al terminar, a todos se les ofrece la reseña en Google (la política de Google no deja pedírsela solo a los contentos); si la
 * calificación es baja, se le dice que un asesor le va a escribir (el equipo ya recibió el aviso) y puede escribirnos por WhatsApp.
 * Con Referidos encendido y una calificación buena, recibe su código para recomendarnos y el botón para compartirlo por WhatsApp.
 */

export interface Review {
  code: string; first_name: string; plans: string; visit_date: string; rating: number | null; comment: string | null
  answered: boolean; can_change: boolean; google_url: string | null; alert_below: number
  referral?: { code: string; percent: number; reward_cop: number } | null
}
type State = { status: 'loading' } | { status: 'ok'; review: Review } | { status: 'gone' } | { status: 'error' }

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
/** El código de la dirección: /opina/<código>. */
export const codeOf = (path: string): string => /^\/opina\/([A-Za-z0-9]{8})\/?$/.exec(path)?.[1] ?? ''
export const STAR_LABEL = ['', 'Muy mal', 'Mal', 'Regular', 'Bien', '¡Excelente!'] as const

function Box({ children, color = 'bg-cream', className }: { children: ReactNode; color?: string; className?: string }) {
  return <section className={cx('rounded-[1.75rem] p-4 shadow-card ring-2 ring-navy sm:p-5', color, className)}>{children}</section>
}

function Stars({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div role="radiogroup" aria-label="Tu calificación" className="flex justify-center gap-1.5 sm:gap-2">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} ${n === 1 ? 'estrella' : 'estrellas'}: ${STAR_LABEL[n]}`}
          onClick={() => onChange(n)}
          className="grid size-14 place-items-center rounded-2xl transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sun sm:size-16"
        >
          <Star className={cx('size-11 drop-shadow-sm sm:size-12', n <= value ? 'fill-sun text-navy' : 'fill-white text-navy/40')} strokeWidth={1.8} aria-hidden />
        </button>
      ))}
    </div>
  )
}

/** Referidos: su código, lo que gana cada uno y «Compartir por WhatsApp» (el cliente elige a quién). */
function Recommend({ code, percent, reward }: { code: string; percent: number; reward: number }) {
  const [copied, setCopied] = useState(false)
  const msg = referralMessage(code, percent, business.whatsappNumber)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }
  return (
    <Box color="bg-white" className="text-center">
      <p className="inline-flex items-center gap-2 font-brand text-xl text-navy"><Gift className="size-6" aria-hidden /> Recomiéndanos {reward > 0 ? 'y gana' : 'a tus amigos'}</p>
      <p className="mt-1 text-sm font-semibold text-navy/80">
        {Number(percent) > 0 ? <>Tus amigos tienen <b>{percentText(percent)} de descuento</b> en su primera reserva con tu código</> : <>Comparte tu código con tus amigos</>}
        {reward > 0 ? <> y tú ganas <b>{copMoney(reward)}</b> por cada amigo que viaje con nosotros.</> : '.'}
      </p>
      <div className="mt-3 flex items-center justify-center gap-2">
        <span className="rounded-2xl border-2 border-dashed border-navy bg-cream px-4 py-2 font-brand text-3xl tracking-[0.15em] text-navy" aria-label={`Tu código: ${code}`}>{code}</span>
        <button type="button" onClick={() => void copy()} className="btn-outline inline-flex items-center gap-1.5 !px-3" aria-label="Copiar mi código">
          {copied ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />} {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <a href={referralShareUrl(msg)} target="_blank" rel="noreferrer" className="btn-primary mt-4 inline-flex items-center gap-2">
        <MessageCircle className="size-5" aria-hidden /> Compartir por WhatsApp
      </a>
      {reward > 0 && <p className="mt-2 text-xs font-semibold text-navy/70">Cuando tu amigo viaje, te escribimos para entregarte tu premio.</p>}
    </Box>
  )
}

function Thanks({ r, rating, onChange }: { r: Review; rating: number; onChange: (() => void) | null }) {
  const low = rating < r.alert_below
  const [opening, setOpening] = useState(false)
  const google = async () => {
    setOpening(true)
    try {
      const res = await fetch(`/api/review?c=${r.code}&action=google`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const data = (await res.json().catch(() => null)) as { url?: string | null } | null
      window.location.assign(data?.url ?? r.google_url ?? '/')
    } catch {
      if (r.google_url) window.location.assign(r.google_url)
    } finally {
      setOpening(false)
    }
  }
  const wa = buildWhatsAppUrl(business.whatsappNumber, `Hola 🪂 Les califiqué ${rating}/5 mi experiencia (${r.plans}) y quiero contarles qué pasó.`)
  return (
    <>
      <Box color={low ? 'bg-white' : 'bg-palm'}>
        <p className="font-brand text-2xl text-navy">{low ? `Gracias por contarnos, ${r.first_name}` : `¡Gracias, ${r.first_name}! 🪂`}</p>
        <p className="mt-1 text-sm font-bold text-navy/80">
          {low
            ? 'Sentimos que no haya sido como esperabas. Un asesor de Parasail Cartagena te va a escribir hoy para solucionarlo.'
            : 'Nos alegra muchísimo que lo hayas disfrutado. Tu calificación le llega a todo el equipo.'}
        </p>
        <p className="mt-2 flex items-center gap-1" aria-label={`Tu calificación: ${rating} de 5`}>
          {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={cx('size-5', n <= rating ? 'fill-sun text-navy' : 'fill-white text-navy/30')} aria-hidden />)}
        </p>
        {low && wa.ok && (
          <a href={wa.url} target="_blank" rel="noreferrer" className="btn-primary mt-4 inline-flex items-center gap-2">
            <MessageCircle className="size-5" aria-hidden /> Escríbenos ahora
          </a>
        )}
      </Box>
      {!low && r.referral && <Recommend code={r.referral.code} percent={r.referral.percent} reward={r.referral.reward_cop} />}
      {r.google_url && (
        <Box color={low ? 'bg-cream' : 'bg-white'}>
          <p className="font-brand text-xl text-navy">{low ? 'También puedes dejar tu opinión en Google' : '¿Nos ayudas con una reseña en Google?'}</p>
          {!low && <p className="mt-1 text-sm font-semibold text-navy/80">Toma 30 segundos y ayuda a otros viajeros a encontrarnos.</p>}
          <button type="button" onClick={() => void google()} disabled={opening} className={cx('mt-3 inline-flex items-center gap-2', low ? 'btn-outline' : 'btn-primary')}>
            {opening ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Star className="size-5" aria-hidden />} Escribir mi reseña en Google
          </button>
        </Box>
      )}
      {!low && (
        <Box color="bg-sun">
          <p className="font-brand text-xl text-navy">¿Te quedan días en Cartagena?</p>
          <p className="mt-1 text-sm font-semibold text-navy/80">Mira las demás experiencias de Parasail Cartagena y reserva la siguiente.</p>
          <a href="/" className="btn-deep mt-3 inline-flex">Ver experiencias</a>
        </Box>
      )}
      {onChange && (
        <p className="text-center">
          <button type="button" onClick={onChange} className="text-sm font-extrabold text-cream underline">Cambiar mi calificación</button>
        </p>
      )}
    </>
  )
}

export default function ReviewPage() {
  const code = codeOf(window.location.pathname)
  const [state, setState] = useState<State>(() => (code ? { status: 'loading' } : { status: 'gone' }))
  const [tick, setTick] = useState(0)
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [editing, setEditing] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!code) return
    let off = false
    fetch(`/api/review?c=${code}`)
      .then(async (res) => {
        if (off) return
        if (res.status === 404) return setState({ status: 'gone' })
        if (!res.ok) return setState({ status: 'error' })
        const review = (await res.json()) as Review
        setState({ status: 'ok', review })
        if (review.answered && review.rating) {
          setRating(review.rating)
          setComment(review.comment ?? '')
          setEditing(false)
        }
      })
      .catch(() => !off && setState({ status: 'error' }))
    return () => {
      off = true
    }
  }, [code, tick])

  const send = useCallback(async () => {
    if (!rating) return
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/review?c=${code}&action=rate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rating, comment: comment.trim() }) })
      const data = (await res.json().catch(() => null)) as { error?: string; referral?: Review['referral'] } | null
      if (!res.ok) {
        setError(data?.error === 'review_closed' ? 'Esta encuesta ya se cerró. ¡Gracias por tu calificación!' : 'No pudimos guardar tu calificación. Intenta de nuevo.')
        return
      }
      setState((s) => (s.status === 'ok' ? { status: 'ok', review: { ...s.review, answered: true, rating, comment: comment.trim() || null, referral: data?.referral ?? null } } : s))
      setEditing(false)
    } catch {
      setError('No pudimos guardar tu calificación. Revisa tu conexión e intenta de nuevo.')
    } finally {
      setSending(false)
    }
  }, [code, rating, comment])

  const r = state.status === 'ok' ? state.review : null
  const low = r ? rating > 0 && rating < r.alert_below : false
  return (
    <div className="waves waves-ocean min-h-dvh bg-ocean pb-10 text-ink">
      <header className="waves waves-navy relative overflow-hidden bg-navy px-4 pb-8 pt-5 text-cream">
        <div className="mx-auto flex max-w-xl items-start gap-3">
          <img src="/brand/parasail-cartagena-negativo.webp" alt="Parasail Cartagena" width={640} height={539} className="h-16 w-auto shrink-0 sm:h-20" />
          <div className="min-w-0 flex-1 pr-16">
            <span className="ribbon ribbon-sun !px-5 !py-0.5 !text-xs">Tu opinión</span>
            <h1 className="mt-1.5 font-brand text-2xl leading-tight text-white sm:text-3xl">¿Cómo te fue?</h1>
            <p className="mt-1 text-sm font-bold text-cream/80">Parasail Cartagena</p>
          </div>
        </div>
      </header>
      <main className="relative z-10 mx-auto -mt-4 max-w-xl space-y-4 px-3 sm:px-4">
        {state.status === 'loading' && <div role="status" className="rounded-[1.75rem] bg-cream p-8 text-center font-brand text-xl text-navy ring-2 ring-navy">Cargando…</div>}
        {state.status === 'gone' && (
          <div role="alert" className="rounded-[1.75rem] bg-cream p-6 text-center ring-2 ring-navy shadow-card">
            <p className="font-brand text-2xl text-navy">Este enlace no está activo</p>
            <p className="mt-2 text-sm font-semibold text-navy/80">Revisa que esté completo o escríbenos por WhatsApp.</p>
          </div>
        )}
        {state.status === 'error' && (
          <div role="alert" className="rounded-[1.75rem] bg-cream p-6 text-center ring-2 ring-navy">
            <p className="font-brand text-2xl text-navy">No pudimos cargar la encuesta</p>
            <p className="mt-2 text-sm font-semibold text-navy/80">Revisa tu conexión e inténtalo otra vez.</p>
            <button type="button" onClick={() => setTick((t) => t + 1)} className="btn-primary mt-4">Reintentar</button>
          </div>
        )}
        {r && !editing && r.rating && <Thanks r={r} rating={r.rating} onChange={r.can_change ? () => setEditing(true) : null} />}
        {r && editing && (
          <Box>
            <p className="font-brand text-2xl text-navy">Hola, {r.first_name} 👋</p>
            <p className="mt-1 text-sm font-semibold text-navy/80">
              ¿Cómo te fue en <b>{r.plans || 'tu experiencia'}</b>{r.visit_date ? <> el {longDate(r.visit_date, false).toLowerCase()}</> : null}? Califícanos de 1 a 5 estrellas.
            </p>
            <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); void send() }}>
              <Stars value={rating} onChange={setRating} />
              <p className="h-6 text-center font-brand text-lg text-navy" aria-live="polite">{rating ? STAR_LABEL[rating] : ''}</p>
              <label className="block">
                <span className="text-sm font-extrabold text-navy">{low ? '¿Qué salió mal? Lo vamos a solucionar' : '¿Algo que quieras contarnos? (opcional)'}</span>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  maxLength={1000}
                  rows={3}
                  className="mt-1 w-full rounded-2xl border-2 border-navy/20 bg-white px-3.5 py-2.5 text-base font-semibold text-navy focus:border-navy focus:outline-none"
                  placeholder={low ? 'Cuéntanos qué pasó' : 'Lo mejor, lo que mejorarías…'}
                />
              </label>
              {error && <p role="alert" className="text-sm font-bold text-crab-strong">{error}</p>}
              <button type="submit" disabled={!rating || sending} className="btn-primary inline-flex w-full items-center justify-center gap-2 disabled:opacity-50">
                {sending && <Loader2 className="size-5 animate-spin" aria-hidden />} Enviar mi calificación
              </button>
            </form>
          </Box>
        )}
      </main>
    </div>
  )
}
