import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import ResenaPage, { STEPS } from './ResenaPage'
import { business } from '../config/business'

/** La página pública /reseña: lo que ve un cliente que abre el enlace desde el chat. */

describe('página pública /reseña', () => {
  it('lleva directo a la reseña de Google, en otra pestaña y sin datos en el enlace', () => {
    render(<ResenaPage />)
    const link = screen.getByRole('link', { name: /Dejar mi reseña/ })
    expect(link).toHaveAttribute('href', business.googleReviewUrl)
    expect(link.getAttribute('href')).not.toContain('?')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('explica en tres pasos lo que hará el cliente, sin pedirle nada antes de ir a Google', () => {
    render(<ResenaPage />)
    const steps = within(screen.getByRole('list', { name: 'Qué vas a hacer' })).getAllByRole('listitem')
    expect(steps).toHaveLength(STEPS.length)
    expect(steps[0]).toHaveTextContent('Toca tus estrellas')
    expect(steps[2]).toHaveTextContent('Suma tu foto')
    // No repite el formulario de Google: sin campos ni estrellas propias.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('tiene un solo enlace de acción y un título', () => {
    render(<ResenaPage />)
    expect(screen.getByRole('heading', { level: 1, name: '¿Cómo te fue en Cartagena?' })).toBeInTheDocument()
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })
})
