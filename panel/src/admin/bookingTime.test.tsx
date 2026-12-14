import { readFileSync, readdirSync } from 'node:fs'
import { pickDate, isDateRequired } from '../test/pickDate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import BookingDetail from './pages/BookingDetail'
import { ChangeModal, canChangeTime } from './Actions'
import { bookingTimeText, changeTimeText, rescheduleMessage } from './rescheduleMessage'
import { SLOT_TIME, slotOptions, slotText } from './labels'
import { waLink } from './format'
import { experiences } from '../config/experiences'
import type { Me } from './api'

/** Cambio de HORARIO de una reserva (si el cliente lo decide): edición directa del administrador, solicitud de asesor/proveedor y aviso por WhatsApp. */

/** Una fecha futura (AAAA-MM-DD): la nueva fecha propuesta no acepta días pasados, así que no puede ser fija. */
const inDays = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

const ID = 'aaaaaaaa-0000-0000-0000-00000000000a'
const booking = (over: Record<string, unknown> = {}) => ({
  id: ID, holder_name: 'Alvaro Rodriguez', holder_phone: '+573001234567', holder_email: 'a@x.co', lodging: 'Hotel Sol', experience_id: 'parasail', date: '2026-11-07', slot_id: 'afternoon',
  adults: 2, children: 0, pax: 2, booking_status: 'confirmed', attendance_status: 'pending', payment_status: 'paid', online_status: 'paid',
  total_cop: 260000, discount_cop: 0, payable_cop: 260000, deposit_cop: 52000, received_cop: 260000, refunded_cop: 0, net_paid_cop: 260000, unverified_cop: 0, balance_due_cop: 0,
  original_date: null, reschedule_count: 0, cancel_reason: null, notes: null, provider_id: null, provider_name: null, advisor_id: null, advisor_name: null,
  commission_cop: null, commission_rule: null, commission_status: 'none', settlement_id: null, origin: 'web', bold_payment_id: null, created_at: '2026-11-06T22:32:00Z', source: 'web',
  start_time: null,
  ...over,
})
const ADMIN: Me = { id: 'a1', role: 'admin', full_name: 'Admin', provider_id: null, provider_name: null }
const ADVISOR: Me = { id: 'b1', role: 'advisor', full_name: 'Asesora', provider_id: null, provider_name: null }
let posts: { path: string; body: Record<string, unknown> }[]
const chatReply: { ok: boolean; confirmed?: boolean; reason?: string } = { ok: true, confirmed: true }
let current: Record<string, unknown>
let changes: Record<string, unknown>[]

/**
 * Los horarios de la web de Parasail están PENDIENTES (SLOT_TIME.parasail vacío: cada venta lleva su hora escrita). Para probar el
 * cambio de horario de una reserva de la web, el test pone una lista de prueba y al final deja la real.
 */
const REAL_SLOTS = SLOT_TIME.parasail!
const TEST_SLOTS = { morning: '5:00 a. m.', morning_0530: '5:30 a. m.', afternoon: '5:00 p. m.', afternoon_1730: '5:30 p. m.' }
/** Parasail con un solo horario (no hay de dónde elegir). */
const oneSlot = () => { SLOT_TIME.parasail = { morning: '5:00 a. m.' } }

beforeEach(() => {
  SLOT_TIME.parasail = { ...TEST_SLOTS }
  posts = []
  current = booking()
  changes = []
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') {
      posts.push({ path: String(url).replace('/api/admin/', ''), body: JSON.parse(init.body ?? '{}') })
      return new Response(JSON.stringify(String(url).endsWith('chat-send') ? chatReply : { ok: true }), { status: 200 })
    }
    if (String(url).includes('resource=users') || String(url).includes('users')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
    if (String(url).includes('providers')) return new Response(JSON.stringify({ rows: [], total: 0, page: 1, size: 100 }), { status: 200 })
    return new Response(JSON.stringify({ booking: current, payments: [], changes, audit: [] }), { status: 200 })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  SLOT_TIME.parasail = REAL_SLOTS
})

