import { useMemo, useState, type ReactNode } from 'react'
import { MessageCircle, Pencil, Receipt } from 'lucide-react'
import { api } from '../../api'
import { useAction, useQuery, useRefreshOn } from '../../hooks'
import { ERRORS } from '../../labels'
import { money, num, shortDay, waDigits } from '../../format'
import { adCodeOf } from '../../../lib/adCodes'
import { Button, ChannelBadge, Empty, ErrorState, Field, Loading, Modal, Notice, Segmented, TextInput } from '../../ui'
import { productLabel } from '../../availability/model'
import { periodParams, type Period } from './period'
import { plural, type AdsSales, type SaleRow } from './types'
import { Panel, TFOOT, THEAD, TROW } from './kit'
import { LeadOriginEditor } from './LeadOrigin'
import { channelShort } from '../../../lib/channel.js'

/**
 * El botón para abrir la conversación del cliente de una venta en Superchat. Las ventas pagadas pasan al buzón de ventas de Superchat: el
 * servidor busca allá SU conversación y lleva directo a ella (si no la encuentra, abre el chat por su celular, como antes). Es un enlace normal
 * a `/api/admin/ads-sale-chat/<venta>`, que responde con la redirección. Sin un celular que sirva, no hay botón.
 */
export function SaleChatLink({ sale, className, children }: { sale: Pick<SaleRow, 'id' | 'name' | 'phone'>; className?: string; children: ReactNode }) {
  if (!waDigits(sale.phone)) return null
  return (
    <a
      href={`/api/admin/ads-sale-chat/${encodeURIComponent(sale.id)}`}
      target="_blank"
      rel="noreferrer"
      className={className}
      title="Abre su conversación en Superchat (buzón de ventas)."
      aria-label={`Abrir la conversación de ${sale.name} en Superchat`}
      data-chat="superchat"
    >
      {children}
    </a>
  )
}

/**
 * El origen con que se cuenta una venta en Anuncios: su anuncio; «Web» si se vendió en la web; si no, el «Origen del Lead» que el equipo anotó en
 * Superchat (Web 2, Instagram…); y si no hay, «Otros» (marcada así) o «Sin anuncio».
 */
export function originLabel(r: Pick<SaleRow, 'code' | 'other' | 'channel' | 'lead_origin' | 'web_origin'>): string {
  if (r.code) return r.code
  if (r.channel === 'web') return channelShort(r.web_origin) ?? 'Web'
  return r.lead_origin || (r.other ? 'Otros' : 'Sin anuncio')
}

/** Las ventas del periodo, una por una, con el anuncio de origen de cada una (las 300 más recientes). El origen se puede cambiar a mano. */
export default function Ventas({ period, signal }: { period: Period; signal: number }) {
  const q = useQuery<AdsSales>('ads-sales', periodParams(period), { refreshMs: 300_000 })
  useRefreshOn(signal, q.reload)
  const [editing, setEditing] = useState<SaleRow | null>(null)
  const d = q.data
  // Los códigos que ya aparecen en el periodo: se ofrecen al escribir el anuncio de origen.
  const codes = useMemo(() => [...new Set((d?.rows ?? []).flatMap((r) => [r.code, r.lead_code]).filter((c): c is string => !!c))].sort(), [d])
  if (q.loading) return <Panel pad={false}><Loading rows={5} /></Panel>
  if (q.error && !d) return <Panel><ErrorState message={q.error.message} onRetry={q.reload} /></Panel>
  if (!d) return null
  if (d.total === 0) return <Panel><Empty title="No hay ventas en este periodo" hint="Prueba con un periodo más largo." /></Panel>
  const total = d.rows.reduce((n, r) => n + r.net_cop, 0)
  return (
    <Panel title={`Ventas del periodo (${plural(d.total, 'venta', 'ventas')})`} icon={Receipt} pad={false}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <caption className="sr-only">Ventas del periodo con su anuncio de origen</caption>
          <thead className={THEAD}>
            <tr>
              <th scope="col" className="px-3 py-2 text-left">Fecha</th>
              <th scope="col" className="px-3 py-2 text-left">Cliente</th>
              <th scope="col" className="px-3 py-2 text-left">Producto</th>
              <th scope="col" className="px-3 py-2 text-right">Personas</th>
              <th scope="col" className="px-3 py-2 text-left">Canal</th>
              <th scope="col" className="px-3 py-2 text-left">Origen</th>
              <th scope="col" className="px-3 py-2 text-right">Valor</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r.id} className={TROW}>
                <td className="whitespace-nowrap px-3 py-2">{shortDay(r.day)}</td>
                <th scope="row" className="px-3 py-2 text-left font-semibold text-ink">
                  <span className="flex items-center gap-1.5">
                    <span className="break-words">{r.name}</span>
                    <SaleChatLink sale={r} className="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100 hover:ring-emerald-500">
                      <MessageCircle className="size-3.5" aria-hidden />
                    </SaleChatLink>
                  </span>
                </th>
                <td className="px-3 py-2">{productLabel(r.product)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{num(r.people)}</td>
                <td className="px-3 py-2"><ChannelBadge value={r.channel} /></td>
                <td className="whitespace-nowrap px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setEditing(r)}
                    title="Cambiar el origen"
                    aria-label={`Origen: ${originLabel(r)}${r.manual ? ' (puesto a mano)' : ''}. Cambiar el origen de la venta de ${r.name}`}
                    className="group inline-flex items-center gap-1.5 rounded text-left hover:text-deep"
                  >
                    <span>{originLabel(r)}</span>
                    {r.manual && <span className="rounded-full bg-sand/60 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-navy">a mano</span>}
                    <Pencil className="size-3.5 text-slate-400 group-hover:text-deep" aria-hidden />
                  </button>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums">{money(r.net_cop)}</td>
              </tr>
            ))}
          </tbody>
          {d.total <= d.rows.length && (
            <tfoot>
              <tr className={TFOOT}>
                <th scope="row" colSpan={6} className="px-3 py-2 text-left">Total</th>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {d.total > d.rows.length && <p className="px-3 py-2 text-xs font-medium text-slate-600">Se muestran las {num(d.rows.length)} más recientes de {num(d.total)}.</p>}
      <p className="px-3 py-2 text-xs font-medium text-slate-600">Toca el origen para cambiarlo (por ejemplo, si llegó por un anuncio y compró en la web) o para corregir el «Origen del Lead» del cliente en Superchat. El botón verde junto al cliente abre directo su conversación en Superchat (en el buzón de ventas, adonde pasan las ventas pagadas), para revisar por dónde llegó.</p>
      {editing && <OrigenModal sale={editing} codes={codes} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); q.reload() }} onChanged={q.reload} />}
    </Panel>
  )
}

