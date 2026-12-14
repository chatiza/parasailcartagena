import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Modal } from './ui'

/** La ventana (Modal) toma el foco una sola vez, al abrirse: un refresco de fondo de la pantalla que la abrió no debe sacarlo del campo. */

function Host({ onClose }: { onClose: () => void }) {
  const [tick, setTick] = useState(0)
  const [text, setText] = useState('')
  return (
    <>
      <button type="button" onClick={() => setTick((t) => t + 1)}>Refresco {tick}</button>
      {/* Como en el panel: una función nueva en cada pintada. */}
      <Modal title="Prueba" onClose={() => onClose()}>
        <label>Coordenadas<input value={text} onChange={(e) => { setText(e.target.value); setTick((t) => t + 1) }} /></label>
      </Modal>
    </>
  )
}

describe('Modal', () => {
  it('si la pantalla de atrás se vuelve a pintar mientras se escribe, el foco sigue en el campo y no se pierden letras', async () => {
    const user = userEvent.setup()
    render(<Host onClose={() => undefined} />)
    expect(screen.getByRole('dialog', { name: 'Prueba' })).toHaveFocus()
    const input = screen.getByLabelText('Coordenadas')
    await user.type(input, '12.5432, -81.7061')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('12.5432, -81.7061')
  })

  it('Escape la cierra con la función más reciente', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<Host onClose={onClose} />)
    await user.type(screen.getByLabelText('Coordenadas'), 'a')
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
