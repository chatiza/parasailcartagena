import { useState } from 'react'
import { ArrowRightLeft, Inbox, Tag, Unlink } from 'lucide-react'
import { api } from '../api'
import { useAction } from '../hooks'
import { num } from '../format'
import { Badge, Button, Field, Notice, TextInput } from '../ui'
import { Panel } from '../pages/ads/kit'
import type { CampaignSettings } from './types'

const NAME = 'Parasail Cartagena Campañas'

/**
 * Ajustes → «Buzón de campañas»: el buzón de Superchat al que pasan las conversaciones de los mensajes de campaña, para atender las
 * respuestas aparte de las ventas web, la pauta y el club. Se crea (o se reutiliza si ya existe con ese nombre) con un botón.
 */
export function InboxPanel({ settings, ready, onChanged }: { settings: CampaignSettings; ready: boolean; onChanged: () => void }) {
  const [moved, setMoved] = useState<{ moved: number; failed: number; total: number } | null>(null)
  const [editing, setEditing] = useState(false)
  const [inboxId, setInboxId] = useState(settings.inbox_id ?? '')
  const [labelId, setLabelId] = useState(settings.label_id ?? '')
  const connect = useAction(async () => {
    const r = await api.post<{ created: boolean; inbox: { id: string; name: string } }>('campaign-settings/inbox', { name: NAME })
    onChanged()
    return r
  })
  /** Usa un buzón (y una etiqueta) que ya existen en Superchat, por su ID. */
  const save = useAction(async () => {
    await api.post('campaign-settings/inbox', { inbox_id: inboxId.trim(), label_id: labelId.trim() })
    setEditing(false)
    onChanged()
  })
  const idsOk = /^ib_[A-Za-z0-9]{1,64}$/.test(inboxId.trim()) && (!labelId.trim() || /^la_[A-Za-z0-9]{1,64}$/.test(labelId.trim()))
  const idForm = (
    <form className="grid gap-2 rounded-2xl bg-cream/50 p-3 ring-2 ring-navy/10 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); if (idsOk) void save.run() }}>
      <Field label="ID del buzón">{(id) => <TextInput id={id} value={inboxId} onChange={(e) => setInboxId(e.target.value)} className="font-mono text-xs" autoComplete="off" placeholder="ib_…" />}</Field>
      <Field label="ID de la etiqueta (opcional)">{(id) => <TextInput id={id} value={labelId} onChange={(e) => setLabelId(e.target.value)} className="font-mono text-xs" autoComplete="off" placeholder="la_…" />}</Field>
      <Button type="submit" variant="primary" busy={save.busy} disabled={!idsOk}>Guardar buzón</Button>
      {save.error && <div className="sm:col-span-3"><Notice tone="danger">{save.error}</Notice></div>}
    </form>
  )
  const move = useAction(async () => {
    let acc = { moved: 0, failed: 0, total: 0 }
    // De a 80 por llamada (tiempo máximo de la función): se repite mientras queden.
    for (let i = 0; i < 20; i++) {
      const r = await api.post<{ total: number; moved: number; failed: number; left: number }>('campaign-settings/inbox-move')
      acc = { moved: acc.moved + r.moved, failed: acc.failed + r.failed, total: r.total }
      if (r.left === 0 || r.moved + r.failed === 0) break
    }
    setMoved(acc)
  })
  const disconnect = useAction(async () => {
    if (!window.confirm('¿Quitar el buzón y la etiqueta? Las próximas conversaciones de campañas se quedarán en el buzón donde caigan.')) return
    await api.post('campaign-settings', { inbox_id: '' })
    onChanged()
  })
  const connected = !!settings.inbox_id

  return (
    <Panel title="Buzón de campañas" icon={Inbox}>
      {connected ? (
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <Badge tone="success">Conectado</Badge>
            <b className="text-navy">{settings.inbox_name || settings.inbox_id}</b>
            <span className="font-mono text-[11px] text-navy/55">{settings.inbox_id}</span>
          </p>
          <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            <Tag className="size-4 text-crab-strong" aria-hidden />
            {settings.label_id ? <>Etiqueta <span className="font-mono text-[11px] text-navy/70">{settings.label_id}</span></> : <span className="text-navy/55">Sin etiqueta</span>}
          </p>
          <p className="text-xs font-bold text-navy/65">
            Cada mensaje de campaña pasa su conversación a este buzón de Superchat{settings.label_id ? ' y le agrega la etiqueta (sin quitar las que tenga)' : ''}: las respuestas quedan juntas, aparte de las ventas web, la pauta y el club.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button small busy={move.busy} onClick={() => void move.run()}><ArrowRightLeft className="size-4" aria-hidden /> Mover conversaciones</Button>
            <Button small variant="ghost" onClick={() => setEditing((v) => !v)}>Cambiar IDs</Button>
            <Button small variant="ghost" busy={disconnect.busy} onClick={() => void disconnect.run()}><Unlink className="size-4" aria-hidden /> Quitar buzón</Button>
          </div>
          {editing && idForm}
          {moved && (
            <Notice tone={moved.failed ? 'warning' : 'success'}>
              {moved.total === 0 ? 'No hay conversaciones de campañas de los últimos 30 días.' : `Movidas ${num(moved.moved)} de ${num(moved.total)} conversaciones${moved.failed ? ` (${num(moved.failed)} no se pudieron mover: revisa Auditoría → Errores de integración)` : ''}.`}
            </Notice>
          )}
          {move.error && <Notice tone="danger">{move.error}</Notice>}
          {disconnect.error && <Notice tone="danger">{disconnect.error}</Notice>}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            Crea en Superchat el buzón <b>«{NAME}»</b> para que las respuestas a las campañas lleguen ahí, separadas del resto. Si ya existe un buzón con ese nombre, se usa ese.
          </p>
          <Button variant="primary" busy={connect.busy} disabled={!ready} onClick={() => void connect.run()}><Inbox className="size-4" aria-hidden /> Crear buzón «{NAME}»</Button>
          {connect.error && <Notice tone="danger">{connect.error}</Notice>}
          <details>
            <summary className="cursor-pointer text-xs font-extrabold text-navy/65 hover:text-navy">¿Ya lo creaste en Superchat? Usar su ID (y una etiqueta)</summary>
            <div className="mt-2">{idForm}</div>
          </details>
        </div>
      )}
      <p className="mt-3 text-xs font-bold text-navy/55">
        En Superchat, agrega al buzón a quienes atenderán estas respuestas (un buzón nuevo no tiene miembros). Si alguien pasa una conversación a otro buzón, «Mover conversaciones» la devuelve a este.
      </p>
    </Panel>
  )
}
