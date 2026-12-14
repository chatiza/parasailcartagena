import type { CrabyCard } from '../craby.js'
import type { ProposedAction } from '../crabyActions.js'

/** Telegram corta los mensajes en 4.096 caracteres: se parte antes, por párrafos. */
export const MAX_MESSAGE = 3_800

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const attr = (s: string): string => esc(s).replace(/"/g, '&quot;')

/** El formato de Copiloto (el mismo del panel) al HTML de Telegram: **negrita**, `código` y los bloques de mensaje para copiar. */
export function toHtml(text: string): string {
  const out: string[] = []
  const FENCE = /```([a-z]*)\n?([\s\S]*?)```/g
  let at = 0
  for (const m of text.matchAll(FENCE)) {
    out.push(inline(text.slice(at, m.index)))
    const body = m[2]!.trim()
    // Un mensaje para el cliente: se ve aparte y se copia con un toque.
    if (body) out.push(`${m[1] === 'mensaje' ? '✉️ <i>Mensaje para copiar:</i>\n' : ''}<pre>${esc(body)}</pre>`)
    at = m.index + m[0].length
  }
  out.push(inline(text.slice(at)))
  return out.join('').replace(/\n{3,}/g, '\n\n').trim()
}

function inline(s: string): string {
  return esc(s)
    .replace(/\*\*([^*\n][^*]*?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/^#{1,4} +(.+)$/gm, '<b>$1</b>')
}

const CARD: Record<CrabyCard['kind'], string> = { reserva: '📅', cliente: '👤', cotizacion: '🧾', potencial: '🎯', chat: '💬' }

/** Las tarjetas como enlaces al panel (la persona inicia sesión allí como siempre: el enlace no da acceso por sí solo). */
export function cardsHtml(cards: CrabyCard[], site: string | undefined): string {
  if (!cards.length) return ''
  return cards.map((c) => {
    const label = `${CARD[c.kind]} <b>${esc(c.title)}</b>${c.subtitle ? ` · ${esc(c.subtitle)}` : ''}${c.badge ? ` · ${esc(c.badge)}` : ''}`
    return site ? `${label}\n<a href="${attr(`${site}/admin${c.href}`)}">Abrir en el panel</a>` : label
  }).join('\n\n')
}

/** La tarjeta de una acción preparada: qué se va a hacer, los detalles y que vence. */
export function actionHtml(a: ProposedAction): string {
  const icon = a.tone === 'send' ? '📤' : a.tone === 'danger' ? '⚠️' : '📝'
  return [`${icon} <b>Para confirmar:</b> ${esc(a.summary)}`, ...a.details.map((d) => `• ${esc(d)}`), '<i>Vence en 15 minutos. Nada se hace hasta que confirmes.</i>'].join('\n')
}

/** Parte un mensaje largo por párrafos (y, si un párrafo solo ya es enorme, por líneas). */
export function chunks(html: string, max = MAX_MESSAGE): string[] {
  if (html.length <= max) return [html]
  const parts: string[] = []
  let cur = ''
  const push = (piece: string, sep: string) => {
    if (!cur) cur = piece
    else if (cur.length + sep.length + piece.length <= max) cur += sep + piece
    else {
      parts.push(cur)
      cur = piece
    }
  }
  for (const para of html.split('\n\n')) {
    if (para.length <= max) push(para, '\n\n')
    else for (const line of para.split('\n')) for (let i = 0; i < line.length; i += max) push(line.slice(i, i + max), '\n')
  }
  if (cur) parts.push(cur)
  return parts
}
