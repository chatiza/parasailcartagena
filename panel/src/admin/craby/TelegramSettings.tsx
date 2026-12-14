import { useState } from 'react'
import { BarChart3, CircleAlert, PlugZap, UserX } from 'lucide-react'
import { api } from '../api'
import { num } from '../format'
import { useAction, useQuery } from '../hooks'
import { Button, Notice, TextInput } from '../ui'

/**
 * Ajustes → Asistente IA → Copiloto en Telegram (solo el administrador): conectar el bot, encenderlo, las horas de los resúmenes, quién está
 * vinculado (y revocarlo), la actividad de la semana y los errores del aviso de Telegram. La llave del bot nunca pasa por aquí: vive en
 * Vercel (TELEGRAM_BOT_TOKEN).
 */

interface LinkRow { user_id: string; name: string; role: string | null; tg_name: string; active: boolean; linked_at: string; last_seen_at: string | null; revoked_at: string | null; messages_7d: number }
interface TgSettings { enabled: boolean; bot_username: string | null; morning_on: boolean; morning_at: string; evening_on: boolean; evening_at: string; updated_at: string }
interface TgAdmin {
  settings: TgSettings
  links: LinkRow[]
  notifications_7d: { sent: number; failed: number }
  actions_7d: number
  configured: boolean
  site: boolean
  webhook: { connected: boolean; pending?: number; last_error?: string | null; last_error_at?: string | null; error?: string } | null
}
interface Connected { bot_username: string; webhook: boolean; probe: number | null; session_ok: boolean }

const when = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }).format(new Date(iso)) : '—')
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

function ScheduleForm({ s, onSaved }: { s: TgSettings; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(s.enabled)
  const [morningOn, setMorningOn] = useState(s.morning_on)
  const [morningAt, setMorningAt] = useState(s.morning_at)
  const [eveningOn, setEveningOn] = useState(s.evening_on)
  const [eveningAt, setEveningAt] = useState(s.evening_at)
  const ok = HHMM.test(morningAt) && HHMM.test(eveningAt)
  const changed = enabled !== s.enabled || morningOn !== s.morning_on || morningAt !== s.morning_at || eveningOn !== s.evening_on || eveningAt !== s.evening_at
  const save = useAction(async () => {
    await api.rpc('save_telegram_settings', { p_enabled: enabled, p_morning_on: morningOn, p_morning_at: morningAt, p_evening_on: eveningOn, p_evening_at: eveningAt })
    onSaved()
  })
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
      <label className="flex items-start gap-2.5 text-sm font-bold text-navy">
        <input type="checkbox" className="mt-0.5 size-4" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>Copiloto en Telegram encendido<span className="block text-xs font-medium text-slate-600">Apagado, el bot no responde a nadie (ni siquiera a quien ya está vinculado) y no se pueden pedir códigos.</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <fieldset className="space-y-1.5 rounded-2xl bg-sea-50 p-3">
          <label className="flex items-center gap-2 text-sm font-bold text-navy">
            <input type="checkbox" className="size-4" checked={morningOn} onChange={(e) => setMorningOn(e.target.checked)} /> Resumen de la mañana
          </label>
          <label htmlFor="tg-morning" className="sr-only">Hora del resumen de la mañana</label>
          <TextInput id="tg-morning" type="time" value={morningAt} onChange={(e) => setMorningAt(e.target.value)} disabled={!morningOn} className="max-w-36" />
          <p className="text-xs text-slate-600">Reservas de hoy y de mañana y los pendientes de cada persona.</p>
        </fieldset>
        <fieldset className="space-y-1.5 rounded-2xl bg-sea-50 p-3">
          <label className="flex items-center gap-2 text-sm font-bold text-navy">
            <input type="checkbox" className="size-4" checked={eveningOn} onChange={(e) => setEveningOn(e.target.checked)} /> Cierre del día
          </label>
          <label htmlFor="tg-evening" className="sr-only">Hora del cierre del día</label>
          <TextInput id="tg-evening" type="time" value={eveningAt} onChange={(e) => setEveningAt(e.target.value)} disabled={!eveningOn} className="max-w-36" />
          <p className="text-xs text-slate-600">Lo vendido hoy, el avance del mes y lo que queda para mañana.</p>
        </fieldset>
      </div>
      <p className="text-xs text-slate-600">Hora de Colombia. Cada persona lo recibe una vez al día (hasta 3 horas después de la hora, por si el panel estaba ocupado) y puede apagar los suyos.</p>
      {!ok && <p role="alert" className="text-xs font-semibold text-red-700">Escribe las horas como HH:MM (por ejemplo, 07:30).</p>}
      {save.error && <Notice tone="danger">{save.error}</Notice>}
      <div className="flex justify-end"><Button type="submit" variant="primary" busy={save.busy} disabled={!ok || !changed}>Guardar</Button></div>
    </form>
  )
}

