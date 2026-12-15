import { formatCOP } from './format.js'

/**
 * Formas de pago de la cotización (quotes.pay_plan / bookings.pay_plan). En Parasail Cartagena el saldo SIEMPRE lo cobra el guía del operador el día
 * de la actividad; lo que cambia es cuánto paga el cliente para reservar:
 *  - deposit     Abono: un porcentaje del total (o la cifra que escriba el asesor, o todo).
 *  - commission  Solo comisión: paga lo de Parasail Cartagena (precio − neto del operador); el resto, al guía.
 *  - onsite      Todo en la actividad: no paga nada hoy; los cupos se bloquean cuando el cliente confirma su asistencia en el enlace.
 * Todas las frases que ve el cliente salen de aquí (mensaje de WhatsApp, página de la cotización y PDF): así nunca se contradicen.
 */
export type PayPlan = 'deposit' | 'commission' | 'onsite'
export const PAY_PLANS: PayPlan[] = ['deposit', 'commission', 'onsite']
export const isPayPlan = (v: unknown): v is PayPlan => typeof v === 'string' && (PAY_PLANS as string[]).includes(v)
/** Las de antes de la migración (sin pay_plan) son «Abono», como siempre. */
export const payPlanOf = (v: unknown): PayPlan => (isPayPlan(v) ? v : 'deposit')

export const PAY_PLAN_LABEL: Record<PayPlan, string> = {
  deposit: 'Abono',
  commission: 'Solo comisión',
  onsite: 'Todo en la actividad',
}
/** Para el asesor (debajo de los botones del cotizador). */
export const PAY_PLAN_HINT: Record<PayPlan, string> = {
  deposit: 'Paga un porcentaje para reservar; el resto se lo paga al guía del operador el día de la actividad.',
  commission: 'Paga solo la comisión de Parasail Cartagena; el resto se lo paga al guía del operador el día de la actividad.',
  onsite: 'No paga nada hoy: paga todo al guía el día de la actividad. Los cupos se bloquean cuando el cliente confirma su asistencia en el enlace.',
}

/** Quién cobra el resto, en palabras del cliente. */
const GUIDE = 'al guía el día de la actividad'

/** Cómo se paga el resto, en una frase para el cliente (página y PDF). `null` si no queda saldo. */
export function balanceSentence(plan: PayPlan, balance: number): string | null {
  if (balance <= 0) return null
  if (plan === 'onsite') return `Pagas ${formatCOP(balance)} ${GUIDE}.`
  return `El resto (${formatCOP(balance)}) lo pagas ${GUIDE}.`
}

/**
 * Cuándo es la actividad respecto al día en que sale el mensaje (fecha de Colombia): hoy, mañana o más adelante. Con una sola fecha en la
 * cotización se detecta sola; sin fecha, con varias fechas distintas o con una ya pasada, la frase general («el día de la actividad»).
 */
export type ActivityWhen = 'today' | 'tomorrow' | 'later'
const ISO = /^\d{4}-\d{2}-\d{2}$/
const nextDay = (iso: string): string => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + 1)).toISOString().slice(0, 10)
export function activityWhen(dates: readonly (string | null | undefined)[], today: string): ActivityWhen {
  const days = [...new Set(dates.filter((d): d is string => !!d && ISO.test(d)))]
  if (days.length !== 1 || !ISO.test(today)) return 'later'
  if (days[0] === today) return 'today'
  return days[0] === nextDay(today) ? 'tomorrow' : 'later'
}

/** Monto para WhatsApp: en negrita (*$117.000*). */
const bold = (n: number): string => `*${formatCOP(n)}*`

/**
 * El 3.er mensaje del envío por WhatsApp (después de la propuesta y el PDF): cuánto paga hoy y cuánto al guía. Corto y con espacios.
 *   Abono          «Para separar tus cupos solo necesitas un abono de *$117.000* 🌴 ⏎⏎ El resto, *$273.000*, lo pagas al guía el día de la actividad.»
 *   Todo           «Para confirmar tu reserva pagas *$390.000* 🌴»
 *   Solo comisión  «Para confirmar tu reserva solo pagas *$90.000* 🌴 ⏎⏎ El resto, *$300.000*, lo pagas al guía el día de la actividad.»
 *   En la actividad «No tienes que pagar nada por adelantado 🙌 ⏎⏎ Solo confirma tu asistencia con el botón de tu propuesta y …»
 * Cuándo se le paga al guía sale de la fecha de la actividad (`when`, ver activityWhen): si es hoy, «hoy, en la actividad»; si es
 * mañana, «mañana, en la actividad»; más adelante, «el día de la actividad» (pedido de Jaider, 15-dic-2026).
 */
export function quoteWaValueMessage(plan: PayPlan, deposit: number, total: number, when: ActivityWhen = 'later'): string {
  const day = when === 'today' ? 'hoy, en la actividad,' : when === 'tomorrow' ? 'mañana, en la actividad,' : 'el día de la actividad'
  if (plan === 'onsite') return `No tienes que pagar nada por adelantado 🙌\n\nSolo confirma tu asistencia con el botón de tu propuesta y ${day} le pagas ${bold(total)} al guía.`
  if (deposit >= total) return `Para confirmar tu reserva pagas ${bold(total)} 🌴`
  const rest = when === 'later'
    ? `\n\nEl resto, ${bold(total - deposit)}, lo pagas al guía el día de la actividad.`
    : `\n\nEl resto, ${bold(total - deposit)}, lo pagas ${when === 'today' ? 'hoy' : 'mañana'} al guía, en la actividad.`
  if (plan === 'commission') return `Para confirmar tu reserva solo pagas ${bold(deposit)} 🌴${rest}`
  return `Para separar tus cupos solo necesitas un abono de ${bold(deposit)} 🌴${rest}`
}

/** El 4.º mensaje cuando la plantilla con botones («En línea» / «Transferencia») no está puesta o Meta aún no la aprueba. */
export const QUOTE_WA_PAY_CHOICE_TEXT = '¿Prefieres pagar desde la web o te ayudo por aquí?'

/**
 * Después de los datos de la cuenta (al tocar «Transferencia») sale la plantilla de Superchat «02: Pago mensaje»; este es su texto, por si
 * Superchat no la entrega al leerla.
 */
export const TRANSFER_AFTER_TEXT = '🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.'
/** Si la plantilla con los datos no está puesta o no sale: el asesor se los manda (le llega el aviso). */
export const TRANSFER_PENDING_MESSAGE = '¡Listo! En un momento te comparto los datos para la transferencia.'
