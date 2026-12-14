/* Compartido: lo usan el servidor (PDF y envío), el panel (editor y vista previa) y la página en vivo del contacto. */
/**
 * Reportes a la medida (Comunicación → WhatsApp): el administrador arma los reportes de ventas que quiera — qué productos cubren, qué
 * llevan, qué valores muestran, cuándo salen y a quién. Aquí están la «receta» (productos, bloques, valores), la forma de los datos que
 * entrega la base (`custom_report_data`) y la vista ya calculada que dibujan el PDF y la página en vivo.
 *
 * Un reporte a la medida habla SOLO de ventas: nunca de dónde salieron (anuncios, orígenes, leads) ni de quién compró.
 */

export const PRODUCTS = ['parasail', 'otro'] as const
export type Product = (typeof PRODUCTS)[number]
export const PRODUCT_NAME: Record<Product, string> = { parasail: 'Parasail', otro: 'Otros planes' }
/** Nombre corto para tablas angostas. */
export const PRODUCT_SHORT: Record<Product, string> = { parasail: 'Parasail', otro: 'Otros' }

export const BLOCKS = ['yesterday', 'month', 'by_day', 'by_product', 'upcoming', 'occupancy'] as const
export type Block = (typeof BLOCKS)[number]
export const BLOCK_INFO: Record<Block, { label: string; help: string }> = {
  yesterday: { label: 'Ayer', help: 'Ventas y pasajeros del día anterior.' },
  month: { label: 'El mes', help: 'Acumulado del mes y cómo va frente al mes pasado a la misma fecha.' },
  by_day: { label: 'Día por día', help: 'Gráfica de pasajeros vendidos cada día del mes.' },
  by_product: { label: 'Por producto', help: 'Una fila por producto. Útil cuando el reporte cubre varios.' },
  upcoming: { label: 'Próximas salidas', help: 'Fecha, hora y pasajeros de los próximos 7 días.' },
  occupancy: { label: 'Ocupación de cada salida', help: 'Suma los cupos que registraron los aliados y cuántos quedan libres. Va dentro de «Próximas salidas».' },
}

export type Money = 'none' | 'sale' | 'payout'
export const MONEY_INFO: Record<Money, { label: string; help: string; column: string | null; note: string | null }> = {
  none: { label: 'Sin valores', help: 'Solo ventas, pasajeros y salidas. No se muestra plata.', column: null, note: null },
  sale: { label: 'Precio de venta', help: 'Lo que pagó el cliente, neto de descuentos.', column: 'Valor vendido', note: 'Los valores son el precio de venta, neto de descuentos.' },
  payout: { label: 'Valor a pagar', help: 'Lo que le corresponde al proveedor según su tarifa en Proveedores.', column: 'Valor a pagar', note: 'Los valores son lo que corresponde al proveedor según la tarifa acordada.' },
}

/** 1 = lunes … 7 = domingo. */
export const WEEKDAYS: { n: number; short: string; long: string }[] = [
  { n: 1, short: 'L', long: 'lunes' }, { n: 2, short: 'M', long: 'martes' }, { n: 3, short: 'X', long: 'miércoles' }, { n: 4, short: 'J', long: 'jueves' },
  { n: 5, short: 'V', long: 'viernes' }, { n: 6, short: 'S', long: 'sábado' }, { n: 7, short: 'D', long: 'domingo' },
]

/** «Todos los días», «Lunes a viernes», «Solo los lunes» o la lista. */
export function weekdaysLabel(days: number[]): string {
  const d = [...new Set(days)].filter((n) => n >= 1 && n <= 7).sort((a, b) => a - b)
  if (d.length === 7) return 'Todos los días'
  if (d.join() === '1,2,3,4,5') return 'De lunes a viernes'
  if (d.join() === '6,7') return 'Sábados y domingos'
  const names = d.map((n) => WEEKDAYS[n - 1]!.long)
  // «lunes» ya es plural; «sábado» y «domingo» llevan «s».
  if (names.length === 1) return `Solo los ${names[0]!.endsWith('s') ? names[0] : `${names[0]}s`}`
  return `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`.replace(/^./, (c) => c.toUpperCase())
}

