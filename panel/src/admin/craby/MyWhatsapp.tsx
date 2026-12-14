import { useEffect, useState } from 'react'
import { ExternalLink, Link2Off, ShieldCheck } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery } from '../hooks'
import { Button, LINK_BTN_MD, Notice } from '../ui'

/**
 * Copiloto → WhatsApp: cada persona vincula SU WhatsApp con un código de un solo uso (vence en 10 minutos) que le manda al número exclusivo
 * de Copiloto, elige si recibe los resúmenes y puede desvincularlo. Copiloto la reconoce por su WhatsApp (el celular que verifica Meta) y le
 * responde con sus mismos permisos del panel.
 */

export interface WhatsappStatus {
  enabled: boolean; configured: boolean; display_phone: string | null; phone_digits: string | null; linked: boolean; wa_id: string | null; linked_at: string | null
  notify_morning: boolean; notify_evening: boolean; notify_sales?: boolean; morning_at: string | null; evening_at: string | null; morning_on: boolean | null; evening_on: boolean | null
}
interface LinkCode { code: string; expires_at: string; phone_digits: string | null; display_phone: string | null; link: string | null }

const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Bogota' }).format(new Date(iso)) : '')
/** «573001234567» → «+57 300 •••• 567» (lo justo para reconocerlo). */
export const maskWa = (wa: string | null) => (wa ? `+${wa.slice(0, 2)} ${wa.slice(2, 5)} •••• ${wa.slice(-3)}` : '')

function useLeft(expires: string | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!expires) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [expires])
  return expires ? Math.max(0, Math.round((Date.parse(expires) - now) / 1000)) : 0
}

export function MyWhatsapp({ isAdmin, onSettings }: { isAdmin: boolean; onSettings: () => void }) {
  const [code, setCode] = useState<LinkCode | null>(null)
  const left = useLeft(code?.expires_at ?? null)
  const waiting = !!code && left > 0
  const res = useQuery<WhatsappStatus>('whatsapp/me', {}, { refreshMs: waiting ? 4_000 : undefined })
  const d = res.data
  const ask = useAction(async () => setCode(await api.post<LinkCode>('whatsapp/code', {})))
  const prefs = useAction(async (morning: boolean, evening: boolean) => {
    await api.rpc('craby_wa_set_my_notifications', { p_morning: morning, p_evening: evening })
    res.reload()
  })
  const sales = useAction(async (on: boolean) => {
    await api.rpc('craby_wa_set_my_sales', { p_on: on })
    res.reload()
  })
  const unlink = useAction(async () => {
    await api.post('whatsapp/unlink', {})
    setCode(null)
    res.reload()
  })

  if (!d) return res.error ? <Notice tone="danger">{res.error.message}</Notice> : <p className="text-sm font-semibold text-slate-600">Cargando…</p>
  const off = !d.configured || !d.enabled || !d.phone_digits

  return (
    <section aria-labelledby="wa-title" className="space-y-3 text-sm">
      <div className="rounded-2xl bg-white p-3.5 ring-1 ring-navy/10">
        <h3 id="wa-title" className="font-brand text-lg text-navy">Copiloto en WhatsApp</h3>
        <p className="mt-1 text-slate-700">
          El mismo Copiloto en el WhatsApp de siempre, por un número solo para el equipo (no el de clientes). Confirmas lo que te prepare con un botón.
        </p>
      </div>

      {off ? (
        <Notice tone="info">
          {isAdmin ? (
            <>Todavía no está conectado. Conéctalo en <button type="button" className="font-bold text-deep underline" onClick={onSettings}>Ajustes → Asistente IA → Copiloto en WhatsApp</button>.</>
          ) : (
            'Todavía no está encendido: el administrador lo conecta en el panel.'
          )}
        </Notice>
      ) : d.linked ? (
        <div className="space-y-3 rounded-2xl bg-white p-3.5 ring-1 ring-navy/10">
          <p className="font-bold text-emerald-800">✅ Vinculado con {maskWa(d.wa_id)}{d.linked_at ? ` desde el ${when(d.linked_at)}` : ''}.</p>
          <p className="text-slate-700">Escríbele a <a className="font-bold text-deep underline" href={`https://wa.me/${d.phone_digits}`} target="_blank" rel="noreferrer">{d.display_phone ?? `+${d.phone_digits}`}</a>.</p>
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
                <span className="block text-xs font-medium text-slate-600">Te llega listo para reenviar al grupo del proveedor (si le escribiste a Copiloto en las últimas 24 horas). Te llegan tus ventas (y todas si eres administrador).</span></span>
            </label>
          </fieldset>
          {sales.error && <Notice tone="danger">{sales.error}</Notice>}
          <p className="text-xs text-slate-600">Si no le has escrito a Copiloto en las últimas 24 horas, el resumen te llega corto, con un botón «Ver detalle» (regla de WhatsApp).</p>
          {prefs.error && <Notice tone="danger">{prefs.error}</Notice>}
          <Button busy={unlink.busy} onClick={() => { if (window.confirm('¿Desvincular tu WhatsApp? Copiloto dejará de responderte allí y se borra la conversación.')) void unlink.run() }}>
            <Link2Off className="size-4" aria-hidden /> Desvincular WhatsApp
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
                <a className={LINK_BTN_MD} href={code.link} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden /> Abrir WhatsApp y vincular</a>
              )}
              <p className="text-xs text-slate-600">
                Se abre el chat con Copiloto ({code.display_phone ?? `+${code.phone_digits}`}) con el código ya escrito: solo toca «Enviar». Hazlo desde
                TU WhatsApp: ese número queda vinculado a tu cuenta. Sirve una sola vez.
              </p>
              <p role="status" className="text-xs font-bold text-slate-500">Esperando a que lo mandes…</p>
            </>
          ) : (
            <>
              <p className="text-slate-700">Pide un código y mándaselo a Copiloto desde tu WhatsApp. Sirve una sola vez y vence en 10 minutos.</p>
              <Button variant="primary" busy={ask.busy} onClick={() => void ask.run()}>{code ? 'Pedir otro código' : 'Vincular mi WhatsApp'}</Button>
              {code && <p className="text-xs font-semibold text-amber-800">Ese código ya venció.</p>}
            </>
          )}
          {ask.error && <Notice tone="danger">{ask.error}</Notice>}
        </div>
      )}

      <p className="flex items-start gap-1.5 text-xs text-slate-600">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-deep" aria-hidden />
        Copiloto te reconoce por tu número de WhatsApp. Si pierdes el celular o cambias de número, desvincúlalo aquí o pídeselo al administrador.
      </p>
    </section>
  )
}
