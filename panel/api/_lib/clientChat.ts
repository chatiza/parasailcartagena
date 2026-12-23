import { waDigits } from '../../src/lib/superchatLinks.js'
import { env } from './env.js'
import { ourConversation } from './prospectOwners.js'
import { contactOfHandle, findChatByWaUsername, findContactByPhone, listContactConversations } from './superchat.js'

/** Cómo encontrar a un cliente en Superchat: su conversación, su celular o su usuario de WhatsApp (el que escribe sin mostrar su número). */
export interface ChatHint {
  conversation?: string | null
  phone?: string | null
  /** El chat de su usuario (`ch_…`). */
  handle?: string | null
  username?: string | null
}

const CV = /^cv_[A-Za-z0-9]{1,64}$/

/**
 * La conversación (`cv_…`) del cliente en el WhatsApp de Parasail Cartagena, o null si no aparece o Superchat no responde. El workspace es
 * compartido con otras marcas: nunca devuelve un chat de otra. Solo lee; nunca lanza.
 */
export async function clientConversation(h: ChatHint): Promise<string | null> {
  if (h.conversation && CV.test(h.conversation)) return h.conversation
  const channel = env.superchatChannelId()
  if (!env.superchatApiKey() || !channel) return null
  const ofContact = async (id: string): Promise<string | null> => {
    const convs = await listContactConversations(id, 6_000)
    const cv = 'error' in convs ? null : ourConversation(convs.results ?? [], channel)?.id
    return cv && CV.test(cv) ? cv : null
  }
  try {
    const digits = waDigits(h.phone)
    if (digits) {
      const c = await findContactByPhone(`+${digits}`)
      const cv = c && !('error' in c) ? await ofContact(c.id) : null
      if (cv) return cv
    }
    if (h.handle) {
      const ct = await contactOfHandle(h.handle)
      const cv = ct ? await ofContact(ct) : null
      if (cv) return cv
    }
    if (h.username) {
      const chat = await findChatByWaUsername(h.username, channel)
      if (chat && !('error' in chat) && CV.test(chat.conversationId)) return chat.conversationId
    }
  } catch (e) {
    console.error('[chat] buscar la conversación', e)
  }
  return null
}

/** Lo mismo con un tope de tiempo: un aviso no se queda esperando a Superchat (sin respuesta, el botón va con el celular). */
export async function clientConversationFast(h: ChatHint, ms = 6_000): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ms) })
  return Promise.race([clientConversation(h), late]).finally(() => clearTimeout(timer))
}
