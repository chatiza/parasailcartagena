import { useState } from 'react'
import { ArrowUpRight, FileText, MessageSquareText, Save, Users } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery } from '../hooks'
import { Badge, Button, Card, ErrorState, Loading, Notice, TextInput } from '../ui'
import { Panel } from './ads/kit'

/**
 * «Comunicación → WhatsApp → Plantillas» (solo el administrador): el ID en Superchat de las plantillas de ventas y recordatorios. Se guarda
 * en la base y vale al instante, sin entrar a Vercel ni redesplegar; vacío = el de Vercel. Las de Recepción y las de los reportes se
 * cambian en su propia pestaña (aquí hay un acceso a cada una), así todo lo de plantillas se encuentra desde este sitio.
 */

type Kind = 'paidAdvisor' | 'closedAdvisor' | 'operatorChangeAdvisor' | 'receiptAdvisor' | 'pendingAdvisor' | 'paidCustomer' | 'pendingCustomer' | 'leadCustomer' | 'prospectReminder' | 'quoteExpiry' | 'payChoice' | 'transferData' | 'reviewRequest' | 'onsiteCustomer' | 'dayBefore' | 'paymentReceived' | 'cancelCustomer' | 'confirmCustomer' | 'quotePdf'
interface TemplateInfo { panel: string; vercel: string; id: string; name?: string | null; status?: string | null; error?: string }
interface Data { templates: Record<Kind, TemplateInfo>; superchat: boolean; editable: boolean }

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  approved: { label: 'Aprobada', tone: 'success' },
  pending: { label: 'Pendiente de aprobación', tone: 'warning' },
  submitted: { label: 'En revisión', tone: 'warning' },
  draft: { label: 'En borrador', tone: 'warning' },
  rejected: { label: 'Rechazada', tone: 'danger' },
}

