import { describe, expect, it } from 'vitest'
import {
  paceAllowance, paceEstimateMinutes, paceLabel, sanitizePace, minutesText,
  autoMap, buildContacts, categoryGroup, cityKey, dayInWords, guessSource, isOptOutText, matchesDates, matchesFilters, normalizePhone, parseConsent,
  parseDate, parseTags, renderTemplate, resolveVariables, sanitizeFilters, sanitizeMapping, templateBlocker, templatePositions, templateWarning, EMPTY_FILTERS,
  type FilterContact,
} from './campaigns'

describe('campañas · lectura de una fila', () => {
  it('normaliza celulares de Colombia y de otros países', () => {
    expect(normalizePhone('300 123 4567')).toBe('+573001234567')
    expect(normalizePhone('+57 300-123-4567')).toBe('+573001234567')
    expect(normalizePhone('573001234567')).toBe('+573001234567')
    expect(normalizePhone('0057 3001234567')).toBe('+573001234567')
    expect(normalizePhone('+1 (305) 555-0100')).toBe('+13055550100')
    expect(normalizePhone('5491123456789')).toBe('+5491123456789')
    expect(normalizePhone('6012345678')).toBeNull() // fijo de Bogotá sin indicativo: no es WhatsApp
    expect(normalizePhone('3.00123E+09')).toBeNull() // Excel lo convirtió a notación científica
    expect(normalizePhone('')).toBeNull()
    expect(normalizePhone('12345')).toBeNull()
  })

  it('lee fechas en los formatos habituales', () => {
    expect(parseDate('2026-12-20')).toBe('2026-12-20')
    expect(parseDate('20/12/2026')).toBe('2026-12-20')
    expect(parseDate('05/12/2026')).toBe('2026-12-05') // día primero, como en Colombia
    expect(parseDate('12/20/2026')).toBe('2026-12-20') // el segundo pasa de 12: es mes/día
    expect(parseDate('20-12-26')).toBe('2026-12-20')
    expect(parseDate('46376')).toBe('2026-12-20') // número de serie de Excel
    expect(parseDate('20 de diciembre de 2026')).toBe('2026-12-20')
    expect(parseDate('sábado 20 de diciembre de 2026')).toBe('2026-12-20')
    expect(parseDate('20 dic 2026')).toBe('2026-12-20')
    expect(parseDate('20 de diciembre', '2026-11-11')).toBe('2026-12-20')
    expect(parseDate('5 de enero', '2026-11-11')).toBe('2027-01-05') // sin año y ya pasó: el próximo
    expect(parseDate('31/02/2026')).toBeNull()
    expect(parseDate('pronto')).toBeNull()
    expect(parseDate('123')).toBeNull()
  })

  it('agrupa ciudades sin tildes y entiende la autorización y las etiquetas', () => {
    expect(cityKey('Bogotá D.C.')).toBe('bogota')
    expect(cityKey('BOGOTA')).toBe('bogota')
    expect(cityKey('Medellín')).toBe('medellin')
    expect(['Sí', 'x', 'Autorizo', '1'].map(parseConsent)).toEqual(['yes', 'yes', 'yes', 'yes'])
    expect(['No', 'no autoriza', '0'].map(parseConsent)).toEqual(['no', 'no', 'no'])
    expect(['', 'tal vez'].map(parseConsent)).toEqual(['unknown', 'unknown'])
    expect(parseTags('vip, interesado; vip |familia')).toEqual(['vip', 'interesado', 'familia'])
  })

  it('relaciona las columnas por su nombre y deja lo desconocido como extra', () => {
    expect(autoMap(['Nombre del cliente', 'Número de WhatsApp', 'Ciudad de origen', 'Fecha de llegada a Cartagena', 'Fecha de salida', 'Tipo de cliente', 'Estado del contacto', 'Observaciones', 'Hotel', '']))
      .toEqual(['name', 'phone', 'city', 'arrival_date', 'departure_date', 'client_type', 'contact_status', 'notes', 'extra', 'ignore'])
    expect(autoMap(['CELULAR', 'Cliente', 'LLEGADA', '¿Autoriza comunicaciones?'])).toEqual(['phone', 'name', 'arrival_date', 'consent'])
    // Un campo va a una sola columna.
    expect(autoMap(['Teléfono', 'Celular'])).toEqual(['phone', 'extra'])
  })

  it('arma los contactos y cuenta lo que no entra', () => {
    const headers = ['Nombre', 'WhatsApp', 'Ciudad', 'Llegada', 'Hotel', 'Autoriza']
    const rows = [
      ['ANA PÉREZ', '300 111 0001', 'Bogotá', '20/12/2026', 'Decameron', 'Sí'],
      ['Ana otra vez', '3001110001', 'Cali', '', '', ''],
      ['Sin número', '', 'Cali', '', '', ''],
      ['Gringo', '+1 305 555 0100', 'Miami', 'mañana', '', 'no'],
      ['', '', '', '', '', ''],
    ]
    const { contacts, issues } = buildContacts(headers, rows, autoMap(headers), '2026-11-11')
    expect(contacts.map((c) => c.phone)).toEqual(['+573001110001', '+13055550100'])
    expect(contacts[0]).toMatchObject({ name: 'ANA PÉREZ', city_key: 'bogota', arrival_date: '2026-12-20', extra: { Hotel: 'Decameron' }, consent: 'yes' })
    expect(issues).toMatchObject({ invalidPhone: 1, duplicates: 1, usNumbers: 1, badDates: 1, consentNo: 1, noName: 0 })
    expect(issues.invalidSamples).toEqual([{ row: 4, value: '(vacío)' }])
  })
})

