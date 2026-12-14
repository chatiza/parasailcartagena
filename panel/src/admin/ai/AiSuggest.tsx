import { useEffect, useState } from 'react'
import { Check, Copy, MessageCircle, RefreshCw, Sparkles, X } from 'lucide-react'
import { api } from '../api'
import { useChatHref } from '../ChatLink'
import { SendChat } from '../SendChat'
import { useAction } from '../hooks'
import { Badge, Button, Notice, TextArea, TextInput, cx } from '../ui'

/**
 * Paso 10 · «Sugerir respuesta» con IA (Claude), en la ficha del potencial y de la cotización. El servidor lee la conversación de
 * WhatsApp, los datos del cliente y el catálogo, y devuelve el siguiente mensaje para que el asesor lo revise, lo ajuste y lo envíe;
 * también un resumen del cliente, qué tan interesado está, el siguiente paso y qué ofrecerle. Nada se envía solo.
 */

export interface AiStatus { enabled: boolean; configured: boolean; daily_limit: number; used_today: number }
export interface AiResult {
  reply: string; summary: string; interest: 'alto' | 'medio' | 'bajo'; next_step: string; offers: string[]
  has_conversation: boolean; used_today: number; daily_limit: number
}

/** Si el botón se muestra: una sola consulta por página abierta (se comparte entre todas las tarjetas). */
let statusCache: Promise<AiStatus | null> | null = null
export const resetAiStatusForTests = (): void => {
  statusCache = null
}
export function useAiStatus(): AiStatus | null {
  const [s, setS] = useState<AiStatus | null>(null)
  useEffect(() => {
    let off = false
    statusCache ??= api.get<AiStatus>('ai-status').catch(() => null)
    void statusCache.then((v) => { if (!off) setS(v) })
    return () => { off = true }
  }, [])
  return s
}

/** Atajos de lo que quiere lograr el asesor (opcional). */
export const GOALS = ['Responder su pregunta', 'Dar seguimiento', 'Cerrar la venta', 'Ofrecer otra experiencia'] as const
const INTEREST: Record<AiResult['interest'], { label: string; tone: 'success' | 'warning' | 'neutral' }> = {
  alto: { label: 'Interés alto', tone: 'success' }, medio: { label: 'Interés medio', tone: 'warning' }, bajo: { label: 'Interés bajo', tone: 'neutral' },
}

/** El botón (si el asistente está encendido y configurado). */
export function AiSuggestButton({ onClick, className }: { onClick: () => void; className?: string }) {
  const s = useAiStatus()
  if (!s?.enabled || !s.configured) return null
  return (
    <Button small variant="ghost" className={cx('w-full justify-center text-deep', className)} onClick={onClick}>
      <Sparkles className="size-4" aria-hidden /> Sugerir respuesta con IA
    </Button>
  )
}

/** El panel: qué quiere lograr → la sugerencia (editable) → copiar o abrir WhatsApp; «Otra versión». */
export function AiSuggest({ kind, id, phone, onClose }: { kind: 'prospect' | 'quote'; id: string; phone?: string | null; onClose: () => void }) {
  const [goal, setGoal] = useState('')
  const [result, setResult] = useState<AiResult | null>(null)
  const [text, setText] = useState('')
  // Administrador y asesores: el mensaje se copia y se abre el chat del cliente en Superchat.
  const chatSuperchat = useChatHref()(phone, {})?.superchat === true
  const [copied, setCopied] = useState(false)
  const ask = useAction(async () => {
    const r = await api.post<AiResult>('ai-assist', { kind, id, ...(goal.trim() ? { goal: goal.trim() } : {}) })
    setResult(r)
    setText(r.reply)
    setCopied(false)
  })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }
  return (
    <section aria-label="Sugerencia con IA" className="mt-3 space-y-2.5 rounded-2xl bg-sky-50 p-3 ring-1 ring-deep/20">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-brand text-base text-navy"><Sparkles className="size-4 text-deep" aria-hidden /> Sugerencia con IA</h3>
        <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-full text-navy hover:bg-white" aria-label="Cerrar la sugerencia"><X className="size-4" aria-hidden /></button>
      </div>
      <div className="flex flex-wrap gap-1.5" aria-label="Qué quieres lograr">
        {GOALS.map((g) => (
          <button key={g} type="button" aria-pressed={goal === g} onClick={() => setGoal(goal === g ? '' : g)}
            className={cx('rounded-full px-2.5 py-1 text-xs font-bold ring-1', goal === g ? 'bg-deep text-white ring-deep' : 'bg-white text-deep ring-deep/25 hover:bg-sea-50')}>
            {g}
          </button>
        ))}
      </div>
      <TextInput aria-label="Indicación para la IA (opcional)" value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={300} placeholder="Opcional: «ofrécele el vuelo al atardecer», «pídele el abono»…" />
      <Button small variant="primary" busy={ask.busy} onClick={() => void ask.run()}>
        {result ? <><RefreshCw className="size-4" aria-hidden /> Otra versión</> : <><Sparkles className="size-4" aria-hidden /> Sugerir</>}
      </Button>
      {ask.busy && <p className="text-xs text-slate-600" role="status">Leyendo la conversación y los datos del cliente… (unos segundos)</p>}
      {ask.error && <Notice tone="danger">{ask.error}</Notice>}
      {result && !ask.busy && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={INTEREST[result.interest]?.tone ?? 'neutral'}>{INTEREST[result.interest]?.label ?? result.interest}</Badge>
            {!result.has_conversation && <Badge tone="neutral">Sin conversación de WhatsApp: se basó en sus datos</Badge>}
          </div>
          <p className="text-sm text-slate-700"><b className="text-navy">En qué va:</b> {result.summary}</p>
          <TextArea aria-label="Mensaje sugerido" value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={2000} />
          <div className="flex flex-wrap gap-2">
            <Button small onClick={() => void copy()} disabled={!text.trim()}>{copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} {copied ? 'Copiado' : 'Copiar'}</Button>
            <SendChat kind={kind} id={id} phone={phone} text={text} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"><MessageCircle className="size-4" aria-hidden /> {chatSuperchat ? 'Enviar por WhatsApp' : 'Abrir en WhatsApp'}</SendChat>
          </div>
          <p className="text-sm text-slate-700"><b className="text-navy">Siguiente paso:</b> {result.next_step}</p>
          {result.offers.length > 0 && <p className="text-sm text-slate-700"><b className="text-navy">Para ofrecerle:</b> {result.offers.join(' · ')}</p>}
          <p className="text-[11px] text-slate-500">Revísalo antes de enviarlo: la IA puede equivocarse. Llevas {result.used_today} de {result.daily_limit} sugerencias hoy.</p>
        </div>
      )}
    </section>
  )
}

/** El botón y, al tocarlo, el panel (para pantallas sin modos, como la ficha de la cotización). */
export function AiSuggestBox({ kind, id, phone }: { kind: 'prospect' | 'quote'; id: string; phone?: string | null }) {
  const [open, setOpen] = useState(false)
  return open ? <AiSuggest kind={kind} id={id} phone={phone} onClose={() => setOpen(false)} /> : <AiSuggestButton onClick={() => setOpen(true)} className="sm:w-auto" />
}
