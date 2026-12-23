import { useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Camera, ImageIcon, Landmark, Pencil, Plus, Power, Save, Trash2 } from 'lucide-react'
import { api } from '../api'
import { useAction, useQuery } from '../hooks'
import { ERRORS } from '../labels'
import { toJpeg } from '../photo'
import { Badge, Button, Card, Empty, ErrorState, Field, Loading, Modal, Notice, PageTitle, TextArea, TextInput, cx } from '../ui'
import { ACCOUNT_NUMBER, DEFAULT_TRANSFER_CLOSING, DEFAULT_TRANSFER_INTRO, TRANSFER_LIMITS, transferAccountBlock, transferAccountsText, type TransferAccount } from '../../lib/transferAccounts'

/**
 * Finanzas → Cuentas para recibir (solo administrador): las cuentas a las que transfiere el cliente que toca «Transferencia» en la
 * cotización. Se agregan, se cambian, se prenden o apagan y se ordenan aquí, y valen al instante. Al cliente le llegan las ACTIVAS: un
 * mensaje con los datos de todas, la imagen de cada una (el QR) y el cierre. Sin ninguna activa sale la plantilla de Superchat de antes.
 */

type Account = TransferAccount & { image_ready: boolean }
interface Resp {
  migration_pending: boolean
  accounts: Account[]
  settings: { intro: string; closing: string }
  fallback: { id: string; name: string | null } | null
}

const TYPES = ['Ahorros', 'Corriente', 'Nequi', 'Daviplata', 'Llave Bre-B']

/** Texto con *negrita* como lo muestra WhatsApp. */
function WaText({ text }: { text: string }) {
  return <>{text.split(/(\*[^*\n]+\*)/g).map((part, i) => (part.length > 2 && part.startsWith('*') && part.endsWith('*') ? <b key={i}>{part.slice(1, -1)}</b> : part))}</>
}

function Bubble({ children, image }: { children: ReactNode; image?: boolean }) {
  return <div className={cx('max-w-xs rounded-2xl rounded-tl-sm bg-[#dcf8c6] text-sm text-slate-800 shadow-sm', image ? 'p-1' : 'whitespace-pre-line px-3.5 py-2.5')}>{children}</div>
}

/** Así le llega al cliente: el mensaje con los datos, la imagen de cada cuenta y el cierre (o la plantilla, si no hay ninguna activa). */
function Preview({ accounts, intro, closing, fallback }: { accounts: Account[]; intro: string; closing: string; fallback: Resp['fallback'] }) {
  const active = accounts.filter((a) => a.active)
  const text = transferAccountsText(intro, accounts)
  return (
    <Card title="Así le llega al cliente">
      <div role="group" aria-label="Vista previa del chat" className="space-y-2 rounded-2xl bg-[#efeae2] p-3">
        <Bubble>Transferencia</Bubble>
        {text ? (
          <>
            <Bubble><WaText text={text} /></Bubble>
            {active.filter((a) => a.image_path).map((a) => (
              <Bubble key={a.id} image><img src={a.image_path!} alt={`Imagen de ${a.bank}`} className="max-h-64 w-full rounded-xl object-contain" /></Bubble>
            ))}
            <Bubble><WaText text={closing.trim() || DEFAULT_TRANSFER_CLOSING} /></Bubble>
          </>
        ) : (
          <p className="rounded-xl bg-white/80 p-3 text-xs font-semibold text-slate-600">
            Sin cuentas activas le llega la plantilla de Superchat {fallback ? <b>«{fallback.name ?? fallback.id}»</b> : <b>«datos para transferir»</b>} y después «02: Pago mensaje», como antes.
          </p>
        )}
      </div>
      <p className="mt-2 text-xs text-slate-500">El primer mensaje es la respuesta del cliente al botón. Lo demás sale solo, en este orden.</p>
    </Card>
  )
}