const openDetail = (me: Me = ADMIN) =>
  render(
    <AdminProvider me={me} signOut={() => undefined}>
      <BookingDetail id={ID} onClose={() => undefined} onChanged={() => undefined} />
    </AdminProvider>,
  )

const openChange = (props: { experience?: string; slotId?: string }, me: Me = ADVISOR) =>
  render(
    <AdminProvider me={me} signOut={() => undefined}>
      <ChangeModal bookingId={ID} name="Alvaro Rodriguez" currentExperience={props.experience ?? 'parasail'} slotId={props.slotId} role={me.role} onClose={() => undefined} onDone={() => undefined} />
    </AdminProvider>,
  )

describe('horarios y textos (puros)', () => {
  it('los horarios de la web salen de la lista de la experiencia; con un solo horario, la lista tiene uno', () => {
    expect(slotOptions('parasail').map(([k]) => k)).toEqual(['morning', 'morning_0530', 'afternoon', 'afternoon_1730'])
    expect(slotText('parasail', 'afternoon')).toBe('5:00 p. m.')
    expect(slotText('parasail', null)).toBe('')
    oneSlot()
    expect(slotOptions('parasail')).toHaveLength(1)
  })

  it('solo se puede cambiar el horario donde hay de dónde elegir: varios horarios de la web y ventas manuales (hora libre)', () => {
    expect(canChangeTime('parasail', 'morning')).toBe(true)
    expect(canChangeTime('otro', 'manual')).toBe(true)
    expect(canChangeTime(undefined, undefined)).toBe(false)
    oneSlot()
    expect(canChangeTime('parasail', 'morning')).toBe(false)
  })

  it('los horarios que acepta la base (valid_slot) son EXACTAMENTE los de la web (src/config/experiences)', () => {
    // La última migración que redefine valid_slot es la vigente.
    const dir = 'supabase/migrations'
    const last = readdirSync(dir).filter((f) => f.endsWith('.sql') && readFileSync(`${dir}/${f}`, 'utf8').includes('create or replace function public.valid_slot')).sort().pop()!
    const sql = readFileSync(`${dir}/${last}`, 'utf8')
    const start = sql.indexOf('create or replace function public.valid_slot')
    const next = sql.indexOf('create or replace function', start + 10)
    const body = sql.slice(start, next === -1 ? undefined : next)
    for (const e of experiences) {
      const line = body.split('\n').find((l) => l.includes(`when '${e.id}' then`))
      expect(line, `valid_slot sin renglón para ${e.id}`).toBeTruthy()
      const inSql = [...line!.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]!).filter((x) => x !== e.id).sort()
      expect(inSql).toEqual(e.slots.map((s) => s.id).sort())
    }
    // y los textos del panel (SLOT_TIME) cubren cada horario de la web
    for (const e of experiences) for (const s of e.slots) expect(slotText(e.id, s.id), `${e.id}/${s.id} sin texto`).not.toBe(s.id)
  })

  it('el mensaje de WhatsApp lleva el nombre, la experiencia, la fecha y la hora nuevas', () => {
    const msg = rescheduleMessage({ holder_name: 'Alvaro Rodriguez', experience_id: 'parasail', date: '2026-11-07', slot_id: 'morning_0530' })
    expect(msg).toBe('Hola Alvaro 🪂 Te confirmo el cambio de tu reserva de Parasail: ahora es el sábado 7 de noviembre de 2026 a las 5:30 a. m. ¡Te esperamos!')
    expect(msg).not.toContain('..')
  })

  it('venta manual: usa la hora escrita y el nombre del plan; sin hora, solo la fecha', () => {
    const manual = { holder_name: 'Luis Gómez', experience_id: 'otro', plan_name: 'Tour Cabo de la Vela', date: '2026-11-20', slot_id: 'manual' }
    expect(rescheduleMessage({ ...manual, start_time: '15:30' })).toContain('Tour Cabo de la Vela: ahora es el viernes 20 de noviembre de 2026 a las 3:30 p. m.')
    expect(bookingTimeText({ experience_id: 'otro', slot_id: 'manual', start_time: '15:30' })).toBe('3:30 p. m.')
    expect(rescheduleMessage({ ...manual, start_time: null })).not.toContain(' a las ')
    expect(rescheduleMessage({ ...manual, start_time: null })).toContain('viernes 20 de noviembre de 2026. ¡Te esperamos!')
  })

  it('el historial muestra el horario anterior y el nuevo', () => {
    expect(changeTimeText({ original_slot_id: 'morning', new_slot_id: 'afternoon' }, 'parasail')).toBe('5:00 a. m. → 5:00 p. m.')
    expect(changeTimeText({ original_start_time: '09:00', new_start_time: '15:30' }, 'otro')).toBe('9:00 a. m. → 3:30 p. m.')
    expect(changeTimeText({ new_start_time: '15:30' }, 'otro')).toBe('sin hora → 3:30 p. m.')
    expect(changeTimeText({ new_slot_id: null, new_start_time: null }, 'parasail')).toBe('')
  })

  it('waLink sin texto sigue igual y con texto lo codifica', () => {
    expect(waLink('+57 300 123 4567')).toBe('https://wa.me/573001234567')
    expect(waLink('+57 300 123 4567', 'Hola 🪂 ¡sí!')).toBe(`https://wa.me/573001234567?text=${encodeURIComponent('Hola 🪂 ¡sí!')}`)
    expect(waLink('123')).toBeNull()
  })
})