describe('campañas · segmentos', () => {
  const today = '2026-11-11'
  const at = (arrival: string | null, departure: string | null = null) => ({ arrival_date: arrival, departure_date: departure })

  it('próximos a llegar: desde mañana y dentro de la ventana', () => {
    const f = { dates: 'upcoming' as const, days: 7, from: null, to: null }
    expect(matchesDates(at('2026-11-12'), f, today)).toBe(true)
    expect(matchesDates(at('2026-11-18'), f, today)).toBe(true)
    expect(matchesDates(at('2026-11-19'), f, today)).toBe(false)
    expect(matchesDates(at('2026-11-11'), f, today)).toBe(false)
    expect(matchesDates(at(null), f, today)).toBe(false)
  })

  it('ya llegaron: en Cartagena hoy', () => {
    const f = { dates: 'in_island' as const, days: 5, from: null, to: null }
    expect(matchesDates(at('2026-11-09', '2026-11-14'), f, today)).toBe(true)
    expect(matchesDates(at('2026-11-01', '2026-11-10'), f, today)).toBe(false) // ya salió
    expect(matchesDates(at('2026-11-08'), f, today)).toBe(true) // sin salida: llegó hace 3 días
    expect(matchesDates(at('2026-11-01'), f, today)).toBe(false) // sin salida y hace 10 días
  })

  it('por salir y antiguos', () => {
    expect(matchesDates(at('2026-11-05', '2026-11-12'), { dates: 'leaving', days: 2, from: null, to: null }, today)).toBe(true)
    expect(matchesDates(at('2026-11-05', '2026-11-20'), { dates: 'leaving', days: 2, from: null, to: null }, today)).toBe(false)
    expect(matchesDates(at('2026-09-01', '2026-09-05'), { dates: 'past', days: 30, from: null, to: null }, today)).toBe(true)
    expect(matchesDates(at('2026-10-30'), { dates: 'past', days: 30, from: null, to: null }, today)).toBe(false)
    expect(matchesDates(at('2026-12-20'), { dates: 'range', days: 0, from: '2026-12-15', to: '2026-12-31' }, today)).toBe(true)
  })

  it('combina ciudad, tipo, etiquetas y carga', () => {
    const c: FilterContact = {
      id: '1', phone: '+573001110001', name: 'Ana', city: 'Bogotá', city_key: 'bogota', arrival_date: '2026-11-15', departure_date: null, client_type: 'Familia',
      contact_status: 'Interesado', tags: ['vip'], extra: {}, consent: 'yes', import_id: 'imp1', last_campaign_at: null,
    }
    expect(matchesFilters(c, { ...EMPTY_FILTERS, cities: ['bogota'], tags: ['vip', 'otro'] }, today)).toBe(true)
    expect(matchesFilters(c, { ...EMPTY_FILTERS, cities: ['cali'] }, today)).toBe(false)
    expect(matchesFilters(c, { ...EMPTY_FILTERS, types: ['Pareja'] }, today)).toBe(false)
    expect(matchesFilters(c, { ...EMPTY_FILTERS, imports: ['imp2'] }, today)).toBe(false)
    expect(matchesFilters(c, { ...EMPTY_FILTERS, dates: 'upcoming', days: 7 }, today)).toBe(true)
  })

  it('limpia los filtros que llegan del navegador', () => {
    expect(sanitizeFilters({ dates: 'raro', days: -3, consent: 'todos', cities: ['bogota', 3, 'bogota'], excludeBuyers: false }))
      .toEqual({ ...EMPTY_FILTERS, cities: ['bogota'], excludeBuyers: false })
    expect(sanitizeFilters({ dates: 'upcoming' }).days).toBe(7)
  })
})