/** Agregar o cambiar una cuenta. La imagen se agrega una vez guardada (la cuenta ya existe). */
function AccountModal({ account, nextPosition, onClose, onDone }: { account: Account | null; nextPosition: number; onClose: () => void; onDone: () => void }) {
  const [id, setId] = useState<string | null>(account?.id ?? null)
  const [f, setF] = useState({
    bank: account?.bank ?? '', account_type: account?.account_type ?? 'Ahorros', number: account?.number ?? '', bre_key: account?.bre_key ?? '',
    holder: account?.holder ?? '', holder_id: account?.holder_id ?? '', note: account?.note ?? '',
  })
  const [image, setImage] = useState<string | null>(account?.image_path ?? null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }))
  const numberOk = ACCOUNT_NUMBER.test(f.number.trim())
  const ready = f.bank.trim() !== '' && numberOk && (f.number.trim() !== '' || f.bre_key.trim() !== '' || !!image)

  const save = useAction(async () => {
    setError(null)
    const body = { ...f, number: f.number.trim() }
    if (id) {
      await api.post(`transfer-accounts/${id}`, body)
      onDone()
      onClose()
    } else {
      const r = await api.post<{ id: string }>('transfer-accounts', { ...body, position: nextPosition })
      setId(r.id)
      onDone()
    }
  })
  const pick = useAction(async (file: File) => {
    setError(null)
    let jpg: Blob
    try {
      // Para el chat de WhatsApp: pequeña y liviana (lado mayor de 1000 px), con buena calidad para que el QR se lea.
      jpg = await toJpeg(file, 1000, 0.9)
    } catch {
      setError(ERRORS.invalid_photo!)
      return
    }
    const r = await api.upload<{ image_path: string }>(`transfer-accounts/${id}/image`, jpg)
    setImage(r.image_path)
    onDone()
  })
  const removeImage = useAction(async () => {
    await api.post(`transfer-accounts/${id}/image/delete`, {})
    setImage(null)
    onDone()
  })
  const block = transferAccountBlock({ ...f, bank: f.bank || 'Banco' })

  return (
    <Modal title={account ? `Cuenta · ${account.bank}` : id ? 'Cuenta guardada · agrega la imagen' : 'Nueva cuenta'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready) void save.run() }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Banco o billetera">{(fid) => <TextInput id={fid} value={f.bank} onChange={set('bank')} maxLength={TRANSFER_LIMITS.bank} placeholder="Bancolombia" required />}</Field>
          <Field label="Tipo" hint="Ahorros, Corriente, Nequi…">{(fid) => (
            <>
              <TextInput id={fid} value={f.account_type} onChange={set('account_type')} maxLength={TRANSFER_LIMITS.account_type} list="transfer-types" />
              <datalist id="transfer-types">{TYPES.map((t) => <option key={t} value={t} />)}</datalist>
            </>
          )}</Field>
          <Field label="Número de cuenta o celular" hint={numberOk ? undefined : 'Solo números, espacios y guiones.'}>{(fid) => <TextInput id={fid} value={f.number} onChange={set('number')} maxLength={TRANSFER_LIMITS.number} inputMode="numeric" placeholder="554 000 11978" aria-invalid={!numberOk} />}</Field>
          <Field label="Llave (Bre-B)">{(fid) => <TextInput id={fid} value={f.bre_key} onChange={set('bre_key')} maxLength={TRANSFER_LIMITS.bre_key} placeholder="0093611201 o @usuario" />}</Field>
          <Field label="Titular (opcional)">{(fid) => <TextInput id={fid} value={f.holder} onChange={set('holder')} maxLength={TRANSFER_LIMITS.holder} placeholder="Parasail Cartagena SAS" />}</Field>
          <Field label="NIT o cédula (opcional)">{(fid) => <TextInput id={fid} value={f.holder_id} onChange={set('holder_id')} maxLength={TRANSFER_LIMITS.holder_id} placeholder="NIT 900.000.000-0" />}</Field>
        </div>
        <Field label="Nota (opcional)" hint="Una línea más debajo de los datos de esta cuenta.">{(fid) => <TextInput id={fid} value={f.note} onChange={set('note')} maxLength={TRANSFER_LIMITS.note} />}</Field>

        <div className="rounded-2xl bg-[#efeae2] p-3">
          <p className="mb-1.5 text-xs font-bold text-slate-600">Así se ve esta cuenta en el mensaje</p>
          <Bubble><WaText text={block} /></Bubble>
        </div>

        {id ? (
          <section className="space-y-2 rounded-2xl bg-cream/60 p-3 ring-2 ring-navy/10">
            <p className="text-sm font-bold text-navy">Imagen (QR o datos de la cuenta)</p>
            <div className="flex flex-wrap items-center gap-3">
              <div className="grid size-28 shrink-0 place-items-center overflow-hidden rounded-xl bg-white ring-2 ring-navy/10">
                {image ? <img src={image} alt="Imagen de la cuenta" className="size-full object-contain" /> : <ImageIcon className="size-8 text-navy/30" aria-hidden />}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => input.current?.click()} busy={pick.busy} disabled={removeImage.busy}><Camera className="size-4" aria-hidden /> {pick.busy ? 'Subiendo…' : image ? 'Cambiar imagen' : 'Subir imagen'}</Button>
                {image && <Button type="button" variant="danger" busy={removeImage.busy} disabled={pick.busy} onClick={() => void removeImage.run()}><Trash2 className="size-4" aria-hidden /> Quitar</Button>}
              </div>
            </div>
            <p className="text-xs text-slate-500">Sale después del mensaje con los datos. Opcional.</p>
            <input ref={input} type="file" accept="image/*,.heic,.heif" className="sr-only" aria-label="Elegir la imagen de la cuenta"
              onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void pick.run(file) }} />
          </section>
        ) : (
          <p className="text-xs text-slate-500">La imagen del QR se agrega después de guardar.</p>
        )}

        {(error || save.error || pick.error || removeImage.error) && <Notice tone="danger">{error ?? save.error ?? pick.error ?? removeImage.error}</Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" onClick={onClose}>{id && !account ? 'Listo' : 'Cancelar'}</Button>
          <Button type="submit" variant="primary" busy={save.busy} disabled={!ready}><Save className="size-4" aria-hidden /> {id ? 'Guardar cambios' : 'Guardar cuenta'}</Button>
        </div>
      </form>
    </Modal>
  )
}