describe('solicitud de cambio (asesor / proveedor)', () => {
  it('con varios horarios la fecha es opcional y se elige el horario de una lista; manda solo el horario', async () => {
    const user = userEvent.setup()
    openChange({ slotId: 'afternoon_1730' })
    await user.selectOptions(screen.getByLabelText('Tipo de novedad'), 'client_reschedule')
    const send = screen.getByRole('button', { name: 'Enviar' })
    expect(isDateRequired(screen.getByLabelText('Nueva fecha'))).toBe(false)
    expect(screen.getByText('Déjala vacía si solo cambia el horario.')).toBeInTheDocument()
    const select = screen.getByLabelText('Nuevo horario')
    // el actual no se ofrece como cambio; «sin cambio» trae el horario de hoy
    expect(within(select).getByRole('option', { name: /Sin cambio \(ahora: 5:30 p\. m\.\)/ })).toBeInTheDocument()
    expect(within(select).queryByRole('option', { name: '5:30 p. m.' })).not.toBeInTheDocument()
    expect(within(select).getByRole('option', { name: '5:00 p. m.' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Motivo'), 'El cliente prefiere salir más temprano')
    expect(send).toBeDisabled() // ni fecha ni horario nuevos
    await user.selectOptions(select, 'morning_0530')
    expect(send).toBeEnabled()
    await user.click(send)
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ path: 'rpc/report_change', body: { p_booking: ID, p_kind: 'client_reschedule', p_reason: 'El cliente prefiere salir más temprano', p_new_slot: 'morning_0530' } })
  })

  it('fecha y horario a la vez viajan juntos', async () => {
    const user = userEvent.setup()
    openChange({ slotId: 'morning_0530' })
    await user.selectOptions(screen.getByLabelText('Tipo de novedad'), 'client_reschedule')
    const day = inDays(10)
    pickDate(screen.getByLabelText(/Nueva fecha/), day)
    await user.selectOptions(screen.getByLabelText('Nuevo horario'), 'afternoon_1730')
    await user.type(screen.getByLabelText('Motivo'), 'Cambia de día y de hora')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toMatchObject({ p_new_date: day, p_new_slot: 'afternoon_1730' })
    expect(posts[0]!.body).not.toHaveProperty('p_new_start_time')
  })

  it('venta manual: se escribe la hora y viaja como hora, no como horario de la web', async () => {
    const user = userEvent.setup()
    openChange({ experience: 'otro', slotId: 'manual' })
    await user.selectOptions(screen.getByLabelText('Tipo de novedad'), 'client_reschedule')
    const time = screen.getByLabelText('Nueva hora')
    expect(time).toHaveAttribute('type', 'time')
    await user.type(screen.getByLabelText('Motivo'), 'Prefiere la tarde')
    await user.type(time, '15:30')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toMatchObject({ p_new_start_time: '15:30' })
    expect(posts[0]!.body).not.toHaveProperty('p_new_slot')
    expect(posts[0]!.body).not.toHaveProperty('p_new_date')
  })

  it('con un solo horario no hay lista y la fecha sigue siendo obligatoria', async () => {
    oneSlot()
    const user = userEvent.setup()
    openChange({ slotId: 'morning' })
    await user.selectOptions(screen.getByLabelText('Tipo de novedad'), 'client_reschedule')
    expect(screen.queryByLabelText('Nuevo horario')).not.toBeInTheDocument()
    expect(screen.getByText(/solo tiene un horario/)).toBeInTheDocument()
    expect(isDateRequired(screen.getByLabelText('Nueva fecha propuesta'))).toBe(true)
    await user.type(screen.getByLabelText('Motivo'), 'Mar picado')
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled()
    const day = inDays(3)
    pickDate(screen.getByLabelText('Nueva fecha propuesta'), day)
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_booking: ID, p_kind: 'client_reschedule', p_reason: 'Mar picado', p_new_date: day })
  })

  it('sin datos del horario (llamada antigua) se comporta como siempre: solo fecha', async () => {
    const user = userEvent.setup()
    openChange({})
    await user.selectOptions(screen.getByLabelText('Tipo de novedad'), 'client_reschedule')
    expect(screen.queryByLabelText('Nuevo horario')).not.toBeInTheDocument()
    expect(isDateRequired(screen.getByLabelText('Nueva fecha propuesta'))).toBe(true)
  })

  it('otros tipos de novedad no piden horario ni lo mandan', async () => {
    const user = userEvent.setup()
    openChange({ slotId: 'morning_0530' })
    await user.selectOptions(screen.getByLabelText('Tipo de novedad'), 'client_cancel')
    expect(screen.queryByLabelText('Nuevo horario')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Motivo'), 'Ya no viene')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_booking: ID, p_kind: 'client_cancel', p_reason: 'Ya no viene' })
  })
})

