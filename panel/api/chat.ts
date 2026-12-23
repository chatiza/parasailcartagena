import { SUPERCHAT_APP, superchatConversationLink, superchatLink } from '../src/lib/superchatLinks.js'

/**
 * El botón «Abrir chat con el cliente» de las plantillas al equipo: GET /c/<referencia> → su chat en SUPERCHAT (nunca WhatsApp normal).
 *  · `cv_…`: su conversación exacta (lo que mandan los avisos, tenga el cliente celular o solo usuario de WhatsApp);
 *  · un número (8 a 15 dígitos): los avisos de antes, o si no se encontró su conversación: Superchat lo busca por su celular;
 *  · `0`: no se supo cuál es su chat: la bandeja de Superchat.
 * No consulta nada (la dirección es pública: no debe decir quién es cliente) ni es un redirector abierto.
 */
export function GET(request: Request): Response {
  const ref = new URL(request.url).searchParams.get('phone') ?? ''
  const to = superchatConversationLink(ref) ?? (ref === '0' ? `${SUPERCHAT_APP}/inbox` : /^\+?\d{8,15}$/.test(ref) ? superchatLink(ref) : null)
  if (!to) return new Response('Enlace no válido', { status: 400, headers: { 'cache-control': 'no-store' } })
  return new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
}
