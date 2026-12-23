import { experienceById } from '../../src/config/experiences.js'
import { legalPath, policyRules } from '../../src/config/policies.js'
import { formatLongDate, formatTime } from '../../src/lib/dates.js'
import { formatCOP } from '../../src/lib/format.js'
import { balanceDue } from '../../src/lib/pricing.js'
import { SUPERCHAT_APP, superchatLink } from '../../src/lib/superchatLinks.js'
import { env } from './env.js'
import { logIntegration } from './integration-log.js'
import type { BookingRow } from './store.js'

export interface Email {
  subject: string
  html: string
  text: string
}

type Lang = 'es' | 'en'

const NAMES: Record<Lang, Record<string, string>> = {
  es: { parasail: 'Parasail en Cartagena' },
  en: { parasail: 'Parasail in Cartagena' },
}
const SLOTS: Record<Lang, Record<string, string>> = {
  es: { morning: 'Mañana', morning_0530: 'Mañana', morning_0630: 'Mañana', morning_0900: 'Mañana', morning_1100: 'Mañana', afternoon: 'Tarde', afternoon_1400: 'Tarde', afternoon_1600: 'Tarde', afternoon_1730: 'Tarde', sunset: 'Atardecer', night: 'Noche' },
  en: { morning: 'Morning', morning_0530: 'Morning', morning_0630: 'Morning', morning_0900: 'Morning', morning_1100: 'Morning', afternoon: 'Afternoon', afternoon_1400: 'Afternoon', afternoon_1600: 'Afternoon', afternoon_1730: 'Afternoon', sunset: 'Sunset', night: 'Night' },
}

const COPY = {
  es: {
    subject: (exp: string, date: string) => `¡Tu cupo está reservado! · ${exp} · ${date}`,
    hello: (name: string) => `Hola ${name},`,
    intro: (paid: string) => `Recibimos tu pago de ${paid} y tu cupo quedó reservado. Estos son los detalles:`,
    rows: { exp: 'Experiencia', date: 'Fecha', time: 'Horario', people: 'Personas', total: 'Total', paid: 'Pagado hoy', balance: 'Saldo a pagar el día de la experiencia' },
    adults: (n: number) => `${n} ${n === 1 ? 'adulto' : 'adultos'}`,
    children: (n: number) => `${n} ${n === 1 ? 'niño' : 'niños'}`,
    infants: (n: number) => `${n} ${n === 1 ? 'infante' : 'infantes'}`,
    meeting: 'El punto de encuentro exacto se confirma por WhatsApp antes de tu vuelo (Cartagena de Indias, Colombia).',
    cta: 'Escríbenos por WhatsApp',
    policies: 'Política de cancelación',
    terms: 'Términos y condiciones',
    policyNote: (h: number, n: number) =>
      `Si cancelas con ${h} horas o más de anticipación te reembolsamos; con menos tiempo no hay reembolso, y si no asistes se aplica una penalidad del ${n} %.`,
    footer: 'Parasail Cartagena · Cartagena de Indias, Colombia',
    startTime: (t: string) => `salida ${t}`,
  },
  en: {
    subject: (exp: string, date: string) => `Your spot is reserved! · ${exp} · ${date}`,
    hello: (name: string) => `Hi ${name},`,
    intro: (paid: string) => `We received your payment of ${paid} and your spot is reserved. Here are the details:`,
    rows: { exp: 'Experience', date: 'Date', time: 'Time', people: 'People', total: 'Total', paid: 'Paid today', balance: 'Balance due on the day of the experience' },
    adults: (n: number) => `${n} ${n === 1 ? 'adult' : 'adults'}`,
    children: (n: number) => `${n} ${n === 1 ? 'child' : 'children'}`,
    infants: (n: number) => `${n} ${n === 1 ? 'infant' : 'infants'}`,
    meeting: 'The exact meeting point is confirmed on WhatsApp before your flight (Cartagena de Indias, Colombia).',
    cta: 'Message us on WhatsApp',
    policies: 'Cancellation policy',
    terms: 'Terms and conditions',
    policyNote: (h: number, n: number) =>
      `If you cancel ${h} hours or more in advance we refund you; with less notice there is no refund, and if you do not show up a ${n}% penalty applies.`,
    footer: 'Parasail Cartagena · Cartagena de Indias, Colombia',
    startTime: (t: string) => `departure ${t}`,
  },
} as const

