import { useState } from 'react'
import { BarChart3, PlugZap, UserX } from 'lucide-react'
import { api } from '../api'
import { num } from '../format'
import { useAction, useQuery } from '../hooks'
import { Button, Notice, TextInput } from '../ui'
import { maskWa } from './MyWhatsapp'

/**
 * Ajustes → Asistente IA → Copiloto en WhatsApp (solo el administrador): conectar el número exclusivo de Copiloto (API oficial de Meta),
 * encenderlo, las horas y plantillas de los resúmenes, quién está vinculado (y revocarlo) y la actividad de la semana. Las llaves nunca
 * pasan por aquí: viven en Vercel.
 */

interface LinkRow { user_id: string; name: string; role: string | null; wa_id: string; wa_name: string; active: boolean; linked_at: string; last_seen_at: string | null; revoked_at: string | null; messages_7d: number }
interface WaSettings {
  enabled: boolean; display_phone: string | null; phone_digits: string | null; verified_name: string | null
  morning_on: boolean; morning_at: string; evening_on: boolean; evening_at: string
  template_morning: string | null; template_evening: string | null; template_lang: string; updated_at: string
}
interface WaAdmin {
  settings: WaSettings
  links: LinkRow[]
  notifications_7d: { sent: number; failed: number; template: number }
  actions_7d: number
  configured: boolean
  missing: string[]
  auto: { app: boolean; waba: boolean }
  site: boolean
  webhook: { url: string | null; verify_token: string } | null
}
type Step = 'ok' | 'manual' | 'failed'
interface Connected { display_phone: string | null; verified_name: string | null; quality: string | null; subscribed: Step; webhook: Step; errors: string[]; session_ok: boolean }

const when = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }).format(new Date(iso)) : '—')
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const TEMPLATE = /^[a-z0-9_]{0,512}$/
const LANG = /^[a-z]{2,3}(_[A-Z]{2})?$/
const STEP: Record<Step, string> = { ok: '✅ hecho', manual: '✋ hazlo a mano en Meta (abajo)', failed: '⚠️ falló' }

