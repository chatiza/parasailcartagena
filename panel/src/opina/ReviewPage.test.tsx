import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ReviewPage, { codeOf } from './ReviewPage'

/** La encuesta después de la experiencia (/opina/<código>): calificar, comentar, la reseña en Google y la calificación baja. */

const CODE = 'K7P2QX9M'
const review = (over: Record<string, unknown> = {}) => ({
  code: CODE, first_name: 'Ana', plans: 'Cabalgata, Velero al amanecer', visit_date: '2026-11-17', rating: null, comment: null,
  answered: false, can_change: true, google_url: 'https://g.page/r/parasail/review', alert_below: 4, ...over,
})

let current: Record<string, unknown> | null
/** Lo que devuelve la base al calificar bien con Referidos encendido (null = apagado). */
let referral: Record<string, unknown> | null
let posts: { url: string; body: Record<string, unknown> }[]
let assign: ReturnType<typeof vi.fn>

beforeEach(() => {
  current = review()
  referral = null
  posts = []
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, pathname: `/opina/${CODE}`, search: '', assign })
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === 'POST') {
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      posts.push({ url, body })
      if (url.includes('action=google')) return new Response(JSON.stringify({ url: 'https://g.page/r/parasail/review' }), { status: 200 })
      const low = (body.rating as number) < 4
      return new Response(JSON.stringify({ rating: body.rating, low, google_url: 'https://g.page/r/parasail/review', referral: low ? null : referral }), { status: 200 })
    }
    return current ? new Response(JSON.stringify(current), { status: 200 }) : new Response('{"error":"link_not_active"}', { status: 404 })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('encuesta después de la experiencia', () => {
  it('saluda, dice qué experiencias califica y no deja enviar sin estrellas', async () => {
    render(<ReviewPage />)
    expect(await screen.findByText('Hola, Ana 👋')).toBeInTheDocument()
    expect(screen.getByText('Cabalgata, Velero al amanecer')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enviar mi calificación' })).toBeDisabled()
  })

  it('5 estrellas con comentario: gracias, la reseña en Google (cuenta el clic) y otra experiencia', async () => {
    const user = userEvent.setup()
    render(<ReviewPage />)
    await user.click(await screen.findByRole('radio', { name: /^5 estrellas/ }))
    expect(screen.getByText('¡Excelente!')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox'), 'El guía fue lo mejor')
    await user.click(screen.getByRole('button', { name: 'Enviar mi calificación' }))
    expect(await screen.findByText('¡Gracias, Ana! 🪂')).toBeInTheDocument()
    expect(posts[0]).toEqual({ url: `/api/review?c=${CODE}&action=rate`, body: { rating: 5, comment: 'El guía fue lo mejor' } })
    expect(screen.getByRole('link', { name: 'Ver experiencias' })).toHaveAttribute('href', '/')
    await user.click(screen.getByRole('button', { name: /Escribir mi reseña en Google/ }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://g.page/r/parasail/review'))
    expect(posts[1]!.url).toBe(`/api/review?c=${CODE}&action=google`)
  })

  it('calificación baja: pide qué pasó, promete que un asesor le escribe y ofrece WhatsApp (y también Google)', async () => {
    const user = userEvent.setup()
    render(<ReviewPage />)
    await user.click(await screen.findByRole('radio', { name: /^2 estrellas/ }))
    expect(screen.getByText('¿Qué salió mal? Lo vamos a solucionar')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Enviar mi calificación' }))
    expect(await screen.findByText('Gracias por contarnos, Ana')).toBeInTheDocument()
    expect(screen.getByText(/Un asesor de Parasail Cartagena te va a escribir hoy/)).toBeInTheDocument()
    expect(screen.getByText('También puedes dejar tu opinión en Google')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Ver experiencias' })).toBeNull()
  })

  it('si ya calificó: ve su calificación y la puede cambiar mientras esté abierta', async () => {
    current = review({ answered: true, rating: 4, comment: 'Bien' })
    const user = userEvent.setup()
    render(<ReviewPage />)
    expect(await screen.findByLabelText('Tu calificación: 4 de 5')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cambiar mi calificación' }))
    expect(screen.getByRole('radio', { name: /^4 estrellas/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('textbox')).toHaveValue('Bien')
  })

  it('cerrada: sin «Cambiar»; enlace que no existe: lo dice', async () => {
    current = review({ answered: true, rating: 5, can_change: false })
    const { unmount } = render(<ReviewPage />)
    expect(await screen.findByText('¡Gracias, Ana! 🪂')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cambiar mi calificación' })).toBeNull()
    unmount()
    current = null
    render(<ReviewPage />)
    expect(await screen.findByText('Este enlace no está activo')).toBeInTheDocument()
  })

  it('Referidos encendido: con 5 estrellas recibe su código y lo comparte por WhatsApp', async () => {
    referral = { code: 'ANA7KX', percent: 10, reward_cop: 20000 }
    const user = userEvent.setup()
    render(<ReviewPage />)
    await user.click(await screen.findByRole('radio', { name: /^5 estrellas/ }))
    await user.click(screen.getByRole('button', { name: 'Enviar mi calificación' }))
    expect(await screen.findByText(/Recomiéndanos y gana/)).toBeInTheDocument()
    expect(screen.getByLabelText('Tu código: ANA7KX')).toHaveTextContent('ANA7KX')
    expect(screen.getByText(/Tus amigos tienen/)).toHaveTextContent('Tus amigos tienen 10 % de descuento en su primera reserva con tu código y tú ganas $20.000 por cada amigo que viaje con nosotros.')
    const share = screen.getByRole('link', { name: /Compartir por WhatsApp/ })
    expect(share.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\?text=/)
    expect(decodeURIComponent(share.getAttribute('href')!.split('?text=')[1]!)).toContain('mi código *ANA7KX*')
  })

  it('Referidos: al volver a abrir la encuesta ve su código; con calificación baja no hay código', async () => {
    current = review({ answered: true, rating: 5, referral: { code: 'ANA7KX', percent: 10, reward_cop: 0 } })
    const first = render(<ReviewPage />)
    expect(await screen.findByText(/Recomiéndanos a tus amigos/)).toBeInTheDocument()
    expect(screen.queryByText(/te escribimos para entregarte tu premio/)).toBeNull()
    first.unmount()
    referral = { code: 'ZOE234', percent: 10, reward_cop: 20000 }
    current = review()
    const user = userEvent.setup()
    render(<ReviewPage />)
    await user.click(await screen.findByRole('radio', { name: /^2 estrellas/ }))
    await user.click(screen.getByRole('button', { name: 'Enviar mi calificación' }))
    expect(await screen.findByText('Gracias por contarnos, Ana')).toBeInTheDocument()
    expect(screen.queryByText(/Recomiéndanos/)).toBeNull()
  })

  it('el código sale de la dirección', () => {
    expect(codeOf(`/opina/${CODE}`)).toBe(CODE)
    expect(codeOf('/opina/abc')).toBe('')
    expect(codeOf('/cot/K7P2QX9M')).toBe('')
  })
})
