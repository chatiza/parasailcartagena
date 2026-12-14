import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DateField } from './DateField'

function Harness({ min = '2026-11-10', closed = [] as string[], onChange = () => {} }: { min?: string; closed?: string[]; onChange?: (v: string) => void }) {
  const [value, setValue] = useState('')
  return (
    <>
      <label htmlFor="d">Fecha</label>
      <DateField id="d" value={value} min={min} placeholder="Selecciona un día" isDayDisabled={(d) => closed.includes(d)} onChange={(v) => { setValue(v); onChange(v) }} />
    </>
  )
}

describe('DateField (calendario de la marca)', () => {
  // El calendario marca «hoy» en el nombre del día (p. ej. «jueves, 12 de noviembre de 2026, hoy, cerrado»): con la fecha real, la prueba
  // cambiaba según el día en que corriera. Se fija un «hoy» anterior a los días de las pruebas (solo la fecha: los temporizadores son reales).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-02T15:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('muestra el texto guía y abre el calendario del mes mínimo', async () => {
    render(<Harness />)
    const trigger = screen.getByRole('button', { name: /fecha/i })
    expect(trigger).toHaveTextContent('Selecciona un día')
    await userEvent.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Noviembre 2026')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mes anterior' })).toBeDisabled()
  })

  it('al tocar un día entrega YYYY-MM-DD, cierra y lo muestra en palabras', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /fecha/i }))
    await userEvent.click(screen.getByRole('button', { name: /sábado, 14 de noviembre de 2026/i }))
    expect(onChange).toHaveBeenCalledWith('2026-11-14')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /fecha/i })).toHaveTextContent(/14 nov 2026/i)
  })

  it('los días anteriores al mínimo y los cerrados no se pueden elegir', async () => {
    const onChange = vi.fn()
    render(<Harness closed={['2026-11-12']} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /fecha/i }))
    await userEvent.click(screen.getByRole('button', { name: /^lunes, 9 de noviembre de 2026/i }))
    const closedDay = screen.getByRole('button', { name: /jueves, 12 de noviembre de 2026, cerrado/i })
    expect(closedDay).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(closedDay)
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('navega al mes siguiente y se maneja con el teclado (flechas y Esc)', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: /fecha/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Mes siguiente' }))
    expect(screen.getByText('Diciembre 2026')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /fecha/i }))
    const grid = screen.getByRole('grid')
    const focused = () => within(grid).getAllByRole('button').find((b) => b === document.activeElement)
    expect(focused()).toBeDefined()
    await userEvent.keyboard('{ArrowRight}{ArrowDown}')
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /fecha/i })).not.toHaveTextContent('Selecciona un día')
  })

  it('Esc dentro de un diálogo padre cierra solo el calendario', async () => {
    const onKey = vi.fn()
    document.addEventListener('keydown', onKey)
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: /fecha/i }))
    await userEvent.keyboard('{Escape}')
    document.removeEventListener('keydown', onKey)
    expect(onKey).not.toHaveBeenCalled()
  })

  it('en inglés usa meses y textos en inglés', async () => {
    render(<DateField id="d" value="" min="2026-11-10" lang="en" placeholder="Select a day" onChange={() => {}} />)
    await userEvent.click(screen.getByRole('button'))
    expect(screen.getByText('November 2026')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next month' })).toBeInTheDocument()
  })
})
