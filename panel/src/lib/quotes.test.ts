import { describe, expect, it } from 'vitest'
import { QUOTE_WA_PAY_CHOICE_TEXT, activityWhen, quoteWaValueMessage } from './payPlans'
import { adminState, moneyStatus, clock, itemGross, itemProblem, itemTotal, peopleLine, priceLine, quoteCode, quotePath, quotePdfPath, quoteTotal, quotePdfName, quoteWaIntro, tokenOf, whenLine, copMoney, type QuoteItemInput } from './quotes'

const item = (over: Partial<QuoteItemInput> = {}): QuoteItemInput => ({
  product_id: null, name: 'Cabalgata', description: '', date: '2026-11-21', start_time: '17:00', adults: 2, children: 1, infants: 1, per_person: true, unit_price_cop: 130000, discount_cop: 0, ...over,
})

describe('valor de una cotización (el mismo cálculo que la base)', () => {
  it('por persona: adultos + niños × precio; los infantes no pagan', () => {
    expect(itemGross(item())).toBe(390000)
    expect(itemTotal(item({ discount_cop: 20000 }))).toBe(370000)
  })
  it('precio fijo (hotel, traslado, paquete): no se multiplica por personas', () => {
    expect(itemGross(item({ per_person: false, unit_price_cop: 600000 }))).toBe(600000)
  })
  it('el total suma los productos', () => {
    expect(quoteTotal([item({ discount_cop: 20000 }), item({ per_person: false, unit_price_cop: 600000, children: 0 })])).toBe(970000)
  })
})

describe('qué le falta a un producto', () => {
  const today = '2026-11-13'
  it('nombre, al menos 1 adulto, fecha no pasada y descuento menor que el valor', () => {
    expect(itemProblem(item(), today)).toBeNull()
    expect(itemProblem(item({ name: ' ' }), today)).toMatch(/nombre/)
    expect(itemProblem(item({ adults: 0 }), today)).toMatch(/adulto/)
    expect(itemProblem(item({ date: '2026-11-12' }), today)).toMatch(/pasó/)
    expect(itemProblem(item({ discount_cop: 390000 }), today)).toMatch(/descuento/)
  })
  it('la fecha puede quedar por definir', () => {
    expect(itemProblem(item({ date: '' }), today)).toBeNull()
  })
})

