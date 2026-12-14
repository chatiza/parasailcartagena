import { useEffect, useState } from 'react'
import { ExternalLink, Link2Off, ShieldCheck } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery } from '../hooks'
import { Button, LINK_BTN_MD, Notice } from '../ui'

/**
 * Copiloto → Telegram: cada persona vincula SU Telegram con un código de un solo uso (vence en 10 minutos), elige si recibe los resúmenes y
 * puede desvincularlo. El bot la reconoce por su cuenta de Telegram (no por su @nombre) y responde con sus mismos permisos del panel.
 */

export interface TelegramStatus {
  enabled: boolean; configured: boolean; bot_username: string | null; linked: boolean; tg_name: string | null; linked_at: string | null
  notify_morning: boolean; notify_evening: boolean; notify_sales?: boolean; morning_at: string | null; evening_at: string | null; morning_on: boolean | null; evening_on: boolean | null
}
interface LinkCode { code: string; expires_at: string; bot_username: string | null; link: string | null }

const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Bogota' }).format(new Date(iso)) : '')

/** Segundos que le quedan al código (se actualiza cada segundo mientras se muestra). */
function useLeft(expires: string | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expires) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [expires])
  return expires ? Math.max(0, Math.round((Date.parse(expires) - now) / 1000)) : 0
}