/** «Parasail», «Parasail y Otros planes» o «Todos los productos». */
export function productsLabel(products: readonly Product[]): string {
  const list = PRODUCTS.filter((p) => products.includes(p))
  if (list.length === 0 || list.length === PRODUCTS.length) return 'Todos los productos'
  const names = list.map((p) => PRODUCT_NAME[p])
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`
}

/* ------------------------------------------------------------------ Datos de la base ------------------------------------------------------------------ */

export interface Agg {
  sales: number
  people: number
  /** `null` cuando el reporte no muestra valores. */
  value: number | null
}
export interface Departure {
  date: string
  turn: string | null
  product: Product
  sales: number
  people: number
  /** Cupos registrados por los aliados (solo con el bloque de ocupación). */
  partner_units: number | null
  capacity: number | null
  free: number | null
}
/** Lo que devuelve `custom_report_data(reporte, día)`. Sin nombres, celulares ni orígenes. */
export interface CustomData {
  report: { id: string; name: string; products: Product[]; blocks: Block[]; money: Money; live_link: boolean }
  day: string
  month_from: string
  days_in_month: number
  day_n: number
  yesterday: Agg
  month: Agg
  prev: Agg & { month_from: string; until: string }
  by_day: (Agg & { day: string })[]
  by_product: (Agg & { product: Product })[]
  upcoming: Departure[]
  /** Ventas del mes sin valor a pagar (falta la tarifa del proveedor). */
  value_missing: number
}

/* ------------------------------------------------------------------ Vista ------------------------------------------------------------------ */

export interface DepartureDay {
  date: string
  rows: Departure[]
  people: number
  partner: number
}
export interface CustomView {
  name: string
  day: string
  monthFrom: string
  dayN: number
  daysInMonth: number
  productsLabel: string
  /** El reporte cubre un solo producto (no hace falta decir de cuál es cada fila). */
  single: boolean
  money: Money
  /** Título de la columna de valores; `null` si el reporte no muestra plata. */
  moneyLabel: string | null
  has: Record<Block, boolean>
  yesterday: Agg
  month: Agg
  prev: Agg & { monthFrom: string; until: string }
  /** Cambio en pasajeros frente al mes pasado a la misma fecha (0,2 = +20 %); `null` si el mes pasado no tuvo. */
  vsPrev: number | null
  avgPeople: number
  byDay: (Agg & { day: string })[]
  /** El día con más pasajeros (`null` si no hubo ventas). */
  bestDay: string | null
  byProduct: (Agg & { product: Product; name: string; share: number })[]
  upcoming: DepartureDay[]
  upcomingTotals: { departures: number; people: number; partner: number; from: string; to: string }
  headline: { title: string; lines: string[] }
  valueMissing: number
}

const count = (n: number, one: string, many: string): string => `${n.toLocaleString('es-CO')} ${n === 1 ? one : many}`
const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const monthOf = (iso: string): string => new Intl.DateTimeFormat('es-CO', { month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`))

/** Todo lo que dibujan el PDF y la página en vivo. Puro: sin red ni reloj. */
export function customView(d: CustomData): CustomView {
  const has = Object.fromEntries(BLOCKS.map((b) => [b, d.report.blocks.includes(b)])) as Record<Block, boolean>
  // La ocupación es un detalle de las próximas salidas: sin ellas no hay dónde mostrarla.
  if (!has.upcoming) has.occupancy = false
  const products = PRODUCTS.filter((p) => d.report.products.includes(p))
  const single = products.length === 1
  const totalPeople = d.by_product.reduce((n, x) => n + x.people, 0)
  const best = d.by_day.reduce<{ day: string; people: number } | null>((b, x) => (x.people > (b?.people ?? 0) ? { day: x.day, people: x.people } : b), null)

  const days = new Map<string, DepartureDay>()
  for (const u of d.upcoming) {
    const g = days.get(u.date) ?? { date: u.date, rows: [], people: 0, partner: 0 }
    g.rows.push(u)
    g.people += u.people
    g.partner += u.partner_units ?? 0
    days.set(u.date, g)
  }
  const upcoming = [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
  const totals = { departures: d.upcoming.length, people: d.upcoming.reduce((n, u) => n + u.people, 0), partner: d.upcoming.reduce((n, u) => n + (u.partner_units ?? 0), 0), from: addDays(d.day, 1), to: addDays(d.day, 7) }

  const vsPrev = d.prev.people > 0 ? d.month.people / d.prev.people - 1 : null
  const y = d.yesterday
  const title = y.sales > 0 ? `Ayer: ${count(y.sales, 'venta', 'ventas')} y ${count(y.people, 'pasajero', 'pasajeros')}` : 'Ayer no hubo ventas'
  const pctText = vsPrev === null ? '' : `, ${vsPrev >= 0 ? '+' : '−'}${Math.abs(Math.round(vsPrev * 100)).toLocaleString('es-CO')} % frente a ${monthOf(d.prev.month_from)} a la misma fecha`
  const lines = [
    d.month.sales > 0 ? `En ${monthOf(d.day)} van ${count(d.month.sales, 'venta', 'ventas')} y ${count(d.month.people, 'pasajero', 'pasajeros')}${pctText}.` : `En ${monthOf(d.day)} todavía no hay ventas.`,
  ]
  if (has.upcoming) {
    lines.push(totals.people > 0 ? `En los próximos 7 días hay ${count(totals.departures, 'salida', 'salidas')} con ${count(totals.people, 'pasajero', 'pasajeros')} de Parasail Cartagena.` : 'En los próximos 7 días no hay salidas vendidas por Parasail Cartagena.')
  }

  return {
    name: d.report.name,
    day: d.day,
    monthFrom: d.month_from,
    dayN: d.day_n,
    daysInMonth: d.days_in_month,
    productsLabel: productsLabel(products),
    single,
    money: d.report.money,
    moneyLabel: MONEY_INFO[d.report.money].column,
    has,
    yesterday: d.yesterday,
    month: d.month,
    prev: { sales: d.prev.sales, people: d.prev.people, value: d.prev.value, monthFrom: d.prev.month_from, until: d.prev.until },
    vsPrev,
    avgPeople: d.day_n > 0 ? d.month.people / d.day_n : 0,
    byDay: d.by_day,
    bestDay: best?.day ?? null,
    byProduct: d.by_product.map((x) => ({ ...x, name: PRODUCT_NAME[x.product] ?? x.product, share: totalPeople > 0 ? x.people / totalPeople : 0 })),
    upcoming,
    upcomingTotals: totals,
    headline: { title, lines },
    valueMissing: d.value_missing,
  }
}