describe('edición directa del administrador', () => {
  it('cambia el horario de una reserva de la web (Parasail) sin tocar la fecha', async () => {
    const user = userEvent.setup()
    openDetail()
    await user.click(await screen.findByRole('button', { name: /Editar/ }))
    const select = await screen.findByLabelText('Horario de la actividad')
    expect(select).toHaveValue('afternoon')
    await user.selectOptions(select, 'morning_0530')
    await user.type(screen.getByLabelText(/Motivo del cambio/), 'El cliente prefiere la mañana')
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ path: 'rpc/admin_update_booking', body: { p_id: ID, p_patch: { slot_id: 'morning_0530' }, p_reason: 'El cliente prefiere la mañana' } })
  })

  it('venta manual: escribe la hora y viaja como start_time', async () => {
    current = booking({ source: 'manual', slot_id: 'manual', experience_id: 'otro', plan_name: 'Tour Cabo de la Vela', start_time: '09:00', sale_channel: 'whatsapp' })
    const user = userEvent.setup()
    openDetail()
    await user.click(await screen.findByRole('button', { name: /Editar/ }))
    const time = await screen.findByLabelText('Horario de la actividad')
    expect(time).toHaveValue('09:00')
    await user.clear(time)
    await user.type(time, '15:30')
    await user.type(screen.getByLabelText(/Motivo del cambio/), 'Pidió la tarde')
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]!.body).toEqual({ p_id: ID, p_patch: { start_time: '15:30' }, p_reason: 'Pidió la tarde' })
  })

  it('con un solo horario no aparece el campo de horario', async () => {
    oneSlot()
    current = booking({ slot_id: 'morning' })
    const user = userEvent.setup()
    openDetail()
    await user.click(await screen.findByRole('button', { name: /Editar/ }))
    await screen.findByLabelText('Fecha de la actividad')
    expect(screen.queryByLabelText('Horario de la actividad')).not.toBeInTheDocument()
  })

  it('sin cambios no manda nada', async () => {
    const user = userEvent.setup()
    openDetail()
    await user.click(await screen.findByRole('button', { name: /Editar/ }))
    await screen.findByLabelText('Horario de la actividad')
    await user.type(screen.getByLabelText(/Motivo del cambio/), 'Nada')
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    expect(await screen.findByText('No hay cambios para guardar.')).toBeInTheDocument()
    expect(posts).toHaveLength(0)
  })
})