/** Escapa texto del cliente antes de ponerlo en HTML (nombre, notas, etc.). */
export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

function timeLabel(b: BookingRow, lang: Lang): string {
  const slot = experienceById(b.experience_id as never)?.slots.find((s) => s.id === b.slot_id)
  const c = COPY[lang]
  const name = SLOTS[lang][b.slot_id] ?? b.slot_id
  if (!slot?.startTime) return name
  return `${name} (${c.startTime(formatTime(slot.startTime, lang))})`
}

function peopleLabel(b: BookingRow, lang: Lang): string {
  const c = COPY[lang]
  return [c.adults(b.adults), ...(b.children > 0 ? [c.children(b.children)] : []), ...(b.infants ? [c.infants(b.infants)] : [])].join(' · ')
}

const table = (rows: [string, string, boolean?][]) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:16px 0">${rows
    .map(
      ([k, v, strong]) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:14px">${esc(k)}</td><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;text-align:right;font-size:14px;${strong ? 'font-weight:700;color:#015ca2' : 'color:#0f172a'}">${esc(v)}</td></tr>`,
    )
    .join('')}</table>`

const shell = (inner: string, footer: string) =>
  `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif"><div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="background:#ffffff;border-radius:16px;border-top:6px solid #f7c304;padding:28px;color:#0f172a;line-height:1.5">${inner}</div><p style="text-align:center;color:#94a3b8;font-size:12px;margin:16px 0 0">${esc(footer)}</p></div></body></html>`

const button = (href: string, label: string) =>
  `<p style="margin:24px 0 0"><a href="${esc(href)}" style="display:inline-block;background:#25d366;color:#052e16;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px">${esc(label)}</a></p>`

/** Textos ya formateados de una reserva (los usan los correos y los mensajes de WhatsApp). */
export function bookingLabels(b: BookingRow, lang: Lang = 'es') {
  return {
    experience: NAMES[lang][b.experience_id] ?? b.experience_id,
    date: formatLongDate(b.date, lang),
    time: timeLabel(b, lang),
    people: peopleLabel(b, lang),
    total: formatCOP(b.total_cop),
    paid: formatCOP(b.amount_due_cop),
    balance: formatCOP(balanceDue(b.total_cop, b.amount_due_cop)),
  }
}

/** Correo para el cliente (en su idioma) y correo para el equipo. */
export function buildPaidEmails(b: BookingRow): { customer: Email; team: Email } {
  const lang: Lang = b.lang === 'en' ? 'en' : 'es'
  const c = COPY[lang]
  const expName = NAMES[lang][b.experience_id] ?? b.experience_id
  const dateLong = formatLongDate(b.date, lang)
  const total = formatCOP(b.total_cop)
  const paid = formatCOP(b.amount_due_cop)
  const balance = formatCOP(balanceDue(b.total_cop, b.amount_due_cop))
  const people = peopleLabel(b, lang)
  const time = timeLabel(b, lang)
  const first = b.holder_name.trim().split(/\s+/)[0] ?? b.holder_name
  const wa = env.whatsappNumber()
  const waHref = wa ? `https://wa.me/${wa}` : undefined
  const site = env.siteUrl()
  const cancelUrl = site ? `${site}${legalPath('cancelacion')}` : undefined
  const termsUrl = site ? `${site}${legalPath('terminos')}` : undefined
  const policyNote = c.policyNote(policyRules.refundCutoffHours, policyRules.noShowPenaltyPercent)
  const policyHtml = `<p style="margin:20px 0 0;color:#64748b;font-size:13px">${esc(policyNote)}${cancelUrl && termsUrl ? ` <a href="${esc(cancelUrl)}" style="color:#015ca2">${esc(c.policies)}</a> · <a href="${esc(termsUrl)}" style="color:#015ca2">${esc(c.terms)}</a>` : ''}</p>`

  const customerHtml = shell(
    `<h1 style="font-size:22px;margin:0 0 12px;color:#015ca2">${esc(c.subject(expName, dateLong).split(' · ')[0] ?? '')}</h1>
<p style="margin:0 0 8px">${esc(c.hello(first))}</p><p style="margin:0">${esc(c.intro(paid))}</p>
${table([[c.rows.exp, expName], [c.rows.date, dateLong], [c.rows.time, time], [c.rows.people, people], [c.rows.total, total], [c.rows.paid, paid], [c.rows.balance, balance, true]])}
<p style="margin:0;color:#64748b;font-size:14px">${esc(c.meeting)}</p>
${policyHtml}
${waHref ? button(waHref, c.cta) : ''}`,
    c.footer,
  )
  const customerText = [
    c.hello(first),
    '',
    c.intro(paid),
    '',
    `${c.rows.exp}: ${expName}`,
    `${c.rows.date}: ${dateLong}`,
    `${c.rows.time}: ${time}`,
    `${c.rows.people}: ${people}`,
    `${c.rows.total}: ${total}`,
    `${c.rows.paid}: ${paid}`,
    `${c.rows.balance}: ${balance}`,
    '',
    c.meeting,
    '',
    policyNote,
    ...(cancelUrl && termsUrl ? [`${c.policies}: ${cancelUrl}`, `${c.terms}: ${termsUrl}`] : []),
    ...(waHref ? ['', `${c.cta}: ${waHref}`] : []),
    '',
    c.footer,
  ].join('\n')

  // Correo del equipo (siempre en español): todo lo necesario para operar y cobrar el saldo.
  const es = COPY.es
  const esExp = NAMES.es[b.experience_id] ?? b.experience_id
  const esDate = formatLongDate(b.date, 'es')
  // El equipo le escribe por Superchat (no por WhatsApp normal).
  const clientChat = superchatLink(b.holder_phone, b.holder_name) ?? `${SUPERCHAT_APP}/inbox`
  const teamSubject = `Nueva reserva pagada · ${b.holder_name} · ${esExp} · ${esDate}`
  const teamRows: [string, string, boolean?][] = [
    ['Cliente', b.holder_name],
    ['WhatsApp', b.holder_phone],
    ['Correo', b.holder_email],
    [es.rows.exp, esExp],
    [es.rows.date, esDate],
    [es.rows.time, timeLabel(b, 'es')],
    [es.rows.people, peopleLabel(b, 'es')],
    [es.rows.total, total],
    ['Pagado en línea', paid],
    ['SALDO A COBRAR EL DÍA', balance, true],
    ['ID de reserva', b.id],
  ]
  const teamHtml = shell(
    `<h1 style="font-size:20px;margin:0 0 4px;color:#015ca2">Nueva reserva pagada</h1><p style="margin:0;color:#64748b">Cupo reservado con el anticipo en línea.</p>${table(teamRows)}${button(clientChat, 'Escribirle al cliente en Superchat')}`,
    'Parasail Cartagena · aviso automático',
  )
  const teamText = [`Nueva reserva pagada`, '', ...teamRows.map(([k, v]) => `${k}: ${v}`), '', `Chat del cliente: ${clientChat}`].join('\n')

  return {
    customer: { subject: c.subject(expName, dateLong), html: customerHtml, text: customerText },
    team: { subject: teamSubject, html: teamHtml, text: teamText },
  }
}

interface SendInput {
  to: string[]
  replyTo?: string[]
  email: Email
  /** Evita duplicados si Bold reintenta el webhook (Resend lo respeta durante 24 h). */
  idempotencyKey: string
}

/** Envía un correo con la API de Resend. Nunca lanza: un fallo de correo no debe afectar al pago ni al webhook. */
async function send({ to, replyTo, email, idempotencyKey, bookingId, audience }: SendInput & { bookingId?: string; audience?: string }): Promise<void> {
  const key = env.resendApiKey()
  if (!key) {
    console.warn('[email] RESEND_API_KEY no configurada: correo no enviado')
    await logIntegration('email', 'error', `Correo ${audience ?? ''} NO enviado: falta RESEND_API_KEY`, { bookingId })
    return
  }
  if (to.length === 0) {
    await logIntegration('email', 'warning', `Correo ${audience ?? ''} NO enviado: no hay destinatarios (${audience === 'al equipo' ? 'falta TEAM_EMAIL' : 'sin correo'})`, { bookingId })
    return
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify({
        from: env.emailFrom(),
        to,
        ...(replyTo && replyTo.length ? { reply_to: replyTo } : {}),
        subject: email.subject,
        html: email.html,
        text: email.text,
      }),
      signal: AbortSignal.timeout(15_000),
    })
    const detail = (await res.text().catch(() => '')).slice(0, 300)
    if (!res.ok) console.error('[email] Resend respondió', res.status, detail)
    await logIntegration('email', res.ok ? 'info' : 'error', `Correo ${audience ?? ''}: ${res.ok ? 'Resend aceptó el envío' : `Resend RECHAZÓ (${res.status})`} → ${to.map((a) => a.replace(/^(.).*(@.*)$/, '$1…$2')).join(', ')}`, {
      bookingId,
      detail: { status: res.status, response: detail, from: env.emailFrom() },
    })
  } catch (e) {
    console.error('[email] envío fallido', e)
    await logIntegration('email', 'error', `Correo ${audience ?? ''} falló al conectar con Resend`, { bookingId, detail: { error: String(e).slice(0, 200) } })
  }
}

