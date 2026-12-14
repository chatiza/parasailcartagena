import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import ResenaPage, { STEPS } from './ResenaPage'
import { business } from '../config/business'

/** La página pública /reseña: lo que ve un cliente que abre el enlace desde el chat. */

// El enlace de reseñas de Google llega por VITE_GOOGLE_REVIEW_URL (pendiente en producción); se lee al cargar la configuración.
const REVIEW_URL = vi.hoisted(() => {
  const url = 'https://g.page/r/ParasailCartagenaPrueba/review'
  vi.stubEnv('VITE_GOOGLE_REVIEW_URL', url)
  return url
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('página pública /reseña', () => {
  it('lleva directo a la reseña de Google, en otra pestaña y sin datos en el enlace', () => {
    expect(business.googleReviewUrl).toBe(REVIEW_URL)
    render(<ResenaPage />)
    const link = screen.getByRole('link', { name: /Dejar mi reseña/ })
    expect(link).toHaveAttribute('href', REVIEW_URL)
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

  it('sin la URL de Google (VITE_GOOGLE_REVIEW_URL pendiente) no inventa un enlace ni deja un botón muerto: lo dice y ofrece WhatsApp', async () => {
    vi.stubEnv('VITE_GOOGLE_REVIEW_URL', '')
    vi.resetModules()
    const { business: sinUrl } = await import('../config/business')
    const { default: Page } = await import('./ResenaPage')
    expect(sinUrl.googleReviewUrl).toBeNull()
    render(<Page />)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByText(/Dejar mi reseña/)).not.toBeInTheDocument()
    expect(screen.getByText(/Muy pronto podrás dejar tu reseña/)).toBeInTheDocument()
    expect(document.body.innerHTML).not.toMatch(/href="(null|undefined)?"/)
  })
})