export function MyTelegram({ isAdmin, onSettings }: { isAdmin: boolean; onSettings: () => void }) {
  const [code, setCode] = useState<LinkCode | null>(null)
  const left = useLeft(code?.expires_at ?? null)
  // Mientras hay un código a la vista, se revisa cada 4 s si ya se vinculó (para mostrarlo sin recargar).
  const waiting = !!code && left > 0
  const res = useQuery<TelegramStatus>('telegram/me', {}, { refreshMs: waiting ? 4_000 : undefined })
  const d = res.data
  const ask = useAction(async () => setCode(await api.post<LinkCode>('telegram/code', {})))
  const prefs = useAction(async (morning: boolean, evening: boolean) => {
    await api.rpc('telegram_set_my_notifications', { p_morning: morning, p_evening: evening })
    res.reload()
  })
  const sales = useAction(async (on: boolean) => {
    await api.rpc('telegram_set_my_sales', { p_on: on })
    res.reload()
  })
  const unlink = useAction(async () => {
    await api.post('telegram/unlink', {})
    setCode(null)
    res.reload()
  })

  if (!d) return res.error ? <Notice tone="danger">{res.error.message}</Notice> : <p className="text-sm font-semibold text-slate-600">Cargando…</p>
  const off = !d.configured || !d.enabled || !d.bot_username

  return (
    <section aria-labelledby="tg-title" className="space-y-3 text-sm">
      <div className="rounded-2xl bg-white p-3.5 ring-1 ring-navy/10">
        <h3 id="tg-title" className="font-brand text-lg text-navy">Copiloto en Telegram</h3>
        <p className="mt-1 text-slate-700">
          El mismo Copiloto en tu celular: pregúntale por reservas, cupos, clientes o ventas, y confirma lo que te prepare con un botón. Ves y haces
          exactamente lo mismo que aquí, ni más ni menos.
        </p>
      </div>

      {off ? (
        <Notice tone="info">
          {isAdmin ? (
            <>Todavía no está conectado. Conéctalo en <button type="button" className="font-bold text-deep underline" onClick={onSettings}>Ajustes → Asistente IA → Copiloto en Telegram</button>.</>
          ) : (
            'Todavía no está encendido: el administrador lo conecta en el panel.'
          )}
        </Notice>
      ) : d.linked ? (
        <div className="space-y-3 rounded-2xl bg-white p-3.5 ring-1 ring-navy/10">
          <p className="font-bold text-emerald-800">✅ Vinculado{d.tg_name ? ` con ${d.tg_name}` : ''}{d.linked_at ? ` desde el ${when(d.linked_at)}` : ''}.</p>
          <p className="text-slate-700">Escríbele a <a className="font-bold text-deep underline" href={`https://t.me/${d.bot_username}`} target="_blank" rel="noreferrer">@{d.bot_username}</a>.</p>
          <fieldset className="space-y-2" disabled={prefs.busy || sales.busy}>
            <legend className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Resúmenes que me llegan</legend>
            <label className="flex items-start gap-2.5 font-bold text-navy">
              <input type="checkbox" className="mt-0.5 size-4" checked={d.notify_morning} disabled={!d.morning_on} onChange={(e) => void prefs.run(e.target.checked, d.notify_evening)} />
              <span>Resumen de la mañana{d.morning_on ? ` (${d.morning_at})` : ''}
                <span className="block text-xs font-medium text-slate-600">{d.morning_on ? 'Reservas de hoy y mañana y tus pendientes.' : 'Apagado por el administrador.'}</span></span>
            </label>
            <label className="flex items-start gap-2.5 font-bold text-navy">
              <input type="checkbox" className="mt-0.5 size-4" checked={d.notify_evening} disabled={!d.evening_on} onChange={(e) => void prefs.run(d.notify_morning, e.target.checked)} />
              <span>Cierre del día{d.evening_on ? ` (${d.evening_at})` : ''}
                <span className="block text-xs font-medium text-slate-600">{d.evening_on ? 'Lo que vendiste, cómo va tu mes y lo que queda para mañana.' : 'Apagado por el administrador.'}</span></span>
            </label>
            <label className="flex items-start gap-2.5 font-bold text-navy">
              <input type="checkbox" className="mt-0.5 size-4" checked={d.notify_sales !== false} onChange={(e) => void sales.run(e.target.checked)} />
              <span>Reporte de cada venta
                <span className="block text-xs font-medium text-slate-600">Te llega listo para copiar y pegar en el grupo del proveedor. Te llegan tus ventas (y todas si eres administrador).</span></span>
            </label>
          </fieldset>
          {sales.error && <Notice tone="danger">{sales.error}</Notice>}
          {prefs.error && <Notice tone="danger">{prefs.error}</Notice>}
          <Button busy={unlink.busy} onClick={() => { if (window.confirm('¿Desvincular tu Telegram? Copiloto dejará de responderte allí y se borra la conversación.')) void unlink.run() }}>
            <Link2Off className="size-4" aria-hidden /> Desvincular
          </Button>
          {unlink.error && <Notice tone="danger">{unlink.error}</Notice>}
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl bg-white p-3.5 ring-1 ring-navy/10">
          {code && left > 0 ? (
            <>
              <p className="font-bold text-navy">Tu código (vence en {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}):</p>
              <p className="select-all rounded-xl bg-sun/40 py-3 text-center font-mono text-3xl font-extrabold tracking-[0.25em] text-navy" aria-label={`Código ${code.code.split('').join(' ')}`}>{code.code}</p>
              {code.link && (
                <a className={LINK_BTN_MD} href={code.link} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden /> Abrir Telegram y vincular</a>
              )}
              <p className="text-xs text-slate-600">
                Se abre el chat con @{code.bot_username}: toca «Iniciar» y listo. Si lo abres en otro celular, búscalo y mándale el código. Sirve una sola vez.
              </p>
              <p role="status" className="text-xs font-bold text-slate-500">Esperando a que lo mandes…</p>
            </>
          ) : (
            <>
              <p className="text-slate-700">Pide un código y mándaselo al bot desde tu Telegram. Sirve una sola vez y vence en 10 minutos.</p>
              <Button variant="primary" busy={ask.busy} onClick={() => void ask.run()}>{code ? 'Pedir otro código' : 'Vincular mi Telegram'}</Button>
              {code && <p className="text-xs font-semibold text-amber-800">Ese código ya venció.</p>}
            </>
          )}
          {ask.error && <Notice tone="danger">{ask.error}</Notice>}
        </div>
      )}

      <p className="flex items-start gap-1.5 text-xs text-slate-600">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-deep" aria-hidden />
        El bot te reconoce por tu cuenta de Telegram (no por tu nombre de usuario). Si pierdes el celular, desvincúlalo aquí o pídeselo al administrador.
      </p>
    </section>
  )
}