function ScheduleForm({ s, onSaved }: { s: WaSettings; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(s.enabled)
  const [morningOn, setMorningOn] = useState(s.morning_on)
  const [morningAt, setMorningAt] = useState(s.morning_at)
  const [eveningOn, setEveningOn] = useState(s.evening_on)
  const [eveningAt, setEveningAt] = useState(s.evening_at)
  const [tplMorning, setTplMorning] = useState(s.template_morning ?? '')
  const [tplEvening, setTplEvening] = useState(s.template_evening ?? '')
  const [lang, setLang] = useState(s.template_lang || 'es')
  const ok = HHMM.test(morningAt) && HHMM.test(eveningAt) && TEMPLATE.test(tplMorning) && TEMPLATE.test(tplEvening) && LANG.test(lang)
  const changed = enabled !== s.enabled || morningOn !== s.morning_on || morningAt !== s.morning_at || eveningOn !== s.evening_on || eveningAt !== s.evening_at ||
    tplMorning !== (s.template_morning ?? '') || tplEvening !== (s.template_evening ?? '') || lang !== s.template_lang
  const save = useAction(async () => {
    await api.rpc('save_craby_wa_settings', {
      p_enabled: enabled, p_morning_on: morningOn, p_morning_at: morningAt, p_evening_on: eveningOn, p_evening_at: eveningAt,
      p_template_morning: tplMorning || null, p_template_evening: tplEvening || null, p_template_lang: lang,
    })
    onSaved()
  })
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      <label className="flex items-start gap-2.5 text-sm font-bold text-navy">
        <input type="checkbox" className="mt-0.5 size-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>Copiloto en WhatsApp encendido<span className="block text-xs font-medium text-slate-600">Apagado, el número no responde datos a nadie (ni siquiera a quien ya está vinculado) y no se pueden pedir códigos.</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <fieldset className="space-y-1.5 rounded-2xl bg-sea-50 p-3">
          <label className="flex items-center gap-2 text-sm font-bold text-navy">
            <input type="checkbox" className="size-4" checked={morningOn} onChange={(e) => setMorningOn(e.target.checked)} /> Resumen de la mañana
          </label>
          <label htmlFor="wa-morning" className="sr-only">Hora del resumen de la mañana por WhatsApp</label>
          <TextInput id="wa-morning" type="time" value={morningAt} onChange={(e) => setMorningAt(e.target.value)} disabled={!morningOn} className="max-w-36" />
          <label htmlFor="wa-tpl-morning" className="block text-xs font-bold text-slate-700">Plantilla (fuera de las 24 horas)</label>
          <TextInput id="wa-tpl-morning" value={tplMorning} placeholder="craby_resumen_manana" onChange={(e) => setTplMorning(e.target.value.trim())} disabled={!morningOn} />
        </fieldset>
        <fieldset className="space-y-1.5 rounded-2xl bg-sea-50 p-3">
          <label className="flex items-center gap-2 text-sm font-bold text-navy">
            <input type="checkbox" className="size-4" checked={eveningOn} onChange={(e) => setEveningOn(e.target.checked)} /> Cierre del día
          </label>
          <label htmlFor="wa-evening" className="sr-only">Hora del cierre del día por WhatsApp</label>
          <TextInput id="wa-evening" type="time" value={eveningAt} onChange={(e) => setEveningAt(e.target.value)} disabled={!eveningOn} className="max-w-36" />
          <label htmlFor="wa-tpl-evening" className="block text-xs font-bold text-slate-700">Plantilla (fuera de las 24 horas)</label>
          <TextInput id="wa-tpl-evening" value={tplEvening} placeholder="craby_cierre_dia" onChange={(e) => setTplEvening(e.target.value.trim())} disabled={!eveningOn} />
        </fieldset>
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor="wa-lang" className="text-xs font-bold text-slate-700">Idioma de las plantillas</label>
        <TextInput id="wa-lang" value={lang} onChange={(e) => setLang(e.target.value.trim())} className="max-w-24" />
      </div>
      <details className="rounded-2xl bg-white p-3 text-xs text-slate-700 ring-1 ring-navy/10">
        <summary className="cursor-pointer font-bold text-navy">¿Cómo funcionan las plantillas?</summary>
        <div className="mt-2 space-y-1.5">
          <p>WhatsApp solo deja escribir libremente a quien escribió en las últimas 24 horas. Si la persona habló con Copiloto ese día, el resumen llega completo y gratis. Si no, sale con la plantilla (Meta la cobra, categoría <b>Utilidad</b>).</p>
          <p>Créalas en <b>WhatsApp Manager → Plantillas</b> con exactamente <b>2 variables</b> y <b>1 botón de respuesta rápida</b>. Por ejemplo:</p>
          <p className="rounded-lg bg-sea-50 p-2 font-mono">Buenos días, {'{{1}}'} ☀️ Tu día en Parasail Cartagena: {'{{2}}'}. Toca el botón para ver el detalle.<br />[Botón: Ver detalle]</p>
          <p className="rounded-lg bg-sea-50 p-2 font-mono">Cierre del día, {'{{1}}'} 🌙 {'{{2}}'}. Toca el botón para ver cómo te fue hoy.<br />[Botón: Ver detalle]</p>
          <p>{'{{1}}'} es el nombre y {'{{2}}'} el resumen en una línea (ej.: «hoy 3 reservas (12 personas) · mañana 2 reservas (1 con saldo) · 4 pendientes»). Al tocar el botón, Copiloto responde el resumen completo. Sin plantilla, ese día no le llega a quien no haya escrito.</p>
        </div>
      </details>
      <p className="text-xs text-slate-600">Hora de Colombia. Cada persona lo recibe una vez al día (hasta 3 horas después de la hora) y puede apagar los suyos.</p>
      {!ok && <p role="alert" className="text-xs font-semibold text-red-700">Revisa las horas (HH:MM), los nombres de plantilla (minúsculas, números y _) y el idioma (es, es_CO…).</p>}
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex justify-end"><Button type="submit" variant="primary" busy={save.busy} disabled={!ok || !changed}>Guardar</Button></div>
    </form>
  )
}