const ITEMS: Record<Kind, { column: string; title: string; help: string; envVar: string }> = {
  paidAdvisor: { column: 'paid_advisor_template_id', title: 'Aviso de venta pagada', help: 'Al equipo, cada vez que entra un pago (web o venta manual).', envVar: 'SUPERCHAT_TPL_PAID_ADVISOR' },
  closedAdvisor: { column: 'closed_advisor_template_id', title: 'Aviso de reserva cerrada', help: 'Al equipo, cuando se registra el último pago (p. ej. el saldo que el cliente le pagó al guía): a quién se le pagó, cuánto y quién lo registró (alerta_reserva_cerrada). Vacía: sale el aviso de venta pagada.', envVar: 'SUPERCHAT_TPL_CLOSED_ADVISOR' },
  operatorChangeAdvisor: { column: 'operator_change_template_id', title: 'Aviso de cambio de operador', help: 'A quien deja de operar una reserva cuando la venta pasa a un operador alternativo (p. ej. Marine Parasail si otra empresa hace el vuelo): «ya no la operan ustedes» (aviso_cambio_operador). Vacía: no sale nada automático; la ficha de la reserva ofrece avisarle a mano.', envVar: 'SUPERCHAT_TPL_OPERATOR_CHANGE' },
  receiptAdvisor: { column: 'receipt_advisor_template_id', title: 'Aviso de comprobante recibido', help: 'A ti y al asesor de la cotización, cuando la IA detecta en el chat la imagen o el PDF de un pago (parasail_alerta_comprobante). Vacía: solo sale en Pendientes y por correo.', envVar: 'SUPERCHAT_TPL_RECEIPT_ADVISOR' },
  pendingAdvisor: { column: 'pending_advisor_template_id', title: 'Aviso de pago pendiente', help: 'Al equipo, cuando una reserva web queda sin pagar o se registra una venta rápida sin abono.', envVar: 'SUPERCHAT_TPL_PENDING_ADVISOR' },
  paidCustomer: { column: 'paid_customer_template_id', title: 'Confirmación de pago', help: 'Al cliente, cuando su pago queda aprobado.', envVar: 'SUPERCHAT_TPL_PAID_CUSTOMER' },
  pendingCustomer: { column: 'pending_customer_template_id', title: 'Pago pendiente', help: 'Al cliente, con el enlace para terminar de pagar.', envVar: 'SUPERCHAT_TPL_PENDING_CUSTOMER' },
  leadCustomer: { column: 'lead_customer_template_id', title: 'Recordatorio a quien no pagó', help: 'Al cliente que dejó la reserva a medias.', envVar: 'SUPERCHAT_TPL_LEAD_CUSTOMER' },
  prospectReminder: { column: 'prospect_reminder_template_id', title: 'Recordatorio a un potencial', help: 'Al cliente potencial, el día de seguimiento que se agendó en «Potenciales».', envVar: 'SUPERCHAT_TPL_PROSPECT_REMINDER' },
  reviewRequest: { column: 'review_request_template_id', title: 'Encuesta después de la experiencia', help: 'Al cliente, cuando terminó sus experiencias, con el enlace para calificarlas (Resumen → Postventa).', envVar: 'SUPERCHAT_TPL_REVIEW_REQUEST' },
  onsiteCustomer: { column: 'onsite_customer_template_id', title: 'Venta sin abono: reserva agendada', help: 'Al cliente, al registrar una venta sin abono: paga con el guía el día de la experiencia y confirma su asistencia (reserva_pago_en_sitio). Vacía: no se le envía nada.', envVar: 'SUPERCHAT_TPL_ONSITE_CUSTOMER' },
  dayBefore: { column: 'day_before_template_id', title: 'Venta sin abono: recordatorio el día anterior', help: 'Al cliente, el día anterior desde las 6 p. m., si su reserva sigue sin ningún pago (recordatorio_reserva_manana). Vacía: no se envía.', envVar: 'SUPERCHAT_TPL_DAY_BEFORE' },
  paymentReceived: { column: 'payment_received_template_id', title: 'Pago recibido (venta cerrada)', help: 'Al cliente, cuando un pago aprobado deja su reserva pagada, p. ej. lo que le pagó al guía (pago_recibido). Vacía: solo se avisa al equipo.', envVar: 'SUPERCHAT_TPL_PAYMENT_RECEIVED' },
  quotePdf: { column: 'quote_pdf_template_id', title: 'Cotización con plantilla (PDF)', help: 'Al cliente que no ha escrito en las últimas 24 h: la cotización con el PDF de encabezado y el botón para verla en línea (cotizacion_pdf). Vacía: solo se puede reactivar el chat.', envVar: 'SUPERCHAT_TPL_QUOTE_PDF' },
  confirmCustomer: { column: 'confirm_customer_template_id', title: 'Recordatorio de confirmación', help: 'Al cliente, desde la ficha de una cotización sin pagar: su reserva aún no está confirmada, los cupos se asignan en orden de confirmación, el abono y el botón para pagar (Marketing). Vacía: el botón del panel no envía.', envVar: 'SUPERCHAT_TPL_CONFIRM_CUSTOMER' },
  cancelCustomer: { column: 'cancel_customer_template_id', title: 'Reserva cancelada', help: 'Al cliente, al anular una reserva o cotización que no pagó: lo que reservó y que se canceló por falta de pago (reserva_cancelada). Vacía: no se le envía.', envVar: 'SUPERCHAT_TPL_CANCEL_CUSTOMER' },
  payChoice: { column: 'pay_choice_template_id', title: 'Cotización: ¿cómo prefieres pagar?', help: 'Al cliente, después del valor de la cotización (abono o solo comisión): botones «En línea» (enlace https://parasailcartagena.com/pagar/{{1}}, que abre el pago de Bold) y «Transferencia» (respuesta rápida). Vacía: sale la pregunta «¿Prefieres pagar desde la web o te ayudo por aquí?».', envVar: 'SUPERCHAT_TPL_PAY_CHOICE' },
  transferData: { column: 'transfer_template_id', title: 'Cotización: datos para transferir', help: 'Al cliente que toca «Transferencia»: los datos de la cuenta y la imagen (sirve una plantilla de texto de Superchat, como «01: Pago Parasail Cartagena»: salen su texto y después su imagen). Después sale la plantilla «02: Pago mensaje» («🔒 Realiza tu pago y envíanos el comprobante para confirmar tu reserva.») y se le avisa al asesor. Vacía: se le dice que en un momento le pasan los datos. Si hay cuentas prendidas en Finanzas → Cuentas para recibir, salen esas en lugar de esta plantilla.', envVar: 'SUPERCHAT_TPL_TRANSFER_DATA' },
  quoteExpiry: { column: 'quote_expiry_template_id', title: 'Cotización por vencer', help: 'Al cliente, un día antes de que venza su cotización (si el asesor activó «Recordarle»). Vacía: se usa la de recordatorio a un potencial.', envVar: 'SUPERCHAT_TPL_QUOTE_EXPIRY' },
}
const GROUPS: { title: string; icon: typeof Users; kinds: Kind[] }[] = [
  { title: 'Avisos al equipo', icon: Users, kinds: ['paidAdvisor', 'closedAdvisor', 'operatorChangeAdvisor', 'receiptAdvisor', 'pendingAdvisor'] },
  { title: 'Mensajes al cliente', icon: MessageSquareText, kinds: ['paidCustomer', 'pendingCustomer', 'leadCustomer', 'prospectReminder', 'quoteExpiry', 'reviewRequest', 'quotePdf', 'payChoice', 'transferData', 'confirmCustomer', 'cancelCustomer'] },
  { title: 'Venta rápida sin abono (paga al guía)', icon: MessageSquareText, kinds: ['onsiteCustomer', 'dayBefore', 'paymentReceived'] },
]

