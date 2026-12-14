import type { CrabyCard } from '../craby.js'
import type { ProposedAction } from '../crabyActions.js'
import { MAX_BUTTON_BODY } from './cloud.js'

/**
 * El formato de WhatsApp: *negrita*, _cursiva_, ```monoespaciado``` y `código`. Los enlaces van tal cual (WhatsApp los vuelve tocables).
 * Los resúmenes sin IA se arman una sola vez en HTML de Telegram (telegram/summary.ts) y aquí se pasan a este formato.
 */

const unescape = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

/** Un marcador de WhatsApp necesita el texto pegado a él: «*Hola *» no sale en negrita, «*Hola*» sí. */
const wrap = (mark: string, inner: string): string => {
  const t = inner.trim()
  return t ? `${inner.match(/^\s*/)![0]}${mark}${t}${mark}${inner.match(/\s*$/)![0]}` : inner
}

/** HTML de Telegram (el de los resúmenes y las tarjetas de acción) → formato de WhatsApp. */
export function htmlToWa(html: string): string {
  return unescape(
    html
      .replace(/<pre>([\s\S]*?)<\/pre>/g, (_, x: string) => `\`\`\`${x}\`\`\``)
      .replace(/<b>([\s\S]*?)<\/b>/g, (_, x: string) => wrap('*', x))
      .replace(/<i>([\s\S]*?)<\/i>/g, (_, x: string) => wrap('_', x))
      .replace(/<code>([\s\S]*?)<\/code>/g, '`$1`')
      .replace(/<a href="([^"]+)">([\s\S]*?)<\/a>/g, (_, href: string, text: string) => `${text}: ${href.replace(/&quot;/g, '"')}`)
      .replace(/<[^>]+>/g, ''),
  )
}

function inline(s: string): string {
  return s
    .replace(/\*\*([^*\n][^*]*?)\*\*/g, (_, x: string) => wrap('*', x))
    .replace(/^#{1,4} +(.+)$/gm, (_, x: string) => wrap('*', x))
}

export interface WaReply {
  /** La respuesta, con una marca donde iba cada mensaje para el cliente. */
  text: string
  /** Los mensajes para el cliente: cada uno sale aparte, listo para reenviarlo o copiarlo. */
  drafts: string[]
}

/** El formato de Copiloto (el mismo del panel) al de WhatsApp. Los bloques ```mensaje salen como mensajes aparte. */
export function toWa(text: string): WaReply {
  const out: string[] = []
  const drafts: string[] = []
  const FENCE = /```([a-z]*)\n?([\s\S]*?)```/g
  let at = 0
  for (const m of text.matchAll(FENCE)) {
    out.push(inline(text.slice(at, m.index)))
    const body = m[2]!.trim()
    if (body && m[1] === 'mensaje') {
      drafts.push(body)
      out.push(`✉️ _Mensaje para el cliente: te lo mando aparte 👇_`)
    } else if (body) out.push(`\`\`\`${body}\`\`\``)
    at = m.index + m[0].length
  }
  out.push(inline(text.slice(at)))
  return { text: out.join('').replace(/\n{3,}/g, '\n\n').trim(), drafts }
}

const CARD: Record<CrabyCard['kind'], string> = { reserva: '📅', cliente: '👤', cotizacion: '🧾', potencial: '🎯', chat: '💬' }

/** Las tarjetas con el enlace al panel (la persona inicia sesión allí como siempre: el enlace no da acceso por sí solo). */
export function cardsWa(cards: CrabyCard[], site: string | undefined): string {
  return cards.map((c) => {
    const label = `${CARD[c.kind]} *${c.title.trim()}*${c.subtitle ? ` · ${c.subtitle}` : ''}${c.badge ? ` · ${c.badge}` : ''}`
    return site ? `${label}\n${site}/admin${c.href}` : label
  }).join('\n\n')
}

const VENCE = '_Vence en 15 minutos. Nada se hace hasta que confirmes._'

/** La tarjeta de una acción preparada (va con los botones; WhatsApp deja hasta 1.024 caracteres). */
export function actionWa(a: ProposedAction): string {
  const icon = a.tone === 'send' ? '📤' : a.tone === 'danger' ? '⚠️' : '📝'
  const head = `${icon} *Para confirmar:* ${a.summary}`
  const details = a.details.map((d) => `• ${d}`)
  let text = [head, ...details, VENCE].join('\n')
  while (text.length > MAX_BUTTON_BODY && details.length) {
    details.pop()
    text = [head, ...details, VENCE].join('\n')
  }
  return text.length > MAX_BUTTON_BODY ? `${head.slice(0, MAX_BUTTON_BODY - VENCE.length - 2)}…\n${VENCE}` : text
}