export function WhatsappSettings() {
  const res = useQuery<WaAdmin>('whatsapp')
  const d = res.data
  const [result, setResult] = useState<Connected | null>(null)
  const connect = useAction(async () => {
    setResult(await api.post<Connected>('whatsapp/connect', {}))
    res.reload()
  })
  const revoke = useAction(async (row: LinkRow) => {
    if (!window.confirm(`¿Revocar el acceso de ${row.name} a Copiloto por WhatsApp? Deja de responderle y se borra su conversación. Puede volver a vincularse con un código nuevo.`)) return
    await api.post('whatsapp/unlink', { user_id: row.user_id })
    res.reload()
  })
  if (!d?.settings) return res.error ? <Notice tone="danger">{res.error.message}</Notice> : <p className="text-sm text-slate-600">Cargando…</p>
  const s = d.settings
  const links = Array.isArray(d.links) ? d.links : []
  const sent = d.notifications_7d ?? { sent: 0, failed: 0, template: 0 }
  const active = links.filter((l) => l.active)
  return (
    <div className="space-y-4 text-sm">
      <p className="text-slate-700">
        El mismo Copiloto por un número de WhatsApp <b>solo para el equipo</b> (no el de ventas: los clientes siguen en Superchat). Cada persona vincula su
        WhatsApp con un código y Copiloto le responde con sus mismos permisos del panel. Lo que prepare llega con botones para confirmar o cancelar.
      </p>

      {/* 1. El número */}
      <div className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-navy/10">
        <p className="flex items-center gap-1.5 font-bold text-navy"><PlugZap className="size-4 text-deep" aria-hidden /> El número de Copiloto</p>
        {!d.configured ? (
          <Notice tone="warning">
            Faltan en <b>Vercel → Settings → Environment Variables</b> (Producción, marcadas como sensibles):{' '}
            {(d.missing ?? []).map((m, i) => <span key={m}>{i ? ', ' : ''}<code className="rounded bg-white/70 px-1">{m}</code></span>)}. Opcionales para conectar
            todo solo: <code className="rounded bg-white/70 px-1">WHATSAPP_CRABY_APP_ID</code> y <code className="rounded bg-white/70 px-1">WHATSAPP_CRABY_WABA_ID</code>.
            Los pasos completos están en la guía de Copiloto (docs/dashboard/craby.md). No las pegues aquí ni en el chat.
          </Notice>
        ) : (
          <>
            <p className="flex flex-wrap items-center gap-2">
              <span className={s.phone_digits ? 'rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-extrabold text-emerald-900' : 'rounded-full bg-amber-100 px-2.5 py-1 text-xs font-extrabold text-amber-900'}>
                {s.phone_digits ? 'Conectado' : 'Sin conectar'}
              </span>
              {s.phone_digits && <a className="font-bold text-deep underline" href={`https://wa.me/${s.phone_digits}`} target="_blank" rel="noreferrer">{s.display_phone ?? `+${s.phone_digits}`}</a>}
              {s.verified_name && <span className="text-xs font-semibold text-slate-600">({s.verified_name})</span>}
              <Button variant={s.phone_digits ? 'secondary' : 'primary'} busy={connect.busy} disabled={!d.site} onClick={() => void connect.run()}>{s.phone_digits ? 'Volver a conectar' : 'Conectar'}</Button>
            </p>
            {!d.site && <Notice tone="warning">Falta la dirección del sitio (SITE_URL en Vercel): Meta la necesita para avisarle al panel.</Notice>}
            {connect.error && <Notice tone="danger">{connect.error}</Notice>}
            {result && (
              <Notice tone={result.session_ok && !result.errors.length ? 'success' : 'warning'}>
                Número <b>{result.display_phone}</b>{result.verified_name ? ` (${result.verified_name})` : ''} verificado con Meta{result.quality ? ` · calidad ${result.quality}` : ''}.
                <span className="mt-1 block">App suscrita a la cuenta: {STEP[result.subscribed]} · Aviso registrado: {STEP[result.webhook]} · Prueba de sesión: {result.session_ok ? '✅' : '⚠️ no funcionó (revisa Auditoría → Errores)'}</span>
                {result.errors.map((e) => <span key={e} className="block text-xs">{e}</span>)}
              </Notice>
            )}
            {d.webhook && (
              <details className="rounded-xl bg-sea-50 p-2.5 text-xs text-slate-700" open={!d.auto?.app && !s.phone_digits}>
                <summary className="cursor-pointer font-bold text-navy">Datos para Meta (configurar el aviso a mano)</summary>
                <p className="mt-1.5">En <b>developers.facebook.com → tu app → WhatsApp → Configuración → Webhook</b>: pega estos datos, toca «Verificar y guardar» y suscribe el campo <b>messages</b>.</p>
                <p className="mt-1.5 font-bold">URL de devolución de llamada</p>
                <p className="select-all break-all rounded-lg bg-white p-1.5 font-mono">{d.webhook.url ?? '(falta SITE_URL)'}</p>
                <p className="mt-1.5 font-bold">Token de verificación</p>
                <p className="select-all break-all rounded-lg bg-white p-1.5 font-mono">{d.webhook.verify_token}</p>
              </details>
            )}
          </>
        )}
      </div>

      {/* 2. Encendido, horarios y plantillas */}
      <ScheduleForm key={s.updated_at} s={s} onSaved={res.reload} />

      {/* 3. Actividad */}
      <p className="flex items-center gap-1.5 font-semibold text-slate-700"><BarChart3 className="size-4 text-deep" aria-hidden />
        Últimos 7 días: {num(sent.sent)} resúmenes enviados ({num(sent.template ?? 0)} con plantilla) · {num(sent.failed)} no salieron · {num(d.actions_7d ?? 0)} acciones preparadas desde WhatsApp ·{' '}
        {num(active.length)} {active.length === 1 ? 'persona vinculada' : 'personas vinculadas'}
      </p>

      {/* 4. Personas */}
      {links.length ? (
        <ul className="divide-y divide-navy/10 rounded-2xl bg-white ring-1 ring-navy/10" aria-label="Personas vinculadas a Copiloto por WhatsApp">
          {links.map((l) => (
            <li key={l.user_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
              <span className={l.active ? 'rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-extrabold text-emerald-900' : 'rounded-full bg-slate-100 px-2 py-0.5 text-xs font-extrabold text-slate-700'}>{l.active ? 'Activo' : 'Revocado'}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-navy">{l.name}{l.role ? ` · ${l.role === 'admin' ? 'administrador' : 'asesor'}` : ''}</span>
                <span className="block text-xs font-semibold text-slate-600">
                  WhatsApp: {maskWa(l.wa_id)}{l.wa_name ? ` (${l.wa_name})` : ''} · desde {when(l.linked_at)}{l.active ? ` · último mensaje ${when(l.last_seen_at)} · ${num(l.messages_7d)} preguntas en 7 días` : l.revoked_at ? ` · revocado ${when(l.revoked_at)}` : ''}
                </span>
              </span>
              {l.active && (
                <Button small busy={revoke.busy} onClick={() => void revoke.run(l)} aria-label={`Revocar WhatsApp de ${l.name}`}><UserX className="size-4" aria-hidden /> Revocar</Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-slate-600">Todavía nadie ha vinculado su WhatsApp.</p>
      )}
      {revoke.error && <Notice tone="danger">{revoke.error}</Notice>}
      <p className="text-xs text-slate-600">
        Los errores (mensajes que no salieron, resúmenes que fallaron) quedan en <b>Auditoría → Errores</b>. La conversación de cada persona se guarda solo para que
        Copiloto la recuerde: las últimas 30 líneas, máximo 3 días, y se borra al desvincular.
      </p>
    </div>
  )
}
