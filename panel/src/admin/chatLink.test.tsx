import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminProvider } from './context'
import { ChatLink, forgetChatTargets, type ChatTarget } from './ChatLink'
import { superchatLink, waDigits } from './format'
import type { Me } from './api'

/** Los botones para escribirle al cliente: el administrador y los asesores abren SU conversación en Superchat; los demás, WhatsApp. */

const me = (role: Me['role']): Me => ({ id: 'u1', role, full_name: 'Equipo', provider_id: null, provider_name: null }) as Me
const withRole = (role: Me['role'], ui: React.ReactNode) => render(<AdminProvider me={me(role)} signOut={() => undefined}>{ui}</AdminProvider>)

describe('el enlace de Superchat', () => {
  it('número internacional (el 57 si es un celular colombiano sin indicativo) y el nombre solo si son letras simples', () => {
    expect(superchatLink('3196908346', 'Veronica Quiroz')).toBe('https://app.superchat.de/inbox/find/?wa=573196908346&firstname=Veronica&lastname=Quiroz')
    expect(superchatLink('+57 319 690 8346', 'Verónica Quiroz Ñañez')).toBe('https://app.superchat.de/inbox/find/?wa=573196908346&firstname=Veronica&lastname=Quiroz-Nanez')
    expect(superchatLink('+1 305 555 0101')).toBe('https://app.superchat.de/inbox/find/?wa=13055550101')
    expect(superchatLink('+573001112233', 'Ana (mamá) 🪂')).toBe('https://app.superchat.de/inbox/find/?wa=573001112233&firstname=Ana')
    expect(superchatLink('123')).toBeNull()
    expect(superchatLink(null)).toBeNull()
    expect(waDigits('3001234567')).toBe('573001234567')
  })
})

const FIND = 'https://app.superchat.de/inbox/find/?wa=573001112233&firstname=Ana&lastname=Ruiz'
const OURS = 'https://app.superchat.de/inbox/cv_parasail'
let answer: ChatTarget
let posts: { url: string; body: unknown }[]
let opened: string[]
let popup: boolean

beforeEach(() => {
  forgetChatTargets()
  answer = { url: OURS, match: 'empresa' }
  posts = []
  opened = []
  popup = true
  vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string } = {}) => {
    posts.push({ url, body: init.body ? JSON.parse(init.body) : undefined })
    return new Response(JSON.stringify(answer), { status: 200 })
  })
  vi.stubGlobal('open', (url: string) => {
    opened.push(url)
    return popup ? ({ opener: window } as unknown as Window) : null
  })
})
afterEach(() => vi.unstubAllGlobals())

/** jsdom no navega: el toque «normal» (sin preventDefault) se ve en el href que tenía el enlace al soltarlo. */
const tap = (a: HTMLElement) => {
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true })
  fireEvent(a, ev)
  return { followed: !ev.defaultPrevented, href: a.getAttribute('href') }
}