describe('textos', () => {
  it('código, personas, cálculo, fecha y hora', () => {
    expect(quoteCode(7)).toBe('COT-0007')
    expect(quoteCode(12345)).toBe('COT-12345')
    expect(peopleLine({ adults: 2, children: 1, infants: 1 })).toBe('2 adultos · 1 niño · 1 infante')
    expect(peopleLine({ adults: 1, children: 0, infants: 0 })).toBe('1 adulto')
    expect(priceLine({ adults: 2, children: 1, per_person: true, unit_price_cop: 130000 }, copMoney)).toBe('3 personas × $130.000')
    expect(priceLine({ adults: 2, children: 0, per_person: false, unit_price_cop: 600000 }, copMoney)).toBe('Precio del plan')
    expect(clock('17:00')).toBe('5:00 p. m.')
    expect(clock('05:30')).toBe('5:30 a. m.')
    expect(whenLine({ date: '2026-11-21', start_time: '17:00' })).toBe('Sábado 21 de noviembre · 5:00 p. m.')
    expect(whenLine({ date: null, start_time: null })).toBe('Fecha por definir')
  })

  it('el 1.er mensaje: la propuesta con el enlace, corto y con espacios', () => {
    expect(quoteWaIntro('https://x.co/cot/k7p2qx9m')).toBe('¡Listo! Ya tengo tu propuesta 🪂\n\nAquí ves todos los detalles:\nhttps://x.co/cot/k7p2qx9m')
  })

  it('el 3.er mensaje: el valor de ESTA cotización (cuánto hoy y cuánto al guía), en negrita y con espacios', () => {
    expect(quoteWaValueMessage('deposit', 117_000, 390_000)).toBe('Para separar tus cupos solo necesitas un abono de *$117.000* 🌴\n\nEl resto, *$273.000*, lo pagas al guía el día de la actividad.')
    expect(quoteWaValueMessage('deposit', 390_000, 390_000)).toBe('Para confirmar tu reserva pagas *$390.000* 🌴')
    expect(quoteWaValueMessage('commission', 90_000, 390_000)).toBe('Para confirmar tu reserva solo pagas *$90.000* 🌴\n\nEl resto, *$300.000*, lo pagas al guía el día de la actividad.')
    expect(quoteWaValueMessage('onsite', 0, 390_000)).toBe('No tienes que pagar nada por adelantado 🙌\n\nSolo confirma tu asistencia con el botón de tu propuesta y el día de la actividad le pagas *$390.000* al guía.')
    // Al cliente nunca se le dice «comisión».
    for (const p of ['deposit', 'commission', 'onsite'] as const) expect(quoteWaValueMessage(p, 90_000, 390_000)).not.toMatch(/comisi/i)
  })

  it('el 3.er mensaje dice cuándo se le paga al guía según la fecha de la actividad: hoy, mañana o el día de la actividad', () => {
    // Actividad el mismo día del envío: no dice «el día de la actividad», dice «hoy».
    expect(quoteWaValueMessage('commission', 80_000, 500_000, 'today')).toBe('Para confirmar tu reserva solo pagas *$80.000* 🌴\n\nEl resto, *$420.000*, lo pagas hoy al guía, en la actividad.')
    expect(quoteWaValueMessage('commission', 80_000, 500_000, 'tomorrow')).toBe('Para confirmar tu reserva solo pagas *$80.000* 🌴\n\nEl resto, *$420.000*, lo pagas mañana al guía, en la actividad.')
    expect(quoteWaValueMessage('commission', 80_000, 500_000, 'later')).toBe('Para confirmar tu reserva solo pagas *$80.000* 🌴\n\nEl resto, *$420.000*, lo pagas al guía el día de la actividad.')
    expect(quoteWaValueMessage('deposit', 100_000, 500_000, 'tomorrow')).toBe('Para separar tus cupos solo necesitas un abono de *$100.000* 🌴\n\nEl resto, *$400.000*, lo pagas mañana al guía, en la actividad.')
    expect(quoteWaValueMessage('onsite', 0, 500_000, 'today')).toBe('No tienes que pagar nada por adelantado 🙌\n\nSolo confirma tu asistencia con el botón de tu propuesta y hoy, en la actividad, le pagas *$500.000* al guía.')
    expect(quoteWaValueMessage('onsite', 0, 500_000, 'tomorrow')).toContain('y mañana, en la actividad, le pagas *$500.000* al guía.')
    // Si paga todo, no hay resto que mencionar.
    expect(quoteWaValueMessage('deposit', 500_000, 500_000, 'today')).toBe('Para confirmar tu reserva pagas *$500.000* 🌴')
  })

  it('detecta el día de la actividad frente al día del envío (fecha de Colombia)', () => {
    expect(activityWhen(['2026-12-15'], '2026-12-15')).toBe('today')
    expect(activityWhen(['2026-12-16'], '2026-12-15')).toBe('tomorrow')
    expect(activityWhen(['2026-12-17'], '2026-12-15')).toBe('later')
    // Cambio de mes y de año.
    expect(activityWhen(['2027-01-01'], '2026-12-31')).toBe('tomorrow')
    // Dos productos el mismo día cuentan como uno; sin fecha («Por definir») se ignora.
    expect(activityWhen(['2026-12-16', '2026-12-16', '', null], '2026-12-15')).toBe('tomorrow')
    // Fechas distintas, sin fecha o una ya pasada: la frase general.
    expect(activityWhen(['2026-12-15', '2026-12-20'], '2026-12-15')).toBe('later')
    expect(activityWhen([null, ''], '2026-12-15')).toBe('later')
    expect(activityWhen(['2026-12-10'], '2026-12-15')).toBe('later')
  })

  it('sin la plantilla de botones, el 4.º es una pregunta natural (no «responde 1 o 2»)', () => {
    expect(QUOTE_WA_PAY_CHOICE_TEXT).toBe('¿Prefieres pagar desde la web o te ayudo por aquí?')
  })

  it('cada pieza dice algo nuevo: la vista previa del enlace y los mensajes no repiten frases entre sí', async () => {
    const { readFileSync } = await import('node:fs')
    const html = readFileSync('cotizacion.html', 'utf8')
    const og = (p: string) => new RegExp(`property="${p}" content="([^"]+)"`).exec(html)?.[1] ?? ''
    const pieces = [og('og:title'), og('og:description'), quoteWaIntro('https://x.co/cot/k7p2qx9m'), quoteWaValueMessage('deposit', 117_000, 390_000), QUOTE_WA_PAY_CHOICE_TEXT]
    for (const t of pieces) for (const bad of [/tu cotización está lista/i, /revisa tu cotización/i, /reserva en línea/i]) expect(t).not.toMatch(bad)
    // Ninguna frase (de 4 palabras o más) se repite entre dos piezas.
    const phrases = (t: string) => new Set(t.toLowerCase().replace(/[^a-záéíóúñü0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map((_, i, w) => w.slice(i, i + 4).join(' ')).filter((p) => p.split(' ').length === 4))
    const seen = pieces.map(phrases)
    for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) for (const p of seen[i]!) expect(seen[j]!.has(p), `«${p}» se repite`).toBe(false)
  })

  it('el PDF se llama «Cotizacion-0007.pdf» (sin «COT»)', () => {
    expect(quotePdfName('COT-0007')).toBe('Cotizacion-0007.pdf')
    expect(quotePdfName('COT-0007', 'open')).toBe('Cotizacion-0007.pdf')
    // Vendida ya es la reserva del cliente: nada de «Cotización».
    expect(quotePdfName('COT-0013', 'sold')).toBe('Reserva-0013.pdf')
    expect(quotePdfName('COT-1234')).toBe('Cotizacion-1234.pdf')
  })

  it('el enlace del cliente: /cot/<código corto> (y los de antes: /cotizacion/<código> y /q/<64 hex>)', () => {
    expect(tokenOf('/cot/K7P2QX9M')).toBe('K7P2QX9M')
    expect(tokenOf('/cot/k7p2qx9m?pago=1')).toBe('K7P2QX9M')
    for (const bad of ['K7P2QX9', 'K7P2QX9MH', 'K7P2QX90']) expect(tokenOf(`/cot/${bad}`)).toBe('')
    expect(tokenOf('/cotizacion/K7P2QX9M')).toBe('K7P2QX9M') // los enlaces ya enviados siguen abriendo
    expect(tokenOf('/cotizacion/k7p2qx9m?pago=1')).toBe('K7P2QX9M')
    expect(tokenOf('/cotizacion/K7P2QX9MHT')).toBe('K7P2QX9MHT') // los de 10 de antes siguen sirviendo
    expect(tokenOf('/cotizacion/k7p2qx9mht?pago=1')).toBe('K7P2QX9MHT')
    for (const bad of ['K7P2QX9', 'K7P2QX9MH', 'K7P2QX9MHTX', 'K7P2QX90']) expect(tokenOf(`/cotizacion/${bad}`)).toBe('')
    const t = 'ab'.repeat(32)
    expect(tokenOf(`/q/${t}`)).toBe(t)
    expect(tokenOf('/q/123')).toBe('')
    expect(tokenOf('/r/abc')).toBe('')
  })

  it('las direcciones de marca no dicen «api» ni «admin»', () => {
    // En minúscula (más fácil de leer); el código se guarda en mayúscula y abre igual.
    expect(quotePath('K7P2QX9M')).toBe('/cot/k7p2qx9m')
    expect(quotePdfPath('K7P2QX9M')).toBe('/cot/k7p2qx9m.pdf')
    expect(tokenOf(quotePath('K7P2QX9M'))).toBe('K7P2QX9M')
  })
})

describe('estado en el panel', () => {
  const today = '2026-11-13'
  const q = (over: Record<string, unknown>) => ({ status: 'open', valid_until: '2026-11-20', first_viewed_at: null, online_paid_cop: null, ...over })
  it('abierta, vista, vencida, pagó en línea, vendida y anulada', () => {
    expect(adminState(q({}), today)).toBe('open')
    expect(adminState(q({ first_viewed_at: '2026-11-13T10:00:00Z' }), today)).toBe('viewed')
    expect(adminState(q({ valid_until: '2026-11-12' }), today)).toBe('expired')
    expect(adminState(q({ online_paid_cop: 100000, valid_until: '2026-11-12' }), today)).toBe('paid')
    expect(adminState(q({ status: 'sold' }), today)).toBe('sold')
    expect(adminState(q({ status: 'cancelled' }), today)).toBe('cancelled')
  })
})

describe('abonado y saldo (PDF y enlace)', () => {
  it('vendida: lo abonado y el saldo que da la base', () => {
    expect(moneyStatus({ state: 'sold', total_cop: 1600000, paid_cop: 160000, balance_cop: 1440000 })).toEqual({ settled: true, paid: 160000, balance: 1440000 })
  })
  it('pagada completa: saldo 0', () => {
    expect(moneyStatus({ state: 'sold', total_cop: 300000, paid_cop: 300000, balance_cop: 0 }).balance).toBe(0)
  })
  it('abierta sin pagar: no se muestra como pagada', () => {
    expect(moneyStatus({ state: 'open', total_cop: 300000, paid_cop: 0, balance_cop: 300000 }).settled).toBe(false)
  })
  it('sin balance_cop (base vieja): total − pagado', () => {
    expect(moneyStatus({ state: 'paid', total_cop: 300000, paid_cop: 100000 }).balance).toBe(200000)
  })
})