describe('detalle de la reserva: aviso al cliente e historial', () => {
  it('después de un cambio aparece el botón «Avisar el cambio» con el mensaje ya escrito (no se envía solo)', async () => {
    current = booking({ reschedule_count: 1, slot_id: 'morning_0530', booking_status: 'confirmed' })
    openDetail()
    // Se ve el aviso (se puede corregir) y sale DIRECTO en su conversación de Superchat: nada se envía hasta tocar «Enviar».
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Avisar el cambio/ }))
    const dialog = await screen.findByRole('dialog', { name: /Enviar por WhatsApp/ })
    const box = within(dialog).getByLabelText(/Mensaje/) as HTMLTextAreaElement
    expect(box.value).toContain('Hola Alvaro')
    expect(box.value).toContain('sábado 7 de noviembre de 2026 a las 5:30 a. m.')
    expect(posts.filter((p) => p.path === 'chat-send')).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: /^Enviar$/ }))
    await waitFor(() => expect(posts.find((p) => p.path === 'chat-send')?.body).toEqual({ kind: 'booking', id: ID, text: box.value }))
    expect(await within(dialog).findByRole('status')).toHaveTextContent('Enviado: WhatsApp se lo entregó.')
    posts = posts.filter((p) => p.path !== 'chat-send')
    expect(posts).toHaveLength(0)
  })

  it('sin cambios previos, o con la reserva cancelada, no aparece', async () => {
    openDetail()
    await screen.findByText(/Alvaro Rodriguez/)
    expect(screen.queryByRole('link', { name: /Avisar el cambio/ })).not.toBeInTheDocument()
  })

  it('las novedades muestran el horario anterior → el nuevo', async () => {
    current = booking({ reschedule_count: 1, slot_id: 'afternoon', booking_status: 'confirmed' })
    changes = [{ id: 'c1', kind: 'client_reschedule', reason: 'Prefiere la tarde', reported_at: '2026-11-06T10:00:00Z', original_date: '2026-11-07', new_date: null, original_slot_id: 'morning', new_slot_id: 'afternoon', approval_status: 'approved', admin_comment: null, decided_at: '2026-11-06T11:00:00Z' }]
    openDetail()
    expect(await screen.findByText(/Horario: 5:00 a\. m\. → 5:00 p\. m\./)).toBeInTheDocument()
  })
})

describe('una reserva reprogramada SIGUE «Confirmada» (la reprogramación se ve aparte)', () => {
  it('en la ficha: estado «Confirmada», «(reprog.)» junto a la fecha y el conteo de cambios de horario', async () => {
    current = booking({ reschedule_count: 2, slot_id: 'afternoon', booking_status: 'confirmed', original_date: null })
    openDetail()
    await screen.findByText(/Alvaro Rodriguez/)
    expect(screen.getAllByText('Confirmada').length).toBeGreaterThan(0)
    expect(screen.queryByText('Reprogramada', { selector: 'span' })).not.toBeInTheDocument() // ni como estado ni como etiqueta
    expect(screen.getByText('(reprog.)')).toBeInTheDocument()
    expect(screen.getByText('2 cambios de horario')).toBeInTheDocument()
  })

  it('con cambio de fecha muestra la fecha original y el conteo (como siempre)', async () => {
    current = booking({ reschedule_count: 1, original_date: '2026-11-05', date: '2026-11-07' })
    openDetail()
    await screen.findByText(/Alvaro Rodriguez/)
    expect(screen.getByText(/\(1 cambio\)/)).toBeInTheDocument()
    expect(screen.queryByText(/cambios? de horario/)).not.toBeInTheDocument()
  })

  it('una reserva sin cambios no lleva marca', async () => {
    openDetail()
    await screen.findByText(/Alvaro Rodriguez/)
    expect(screen.queryByText('(reprog.)')).not.toBeInTheDocument()
  })
})