describe('el botón para escribirle al cliente', () => {
  it('administrador y asesor: abre SU conversación del canal de Parasail Cartagena (no la que escoja Superchat) y copia el mensaje sugerido', async () => {
    userEvent.setup() // el portapapeles de prueba
    withRole('advisor', <ChatLink phone="3001112233" name="Ana Ruiz" text="Hola Ana 🪂" label="Escribirle a Ana">WhatsApp</ChatLink>)
    const a = screen.getByRole('link', { name: 'Escribirle a Ana en Superchat' })
    expect(a).toHaveAttribute('href', FIND)
    expect(a).toHaveAttribute('target', '_blank')
    expect(a).toHaveAttribute('title', 'Abre su chat de Parasail Cartagena en Superchat. El mensaje sugerido queda copiado: pégalo allá.')
    // Al tocar sin haber consultado: se pregunta al servidor y se abre la conversación que devolvió.
    expect(tap(a).followed).toBe(false)
    await waitFor(() => expect(opened).toEqual([OURS]))
    expect(posts).toEqual([{ url: '/api/admin/chat-open', body: { phone: '3001112233', name: 'Ana Ruiz' } }])
    expect(await navigator.clipboard.readText()).toBe('Hola Ana 🪂')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // La segunda vez ya se sabe: el enlace va directo (pestaña nueva normal) y no se vuelve a preguntar.
    await waitFor(() => expect(a).toHaveAttribute('href', OURS))
    expect(tap(a)).toEqual({ followed: true, href: OURS })
    expect(posts).toHaveLength(1)
  })

  it('la consulta empieza al acercar el dedo: al soltar ya va directo a su conversación', async () => {
    withRole('admin', <ChatLink phone="+57 300 111 2233" name="Ana Ruiz" label="Escribirle a Ana">WhatsApp</ChatLink>)
    const a = screen.getByRole('link', { name: 'Escribirle a Ana en Superchat' })
    fireEvent.pointerDown(a)
    await waitFor(() => expect(a).toHaveAttribute('href', OURS))
    expect(tap(a)).toEqual({ followed: true, href: OURS })
    expect(opened).toEqual([])
  })

  it('si el navegador bloquea la ventana (Safari), ofrece «Abrir en Superchat» con su conversación', async () => {
    popup = false
    withRole('admin', <ChatLink phone="3001112233" name="Ana Ruiz" label="Escribirle a Ana">WhatsApp</ChatLink>)
    tap(screen.getByRole('link', { name: 'Escribirle a Ana en Superchat' }))
    const dialog = await screen.findByRole('dialog', { name: 'Su chat en Superchat' })
    expect(dialog).toHaveTextContent('Listo: es su conversación en el WhatsApp de Parasail Cartagena.')
    expect(screen.getByRole('link', { name: 'Abrir en Superchat' })).toHaveAttribute('href', OURS)
  })

  it('si su único chat es de otra marca, NO lo abre: explica cómo escribirle desde Parasail Cartagena', async () => {
    answer = { url: FIND, match: 'other' }
    const user = userEvent.setup()
    const row = vi.fn()
    withRole('admin', <div onClick={row}><ChatLink phone="3001112233" name="Ana Ruiz" label="Escribirle a Ana" stop>WhatsApp</ChatLink></div>)
    const a = screen.getByRole('link', { name: 'Escribirle a Ana en Superchat' })
    expect(tap(a).followed).toBe(false)
    const dialog = await screen.findByRole('dialog', { name: 'Sin chat en Parasail Cartagena' })
    expect(dialog).toHaveTextContent('Ana Ruiz todavía no tiene conversación en el WhatsApp de Parasail Cartagena: su chat en Superchat es de otra marca')
    expect(dialog).toHaveTextContent('+573001112233')
    expect(opened).toEqual([])
    expect(a).toHaveAttribute('href', FIND)
    await user.click(screen.getByRole('button', { name: 'Copiar su número' }))
    expect(await navigator.clipboard.readText()).toBe('+573001112233')
    expect(row).not.toHaveBeenCalled()
    // Tocarlo otra vez no abre ese chat: vuelve a explicar.
    await user.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(tap(a).followed).toBe(false)
    expect(await screen.findByRole('dialog', { name: 'Sin chat en Parasail Cartagena' })).toBeInTheDocument()
    expect(posts).toHaveLength(1)
  })

  it('si el servidor falla, abre su chat por el celular (el botón nunca queda muerto)', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'server_error' }), { status: 500 }))
    withRole('advisor', <ChatLink phone="3001112233" name="Ana Ruiz" label="Escribirle a Ana">WhatsApp</ChatLink>)
    tap(screen.getByRole('link', { name: 'Escribirle a Ana en Superchat' }))
    await waitFor(() => expect(opened).toEqual([FIND]))
  })

  it('el proveedor (operación) no usa Superchat: WhatsApp con el mensaje escrito', () => {
    withRole('provider', <ChatLink phone="3001112233" text="Hola" label="Escribirle a Ana">WhatsApp</ChatLink>)
    const a = screen.getByRole('link', { name: 'Escribirle a Ana por WhatsApp' })
    expect(a).toHaveAttribute('href', 'https://wa.me/573001112233?text=Hola')
    expect(tap(a).followed).toBe(true)
    expect(posts).toEqual([])
  })

  it('cliente con solo usuario de WhatsApp: también abre su conversación en Superchat', async () => {
    withRole('admin', <ChatLink phone="" of={{ kind: 'quote', id: 'q1' }} name="Juli" label="Escribirle a Juli">Chat</ChatLink>)
    tap(screen.getByRole('link', { name: 'Escribirle a Juli en Superchat' }))
    await waitFor(() => expect(opened).toEqual([OURS]))
    expect(posts).toEqual([{ url: '/api/admin/chat-open', body: { kind: 'quote', id: 'q1' } }])
  })

  it('si Superchat no da su conversación, dice con qué usuario buscarlo', async () => {
    answer = { url: 'https://app.superchat.de/inbox', match: 'missing', username: 'juli.r' }
    withRole('advisor', <ChatLink phone={null} of={{ kind: 'prospect', id: 'p1' }} name="Juli" label="Escribirle a Juli">Chat</ChatLink>)
    tap(screen.getByRole('link', { name: 'Escribirle a Juli en Superchat' }))
    expect(await screen.findByRole('dialog', { name: 'No encontramos su chat' })).toHaveTextContent('@juli.r')
    expect(opened).toEqual([])
  })

  it('sin un número que sirva, no hay botón', () => {
    withRole('admin', <ChatLink phone="sin número">WhatsApp</ChatLink>)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
