import { useState } from 'react'
import { BarChart3, ShieldCheck } from 'lucide-react'
import { api } from '../api'
import { num } from '../format'
import { useAction, useQuery } from '../hooks'
import { Button, Field, Notice, TextInput } from '../ui'

/**
 * Ajustes de Copiloto (copiloto) y de la ficha del cliente en Superchat, dentro de Ajustes → Asistente IA (solo el administrador).
 */

/** Nombres en palabras de lo que consulta Copiloto (para «Lo que más consulta el equipo»). */
export const TOOL_LABEL: Record<string, string> = {
  search_clients: 'Buscar clientes',
  get_client_profile: 'Ficha del cliente',
  get_reservations: 'Reservas y saldos',
  get_reservation_details: 'Detalle de una reserva',
  check_availability: 'Cupos',
  get_today_agenda: 'Agenda de hoy',
  get_sales_summary: 'Ventas y metas',
  get_whatsapp_conversation: 'Conversación de WhatsApp',
  get_whatsapp_templates: 'Plantillas de WhatsApp',
  get_ads_performance: 'Anuncios de Meta y ROAS',
  get_ads_leads: 'Leads de anuncios',
  get_business_report: 'Resumen del negocio',
  get_month_overview: 'El mes: metas y cierre',
  get_payments: 'Pagos',
  get_providers_balance: 'Proveedores',
  get_sales_funnel: 'Embudo comercial',
  get_reviews: 'Postventa',
  get_referrals: 'Referidos',
  get_whatsapp_campaigns: 'Campañas de WhatsApp',
  get_operations_summary: 'Operación y por cobrar',
  list_quotes: 'Cotizaciones por estado',
  get_pending_changes: 'Novedades por aprobar',
  get_customer_segments: 'Grupos de clientes',
  get_chat_radar: 'Radar de chats (sin responder, en visto, llegan)',
  prepare_followup: 'Preparar: registrar seguimiento',
  prepare_schedule_followup: 'Preparar: agendar seguimiento',
  prepare_take_prospect: 'Preparar: tomar potencial',
  prepare_mark_lost: 'Preparar: marcar perdido',
  prepare_assign_prospect: 'Preparar: reasignar potencial',
  prepare_quote_reminder: 'Preparar: recordatorio de cotización',
  prepare_send_quote: 'Preparar: enviar cotización',
  prepare_send_template: 'Preparar: enviar plantilla',
  prepare_change: 'Preparar: cambio en el panel',
  get_tasks: 'Tareas',
}

export function CopilotSettings({ enabled: on, limit: lim, aiOn, onSaved }: { enabled: boolean; limit: number; aiOn: boolean; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(on)
  const [limit, setLimit] = useState(String(lim))
  const n = Number(limit)
  const ok = Number.isInteger(n) && n >= 1 && n <= 500
  const save = useAction(async () => {
    await api.rpc('save_copilot_settings', { p_enabled: enabled, p_limit: n })
    onSaved()
  })
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      {!aiOn && <Notice tone="warning">Copiloto se enciende junto con el asistente de IA: primero enciende el asistente arriba.</Notice>}
      <label className="flex items-start gap-2.5 text-sm font-bold text-navy">
        <input type="checkbox" className="mt-0.5 size-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>Copiloto encendido<span className="block text-xs font-medium text-slate-600">El botón «Copiloto» en el panel del administrador y de los asesores: consulta reservas, saldos, cupos, clientes, «Hoy», ventas y la conversación de WhatsApp, con los mismos permisos de cada persona, y prepara acciones (seguimientos, potenciales, cotizaciones, plantillas) que solo se hacen cuando la persona toca «Confirmar».</span></span>
      </label>
      <Field label="Preguntas por persona al día" hint="Aparte del tope de «Sugerir respuesta». Las que fallan no cuentan.">
        {(id) => <TextInput id={id} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))} maxLength={3} aria-invalid={!ok} className="max-w-32" />}
      </Field>
      {!ok && <p role="alert" className="text-xs font-semibold text-red-700">El tope va de 1 a 500.</p>}
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" busy={save.busy} disabled={!ok || (enabled === on && n === lim)}>Guardar</Button>
      </div>
    </form>
  )
}

