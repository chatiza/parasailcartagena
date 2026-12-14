import { buildWhatsAppUrl } from './whatsapp'
import { copMoney } from './quotes'

/**
 * Referidos (Paso 8 del CRM): el mensaje con el que un cliente recomienda Parasail Cartagena a sus amigos. Lo usan la página de la encuesta
 * (/opina, «Compartir por WhatsApp») y la ficha del cliente en el panel («Copiar mensaje»).
 */

const capitalize = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)

/** 12.5 → «12,5 %» · 10 → «10 %». */
export const percentText = (p: number | string): string => `${Number(p).toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`

/**
 * Lo que gana cada uno, en una frase. Para el cliente: «tu amigo tiene 10 % de descuento en su primera reserva y tú ganas $20.000 cuando
 * viaje». Para el equipo: «el amigo tiene 10 % de descuento en su primera reserva y quien lo recomendó gana $20.000 cuando viaje».
 */
export function referralOffer(percent: number | string, reward: number, to: 'client' | 'staff' = 'client'): string {
  const p = Number(percent)
  const amigo = to === 'client' ? 'tu amigo' : 'el amigo'
  const friend = p > 0 ? `${amigo} tiene ${percentText(p)} de descuento en su primera reserva` : `${amigo} escribe con ${to === 'client' ? 'tu' : 'su'} código`
  return reward > 0 ? `${friend} y ${to === 'client' ? 'tú ganas' : 'quien lo recomendó gana'} ${copMoney(reward)} cuando viaje` : friend
}

/** El texto que se manda al amigo: el código y el enlace al WhatsApp de Parasail Cartagena con el código ya escrito. */
export function referralMessage(code: string, percent: number | string, whatsappNumber: string | null): string {
  const p = Number(percent)
  const chat = buildWhatsAppUrl(whatsappNumber, `Hola 🪂 Vengo recomendado, mi código es ${code}`)
  return [
    '¡Hola! 🪂 Si vas a Cartagena, te recomiendo Parasail Cartagena: la pasé increíble.',
    p > 0 ? `Escríbeles con mi código *${code}* y te dan ${percentText(p)} de descuento en tu primera reserva.` : `Escríbeles con mi código *${code}*.`,
    chat.ok ? `👉 ${chat.url}` : '',
  ].filter(Boolean).join('\n')
}

/** Abre WhatsApp para elegir a quién mandarle el mensaje (sin número: el cliente escoge el contacto). */
export const referralShareUrl = (message: string): string => `https://wa.me/?text=${encodeURIComponent(message)}`

/** Lo que el asesor le manda al cliente desde su ficha: su código, lo que gana cada uno y el mensaje listo para reenviar. */
export function referralInvite(firstName: string, code: string, percent: number | string, reward: number, whatsappNumber: string | null): string {
  return [
    `Hola${firstName ? ` ${firstName}` : ''} 🪂 ¡Gracias por elegir Parasail Cartagena! Este es tu código para recomendarnos: *${code}*`,
    `${capitalize(referralOffer(percent, reward))}.`,
    'Reenvíale este mensaje 👇',
    '',
    referralMessage(code, percent, whatsappNumber),
  ].join('\n')
}
