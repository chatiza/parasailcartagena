import { dayInWords, guessSource, normKey } from './campaigns'

/**
 * Llena las variables de una plantilla de WhatsApp con los datos de un cliente potencial (Reservas → Potenciales → «Enviar plantilla»).
 * Se adivina cada variable por su nombre en Superchat («nombre», «experiencia», «fecha de llegada», «pasajeros»…) o por el texto que tiene
 * justo antes en el cuerpo («Hola {{1}}» → nombre; «tu plan de {{2}}» → experiencia; «para el {{3}}» → llegada). Lo que no se pueda adivinar
 * queda vacío para que el asesor lo escriba.
 */

export interface ProspectForTemplate {
  holder_name: string
  plan: string
  plan_date: string | null
  pax: number | null
}

export interface TemplateForFill {
  body: string
  positions: { body: number; buttons: number; total: number }
  variables: { position: number; display_name?: string }[]
}

/** «ANA maría» → «Ana María». */
const pretty = (s: string): string => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())

type Kind = 'first_name' | 'name' | 'plan' | 'pax' | 'arrival_long' | 'arrival_short'

const PLAN = /(experiencia|plan|tour|actividad|producto|servicio|paquete)/
const PAX = /(pasajer|persona|pax|cupos?|viajeros)/

function byName(name: string | undefined): Kind | null {
  const n = normKey(name ?? '')
  if (!n) return null
  if (PAX.test(n)) return 'pax'
  if (PLAN.test(n)) return 'plan'
  if (/^(fecha|dia)( de)?( (llegada|viaje|visita|experiencia|xperiences))?$/.test(n)) return 'arrival_short'
  return null
}

function byContext(body: string, position: number): Kind | null {
  const at = body.search(new RegExp(`\\{\\{\\s*${position}\\s*\\}\\}`))
  if (at < 0) return null
  const prev = body.lastIndexOf('}}', at)
  const start = Math.max(0, at - 40, prev < 0 ? 0 : prev + 2)
  const before = normKey(body.slice(start, at)).split(' ').slice(-3).join(' ')
  if (/(experiencia|plan|tour|actividad|paquete)( de| del| en)?$/.test(before)) return 'plan'
  // «para {{3}} personas»: lo que sigue también cuenta.
  const after = normKey(body.slice(at).replace(/^\{\{\s*\d+\s*\}\}/, '').slice(0, 20)).split(' ')[0] ?? ''
  if (PAX.test(after)) return 'pax'
  return null
}

/** De dónde sale cada posición del cuerpo (null = el asesor la escribe). Los botones con enlace dinámico quedan siempre a mano. */
export function prospectSources(t: TemplateForFill): (Kind | null)[] {
  const out: (Kind | null)[] = []
  for (let pos = 1; pos <= t.positions.total; pos++) {
    if (pos > t.positions.body) {
      out.push(null)
      continue
    }
    const name = t.variables.find((v) => v.position === pos)?.display_name
    const own = byName(name) ?? byContext(t.body, pos)
    if (own) {
      out.push(own)
      continue
    }
    const g = guessSource(name, [], t.body, pos)
    out.push(g === 'first_name' || g === 'name' || g === 'arrival_long' || g === 'arrival_short' ? g : null)
  }
  return out
}

export function prospectValue(kind: Kind | null, p: ProspectForTemplate): string {
  switch (kind) {
    case 'first_name': return pretty(p.holder_name.trim().split(/\s+/)[0] ?? '')
    case 'name': return pretty(p.holder_name.trim())
    case 'plan': return p.plan.trim() || 'Parasail' // único producto: Superchat no lo manda
    case 'pax': return p.pax ? String(p.pax) : ''
    case 'arrival_long': return p.plan_date ? dayInWords(p.plan_date, true) : ''
    case 'arrival_short': return p.plan_date ? dayInWords(p.plan_date, false) : ''
    default: return ''
  }
}

/** Valores sugeridos (en orden de posición) para esta plantilla y este potencial. */
export const fillProspectVariables = (t: TemplateForFill, p: ProspectForTemplate): string[] => prospectSources(t).map((k) => prospectValue(k, p))

export const SOURCE_LABEL: Record<Kind, string> = {
  first_name: 'Nombre', name: 'Nombre completo', plan: 'Experiencia', pax: 'Pasajeros', arrival_long: 'Fecha (con día)', arrival_short: 'Fecha',
}
