import { useState } from 'react'
import { Plus } from 'lucide-react'
import { ApiFail, api } from '../api'
import { useAdmin } from '../context'
import { useAction, useQuery } from '../hooks'
import { Badge, Button, Card, Empty, ErrorState, Field, Loading, Modal, Notice, PageTitle, TextInput } from '../ui'
import { PRODUCTS, productLabel } from '../availability/model'
import { Switch, prettyPhone } from './AlertRecipients'
import { useFulfillmentOptions, type FulfillmentOptions } from '../AltOperator'

/** Las columnas de la matriz: Parasail y «Otros productos» (cualquier otro plan que se venda, p. ej. un transporte o un tour de aliado). */
const COLUMNS = [...PRODUCTS, 'otro'] as const
const columnLabel = (id: string): string => (id === 'otro' ? 'Otros productos' : productLabel(id))

/**
 * Configuración → Notificaciones: matriz persona × producto de los avisos de venta por WhatsApp (venta pagada y pago pendiente).
 * Cada interruptor se guarda solo y de inmediato en la base (whatsapp_recipient_products): apagar uno no cambia a nadie más.
 * Sin configurar = encendido, así los números que ya recibían avisos siguen recibiendo todo. Las personas son las mismas de
 * «Avisos WhatsApp» (allí se elige si cada una recibe «venta pagada», «pago pendiente» o ambos, y se pausan o quitan).
 */

interface Recipient { id: string; name: string; phone: string; active: boolean; notify_paid?: boolean; notify_pending?: boolean }
interface Data { managed: boolean; rows: Recipient[]; legacy: { phone: string }[] }
interface Pref { recipient_id: string; experience_id: string; enabled: boolean }

function AddPerson({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', phone: '' })
  const act = useAction(async () => {
    await api.post('sales-recipients', { name: f.name, phone: f.phone })
    onDone()
    onClose()
  })
  return (
    <Modal title="Agregar persona" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run() }}>
        <Field label="Nombre" hint="Ej.: Oscar, Guía Marine Parasail, Asesor 1">{(id) => <TextInput id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={80} />}</Field>
        <Field label="WhatsApp" hint="Colombia: 300 123 4567. Otro país: con + e indicativo.">{(id) => <TextInput id={id} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required />}</Field>
        <p className="text-xs font-medium text-slate-600">Recibirá todos los productos y los dos avisos (venta pagada y pago pendiente). Luego apaga lo que no le corresponda.</p>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button onClick={onClose}>Cancelar</Button><Button type="submit" variant="primary" busy={act.busy}>Agregar</Button></div>
      </form>
    </Modal>
  )
}

function Toggle({ r, product, enabled, onDone }: { r: Recipient; product: string; enabled: boolean; onDone: (v: boolean) => void }) {
  const act = useAction(async (v: boolean) => {
    try {
      await api.rpc('admin_set_recipient_product', { p_recipient: r.id, p_experience: product, p_enabled: v })
    } catch (e) {
      // Sin la migración «Otros productos» la base aún no acepta esa columna.
      if (product === 'otro' && e instanceof ApiFail && e.code === 'invalid_experience') throw new Error('Falta aplicar en la base la actualización «Otros productos».', { cause: e })
      throw e
    }
    onDone(v)
  })
  return (
    <span className="inline-flex flex-col items-center gap-0.5">
      <Switch checked={enabled} busy={act.busy} onChange={(v) => void act.run(v)} label={`${columnLabel(product)} para ${r.name}: ${enabled ? 'encendido' : 'apagado'}`} />
      <span className={enabled ? 'text-[11px] font-extrabold text-emerald-700' : 'text-[11px] font-extrabold text-slate-600'}>{enabled ? 'Sí' : 'No'}</span>
      {act.error && <span role="alert" className="max-w-28 text-center text-[11px] font-bold text-coral-dark">{act.error}</span>}
    </span>
  )
}

/**
 * «Es de…»: liga el número a un proveedor u operador (contacto → proveedor). Así no le llegan los avisos de las ventas que hace otro operador
 * (operador alternativo). Sin ligar = recibe todo (administración, finanzas). Se guarda al instante.
 */
