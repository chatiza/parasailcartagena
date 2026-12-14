/**
 * Abre el chat de WhatsApp con un cliente: GET /c/<número> → redirige a wa.me.
 * Existe porque los botones de las plantillas de WhatsApp no pueden contener enlaces de WhatsApp (wa.me): el botón apunta
 * a esta dirección de la propia web y es la web quien redirige.
 * Solo acepta números (8 a 15 dígitos): no es un redirector abierto.
 */
const GREETING = 'Hola, te escribe el equipo de Parasail Cartagena sobre tu reserva.'

export function GET(request: Request): Response {
  const params = new URL(request.url).searchParams
  const phone = params.get('phone') ?? ''
  const greeting = GREETING
  const digits = phone.replace(/\D/g, '')
  if (!/^\d{8,15}$/.test(digits) || digits !== phone.replace(/^\+/, '')) {
    return new Response('Número no válido', { status: 400, headers: { 'cache-control': 'no-store' } })
  }
  return new Response(null, {
    status: 302,
    headers: { location: `https://wa.me/${digits}?text=${encodeURIComponent(greeting)}`, 'cache-control': 'no-store' },
  })
}