function TemplateRow({ kind, t, editable, onChanged }: { kind: Kind; t: TemplateInfo; editable: boolean; onChanged: () => void }) {
  const item = ITEMS[kind]
  const [value, setValue] = useState(t.panel)
  const [saved, setSaved] = useState(false)
  const save = useAction(async () => {
    setSaved(false)
    await api.post('whatsapp-templates', { [item.column]: value.trim() })
    setSaved(true)
    onChanged()
  })
  const dirty = value.trim() !== t.panel
  const status = !t.id ? null : t.error ? { label: t.error === 'http_404' ? 'Superchat no reconoce este ID' : 'No se pudo leer en Superchat', tone: 'danger' as const } : t.status ? (STATUS[t.status] ?? { label: t.status, tone: 'neutral' as const }) : null
  return (
    <li>
      {/* En pantallas anchas, dos columnas: qué es y en qué estado está (izquierda) · el ID y «Guardar» (derecha). */}
      <form className="grid gap-x-6 gap-y-2 py-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-center" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
        <div className="min-w-0 space-y-1">
          <p className="font-extrabold text-navy">{item.title}</p>
          <p className="text-xs font-medium text-slate-600">{item.help}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
            {t.id ? (
              <>
                <span>En uso: <b className="font-mono text-slate-800">{t.id}</b>{t.name ? <> · {t.name}</> : null}</span>
                <Badge tone={t.panel ? 'info' : 'neutral'}>{t.panel ? 'Del panel' : 'De Vercel'}</Badge>
                {status && <Badge tone={status.tone}>{status.label}</Badge>}
              </>
            ) : (
              <Badge tone="danger">Falta el ID: sin él este mensaje no sale</Badge>
            )}
          </p>
        </div>
        <div className="min-w-0 space-y-1.5">
          <div className="flex gap-2">
            <TextInput aria-label={`ID de la plantilla «${item.title}» en Superchat`} value={value} onChange={(e) => { setValue(e.target.value); setSaved(false) }} placeholder={t.vercel ? `Vacío = el de Vercel (${t.vercel})` : 'tn_…'} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80} disabled={!editable} className="min-w-0 flex-1 font-mono text-sm" />
            <Button type="submit" busy={save.busy} disabled={!dirty || !editable} aria-label={`Guardar el ID de la plantilla «${item.title}»`}><Save className="size-4" aria-hidden /> Guardar</Button>
          </div>
          {kind === 'payChoice' && !t.id && editable && <CreatePayChoice onDone={onChanged} />}
          {saved && !dirty && <p role="status" className="text-xs font-bold text-emerald-700">Guardado. {t.panel ? 'Desde ya se usa este ID.' : t.vercel ? 'Vuelve a usarse el de Vercel.' : 'Quedó sin ID.'}</p>}
          {save.error && <Notice tone="danger">{save.error}</Notice>}
        </div>
      </form>
    </li>
  )
}