export function TelegramSettings() {
  const res = useQuery<TgAdmin>('telegram')
  const d = res.data
  const [result, setResult] = useState<Connected | null>(null)
  const connect = useAction(async () => {
    setResult(await api.post<Connected>('telegram/connect', {}))
    res.reload()
  })
  const revoke = useAction(async (row: LinkRow) => {
    if (!window.confirm(`¿Revocar el acceso de ${row.name} a Copiloto por Telegram? Deja de responderle y se borra su conversación. Puede volver a vincularse con un código nuevo.`)) return
    await api.post('telegram/unlink', { user_id: row.user_id })
    res.reload()
  })
  if (!d?.settings) return res.error ? <Notice tone="danger">{res.error.message}</Notice> : <p className="text-sm text-slate-600">Cargando…</p>
  const bot = d.settings.bot_username
  const hook = d.webhook
  const links = Array.isArray(d.links) ? d.links : []
  const sent = d.notifications_7d ?? { sent: 0, failed: 0 }
  const active = links.filter((l) => l.active)
  return (
    <div className="space-y-4 text-sm">
      <p className="text-slate-700">
        El mismo Copiloto desde Telegram: cada persona vincula su cuenta con un código desde el botón Copiloto (ícono del avión de papel) y el bot le
        responde con sus mismos permisos del panel. Lo que Copiloto prepare llega con botones para confirmar o cancelar; nada se hace sin confirmar.
      </p>

      {/* 1. El bot */}
      <div className="space-y-2 rounded-2xl bg-white p-3 ring-1 ring-navy/10">
        <p className="flex items-center gap-1.5 font-bold text-navy"><PlugZap className="size-4 text-deep" aria-hidden /> El bot</p>
        {!d.configured ? (
          <Notice tone="warning">
            Falta la llave del bot. Créalo en Telegram con <b>@BotFather</b> (/newbot) y guarda la llave que te da en <b>Vercel → Settings → Environment
            Variables</b> como <code className="rounded bg-white/70 px-1">TELEGRAM_BOT_TOKEN</code> (Producción, marcada como sensible). Después vuelve a
            desplegar y toca «Conectar». No la pegues aquí ni en el chat.
          </Notice>
        ) : (
          <>
            <p className="flex flex-wrap items-center gap-2">
              <span className={hook?.connected ? 'rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-extrabold text-emerald-900' : 'rounded-full bg-amber-100 px-2.5 py-1 text-xs font-extrabold text-amber-900'}>
                {hook?.connected ? 'Conectado' : 'Sin conectar'}
              </span>
              {bot && <a className="font-bold text-deep underline" href={`https://t.me/${bot}`} target="_blank" rel="noreferrer">@{bot}</a>}
              <Button variant={hook?.connected ? 'secondary' : 'primary'} busy={connect.busy} disabled={!d.site} onClick={() => void connect.run()}>{hook?.connected ? 'Volver a conectar' : 'Conectar'}</Button>
            </p>
            {!d.site && <Notice tone="warning">Falta la dirección del sitio (SITE_URL en Vercel): Telegram la necesita para avisarle al bot.</Notice>}
            {hook?.error && <Notice tone="danger">{hook.error === 'telegram_bad_token' ? 'Telegram no reconoce la llave del bot: revisa TELEGRAM_BOT_TOKEN en Vercel.' : 'Telegram no respondió al revisar el bot.'}</Notice>}
            {hook?.last_error && (
              <p className="flex items-start gap-1.5 rounded-xl bg-red-50 p-2.5 text-xs font-semibold text-red-900 ring-1 ring-red-200">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />Último error al avisarle al panel ({when(hook.last_error_at)}): {hook.last_error}
              </p>
            )}
            {!!hook?.pending && <p className="text-xs font-semibold text-amber-800">{num(hook.pending)} mensajes esperando a que el panel los reciba.</p>}
            {connect.error && <Notice tone="danger">{connect.error}</Notice>}
            {result && (
              <Notice tone={result.session_ok ? 'success' : 'warning'}>
                Bot <b>@{result.bot_username}</b> conectado: Telegram ya le avisa al panel con su secreto.{' '}
                {result.session_ok ? 'La prueba de sesión funcionó (Copiloto puede responder con los permisos de cada persona).' : 'La prueba de sesión NO funcionó: revisa Auditoría → Errores.'}
              </Notice>
            )}
          </>
        )}
      </div>

      {/* 2. Encendido y horarios */}
      <ScheduleForm key={d.settings.updated_at} s={d.settings} onSaved={res.reload} />

      {/* 3. Actividad */}
      <p className="flex items-center gap-1.5 font-semibold text-slate-700"><BarChart3 className="size-4 text-deep" aria-hidden />
        Últimos 7 días: {num(sent.sent)} resúmenes enviados · {num(sent.failed)} fallaron · {num(d.actions_7d ?? 0)} acciones preparadas desde Telegram ·{' '}
        {num(active.length)} {active.length === 1 ? 'persona vinculada' : 'personas vinculadas'}
      </p>

      {/* 4. Personas */}
      {links.length ? (
        <ul className="divide-y divide-navy/10 rounded-2xl bg-white ring-1 ring-navy/10" aria-label="Personas vinculadas a Copiloto por Telegram">
          {links.map((l) => (
            <li key={l.user_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
              <span className={l.active ? 'rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-extrabold text-emerald-900' : 'rounded-full bg-slate-100 px-2 py-0.5 text-xs font-extrabold text-slate-700'}>{l.active ? 'Activo' : 'Revocado'}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-navy">{l.name}{l.role ? ` · ${l.role === 'admin' ? 'administrador' : 'asesor'}` : ''}</span>
                <span className="block text-xs font-semibold text-slate-600">
                  Telegram: {l.tg_name || '—'} · desde {when(l.linked_at)}{l.active ? ` · último mensaje ${when(l.last_seen_at)} · ${num(l.messages_7d)} preguntas en 7 días` : l.revoked_at ? ` · revocado ${when(l.revoked_at)}` : ''}
                </span>
              </span>
              {l.active && (
                <Button small busy={revoke.busy} onClick={() => void revoke.run(l)} aria-label={`Revocar a ${l.name}`}><UserX className="size-4" aria-hidden /> Revocar</Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-slate-600">Todavía nadie ha vinculado su Telegram.</p>
      )}
      {revoke.error && <Notice tone="danger">{revoke.error}</Notice>}
      <p className="text-xs text-slate-600">
        Los errores del bot (mensajes que no salieron, resúmenes que fallaron) quedan en <b>Auditoría → Errores</b>. La conversación de cada persona se
        guarda solo para que Copiloto la recuerde: las últimas 30 líneas, máximo 3 días, y se borra al desvincular.
      </p>
    </div>
  )
}