describe('campañas · variables y plantillas', () => {
  const contact = { name: 'ANA maría PÉREZ', city: 'Bogotá', arrival_date: '2026-12-19', departure_date: null, client_type: '', contact_status: '', extra: { Hotel: 'Decameron' } }

  it('llena las variables y usa el respaldo cuando falta el dato', () => {
    const mapping = sanitizeMapping([
      { position: 1, source: 'first_name' },
      { position: 2, source: 'arrival_short' },
      { position: 3, source: 'city' },
      { position: 4, source: 'departure_long', fallback: 'tu regreso' },
      { position: 5, source: 'extra:Hotel' },
    ], 5)!
    expect(resolveVariables(mapping, contact)).toEqual({ values: ['Ana', '19 de diciembre', 'Bogotá', 'tu regreso', 'Decameron'], missing: [] })
    const noFallback = sanitizeMapping([{ position: 1, source: 'client_type' }], 1)!
    expect(resolveVariables(noFallback, contact).missing).toEqual([1])
    expect(dayInWords('2026-12-19', true)).toBe('sábado 19 de diciembre')
  })

  it('exige una fuente válida para cada posición', () => {
    expect(sanitizeMapping([{ position: 1, source: 'first_name' }], 2)).toBeNull()
    expect(sanitizeMapping([{ position: 1, source: 'password' }], 1)).toBeNull()
    expect(sanitizeMapping([{ position: 1, source: 'text', text: '  ' }], 1)).toBeNull()
    expect(sanitizeMapping([{ position: 1, source: 'text', text: 'Hola\nmundo' }], 1)).toEqual([{ position: 1, source: 'text', text: 'Hola mundo' }])
  })

  it('arma la vista previa del mensaje', () => {
    expect(renderTemplate('Hola, {{1}}. Tenemos registrada tu llegada para el {{2}}, viajando desde {{3}}.', ['Ana', '19 de diciembre', 'Bogotá']))
      .toBe('Hola, Ana. Tenemos registrada tu llegada para el 19 de diciembre, viajando desde Bogotá.')
    expect(guessSource('Nombre')).toBe('first_name')
    expect(guessSource('fecha de llegada')).toBe('arrival_short')
    expect(guessSource('Hotel', ['Hotel'])).toBe('extra:Hotel')
    // Variables que en Superchat se llaman «Comodín»: se deducen por el texto de alrededor (plantilla seguimiento_llegada_san_andres).
    const body = '¡Hola, {{1}}! 👋\n\nTenemos registrada tu llegada a Cartagena para el {{2}}, viajando desde {{3}}.\n\nY regresas el {{4}}. {{5}}'
    expect([1, 2, 3, 4, 5].map((p) => guessSource('Comodín', [], body, p))).toEqual(['first_name', 'arrival_short', 'city', 'departure_short', null])
  })

  it('deja usar plantillas aprobadas de Marketing o Utilidad (con aviso), nunca de Autenticación', () => {
    expect(categoryGroup('marketing')).toBe('marketing')
    expect(categoryGroup('reservation_update')).toBe('utility')
    expect(categoryGroup('otp')).toBe('authentication')
    expect(templateBlocker({ status: 'approved', category: 'marketing' })).toBeNull()
    expect(templateBlocker({ status: 'approved', category: 'utility' })).toBeNull()
    expect(templateBlocker({ status: 'approved', category: 'reservation_update' })).toBeNull()
    expect(templateBlocker({ status: 'approved', category: 'authentication' })).toMatch(/Autenticación/)
    expect(templateWarning({ category: 'utility' })).toMatch(/Utilidad/)
    expect(templateWarning({ category: 'marketing' })).toBeNull()
    expect(templateBlocker({ status: 'pending', category: 'marketing' })).toMatch(/aprueba/)
    expect(templatePositions({ body: 'Hola {{1}} y {{2}}', variables: [{ position: 1 }], buttons: [{ type: 'quick_reply' }, { type: 'dynamic_url' }] }))
      .toEqual({ body: 2, buttons: 1, total: 3 })
  })
})

describe('campañas · bajas', () => {
  it('reconoce pedidos de baja cortos y no confunde respuestas normales', () => {
    for (const t of ['BAJA', 'Stop', 'No quiero recibir más mensajes', 'no me escriban por favor', 'Darme de baja, gracias']) expect(isOptOutText(t)).toBe(true)
    for (const t of ['no me interesa el velero', 'Hola, ¿cuánto vale?', '', 'baja el precio?']) expect(isOptOutText(t)).toBe(false)
  })
})