type Mode = 'auto' | 'ad' | 'other'

/**
 * Cambiar el origen de una venta: un anuncio (con su código), «Otros» (no viene de anuncios) o «Automático» (el que da el celular del cliente).
 * Solo cambia cómo se cuenta en Anuncios (atribución, resumen, informe, reporte diario); la venta sigue igual en Reservas.
 */
export function OrigenModal({ sale, codes, onClose, onSaved, onChanged }: { sale: SaleRow; codes: string[]; onClose: () => void; onSaved: () => void; onChanged?: () => void }) {
  const web = sale.channel === 'web'
  const [mode, setMode] = useState<Mode>(!sale.manual ? 'ad' : sale.other ? 'other' : 'ad')
  const [text, setText] = useState(sale.manual && sale.code ? sale.code : sale.lead_code ?? sale.code ?? '')
  const code = adCodeOf(text)
  const save = useAction(async () => {
    if (mode === 'ad') await api.rpc('ads_set_sale_origin', { p_booking: sale.id, p_code: code })
    else if (mode === 'other') await api.rpc('ads_mark_sale', { p_booking: sale.id })
    else await api.rpc('ads_unmark_sale', { p_booking: sale.id })
    onSaved()
  })
  const options = [
    { id: 'ad' as const, label: 'Un anuncio' },
    ...(web ? [] : [{ id: 'other' as const, label: 'Otros' }]),
    { id: 'auto' as const, label: 'Automático' },
  ]
  const unchanged = mode === 'auto' && !sale.manual
  const invalid = mode === 'ad' && !code
  return (
    <Modal title="Cambiar el origen" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          <b className="text-ink">{sale.name}</b> · {productLabel(sale.product)} · {shortDay(sale.day)} · {money(sale.net_cop)} · <ChannelBadge value={sale.channel} />
          <br />
          Hoy cuenta como <b className="text-ink">{originLabel(sale)}</b>{sale.manual ? ' (puesto a mano)' : ''}.
        </p>
        <SaleChatLink sale={sale} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 text-sm font-bold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100">
          <MessageCircle className="size-4" aria-hidden /> Ver la conversación para revisar el anuncio
        </SaleChatLink>
        {/* Fuera del formulario: tiene su propio botón y su buscador no debe enviar el origen de la venta con Enter. */}
        <LeadOriginEditor bookingId={sale.id} manual={sale.manual} onSaved={onChanged} />
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!invalid && !unchanged) void save.run()
          }}
        >
          <Segmented label="¿Cómo cuenta esta venta en Anuncios?" options={options} value={mode} onChange={setMode} />
          {mode === 'ad' && (
            <Field label="Código del anuncio" hint={sale.lead_code ? `El cliente escribió por primera vez con ${sale.lead_code}.` : 'Por ejemplo PC-AD212 o AD212 (tráfico: PC-TR03).'}>
              {(id) => (
                <>
                  <TextInput id={id} value={text} onChange={(e) => setText(e.target.value)} list={`${id}-codes`} autoComplete="off" placeholder="PC-AD212" aria-invalid={!!text && !code} />
                  <datalist id={`${id}-codes`}>{codes.map((c) => <option key={c} value={c} />)}</datalist>
                  {text && !code && <p className="mt-1 text-xs font-bold text-coral-strong">No reconozco ese código. Escríbelo como PC-AD212 o AD212.</p>}
                </>
              )}
            </Field>
          )}
          {mode === 'other' && <p className="text-sm text-slate-600">La venta no viene de un anuncio: deja de contarse como «sin anuncio».</p>}
          {mode === 'auto' && <p className="text-sm text-slate-600">{web ? 'Vuelve a contarse como venta de la web.' : 'Vuelve a enlazarse sola con el anuncio por el que escribió el cliente (si lo hay).'}</p>}
          {web && mode === 'ad' && <p className="text-xs text-slate-500">La venta sigue siendo de la web en Reservas; aquí cuenta para el anuncio por el que llegó el cliente.</p>}
          {save.error && <Notice tone="danger">{ERRORS[save.error] ?? save.error}</Notice>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" onClick={onClose}>Cancelar</Button>
            <Button type="submit" variant="primary" busy={save.busy} disabled={invalid || unchanged}>Guardar</Button>
          </div>
        </form>
      </div>
    </Modal>
  )
}