function ProviderLink({ r, opts, onDone }: { r: Recipient; opts: FulfillmentOptions; onDone: () => void }) {
  const link = opts.recipients.find((x) => x.id === r.id)
  const current = link?.provider_id ?? ''
  // Ligado a uno desactivado (el dueño, el dueño del parasail: no opera): se muestra igual para no perder la elección.
  const extra = current && !opts.providers.some((p) => p.id === current) ? [{ id: current, name: link?.provider_name || 'Proveedor desactivado' }] : []
  const [value, setValue] = useState(current)
  const act = useAction(async (v: string) => {
    setValue(v)
    await api.rpc('admin_set_recipient_provider', { p_recipient: r.id, p_provider: v || null })
    onDone()
  })
  return (
    <span className="mt-1.5 block">
      <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
        Es de
        <select value={value} disabled={act.busy} onChange={(e) => void act.run(e.target.value)} aria-label={`${r.name}: es de un proveedor u operador`}
          className="min-h-8 max-w-40 rounded-lg border border-slate-300 bg-white px-1.5 text-xs font-bold text-ink">
          <option value="">Parasail Cartagena (recibe todo)</option>
          {[...extra, ...opts.providers].map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {act.error && <span role="alert" className="block text-[11px] font-bold text-coral-dark">{act.error}</span>}
    </span>
  )
}

export default function Notifications({ embedded = false }: { embedded?: boolean } = {}) {
  const { go } = useAdmin()
  const q = useQuery<Data>('sales-recipients')
  const prefs = useQuery<{ rows: Pref[] }>('recipient-products')
  // A qué proveedor está ligado cada número (operador alternativo). Si la base aún no lo tiene, la matriz sale igual, sin «Es de».
  const fopts = useFulfillmentOptions()
  const [local, setLocal] = useState<Record<string, boolean>>({})
  const [adding, setAdding] = useState(false)
  const importList = useAction(async () => {
    await api.post('sales-recipients/import')
    q.reload()
  })
  const enabled = (rid: string, p: string): boolean => {
    const k = `${rid}|${p}`
    if (k in local) return local[k]!
    return prefs.data?.rows.find((x) => x.recipient_id === rid && x.experience_id === p)?.enabled ?? true
  }
  const set = (rid: string, p: string, v: boolean) => setLocal((m) => ({ ...m, [`${rid}|${p}`]: v }))
  const rows = q.data?.rows ?? []

  const add = <Button small variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Agregar persona</Button>
  const intro = (
    <p className="border-b-2 border-navy/5 px-4 py-3 text-sm text-slate-700">
      Cada interruptor se guarda al instante y solo cambia a esa persona y ese producto. Aplica a <b>venta pagada</b> y <b>pago pendiente</b> (web y ventas manuales);
      <b>Otros productos</b> son las ventas de cualquier otro plan (p. ej. un transporte o «Otro producto o plan…»). <b>Es de</b>: si el número es de un operador o es
      el contacto de Marine Parasail, no le llegan las ventas que hace otro operador (operador alternativo). Para elegir qué aviso recibe cada una, pausar o quitar números: <button type="button" className="font-extrabold text-deep underline" onClick={() => go('avisos')}>Avisos de ventas</button>.
    </p>
  )

  return (
    <>
      {!embedded && <PageTitle title="Notificaciones por producto" sub="Qué productos le avisan a cada persona por WhatsApp" />}
      {prefs.error?.code === 'migration_pending' && <div className="mb-4"><Notice tone="warning">Falta aplicar la actualización de la base de datos «control de disponibilidad» para guardar esta configuración.</Notice></div>}

      {(q.loading || prefs.loading) && <Card pad={false}><Loading /></Card>}
      {q.error && !q.data && <Card pad={false}><ErrorState message={q.error.message} onRetry={q.reload} /></Card>}
      {q.data && !q.data.managed && (
        <Card title="Productos por persona" pad={false}>
          {intro}
          <div className="space-y-3 p-4">
            <p className="text-sm text-slate-700">
              Hoy los avisos de venta van a los números configurados en Vercel ({q.data.legacy.map((l) => prettyPhone(l.phone)).join(', ') || 'ninguno'}). Para elegir productos por persona, primero pasa la lista al panel.
            </p>
            {importList.error && <Notice tone="danger">{importList.error}</Notice>}
            <Button variant="primary" busy={importList.busy} onClick={() => void importList.run()}>Administrarlos aquí</Button>
          </div>
        </Card>
      )}

      {q.data?.managed && (
        <Card title="Productos por persona" action={add} pad={false}>
          {intro}
          {rows.length === 0 ? (
            <Empty title="Nadie recibe avisos de venta" hint="Agrega a la primera persona." />
          ) : prefs.data ? (
            // Una sola tabla también en el celular: nombre a la izquierda y un interruptor por producto.
            <table className="w-full text-sm">
              <caption className="sr-only">Notificaciones de WhatsApp por persona y producto</caption>
              <thead>
                <tr className="border-b-2 border-navy/10 bg-cream/70 text-left text-xs font-extrabold text-navy">
                  <th scope="col" className="px-3 py-3 sm:px-4">Persona</th>
                  {COLUMNS.map((p) => <th key={p} scope="col" className="px-1 py-3 text-center sm:px-4">{columnLabel(p)}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-navy/5">
                {rows.map((r) => (
                  <tr key={r.id} className={r.active ? '' : 'opacity-60'}>
                    <th scope="row" className="px-3 py-3 text-left font-normal sm:px-4">
                      <b className="text-ink">{r.name}</b>
                      <span className="block text-xs font-medium tabular-nums text-slate-600">{prettyPhone(r.phone)}</span>
                      {!r.active && <Badge tone="warning">Pausado</Badge>}
                      {fopts.data && <ProviderLink r={r} opts={fopts.data} onDone={fopts.reload} />}
                    </th>
                    {COLUMNS.map((p) => (
                      <td key={p} className="px-1 py-3 text-center sm:px-4"><Toggle r={r} product={p} enabled={enabled(r.id, p)} onDone={(v) => set(r.id, p, v)} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </Card>
      )}
      {adding && <AddPerson onClose={() => setAdding(false)} onDone={q.reload} />}
    </>
  )
}
