import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AdminApp from './AdminApp'
import { addDays, todayIso } from './format'

const item = (id: string, name: string, date: string, extra: Record<string, unknown> = {}) => ({
  id, holder_name: name, holder_phone: '+57 300 123 4567', experience_id: 'parasail', slot_id: 'afternoon', date, pax: 2, attendance_status: 'pending', provider_name: 'Marine Parasail',
  payment_status: 'partial', payable_cop: 260000, paid_cop: 52000, balance_due_cop: 208000, ...extra,
})

describe('Resumen del asesor: la agenda y lo que falta por cobrar son cosas distintas', () => {
  let role: 'advisor' | 'provider'
  let summary: Record<string, unknown>
  let calls: { url: string; body: Record<string, unknown> | null }[]
  let later: { rows: ReturnType<typeof item>[]; total: number; page: number; size: number }
  let listCalls: string[]
  beforeEach(() => {
    role = 'advisor'
    calls = []
    listCalls = []
    later = { rows: [], total: 0, page: 1, size: 8 }
    const t = todayIso()
    const alvaro = item('a1', 'Alvaro Rodriguez', addDays(t, 1))
    const laura = item('a2', 'Laura Orozco', addDays(t, 1), { slot_id: 'custom', pax: 5, payable_cop: 650000, paid_cop: 130000, balance_due_cop: 520000 })
    const pagado = item('a3', 'Pedro Palomino', addDays(t, 3), { payment_status: 'paid', paid_cop: 260000, balance_due_cop: 0 })
    summary = {
      today_n: 0, today_pax: 0, next7_n: 3, next7_pax: 9, attendance_pending_past: 0, with_pending_changes: 0,
      to_collect_n: 3, to_collect_cop: 768000, today_to_collect_cop: 0,
      today: [], upcoming: [alvaro, laura, pagado],
      to_collect: [alvaro, laura, item('a4', 'Mariana Ramirez', addDays(t, 24), { slot_id: 'custom', payable_cop: 300000, paid_cop: 60000, balance_due_cop: 240000 })],
    }
    window.location.hash = '#/admin/inicio'
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
      const u = String(url)
      if (init.method === 'POST') {
        calls.push({ url: u, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null })
        if (u.endsWith('rpc/search_lodgings')) return new Response(JSON.stringify({ ok: true, result: [] }), { status: 200 })
        if (u.endsWith('rpc/booking_lodging_siblings')) return new Response(JSON.stringify({ ok: true, result: [] }), { status: 200 })
        if (u.endsWith('rpc/set_booking_lodging')) return new Response(JSON.stringify({ ok: true, result: ['a1'] }), { status: 200 })
        return new Response(JSON.stringify({ ok: true, result: 'p1' }), { status: 200 })
      }
      if (u.endsWith('auth/me')) return new Response(JSON.stringify({ me: { id: 'x', role, full_name: 'Marcela Perez', provider_id: null, provider_name: null } }), { status: 200 })
      if (u.includes('ops-summary')) return new Response(JSON.stringify(summary), { status: 200 })
      if (u.includes('ops-bookings/')) return new Response(JSON.stringify({ booking: { id: u.split('/').pop(), lodging: 'Hotel Sol Caribe' }, payments: [], changes: [] }), { status: 200 })
      if (u.includes('ops-bookings')) { listCalls.push(u); return new Response(JSON.stringify(later), { status: 200 }) }
      return new Response('{}', { status: 200 })
    })
  })
  afterEach(() => { window.location.hash = ''; vi.unstubAllGlobals() })

  it('la agenda junta hoy y los próximos días, agrupada por día, con el dinero solo como etiqueta', async () => {
    render(<AdminApp />)
    const agenda = (await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!
    const headers = within(agenda).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(headers[0]).toMatch(/^Hoy · /)
    expect(headers[1]).toMatch(/^Mañana · /)
    expect(headers).toHaveLength(3) // hoy (vacío), mañana y el día del tercer evento
    expect(within(agenda).getByText('No hay actividades hoy.')).toBeInTheDocument()
    expect(within(agenda).getAllByText(/^Cobrar\s+\$\s?208\.000$/)).toHaveLength(1)
    expect(within(agenda).getByText('Pagado ✓')).toBeInTheDocument()
    // Ya no se repiten Valor / Abonado / Pago parcial en la agenda: eso es de «Por cobrar».
    expect(agenda).not.toHaveTextContent(/Abonado|Valor|Pago parcial/)
  })

  it('una venta manual sin horario de la lista no deja un «· ·» vacío', async () => {
    render(<AdminApp />)
    const agenda = (await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!
    expect(within(agenda).getByText('Parasail · 5 pax')).toBeInTheDocument()
    expect(within(agenda).getAllByText('Parasail · Tarde · 2 pax')).toHaveLength(2)
    expect(document.body).not.toHaveTextContent('· ·')
  })

  it('«Por cobrar» muestra el total, el monto de cada reserva y cuánto va abonado', async () => {
    render(<AdminApp />)
    const card = (await screen.findByRole('heading', { name: 'Por cobrar' })).closest('section')!
    expect(within(card).getAllByText(/768\.000/).length).toBeGreaterThan(0)
    expect(within(card).getByText(/3 reservas con saldo/)).toBeInTheDocument()
    expect(within(card).getAllByRole('progressbar')).toHaveLength(3)
    expect(within(card).getAllByRole('progressbar')[0]).toHaveAttribute('aria-valuenow', '20')
    expect(card).toHaveTextContent(/Abonado\s+\$\s?52\.000 de \$\s?260\.000/)
  })

  it('los números de arriba no repiten «Por cobrar hoy» y la novedad solo sale si hay', async () => {
    render(<AdminApp />)
    await screen.findByRole('heading', { name: 'Agenda' })
    expect(screen.queryByText('Por cobrar hoy')).not.toBeInTheDocument()
    expect(screen.queryByText('Con novedad pendiente')).not.toBeInTheDocument()
  })

  it('el proveedor (la operación) ve la agenda con el dinero y el bloque «Por cobrar»', async () => {
    role = 'provider'
    render(<AdminApp />)
    const agenda = (await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!
    expect(within(agenda).getByText('Alvaro Rodriguez')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Por cobrar' })).toBeInTheDocument()
  })

  it('al tocar una reserva futura se abre una hoja simple: el saldo, «Cobré el saldo», novedad y WhatsApp (sin asistencia hasta el día)', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within((await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!).getByRole('button', { name: /Alvaro Rodriguez/ }))
    const hoja = await screen.findByRole('dialog', { name: 'Alvaro Rodriguez' })
    expect(within(hoja).getByText(/Abonado\s+\$\s?52\.000 de \$\s?260\.000/)).toBeInTheDocument()
    expect(within(hoja).getByRole('button', { name: /^Cobré el saldo · \$\s?208\.000$/ })).toBeInTheDocument()
    expect(within(hoja).getByRole('button', { name: 'Novedad' })).toBeInTheDocument()
    const contacto = within(hoja).getByRole('link', { name: /^WhatsApp/ })
    expect(contacto).toHaveAttribute('href', expect.stringContaining('573001234567'))
    expect(contacto).toHaveTextContent('+57 300 123 4567')
    // El contacto es lo primero de la hoja: va antes del dinero, la asistencia y el resto de acciones.
    for (const despues of [within(hoja).getByRole('button', { name: /^Cobré el saldo/ }), within(hoja).getByRole('button', { name: 'Novedad' })]) {
      expect(contacto.compareDocumentPosition(despues) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(within(hoja).queryByRole('button', { name: 'Asistió' })).not.toBeInTheDocument()
    expect(hoja).toHaveTextContent('La asistencia se marca desde el día de la actividad.')
  })

  it('la hoja muestra el hotel y deja cambiarlo ahí mismo', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within((await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!).getByRole('button', { name: /Alvaro Rodriguez/ }))
    const hoja = await screen.findByRole('dialog', { name: 'Alvaro Rodriguez' })
    expect(await within(hoja).findByText('Recogida: Hotel Sol Caribe')).toBeInTheDocument()
    await user.click(within(hoja).getByRole('button', { name: /Cambiar/ }))
    const form = await screen.findByRole('dialog', { name: /Cambiar hotel · Alvaro Rodriguez/ })
    const input = within(form).getByLabelText('Hotel o alojamiento del cliente')
    expect(input).toHaveValue('Hotel Sol Caribe')
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('rpc/booking_lodging_siblings'))).toBe(true))
    await user.clear(input)
    await user.type(input, 'Hotel Decameron')
    await user.click(within(form).getByRole('button', { name: 'Guardar hotel' }))
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('rpc/set_booking_lodging')).map((c) => c.body)).toEqual([{ p_booking: 'a1', p_lodging: 'Hotel Decameron', p_others: false }]))
    expect(await screen.findByText(/la recogida ahora es en/)).toBeInTheDocument()
  })

  it('una actividad de hoy deja marcar asistencia con botones grandes y lo guarda', async () => {
    const t = todayIso()
    summary = { ...summary, today_n: 1, today: [item('h1', 'Daniel Vega', t)], upcoming: [] }
    const user = userEvent.setup()
    render(<AdminApp />)
    // La actividad de hoy sale también en la línea de tiempo: el botón de la agenda es el que se pulsa aquí.
    await user.click(within((await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!).getByRole('button', { name: /Daniel Vega/ }))
    const hoja = await screen.findByRole('dialog', { name: 'Daniel Vega' })
    expect(within(hoja).getByText('¿Asistió?')).toBeInTheDocument()
    await user.click(within(hoja).getByRole('button', { name: 'Asistió' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_attendance'))?.body).toMatchObject({ p_id: 'h1', p_status: 'attended' }))
  })

  it('«Cobré el saldo» abre un formulario corto con el saldo ya escrito; fecha, referencia y nota quedan en «Más datos»', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within((await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!).getByRole('button', { name: /Alvaro Rodriguez/ }))
    await user.click(await screen.findByRole('button', { name: /^Cobré el saldo/ }))
    const form = await screen.findByRole('dialog', { name: /Registrar pago · Alvaro Rodriguez/ })
    expect(within(form).getByLabelText('Valor que recibiste')).toHaveValue('208.000')
    expect(within(form).getByText('¿Quién lo recibió?')).toBeInTheDocument()
    expect(within(form).getByLabelText('Referencia / comprobante')).not.toBeVisible()
    expect(within(form).getByLabelText('Fecha del pago')).not.toBeVisible()
    await user.click(within(form).getByRole('button', { name: /^Registrar \$\s?208\.000$/ }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/report_manual_payment'))?.body).toMatchObject({ p_booking: 'a1', p_amount: 208000, p_method: 'efectivo', p_received_by: 'provider' }))
  })

  it('registrar pago: el valor con puntos, «La mitad» de un toque, el medio con botones y el botón dice el monto; más que el saldo no se deja', async () => {
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within((await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!).getByRole('button', { name: /Alvaro Rodriguez/ }))
    await user.click(await screen.findByRole('button', { name: /^Cobré el saldo/ }))
    const form = await screen.findByRole('dialog', { name: /Registrar pago · Alvaro Rodriguez/ })
    expect(form).toHaveTextContent(/Saldo pendiente: \$\s?208\.000/)
    expect(within(form).getByRole('button', { name: 'Todo el saldo' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(form).getByRole('button', { name: /^La mitad · \$\s?104\.000$/ }))
    expect(within(form).getByLabelText('Valor que recibiste')).toHaveValue('104.000')
    await user.click(within(form).getByRole('radio', { name: 'Nequi' }))
    expect(within(form).getByRole('radio', { name: 'Nequi' })).toBeChecked()
    // Un cero de más: lo avisa y no deja registrar.
    await user.clear(within(form).getByLabelText('Valor que recibiste'))
    await user.type(within(form).getByLabelText('Valor que recibiste'), '2080000')
    expect(within(form).getByLabelText('Valor que recibiste')).toHaveValue('2.080.000')
    expect(within(form).getByRole('alert')).toHaveTextContent(/No puede ser más que el saldo \(\$\s?208\.000\)/)
    expect(within(form).getByRole('button', { name: /^Registrar \$\s?2\.080\.000$/ })).toBeDisabled()
    await user.click(within(form).getByRole('button', { name: /^La mitad/ }))
    await user.click(within(form).getByRole('button', { name: /^Registrar \$\s?104\.000$/ }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/report_manual_payment'))?.body).toMatchObject({ p_booking: 'a1', p_amount: 104000, p_method: 'nequi' }))
  })

  it('un cobro ya enviado aparece «en revisión» y no se invita a cobrar de nuevo', async () => {
    const t = todayIso()
    summary = { ...summary, upcoming: [item('v1', 'Carla Mejia', addDays(t, 1), { payment_status: 'in_verification' })], to_collect: [] }
    const user = userEvent.setup()
    render(<AdminApp />)
    const agenda = (await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!
    expect(within(agenda).getByText('Cobro en revisión')).toBeInTheDocument()
    expect(agenda).not.toHaveTextContent(/Cobrar\s+\$/)
    await user.click(within(agenda).getByRole('button', { name: /Carla Mejia/ }))
    const hoja = await screen.findByRole('dialog', { name: 'Carla Mejia' })
    expect(hoja).toHaveTextContent('Ya enviaste un cobro. El administrador lo está revisando.')
    expect(within(hoja).queryByRole('button', { name: /^Cobré el saldo/ })).not.toBeInTheDocument()
  })

  it('la asistencia ya marcada se ve en la fila', async () => {
    const t = todayIso()
    summary = { ...summary, today_n: 1, today: [item('h2', 'Pedro Palomino', t, { attendance_status: 'attended', payment_status: 'paid', paid_cop: 260000, balance_due_cop: 0 })], upcoming: [] }
    render(<AdminApp />)
    const agenda = (await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!
    expect(within(agenda).getByText('Asistió ✓')).toBeInTheDocument()
  })

  it('el proveedor (la operación) abre la misma hoja: saldo, «Cobré el saldo», novedad y WhatsApp', async () => {
    role = 'provider'
    const user = userEvent.setup()
    render(<AdminApp />)
    await user.click(within((await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!).getByRole('button', { name: /Alvaro Rodriguez/ }))
    const hoja = await screen.findByRole('dialog', { name: 'Alvaro Rodriguez' })
    expect(within(hoja).getByRole('button', { name: 'Novedad' })).toBeInTheDocument()
    expect(within(hoja).getByRole('button', { name: /Cobré el saldo/ })).toBeInTheDocument()
    expect(within(hoja).getByRole('link', { name: /WhatsApp/ })).toBeInTheDocument()
  })
  describe('la hoja de una reserva se cierra sola solo cuando ya no queda nada por hacer', () => {
    const agendaBtn = async (name: RegExp) => within((await screen.findByRole('heading', { name: 'Agenda' })).closest('section')!).getByRole('button', { name })
    const sinHoja = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    it('marcar la asistencia de una reserva de hoy ya pagada la cierra: no hay que pulsar «Cerrar»', async () => {
      const t = todayIso()
      summary = { ...summary, today_n: 1, today: [item('h1', 'Daniel Vega', t, { payment_status: 'paid', paid_cop: 260000, balance_due_cop: 0 })], upcoming: [] }
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await agendaBtn(/Daniel Vega/))
      await user.click(within(await screen.findByRole('dialog', { name: 'Daniel Vega' })).getByRole('button', { name: 'Asistió' }))
      await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/set_attendance'))?.body).toMatchObject({ p_id: 'h1', p_status: 'attended' }))
      await sinHoja()
    })

    it('si todavía falta cobrar, marcar la asistencia NO la cierra: se queda abierta para cobrar el saldo', async () => {
      const t = todayIso()
      summary = { ...summary, today_n: 1, today: [item('h1', 'Daniel Vega', t)], upcoming: [] }
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await agendaBtn(/Daniel Vega/))
      await user.click(within(await screen.findByRole('dialog', { name: 'Daniel Vega' })).getByRole('button', { name: 'Asistió' }))
      await waitFor(() => expect(calls.some((c) => c.url.endsWith('rpc/set_attendance'))).toBe(true))
      const hoja = screen.getByRole('dialog', { name: 'Daniel Vega' })
      expect(within(hoja).getByRole('button', { name: /^Cobré el saldo/ })).toBeInTheDocument()
    })

    it('cobrar el saldo de una reserva futura (sin asistencia que marcar) cierra todo', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await agendaBtn(/Alvaro Rodriguez/))
      await user.click(await screen.findByRole('button', { name: /^Cobré el saldo/ }))
      await user.click(within(await screen.findByRole('dialog', { name: /Registrar pago/ })).getByRole('button', { name: /^Registrar \$\s?208\.000$/ }))
      await waitFor(() => expect(calls.some((c) => c.url.endsWith('rpc/report_manual_payment'))).toBe(true))
      await sinHoja()
    })

    it('cobrar el saldo de una reserva de hoy con la asistencia sin marcar deja la hoja abierta para marcarla', async () => {
      const t = todayIso()
      summary = { ...summary, today_n: 1, today: [item('h1', 'Daniel Vega', t)], upcoming: [] }
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await agendaBtn(/Daniel Vega/))
      await user.click(await screen.findByRole('button', { name: /^Cobré el saldo/ }))
      await user.click(within(await screen.findByRole('dialog', { name: /Registrar pago/ })).getByRole('button', { name: /^Registrar \$\s?208\.000$/ }))
      const hoja = await screen.findByRole('dialog', { name: 'Daniel Vega' })
      expect(within(hoja).getByRole('button', { name: 'Asistió' })).toBeInTheDocument()
    })

    it('registrar una novedad (acción final) cierra la hoja', async () => {
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await agendaBtn(/Alvaro Rodriguez/))
      await user.click(within(await screen.findByRole('dialog', { name: 'Alvaro Rodriguez' })).getByRole('button', { name: 'Novedad' }))
      const form = await screen.findByRole('dialog', { name: /Registrar novedad/ })
      await user.selectOptions(within(form).getByLabelText('Tipo de novedad'), 'client_cancel')
      await user.type(within(form).getByLabelText('Motivo'), 'Ya no viene')
      await user.click(within(form).getByRole('button', { name: 'Enviar' }))
      await waitFor(() => expect(calls.find((c) => c.url.endsWith('rpc/report_change'))?.body).toMatchObject({ p_kind: 'client_cancel' }))
      await sinHoja()
    })
  })
  describe('el asesor ve todas las reservas, también las que pasan de los 7 días', () => {
    it('sin reservas más lejanas no aparece «Más adelante»', async () => {
      render(<AdminApp />)
      await screen.findByRole('heading', { name: 'Agenda' })
      expect(screen.queryByRole('heading', { name: 'Más adelante' })).not.toBeInTheDocument()
    })

    it('las reservas después de la ventana de 7 días salen en «Más adelante», con su total y un botón para verlas todas', async () => {
      const t = todayIso()
      later = { rows: [item('f1', 'Carlos Mejía', addDays(t, 9)), item('f2', 'Diana Ríos', addDays(t, 17), { slot_id: 'morning_0530' })], total: 11, page: 1, size: 8 }
      const user = userEvent.setup()
      render(<AdminApp />)
      const card = (await screen.findByRole('heading', { name: 'Más adelante' })).closest('section')!
      expect(card).toHaveTextContent('11 reservas después de los 7 días')
      expect(within(card).getByText('Carlos Mejía')).toBeInTheDocument()
      expect(within(card).getByText('Diana Ríos')).toBeInTheDocument()
      // pide las que empiezan DESPUÉS de los 7 días del resumen, las más cercanas primero
      const url = new URL(listCalls.find((u) => u.includes('from='))!, 'http://x')
      expect(url.searchParams.get('from')).toBe(addDays(t, 8))
      expect(url.searchParams.get('sort')).toBe('date.asc')
      // se abren con la misma hoja de acciones
      await user.click(within(card).getByRole('button', { name: /Carlos Mejía/ }))
      expect(await screen.findByRole('dialog', { name: 'Carlos Mejía' })).toBeInTheDocument()
    })

    it('«Ver las 11 reservas» lleva a la lista completa del asesor', async () => {
      later = { rows: [item('f1', 'Carlos Mejía', addDays(todayIso(), 9))], total: 11, page: 1, size: 8 }
      const user = userEvent.setup()
      render(<AdminApp />)
      await user.click(await screen.findByRole('button', { name: 'Ver las 11 reservas' }))
      expect(window.location.hash).toBe('#/admin/consulta')
    })
  })
})
