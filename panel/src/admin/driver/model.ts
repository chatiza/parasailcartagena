import { business } from '../../config/business'
import { experienceById } from '../../config/experiences'
import { daysFromToday, longDay, timeLabel, todayIso } from '../format'
import { PRODUCTS, productLabel, shortName } from '../availability/model'

/**
 * Panel del CONDUCTOR (ruta de recogidas): tipos y reglas puras (hora de recogida sugerida, mensaje de WhatsApp al cliente y la ruta
 * aproximada en Google Maps). La base decide qué reservas ve (sus productos autorizados, sin dinero).
 */

export type PickupStatus = 'pending' | 'picked_up' | 'no_show'

export interface DriverBooking {
  id: string
  date: string
  experience_id: string
  slot_id: string
  start_time: string | null
  turn: string | null
  plan_name: string | null
  holder_name: string
  holder_phone: string
  lodging: string | null
  adults: number
  children: number
  infants: number
  pax: number
  booking_status: string
  pickup_status: PickupStatus
  /** Hora de recogida asignada por el conductor («HH:MM»); null = la sugerida. */
  pickup_time: string | null
  pickup_status_at: string | null
  /** 'empresa' = reserva de la empresa; 'proveedor' = venta que registró un proveedor en su panel (p. ej. Marine Parasail). */
  source?: 'empresa' | 'proveedor'
  /** Quién la vendió (solo en las ventas de proveedores). */
  seller?: string | null
  /** Contacto que anotó el proveedor: número de WhatsApp o @usuario (si es un usuario, no hay celular para el enlace). */
  contact?: string | null
  /** Aviso 1: la noche anterior (confirma hora y lugar). */
  messaged_at: string | null
  /** Aviso 2: «voy en camino», justo antes de recogerlo. */
  onway_at: string | null
}

export interface DriverProfile {
  full_name: string
  email: string | null
  created_at: string
  phone: string | null
  vehicle: string | null
  plate: string | null
  products: { experience_id: string; turns: string[] }[]
}

/** Minutos antes de la salida en que se recoge, si la web no define una hora de recogida aparte (5:30 a. m. → 5:00 a. m.). */
export const PICKUP_LEAD_MIN = 30