export function CopilotUsage({ tools }: { tools: Record<string, number> }) {
  const rows = Object.entries(tools).sort((a, b) => b[1] - a[1])
  if (!rows.length) return <p className="text-sm text-slate-600">Todavía nadie le ha preguntado a Copiloto este mes.</p>
  const max = rows[0]![1]
  return (
    <ul className="space-y-1.5" aria-label="Lo que más consulta el equipo">
      {rows.map(([k, v]) => (
        <li key={k} className="text-sm">
          <div className="flex justify-between font-bold text-navy"><span>{TOOL_LABEL[k] ?? k}</span><span className="tabular-nums">{num(v)}</span></div>
          <div className="mt-0.5 h-2 rounded-full bg-sea-50"><div className="h-2 rounded-full bg-deep" style={{ width: `${Math.max(4, (v / max) * 100)}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}

interface CardSummary {
  enabled: boolean; old_fields: boolean; superchat: boolean; site: boolean
  counts: { ok: number; no_contact: number; error: number; last_synced_at: string | null }
}
interface TestResult { status: 'ok' | 'no_contact' | 'error'; error: string | null; contact_id: string | null; conversation_id: string | null; note: string }

const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }).format(new Date(iso)) : '—')

export function SuperchatCardSettings() {
  const res = useQuery<CardSummary>('sc-card')
  const d = res.data
  const [phone, setPhone] = useState('')
  const [test, setTest] = useState<TestResult | null>(null)
  const toggle = useAction(async (on: boolean) => {
    await api.rpc('save_sc_card_settings', { p_enabled: on })
    res.reload()
  })
  const removeOld = useAction(async () => {
    await api.post('sc-card/remove-old-fields', {})
    res.reload()
  })
  const tryOne = useAction(async () => {
    setTest(await api.post<TestResult>('sc-card/test', { phone }))
    res.reload()
  })
  if (!d) return res.error ? <Notice tone="danger">{res.error.message}</Notice> : <p className="text-sm text-slate-600">Cargando…</p>
  const k = d.counts ?? { ok: 0, no_contact: 0, error: 0, last_synced_at: null }
  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-700">
        El panel deja una <b>nota interna en la conversación de WhatsApp</b> de cada cliente en Superchat (solo la ve el equipo): sus compras, el próximo
        viaje con su saldo, cuándo está en Cartagena, el potencial con su asesor, la cotización abierta, su código de referido y el enlace a su ficha.
        Hay una sola por cliente: cuando algo cambia, la reemplaza por una nueva (queda cerca de los últimos mensajes). No toca los datos del contacto.
      </p>
      {!d.superchat && <Notice tone="warning">Falta conectar Superchat (SUPERCHAT_API_KEY en Vercel).</Notice>}
      {!d.site && <Notice tone="info">Falta la dirección del sitio (SITE_URL en Vercel): la nota sale sin el enlace a la ficha.</Notice>}
      {d.old_fields && (
        <div className="space-y-2 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <p className="text-amber-950">
            En Superchat quedaron los dos campos de la versión anterior, <b>«Parasail Cartagena · Resumen»</b> y <b>«Parasail Cartagena · Ficha»</b> (vacíos, con candado).
            Ya no se usan: puedes quitarlos de Superchat.
          </p>
          <Button busy={removeOld.busy} disabled={!d.superchat} onClick={() => void removeOld.run()}>Quitar los campos viejos de Superchat</Button>
          {removeOld.error && <Notice tone="danger">{removeOld.error}</Notice>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className={d.enabled ? 'rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-extrabold text-emerald-900' : 'rounded-full bg-slate-100 px-2.5 py-1 text-xs font-extrabold text-slate-700'}>
          {d.enabled ? 'Encendida' : 'Apagada'}
        </span>
        <Button variant={d.enabled ? 'secondary' : 'primary'} busy={toggle.busy} disabled={!d.superchat} onClick={() => void toggle.run(!d.enabled)}>{d.enabled ? 'Apagar' : 'Encender'}</Button>
      </div>
      {toggle.error && <Notice tone="danger">{toggle.error}</Notice>}
      <p className="flex items-center gap-1.5 font-semibold text-slate-700"><BarChart3 className="size-4 text-deep" aria-hidden />
        {num(k.ok)} notas escritas · {num(k.no_contact)} clientes sin conversación en Superchat · {num(k.error)} con error · última {when(k.last_synced_at)}
      </p>
      <form className="space-y-2 rounded-2xl bg-sea-50 p-3" onSubmit={(e) => { e.preventDefault(); void tryOne.run() }}>
        <p className="flex items-center gap-1.5 font-bold text-navy"><ShieldCheck className="size-4 text-deep" aria-hidden /> Probar con un cliente</p>
        <p className="text-xs text-slate-600">Escribe la nota de un cliente ahora (aunque esté apagada). Después ábrela en Superchat para ver cómo queda, y si te gusta, enciéndela.</p>
        <div className="flex flex-wrap gap-2">
          <label htmlFor="sc-test-phone" className="sr-only">Celular del cliente</label>
          <TextInput id="sc-test-phone" inputMode="tel" placeholder="Celular del cliente" value={phone} onChange={(e) => setPhone(e.target.value)} className="max-w-56" />
          <Button type="submit" busy={tryOne.busy} disabled={!d.superchat || phone.replace(/\D/g, '').length < 7}>Probar</Button>
        </div>
        {tryOne.error && <Notice tone="danger">{tryOne.error}</Notice>}
        {test && (
          <div className="space-y-1.5 rounded-xl bg-white p-3 ring-1 ring-navy/10">
            <p className="font-bold text-navy">
              {test.status === 'ok' ? '✅ Nota escrita en su conversación de Superchat' : test.status === 'no_contact' ? 'Este cliente no tiene conversación de WhatsApp con Parasail Cartagena en Superchat' : `No se escribió (${test.error})`}
            </p>
            <p className="whitespace-pre-wrap break-words rounded-lg bg-amber-50 p-2.5 text-xs text-slate-800 ring-1 ring-amber-200">{test.note}</p>
          </div>
        )}
      </form>
    </div>
  )
}

/* ------------------------------------------ Acciones de Copiloto ------------------------------------------ */

interface ActionRow { id: string; kind: string; channel?: string; summary: string; status: string; error: string | null; user: string; created_at: string; finished_at: string | null }
interface ActionsLog { counts: { done: number; failed: number; cancelled: number; expired: number; pending: number }; rows: ActionRow[] }

const STATUS: Record<string, { label: string; cls: string }> = {
  done: { label: 'Hecha', cls: 'bg-emerald-100 text-emerald-900' },
  failed: { label: 'Falló', cls: 'bg-red-100 text-red-900' },
  cancelled: { label: 'Cancelada', cls: 'bg-slate-100 text-slate-700' },
  expired: { label: 'Venció', cls: 'bg-slate-100 text-slate-700' },
  pending: { label: 'Sin confirmar', cls: 'bg-amber-100 text-amber-900' },
  executing: { label: 'En curso', cls: 'bg-sky-100 text-sky-900' },
  unknown: { label: 'Sin resultado', cls: 'bg-amber-100 text-amber-900' },
}

/** Lo que Copiloto preparó y qué pasó: quién lo confirmó, cuándo y cómo salió (el registro de lo que hace la IA). */
export function CrabyActionsLog() {
  const res = useQuery<ActionsLog>('craby/actions')
  const d = res.data
  if (!d) return res.error ? <Notice tone="danger">{res.error.message}</Notice> : <p className="text-sm text-slate-600">Cargando…</p>
  const k = d.counts ?? { done: 0, failed: 0, cancelled: 0, expired: 0, pending: 0 }
  const rows = Array.isArray(d.rows) ? d.rows : []
  return (
    <div className="space-y-3 text-sm">
      <p className="font-semibold text-slate-700">
        Este mes: <b className="text-navy">{num(k.done ?? 0)} hechas</b> · {num(k.failed ?? 0)} fallaron · {num(k.cancelled ?? 0)} canceladas · {num(k.expired ?? 0)} vencieron sin confirmar
      </p>
      {rows.length ? (
        <ul className="divide-y divide-navy/10 rounded-2xl bg-white ring-1 ring-navy/10" aria-label="Últimas acciones de Copiloto">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
              <span className={`rounded-full px-2 py-0.5 text-xs font-extrabold ${(STATUS[r.status] ?? STATUS.pending!).cls}`}>{(STATUS[r.status] ?? STATUS.pending!).label}</span>
              <span className="min-w-0 flex-1 font-bold text-navy">{r.summary}</span>
              <span className="text-xs font-semibold text-slate-600">{r.user}{r.channel === 'telegram' ? ' · por Telegram' : r.channel === 'whatsapp' ? ' · por WhatsApp' : ''} · {when(r.created_at)}{r.error ? ` · ${r.error}` : ''}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-slate-600">Todavía Copiloto no ha preparado acciones.</p>
      )}
    </div>
  )
}