/** El saludo antes de los datos y el mensaje de cierre. */
function MessagesCard({ settings, onSaved, onChange }: { settings: Resp['settings']; onSaved: () => void; onChange: (s: Resp['settings']) => void }) {
  const [saved, setSaved] = useState(settings)
  const [draft, setDraft] = useState(settings)
  const dirty = draft.intro !== saved.intro || draft.closing !== saved.closing
  const update = (k: 'intro' | 'closing') => (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = { ...draft, [k]: e.target.value }
    setDraft(next)
    onChange(next)
  }
  const save = useAction(async () => {
    await api.post('transfer-accounts/settings', draft)
    setSaved(draft)
    onSaved()
  })
  return (
    <Card title="Mensajes">
      <div className="space-y-3">
        <Field label="Antes de los datos" hint={`Vacío = «${DEFAULT_TRANSFER_INTRO}»`}>{(fid) => <TextArea id={fid} value={draft.intro} onChange={update('intro')} maxLength={TRANSFER_LIMITS.intro} rows={2} />}</Field>
        <Field label="Cierre (después de las imágenes)" hint="Vacío = el texto de siempre.">{(fid) => <TextArea id={fid} value={draft.closing} onChange={update('closing')} maxLength={TRANSFER_LIMITS.closing} rows={2} />}</Field>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="flex justify-end">
          <Button variant="primary" busy={save.busy} disabled={!dirty} onClick={() => void save.run()}><Save className="size-4" aria-hidden /> Guardar mensajes</Button>
        </div>
      </div>
    </Card>
  )
}

