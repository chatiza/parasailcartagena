import { useState } from 'react'
import { Check, ListTodo, Plus, Trash2 } from 'lucide-react'
import { api } from '../api'
import { useAdmin } from '../context'
import { day, num, relativeDay, todayIso } from '../format'
import { useAction, useQuery } from '../hooks'
import { Panel } from './ads/kit'
import type { TeamMember } from './Prospects'
import { Badge, Button, Select, TextInput, cx } from '../ui'

/**
 * Resumen → Hoy · Tareas: pendientes sueltos con fecha («llamar a Ana mañana para cobrar el saldo»), opcionalmente ligados a una reserva o a
 * un potencial. Cada quien ve las suyas; el administrador, las de todo el equipo (o de una persona) y puede asignar. Copiloto también las crea
 * (con «Confirmar»). La base decide quién ve, marca y borra cada una.
 */

export interface Task {
  id: string; text: string; due_date: string; done_at: string | null; user_id: string; user_name: string; created_by: string; created_by_name: string
  booking_id: string | null; booking_label: string | null; prospect_id: string | null; prospect_label: string | null
}
interface TaskList { today: string; open: number; due: number; late: number; rows: Task[] }

/** «Ana Pérez · 2026-11-21» → «Ana Pérez · sáb, 21 de nov». */
const bookingText = (label: string): string => label.replace(/(\d{4}-\d{2}-\d{2})$/, (iso) => day(iso, false))

function TaskRow({ t, today, team, onChanged }: { t: Task; today: string; team: boolean; onChanged: () => void }) {
  const { me } = useAdmin()
  const done = useAction(async () => {
    await api.rpc('craby_task_done', { p_id: t.id, p_done: true })
    onChanged()
  })
  const remove = useAction(async () => {
    await api.rpc('craby_task_delete', { p_id: t.id })
    onChanged()
  })
  const late = t.due_date < today
  const canDelete = me.role === 'admin' || t.created_by === me.id
  const bookingHref = t.booking_id ? `#/admin/${me.role === 'admin' ? 'reservas' : 'consulta'}/${t.booking_id}` : null
  return (
    <li className={cx('flex items-start gap-2.5 rounded-2xl p-3 ring-2', late ? 'bg-red-50 ring-red-200' : 'bg-white ring-navy/10')}>
      <button
        type="button"
        onClick={() => void done.run()}
        disabled={done.busy}
        aria-label={`Marcar hecha: ${t.text}`}
        className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-white ring-2 ring-navy/25 transition hover:bg-emerald-50 hover:ring-emerald-500 disabled:opacity-50"
      >
        <Check className="size-4 text-emerald-700" aria-hidden />
      </button>
      <div className="min-w-0 flex-1">
        <p className="font-bold text-navy">{t.text}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-slate-600">
          <Badge tone={late ? 'danger' : t.due_date === today ? 'warning' : 'neutral'}>{late ? `Atrasada · ${relativeDay(t.due_date, today)}` : t.due_date === today ? 'Hoy' : `${relativeDay(t.due_date, today)} · ${day(t.due_date, false)}`}</Badge>
          {team && <span>{t.user_name}</span>}
          {t.created_by !== t.user_id && <span>Te la asignó {t.created_by_name}</span>}
          {t.booking_label && bookingHref && <a className="font-bold text-deep underline" href={bookingHref}>Reserva: {bookingText(t.booking_label)}</a>}
          {t.prospect_label && <span>Potencial: {t.prospect_label}</span>}
        </p>
        {(done.error || remove.error) && <p role="alert" className="mt-1 text-xs font-semibold text-red-700">{done.error ?? remove.error}</p>}
      </div>
      {canDelete && (
        <button type="button" onClick={() => void remove.run()} disabled={remove.busy} aria-label={`Borrar: ${t.text}`} className="grid size-8 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-50">
          <Trash2 className="size-4" aria-hidden />
        </button>
      )}
    </li>
  )
}

/** Crear una tarea a mano (el administrador elige para quién). */
function AddTask({ team, onSaved }: { team: TeamMember[] | null; onSaved: () => void }) {
  const { me } = useAdmin()
  const [text, setText] = useState('')
  const [due, setDue] = useState(todayIso())
  const [who, setWho] = useState('')
  const save = useAction(async () => {
    await api.rpc('craby_task_add', { p_text: text.trim(), p_due: due, ...(who && who !== me.id ? { p_user: who } : {}) })
    setText('')
    onSaved()
  })
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 3) void save.run() }}>
      <label className="min-w-[14rem] flex-1 text-sm font-bold text-navy">
        Nueva tarea
        <TextInput className="mt-1" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Ej.: llamar a Ana para cobrar el saldo" />
      </label>
      <label className="text-sm font-bold text-navy">
        Para
        <TextInput className="mt-1 w-auto" type="date" value={due} min={todayIso()} onChange={(e) => setDue(e.target.value)} />
      </label>
      {team && (
        <label className="text-sm font-bold text-navy">
          De
          <Select className="mt-1 w-auto" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Mía</option>
            {team.filter((m) => m.id !== me.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        </label>
      )}
      <Button type="submit" small variant="primary" busy={save.busy} disabled={text.trim().length < 3}><Plus className="size-4" aria-hidden /> Agregar</Button>
      {save.error && <p role="alert" className="w-full text-sm font-semibold text-red-700">{save.error}</p>}
    </form>
  )
}

/** La sección de tareas de «Hoy»: en la vista del equipo, las de todos; de una persona, las suyas. */
export function TodayTasks({ who, team }: { who: string; team: TeamMember[] | null }) {
  const { me } = useAdmin()
  const admin = me.role === 'admin'
  const teamView = admin && who !== me.id
  const res = useQuery<TaskList>('tasks', { scope: teamView ? 'team' : 'mine' }, { refreshMs: 60_000 })
  const d = res.data
  const rows = (d?.rows ?? []).filter((t) => !t.done_at && (!admin || !who || t.user_id === who))
  const late = rows.filter((t) => d && t.due_date < d.today).length
  const [adding, setAdding] = useState(false)
  if (!d) return null
  return (
    <section id="hoy-tasks" aria-label="Tareas" className="scroll-mt-24">
      <Panel title={<span className="flex flex-wrap items-baseline gap-x-2">{teamView && !who ? 'Tareas del equipo' : 'Tus tareas'}<span className="font-sans text-sm font-bold text-navy/60">· {num(rows.length)}</span></span>} icon={ListTodo}>
        <p className="-mt-1 mb-3 text-sm text-slate-600">
          {rows.length ? (late ? `${num(late)} ${late === 1 ? 'atrasada: va primero' : 'atrasadas: van primero'}. ` : '') + 'Márcalas hechas con el ✓. También puedes pedírselas a Copiloto («recuérdame mañana llamar a Ana»).' : 'Sin tareas pendientes. Pídele a Copiloto «recuérdame…» o agrégala aquí.'}
        </p>
        {rows.length > 0 && <ul className="mb-3 grid gap-2 xl:grid-cols-2">{rows.map((t) => <TaskRow key={t.id} t={t} today={d.today} team={teamView && !who} onChanged={res.reload} />)}</ul>}
        {/* Sin tareas, solo el botón (el formulario no ocupa media pantalla en el celular). */}
        {adding
          ? <AddTask team={admin ? team : null} onSaved={() => { setAdding(false); res.reload() }} />
          : <Button small onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Nueva tarea</Button>}
      </Panel>
    </section>
  )
}
