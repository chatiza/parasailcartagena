/**
 * Catálogo de alojamientos de Cartagena (hoteles, posadas, hostales, apartamentos, casas): tipos y reglas puras.
 * Todo el equipo busca y agrega; el administrador corrige. La base evita duplicados (compara sin tildes ni mayúsculas).
 */

export type LodgingKind = 'hotel' | 'posada' | 'hostal' | 'apartamento' | 'casa' | 'otro'

export interface Lodging {
  id: string
  name: string
  kind: LodgingKind
  sector: string | null
  address: string | null
  lat: number | null
  lng: number | null
  phone: string | null
  source: 'osm' | 'team'
  active: boolean
  created_at: string
}

export const KIND_LABEL: Record<LodgingKind, string> = { hotel: 'Hotel', posada: 'Posada nativa', hostal: 'Hostal', apartamento: 'Apartamento', casa: 'Casa', otro: 'Otro' }
export const KINDS = Object.keys(KIND_LABEL) as LodgingKind[]

/** Sectores de Cartagena para elegir rápido (se puede escribir otro). */
export const SECTORS = ['Bocagrande', 'Castillogrande', 'El Laguito', 'Centro Histórico', 'Getsemaní', 'San Diego', 'Manga', 'Crespo', 'Marbella', 'La Boquilla / Cielo Mar', 'Barú', 'Islas del Rosario'] as const

/** Cartagena de Indias (con Barú e Islas del Rosario): la base rechaza coordenadas fuera de este recuadro. */
export const inIsland = (lat: number, lng: number): boolean => lat >= 10 && lat <= 10.7 && lng >= -75.9 && lng <= -75.3

/**
 * Ubicación pegada a mano: «10.3997, -75.5514» o un enlace de Google Maps (…/@10.39,-75.55,17z, ?q=10.39,-75.55, ll=…, !3d10.39!4d-75.55).
 * null si no se reconoce o queda fuera de Cartagena. (Los enlaces cortos maps.app.goo.gl no traen coordenadas: hay que abrirlos y copiar
 * el enlace largo o usar «Usar mi ubicación».)
 */
export function parseLocation(text: string): { lat: number; lng: number } | null {
  const t = decodeURIComponent(text.trim())
  const patterns = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /[?&](?:q|ll|query|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/]
  for (const p of patterns) {
    const m = p.exec(t)
    if (m) {
      const lat = Number(m[1])
      const lng = Number(m[2])
      if (Number.isFinite(lat) && Number.isFinite(lng) && inIsland(lat, lng)) return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 }
    }
  }
  return null
}

/** Enlace para verlo en Google Maps: por coordenadas si las tiene; si no, por nombre. */
export const lodgingMapUrl = (l: Pick<Lodging, 'name' | 'lat' | 'lng'>): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.lat !== null && l.lng !== null ? `${l.lat},${l.lng}` : `${l.name}, Cartagena de Indias, Colombia`)}`

/** Igual que la base (lodging_key): para comparar en pantalla sin tildes, mayúsculas, signos ni «Hotel» al inicio. */
export const lodgingKey = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/^\s*(hotel|posada nativa|posada|hostal|hostel|apartamentos|apartahotel|aparta hotel) /, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Tipo sugerido por cómo empieza el nombre («Posada Miss Luz» → posada). */
export function guessKind(name: string): LodgingKind {
  // Sin quitar «Posada»/«Hotel» del inicio (lodgingKey los quita): aquí son justamente lo que indica el tipo.
  const n = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (/^(posada|guest ?house|inn)\b/.test(n)) return 'posada'
  if (/^(hostal|hostel)\b/.test(n)) return 'hostal'
  if (/^(apartamento|apartamentos|aparta ?hotel|apartahotel|apto)\b/.test(n)) return 'apartamento'
  if (/^(casa|cabana|cabanas|villa)\b/.test(n)) return 'casa'
  return 'hotel'
}