export default function TransferAccounts() {
  const q = useQuery<Resp>('transfer-accounts')
  const [edit, setEdit] = useState<Account | 'new' | null>(null)
  const [texts, setTexts] = useState<Resp['settings'] | null>(null)
  const accounts = q.data?.accounts ?? []
  const settings = texts ?? q.data?.settings ?? { intro: DEFAULT_TRANSFER_INTRO, closing: DEFAULT_TRANSFER_CLOSING }

  const toggle = useAction(async (a: Account) => {
    await api.post(`transfer-accounts/${a.id}`, { active: !a.active })
    q.reload()
  })
  const remove = useAction(async (a: Account) => {
    if (!window.confirm(`¿Borrar la cuenta ${a.bank}${a.number ? ` ${a.number}` : ''}? Los clientes dejarán de recibirla.`)) return
    await api.post(`transfer-accounts/${a.id}/delete`, {})
    q.reload()
  })
  // Subir o bajar una cuenta: se renumeran todas (0, 1, 2…) y se guardan las que cambiaron.
  const move = useAction(async (index: number, by: -1 | 1) => {
    const order = [...accounts]
    const [a] = order.splice(index, 1)
    order.splice(index + by, 0, a!)
    for (const [i, x] of order.entries()) if (x.position !== i) await api.post(`transfer-accounts/${x.id}`, { position: i })
    q.reload()
  })
  const busy = toggle.busy || remove.busy || move.busy
  const activeCount = accounts.filter((a) => a.active).length

  return (
    <>
      <PageTitle title="Cuentas para recibir" sub="Lo que le llega al cliente cuando toca «Transferencia» en la cotización"
        actions={q.data && !q.data.migration_pending ? <Button small variant="primary" onClick={() => setEdit('new')}><Plus className="size-4" aria-hidden /> Agregar cuenta</Button> : undefined} />
      {q.loading && <Card pad={false}><Loading rows={3} /></Card>}
      {q.error && !q.data && <Card><ErrorState message={q.error.message} onRetry={q.reload} /></Card>}
      {q.data?.migration_pending && (
        <Notice tone="warning">Falta aplicar la actualización de la base (<b>docs/dashboard/aplicar-cuentas-para-recibir.sql</b>). Mientras tanto al cliente le sigue llegando la plantilla de Superchat{q.data.fallback ? <> <b>«{q.data.fallback.name ?? q.data.fallback.id}»</b></> : ''}, como siempre.</Notice>
      )}
      {q.data && !q.data.migration_pending && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-4">
            {activeCount === 0 && accounts.length > 0 && <Notice tone="warning">Ninguna cuenta está prendida: al cliente le llega la plantilla de Superchat de antes.</Notice>}
            <Card title="Cuentas" pad={accounts.length === 0}>
              {accounts.length === 0 ? (
                <Empty title="Aún no hay cuentas" hint="Agrega la primera con «Agregar cuenta». Mientras no haya ninguna, al cliente le llega la plantilla de Superchat de antes." />
              ) : (
                <ul className="divide-y-2 divide-navy/5">
                  {accounts.map((a, i) => (
                    <li key={a.id} className={cx('flex flex-wrap items-center gap-3 p-3', !a.active && 'opacity-60')}>
                      <button type="button" onClick={() => setEdit(a)} className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-cream ring-2 ring-navy/10" aria-label={`Editar ${a.bank}`}>
                        {a.image_path ? <img src={a.image_path} alt="" className="size-full object-cover" /> : <Landmark className="size-6 text-navy/40" aria-hidden />}
                      </button>
                      <div className="min-w-[14rem] flex-1">
                        <p className="flex flex-wrap items-center gap-2 font-bold text-navy">
                          {[a.account_type, a.bank].filter(Boolean).join(' ')}
                          {a.active ? <Badge tone="success">Activa</Badge> : <Badge tone="neutral">Apagada</Badge>}
                        </p>
                        <p className="text-sm text-slate-700">
                          {a.number && <span className="mr-3 inline-block">N.º <b>{a.number}</b></span>}
                          {a.bre_key && <span className="inline-block">Llave <b>{a.bre_key}</b></span>}
                        </p>
                        {(a.holder || a.holder_id) && <p className="text-xs text-slate-500">{[a.holder, a.holder_id].filter(Boolean).join(' · ')}</p>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button small onClick={() => void move.run(i, -1)} disabled={busy || i === 0} aria-label={`Subir ${a.bank}`}><ArrowUp className="size-4" aria-hidden /></Button>
                        <Button small onClick={() => void move.run(i, 1)} disabled={busy || i === accounts.length - 1} aria-label={`Bajar ${a.bank}`}><ArrowDown className="size-4" aria-hidden /></Button>
                        <Button small onClick={() => void toggle.run(a)} disabled={busy}><Power className="size-4" aria-hidden /> {a.active ? 'Apagar' : 'Prender'}</Button>
                        <Button small onClick={() => setEdit(a)} disabled={busy}><Pencil className="size-4" aria-hidden /> Editar</Button>
                        <Button small variant="danger" onClick={() => void remove.run(a)} disabled={busy} aria-label={`Borrar ${a.bank}`}><Trash2 className="size-4" aria-hidden /></Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            {(toggle.error || remove.error || move.error) && <Notice tone="danger">{toggle.error ?? remove.error ?? move.error}</Notice>}
            <MessagesCard settings={q.data.settings} onSaved={q.reload} onChange={setTexts} />
          </div>
          <Preview accounts={accounts} intro={settings.intro} closing={settings.closing} fallback={q.data.fallback} />
        </div>
      )}
      {edit && (
        <AccountModal account={edit === 'new' ? null : edit} nextPosition={accounts.reduce((m, a) => Math.max(m, a.position + 1), 0)}
          onClose={() => setEdit(null)} onDone={q.reload} />
      )}
    </>
  )
}