describe('campañas · cómo se reparten los mensajes', () => {
  const now = Date.parse('2026-11-11T15:00:00Z')
  it('valida el ritmo que llega del navegador', () => {
    expect(sanitizePace({ mode: 'fast' }, now)).toEqual({ mode: 'fast', minutes: null, batchSize: null, batchEvery: null, startAt: null })
    expect(sanitizePace({ mode: 'spread', minutes: 120 }, now)).toMatchObject({ mode: 'spread', minutes: 120 })
    expect(sanitizePace({ mode: 'spread', minutes: 3 }, now)).toBeNull()
    expect(sanitizePace({ mode: 'batches', batchSize: 50, batchEvery: 15 }, now)).toMatchObject({ batchSize: 50, batchEvery: 15 })
    expect(sanitizePace({ mode: 'batches', batchSize: 50 }, now)).toBeNull()
    expect(sanitizePace({ mode: 'otro' }, now)).toBeNull()
    // Programada: en el pasado cuenta como «ahora»; más de 60 días, no.
    expect(sanitizePace({ mode: 'fast', startAt: '2026-11-11T10:00:00Z' }, now)!.startAt).toBeNull()
    expect(sanitizePace({ mode: 'fast', startAt: '2026-11-12T14:00:00Z' }, now)!.startAt).toBe('2026-11-12T14:00:00.000Z')
    expect(sanitizePace({ mode: 'fast', startAt: '2027-03-01T14:00:00Z' }, now)).toBeNull()
  })

  it('dice en palabras cómo salen y cuánto tardan', () => {
    expect(paceLabel({ mode: 'spread', minutes: 90, batchSize: null, batchEvery: null })).toBe('Repartidos en 1 h 30 min')
    expect(paceLabel({ mode: 'batches', minutes: null, batchSize: 50, batchEvery: 15 })).toBe('Tandas de 50 cada 15 min')
    expect(paceLabel({ mode: 'fast', minutes: null, batchSize: null, batchEvery: null })).toBe('Lo más rápido posible')
    expect(minutesText(1440)).toBe('1 día')
    // 1.200 a 30 por minuto = 40 min; repartidos en 2 h = 120 min; si piden 10 min, manda el máximo (40).
    expect(paceEstimateMinutes(1200, { mode: 'fast', minutes: null, batchSize: null, batchEvery: null }, 30)).toBe(40)
    expect(paceEstimateMinutes(1200, { mode: 'spread', minutes: 120, batchSize: null, batchEvery: null }, 30)).toBe(120)
    expect(paceEstimateMinutes(1200, { mode: 'spread', minutes: 10, batchSize: null, batchEvery: null }, 30)).toBe(40)
    // 200 en tandas de 50 cada 15 min: 4 tandas → 3 esperas de 15 + 2 min de la última.
    expect(paceEstimateMinutes(200, { mode: 'batches', minutes: null, batchSize: 50, batchEvery: 15 }, 30)).toBe(47)
  })

  it('calcula cuántos le tocan a una campaña en cada minuto', () => {
    const base = { pace_minutes: null, batch_size: null, batch_every: null, start_at: '2026-11-11T14:00:00Z', batch_left: 0, next_batch_at: null, total: 600 }
    expect(paceAllowance({ ...base, pace_mode: 'fast' }, now, 30)).toEqual({ n: 30 })
    expect(paceAllowance({ ...base, pace_mode: 'spread', pace_minutes: 120 }, now, 30)).toEqual({ n: 5 })
    expect(paceAllowance({ ...base, pace_mode: 'spread', pace_minutes: 43200, total: 10 }, now, 30)).toEqual({ n: 1 })
    expect(paceAllowance({ ...base, pace_mode: 'fast', start_at: '2026-11-11T16:00:00Z' }, now, 30)).toEqual({ n: 0 })
    const batches = { ...base, pace_mode: 'batches' as const, batch_size: 50, batch_every: 15 }
    expect(paceAllowance(batches, now, 30)).toEqual({ n: 50, newBatch: { left: 50, nextAt: '2026-11-11T15:15:00.000Z' } })
    expect(paceAllowance({ ...batches, batch_left: 20 }, now, 30)).toEqual({ n: 20 })
    expect(paceAllowance({ ...batches, next_batch_at: '2026-11-11T15:10:00Z' }, now, 30)).toEqual({ n: 0 })
  })
})
