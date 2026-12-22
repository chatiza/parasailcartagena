import { describe, expect, it } from 'vitest'
import { matchProducts, phoneForForm, quotePrefillOf, realName, salePrefillOf, splitName } from './prospectSale'

/** «Vender» desde un potencial: cómo se arman los datos del formulario a partir de lo que llegó de Superchat. */

const PRODUCTS = [
  { id: 'cab', name: 'Cabalgata', price_cop: 130000, times: ['05:00', '17:00'] },
  { id: 'pad', name: 'Paddle nocturno', price_cop: 210000, times: ['18:15'] },
  { id: 'vam', name: 'Velero al amanecer', price_cop: 150000, times: ['05:00'] },
]
const base = { id: 'p1', holder_name: 'Ana Pérez', holder_phone: '+573001112233', wa_username: null, plan: 'Cabalgata', plan_date: '2030-01-20', pax: 4, notes: null, note: null }

describe('nombre del potencial', () => {
  it('separa nombre y apellidos', () => {
    expect(splitName('Ana')).toEqual({ first: 'Ana', last: '' })
    expect(splitName('Ana Pérez')).toEqual({ first: 'Ana', last: 'Pérez' })
    expect(splitName('Ana Pérez Gómez')).toEqual({ first: 'Ana', last: 'Pérez Gómez' })
    expect(splitName('  Juan  Carlos Pérez Gómez ')).toEqual({ first: 'Juan Carlos', last: 'Pérez Gómez' })
    expect(splitName('')).toEqual({ first: '', last: '' })
  })

  it('lo que Superchat pone cuando no hay nombre no se copia como nombre', () => {
    expect(realName(base)).toBe('Ana Pérez')
    expect(realName({ ...base, holder_name: 'Sin nombre' })).toBe('')
    expect(realName({ ...base, holder_name: '+573001112233' })).toBe('')
    expect(realName({ ...base, holder_name: '@anap', wa_username: '@anap' })).toBe('')
    expect(realName({ ...base, holder_name: '300 111 2233', holder_phone: '' })).toBe('')
  })
})

describe('celular', () => {
  it('uno colombiano va sin +57 (como lo escribe el equipo); los demás con su indicativo', () => {
    expect(phoneForForm('+573001112233')).toBe('3001112233')
    expect(phoneForForm('+15551234567')).toBe('+15551234567')
    expect(phoneForForm('')).toBe('')
  })
})

describe('experiencia → producto del catálogo', () => {
  it('reconoce el producto sin importar tildes ni mayúsculas, y varios a la vez', () => {
    expect(matchProducts('cabalgata', PRODUCTS)).toEqual(['cab'])
    expect(matchProducts('Paddle', PRODUCTS)).toEqual(['pad'])
    expect(matchProducts('Velero, Cabalgata', PRODUCTS)).toEqual(['vam', 'cab'])
    expect(matchProducts('Cabalgata y paddle nocturno', PRODUCTS)).toEqual(['cab', 'pad'])
    expect(matchProducts('Cabalgata, cabalgata', PRODUCTS)).toEqual(['cab'])
  })

  it('si no hay o hay dos posibles, no adivina', () => {
    expect(matchProducts('Snorkel', PRODUCTS)).toEqual([])
    expect(matchProducts('', PRODUCTS)).toEqual([])
    expect(matchProducts('Velero', [...PRODUCTS, { id: 'vat', name: 'Velero al atardecer', price_cop: 1, times: [] }])).toEqual([])
  })
})

describe('datos para el formulario', () => {
  it('«Registrar venta»: nombre, celular, producto con su precio, horario único y pasajeros como adultos', () => {
    expect(salePrefillOf(base, PRODUCTS)).toEqual({
      prospect: { id: 'p1', name: 'Ana Pérez', plan: 'Cabalgata', planDate: '2030-01-20', pax: 4, notes: null },
      first: 'Ana', last: 'Pérez', phone: '3001112233', productId: 'cab', price: '130000', time: '', adults: 4, date: '2030-01-20', document: '',
    })
    expect(salePrefillOf({ ...base, plan: 'Paddle' }, PRODUCTS)).toMatchObject({ productId: 'pad', price: '210000', time: '18:15' })
    // Sin experiencia reconocida, sin pasajeros y sin nombre: el asesor elige y escribe.
    expect(salePrefillOf({ ...base, holder_name: 'Sin nombre', plan: 'Snorkel', pax: null }, PRODUCTS)).toMatchObject({ first: '', last: '', productId: '', price: '', adults: 1 })
  })

  it('«Cotizar»: un producto por cada experiencia reconocida; sin ninguna, uno vacío', () => {
    const q = quotePrefillOf({ ...base, plan: 'Cabalgata, Velero' }, PRODUCTS)
    expect(q).toMatchObject({ first: 'Ana', last: 'Pérez', phone: '3001112233', prospect: { id: 'p1' } })
    expect(q.items!.map((i) => [i.productId, i.name, i.price, i.time, i.adults])).toEqual([['cab', 'Cabalgata', '130000', '', 4], ['vam', 'Velero al amanecer', '150000', '05:00', 4]])
    const none = quotePrefillOf({ ...base, plan: 'Snorkel', pax: 2 }, PRODUCTS)
    expect(none.items!.map((i) => [i.productId, i.adults])).toEqual([['', 2]])
  })

  it('sin experiencia (Parasail solo pide fecha y personas): usa el único producto; con varios no adivina', () => {
    const one = [{ id: 'par', name: 'Parasail', price_cop: 250000, times: ['09:00', '11:00'] }]
    expect(salePrefillOf({ ...base, plan: '' }, one)).toMatchObject({ productId: 'par', price: '250000', time: '', adults: 4 })
    expect(quotePrefillOf({ ...base, plan: '' }, one).items!.map((i) => [i.productId, i.price, i.adults])).toEqual([['par', '250000', 4]])
    expect(salePrefillOf({ ...base, plan: '' }, PRODUCTS)).toMatchObject({ productId: '' })
  })

  it('nombre y apellido de Superchat, documento y fecha pasan a la venta y a la cotización; una fecha pasada no', () => {
    const p = { ...base, holder_name: 'Ana María Pérez', first_name: 'Ana María', last_name: 'Pérez', document: '1020304050' }
    expect(salePrefillOf(p, PRODUCTS)).toMatchObject({ first: 'Ana María', last: 'Pérez', document: '1020304050', date: '2030-01-20' })
    const q = quotePrefillOf(p, PRODUCTS)
    expect(q).toMatchObject({ first: 'Ana María', last: 'Pérez', document: '1020304050' })
    expect(q.items![0]!.date).toBe('2030-01-20')
    // Corregido en la ficha del panel: manda la ficha. Sin documento queda vacío (es opcional).
    expect(quotePrefillOf({ ...p, holder_name: 'Luisa Gómez', document: null, plan_date: '2020-01-01' }, PRODUCTS)).toMatchObject({ first: 'Luisa', last: 'Gómez', document: '', items: [{ date: '' }] })
  })

  it('«Cotizar» a quien escribe sin mostrar su número: su usuario de WhatsApp y su chat de Superchat', () => {
    const q = quotePrefillOf({ ...base, holder_name: 'ana.sai', holder_phone: '', wa_username: '@ana.sai', wa_handle_id: 'ch_AnaSai01' }, PRODUCTS)
    expect(q).toMatchObject({ first: '', phone: '', waUsername: 'ana.sai', waHandleId: 'ch_AnaSai01' })
    expect(quotePrefillOf(base, PRODUCTS)).not.toHaveProperty('waUsername')
  })
})