/** Avisa al cliente y al equipo cuando una reserva queda pagada. */
export async function sendPaidEmails(b: BookingRow): Promise<void> {
  const { customer, team } = buildPaidEmails(b)
  const teamTo = env.teamEmails()
  await Promise.all([
    send({ to: [b.holder_email], replyTo: teamTo, email: customer, idempotencyKey: `paid-customer-${b.id}`, bookingId: b.id, audience: 'al cliente' }),
    send({ to: teamTo, replyTo: [b.holder_email], email: team, idempotencyKey: `paid-team-${b.id}`, bookingId: b.id, audience: 'al equipo' }),
  ])
}

/** Avisa al equipo que la IA detectó un comprobante de pago en un chat. No es una venta: hay que verificar la plata en el banco. */
export async function sendReceiptEmail(r: { id: string; to: string[]; name: string; contact: string; chat: string | null; amount: string | null; lines: string[] }): Promise<void> {
  const chat = r.chat
  const rows: [string, string, boolean?][] = [['Cliente', `${r.name} · ${r.contact}`, true], ['Detalle', r.lines.join(' · ')]]
  const note = 'Verifica en el banco que el dinero haya llegado antes de confirmar la reserva.'
  await send({
    to: r.to,
    idempotencyKey: `receipt-${r.id}`,
    audience: 'al equipo',
    email: {
      subject: `Comprobante recibido · ${r.name}${r.amount ? ` · ${r.amount}` : ''}`,
      html: shell(`<h1 style="font-size:20px;margin:0 0 4px;color:#015ca2">Comprobante recibido</h1><p style="margin:0;color:#64748b">${note}</p>${table(rows)}${chat ? button(chat, 'Abrir su chat en Superchat') : ''}`, 'Parasail Cartagena · aviso automático'),
      text: ['Comprobante recibido', '', ...rows.map(([k, v]) => `${k}: ${v}`), '', note, ...(chat ? [`Chat: ${chat}`] : [])].join('\n'),
    },
  })
}