const toMin = (hhmm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
const fromMin = (n: number): string => {
  const v = ((n % 1440) + 1440) % 1440
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`
}

/** Hora de la salida de una reserva («HH:MM») o null. */
export const departureOf = (b: Pick<DriverBooking, 'turn' | 'start_time'>): string | null => b.turn ?? (b.start_time && /^\d{1,2}:\d{2}$/.test(b.start_time) ? b.start_time : null)

/** Hora de recogida sugerida: la de la web si existe (parasail: 5:30 p. m.); si no, 30 minutos antes de la salida. */
export function suggestedPickup(experienceId: string, departure: string | null): string | null {
  if (!departure) return null
  const slot = experienceById(experienceId as never)?.slots.find((s) => s.startTime === departure)
  if (slot?.pickupTime) return slot.pickupTime
  const m = toMin(departure)
  return m === null ? null : fromMin(m - PICKUP_LEAD_MIN)
}

/** Hora de recogida de la reserva: la asignada por el conductor o la sugerida. */
export const pickupOf = (b: DriverBooking): string | null => b.pickup_time ?? suggestedPickup(b.experience_id, departureOf(b))

/** Día corto para el mensaje: «hoy», «mañana» o «el jueves 12 de noviembre». */
export function dayForMessage(iso: string, today: string = todayIso()): string {
  const n = daysFromToday(iso, today)
  if (n === 0) return 'hoy'
  if (n === 1) return 'mañana'
  return `el ${longDay(iso).replace(/ de \d{4}$/, '').replace(',', '')}`
}

/** Primer nombre para el saludo («Ana María Pérez» → «Ana»). */
const firstName = (full: string): string => full.trim().split(/\s+/)[0] ?? full

/** «para la experiencia de *Parasail*» (en otros planes, su nombre). */
const experienceOf = (b: Pick<DriverBooking, 'experience_id' | 'plan_name'>): string =>
  (PRODUCTS as readonly string[]).includes(b.experience_id) ? productLabel(b.experience_id) : (b.plan_name?.trim() || 'tu experiencia')

const carOf = (d: Pick<DriverProfile, 'vehicle' | 'plate'>): string => [d.vehicle, d.plate ? `placa ${d.plate}` : null].filter(Boolean).join(' · ')

// ---------------------------------------------------------------------------------------------------------------
// Mensajes EDITABLES: el administrador cambia el texto de cada aviso por producto (Configuración → Conductores). Sin texto guardado se usa
// el EJEMPLO de abajo. Los datos del cliente se ponen solos con las marcas {…}; una línea con {carro} se quita si no hay vehículo.
// ---------------------------------------------------------------------------------------------------------------

/** Textos guardados por el administrador: `${producto}|${aviso}` → texto. */
export type MessageTemplates = Partial<Record<string, string>>
/** Datos del conductor que usa el mensaje (y, si hay, los textos editados). */
export type MessageDriver = Pick<DriverProfile, 'full_name' | 'vehicle' | 'plate'> & { templates?: MessageTemplates }

/** Las marcas que se pueden usar en el texto, con lo que ponen. */
export const MESSAGE_FIELDS: { tag: string; hint: string }[] = [
  { tag: '{nombre}', hint: 'nombre del cliente' },
  { tag: '{conductor}', hint: 'tu nombre (el del conductor)' },
  { tag: '{experiencia}', hint: 'Parasail…' },
  { tag: '{cuando}', hint: '«mañana a las 5:00 a. m.»' },
  { tag: '{hotel}', hint: 'hotel donde se recoge' },
  { tag: '{personas}', hint: '«3 personas»' },
  { tag: '{carro}', hint: 'vehículo y placa (si no hay, la línea no sale)' },
]

const HELLO = 'Hola {nombre} 👋 Soy {conductor}, tu conductor para la experiencia de *{experiencia}* 🚐'

/** Ejemplo de cada aviso (lo que se envía mientras el administrador no lo cambie). */
export function exampleMessage(_experienceId: string, kind: 'night' | 'onway'): string {
  if (kind === 'night')
    return [
      HELLO,
      '',
      'Te recojo *{cuando}* en *{hotel}* ({personas}).',
      '🚘 {carro}',
      '⏰ Por favor estar listos en la entrada 5 minutos antes: salimos puntuales.',
    ].join('\n')
  return [
    HELLO,
    '',
    'Ya voy en camino a *{hotel}*: te recojo *en unos minutos*.',
    'Por favor ya estar listos en la entrada ({personas}) 🙏',
    '🚘 Busca: {carro}',
  ].join('\n')
}

/** El texto que se usa para este producto y aviso: el editado o el ejemplo. */
export const templateFor = (experienceId: string, kind: 'night' | 'onway', templates?: MessageTemplates): string =>
  templates?.[`${experienceId}|${kind}`]?.trim() || exampleMessage(experienceId, kind)

/** Pone los datos del cliente en el texto. Las líneas con {carro} sin vehículo se quitan; las líneas en blanco seguidas se juntan. */
export function fillMessage(template: string, values: Record<string, string>): string {
  const lines = template.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  for (const line of lines) {
    if (/\{carro\}/i.test(line) && !values.carro) continue
    const filled = line.replace(/\{(\w+)\}/g, (m, k: string) => (k.toLowerCase() in values ? values[k.toLowerCase()]! : m))
    if (!filled.trim() && (!out.length || !out[out.length - 1]!.trim())) continue
    out.push(filled.replace(/\s+$/, ''))
  }
  while (out.length && !out[out.length - 1]!.trim()) out.pop()
  return out.join('\n')
}

const valuesFor = (b: DriverBooking, driver: MessageDriver, today: string): Record<string, string> => {
  const time = pickupOf(b)
  return {
    nombre: firstName(b.holder_name),
    conductor: shortName(driver.full_name),
    experiencia: experienceOf(b),
    cuando: `${dayForMessage(b.date, today)}${time ? ` a las ${timeLabel(time)}` : ''}`,
    hotel: b.lodging ?? 'tu hotel',
    personas: `${b.pax} ${b.pax === 1 ? 'persona' : 'personas'}`,
    carro: carOf(driver),
  }
}

/**
 * Aviso 1, «Confirmar recogida» (la noche anterior): quién es, cuándo y dónde lo recoge, el vehículo y que esté puntual. Corto.
 * Se envía desde el WhatsApp del conductor (enlace wa.me con el texto ya escrito). Sin hotel, le pregunta dónde recogerlo.
 */
export function pickupMessage(b: DriverBooking, driver: MessageDriver, today: string = todayIso()): string {
  const text = fillMessage(templateFor(b.experience_id, 'night', driver.templates), valuesFor(b, driver, today))
  return b.lodging ? text : `${text}\n📍 ¿En qué hotel o dirección te recojo?`
}

/** Aviso 2, «Voy en camino» (al salir hacia su hotel): sin hora, para que esté pendiente. */
export function onWayMessage(b: DriverBooking, driver: MessageDriver, today: string = todayIso()): string {
  return fillMessage(templateFor(b.experience_id, 'onway', driver.templates), valuesFor(b, driver, today))
}

/** Los 2 avisos al cliente. */
export type MessageKind = 'night' | 'onway'
/** Nombres de los 2 botones de WhatsApp de cada reserva. */
export const MESSAGE_LABEL: Record<MessageKind, string> = { night: 'Confirmar recogida', onway: 'Voy en camino' }
export const MESSAGE_ICON: Record<MessageKind, string> = { night: '🌙', onway: '🚐' }
export const messageFor = (kind: MessageKind, b: DriverBooking, driver: MessageDriver, today: string = todayIso()): string =>
  kind === 'night' ? pickupMessage(b, driver, today) : onWayMessage(b, driver, today)
export const sentAt = (kind: MessageKind, b: DriverBooking): string | null => (kind === 'night' ? b.messaged_at : b.onway_at)

/** Qué aviso toca: antes del día de la actividad, el de la noche; el mismo día, «voy en camino». */
export const dueKind = (b: Pick<DriverBooking, 'date'>, today: string = todayIso()): MessageKind => (b.date > today ? 'night' : 'onway')

// ---------------------------------------------------------------------------------------------------------------
// Ruta aproximada (Google Maps): las paradas en orden de hora de recogida y, al final, el punto de encuentro.
// ---------------------------------------------------------------------------------------------------------------

/** Google Maps abre hasta 9 paradas intermedias por enlace: una ruta más larga se parte en tramos. */
export const MAX_WAYPOINTS = 9

export interface Stop {
  /** Hotel (o «Sin hotel»), en el orden de la ruta. */
  place: string
  time: string | null
  bookings: DriverBooking[]
  pax: number
}

const placeKey = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Paradas de la ruta: reservas con hotel AÚN pendientes, agrupadas por hotel y ordenadas por hora de recogida. */
export function routeStops(bookings: DriverBooking[]): { stops: Stop[]; withoutHotel: DriverBooking[] } {
  const map = new Map<string, Stop>()
  const withoutHotel: DriverBooking[] = []
  for (const b of bookings) {
    if (b.pickup_status !== 'pending') continue
    if (!b.lodging) {
      withoutHotel.push(b)
      continue
    }
    const k = placeKey(b.lodging)
    const t = pickupOf(b)
    const s = map.get(k) ?? { place: b.lodging, time: t, bookings: [], pax: 0 }
    if (t && (!s.time || t < s.time)) s.time = t
    s.bookings.push(b)
    s.pax += b.pax
    map.set(k, s)
  }
  const stops = [...map.values()].sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99') || a.place.localeCompare(b.place))
  return { stops, withoutHotel }
}

const mapsQuery = (place: string) => (/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(place.trim()) ? place.trim() : `${place}, Cartagena de Indias, Colombia`)

/**
 * Enlaces de Google Maps con la ruta: desde donde está el conductor (sin origen = ubicación actual), por cada hotel en orden y hasta el
 * punto de encuentro. Con más de 9 paradas se parte en tramos (el último termina en el destino; los demás, en la primera parada del siguiente).
 */
/** Coordenadas del catálogo de hoteles por nombre del lugar (tal como quedó en la reserva). */
export type PlaceCoords = Record<string, { lat: number; lng: number }>
const placeOf = (place: string, coords?: PlaceCoords): string => (coords?.[place] ? `${coords[place].lat},${coords[place].lng}` : mapsQuery(place))

/** «a» + el destino, con la contracción del español: «al punto de encuentro», «a la oficina», «a Marine Parasail». */
export const toPlace = (name: string): string => (/^el\s/i.test(name) ? `al ${name.slice(3)}` : `a ${name}`)

export function routeLinks(stops: Stop[], destination: { name: string; query: string } = business.driverMeetingPoint, coords?: PlaceCoords): { label: string; url: string }[] {
  const places = stops.map((s) => placeOf(s.place, coords))
  const office = destination.query
  const out: { label: string; url: string }[] = []
  let i = 0
  let done = false
  while (!done) {
    const chunk = places.slice(i, i + MAX_WAYPOINTS)
    const next = places[i + MAX_WAYPOINTS]
    const last = next === undefined
    done = last
    const params = new URLSearchParams({ api: '1', travelmode: 'driving', destination: last ? office : next })
    if (i > 0) params.set('origin', places[i - 1]!)
    if (chunk.length) params.set('waypoints', chunk.join('|'))
    const n = out.length + 1
    out.push({
      label: last && i === 0 ? 'Abrir la ruta en Google Maps' : last ? `Tramo ${n}: de la parada ${i} ${toPlace(destination.name)}` : `Tramo ${n}: ${i === 0 ? 'hasta' : `de la parada ${i} a`} la parada ${i + chunk.length + 1}`,
      url: `https://www.google.com/maps/dir/?${params.toString()}`,
    })
    // El tramo siguiente arranca en el destino de este (que ya no se repite como parada).
    i += MAX_WAYPOINTS + 1
  }
  return out
}

/** A dónde lleva el conductor a los clientes de un producto: su punto propio (si se configuró) o el punto de encuentro. */
export const destinationFor = (experienceId: string | null | undefined): { name: string; query: string } =>
  (experienceId && business.driverDestinations[experienceId as keyof typeof business.driverDestinations]) || business.driverMeetingPoint

/** Un solo lugar en Google Maps (cómo llegar desde la ubicación actual). */
export const directionsTo = (place: string, coords?: PlaceCoords): string => `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', travelmode: 'driving', destination: placeOf(place, coords) }).toString()}`