/** La plantilla de forma de pago no existe todavía: el panel la crea en Superchat (con la llave de Vercel) y deja su ID puesto. */
function CreatePayChoice({ onDone }: { onDone: () => void }) {
  const [done, setDone] = useState<string | null>(null)
  const create = useAction(async () => {
    const r = await api.post<{ id: string; status: string | null; existed: boolean }>('whatsapp-templates/pay-choice', {})
    setDone(r.existed ? 'Ya existía en Superchat: quedó conectada.' : 'Creada en Superchat y enviada a Meta. Se usa apenas la aprueben (mientras tanto sale la pregunta en texto).')
    onDone()
  })
  return (
    <div className="space-y-1">
      <Button small busy={create.busy} onClick={() => void create.run()}>Crear la plantilla en Superchat</Button>
      <p className="text-xs text-slate-600">«¿Cómo prefieres pagar? 👇» con los botones «Pagar en línea» y «Transferencia».</p>
      {done && <p role="status" className="text-xs font-bold text-emerald-700">{done}</p>}
      {create.error && <Notice tone="danger">{create.error}</Notice>}
    </div>
  )
}

/** Accesos a las plantillas que se cambian en su propia pestaña. */
const ELSEWHERE = [
  { href: '#/admin/avisos/recepcion', title: 'Recepción', text: 'La alerta de nueva visita y los dos mensajes al visitante.' },
  { href: '#/admin/avisos/reporte', title: 'Reporte diario', text: 'La plantilla del PDF de cada mañana (en «Editar»).' },
  { href: '#/admin/avisos/reportes', title: 'Reportes a la medida', text: 'Una plantilla por reporte (en «Editar» de cada uno).' },
]

export default function WhatsappTemplates() {
  const q = useQuery<Data>('whatsapp-templates')
  if (q.loading) return <Card pad={false}><Loading rows={4} /></Card>
  if (q.error && !q.data) return <Card><ErrorState message={q.error.message} onRetry={q.reload} /></Card>
  const d = q.data
  if (!d) return null
  return (
    <div className="space-y-4">
      <Notice>Escribe el ID que Superchat le da a cada plantilla (empieza por <code className="font-mono">tn_</code>): vale desde que lo guardas; vacío, se usa el de Vercel. <b>No pongas el ID de una plantilla que Meta aún no aprueba:</b> ese mensaje dejaría de salir.</Notice>
      {!d.superchat && <Notice tone="danger"><b>Ningún mensaje puede salir:</b> falta configurar Superchat (SUPERCHAT_API_KEY y SUPERCHAT_CHANNEL_ID en Vercel).</Notice>}
      {!d.editable && <Notice tone="warning">Para cambiarlas desde aquí falta aplicar <code className="font-mono">docs/dashboard/aplicar-plantillas-de-whatsapp.sql</code> en Supabase (SQL Editor). Mientras tanto se usan las de Vercel.</Notice>}
      {GROUPS.map((g) => (
        <Panel key={g.title} title={g.title} icon={g.icon}>
          <ul className="divide-y-2 divide-navy/5">
            {/* Solo las que el servidor conoce (una plantilla nueva no aparece hasta que el servidor la tenga). */}
            {g.kinds.filter((k) => d.templates[k]).map((k) => <TemplateRow key={k} kind={k} t={d.templates[k]} editable={d.editable} onChanged={q.reload} />)}
          </ul>
        </Panel>
      ))}
      <Panel title="Otras plantillas" icon={FileText}>
        <ul className="grid gap-2 sm:grid-cols-3">
          {ELSEWHERE.map((e) => (
            <li key={e.href}>
              <a href={e.href} className="group flex h-full items-start justify-between gap-2 rounded-2xl bg-white p-3 ring-2 ring-navy/10 transition hover:-translate-y-0.5 hover:ring-navy/30">
                <span className="min-w-0">
                  <b className="block text-navy">{e.title}</b>
                  <span className="text-xs font-medium text-slate-600">{e.text}</span>
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-navy/50 transition group-hover:text-navy" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  )
}
