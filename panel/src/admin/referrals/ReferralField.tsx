import { useState } from 'react'
import { Gift, X } from 'lucide-react'
import { percentText } from '../../lib/referrals'
import { api } from '../api'
import { useAction } from '../hooks'
import { Button, Field, Notice, TextInput } from '../ui'

/** Lo que devuelve la base de un código de referido válido. */
export interface ReferralInfo { code: string; name: string; phone: string; active: boolean; percent: number | string; reward_cop: number }

/** El descuento del referido sobre un valor bruto (redondeado a pesos). */
export const referralDiscount = (gross: number, percent: number | string): number => Math.round((gross * Number(percent)) / 100)

/** «ana-7kx » → «ANA7KX». */
export const normCode = (s: string): string => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase()

/**
 * «¿Viene recomendado?» al cotizar o registrar una venta (Referidos, Paso 8). El asesor escribe el código que trae el cliente y lo
 * aplica: la base revisa que exista, que no sea del mismo cliente y que el cliente sea nuevo, y devuelve de quién es y el descuento.
 * El padre decide qué hacer con el descuento (lo pone en los productos o en la venta); el código se guarda al guardar.
 * `code` es el código ya puesto (vacío = sin código) y `info` lo que se sabe de él (al editar una cotización guardada solo se tiene el código).
 */
export function ReferralField({ code, info, phone, onApply, onRemove }: {
  code: string
  info: ReferralInfo | null
  phone: string
  onApply: (r: ReferralInfo) => void
  onRemove: () => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const check = useAction(async () => {
    const r = await api.rpc<ReferralInfo>('referral_check', { p_code: normCode(text), p_phone: phone.trim() || null })
    if (r.result) {
      onApply(r.result)
      setOpen(false)
      setText('')
    }
  })

  if (code) {
    return (
      <div className="flex items-start gap-3 rounded-2xl bg-emerald-50 px-3.5 py-3 ring-1 ring-emerald-200" role="status" aria-label="Código de referido">
        <Gift className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold text-emerald-900">
            Código de referido <span className="font-mono tracking-wider">{code}</span>
            {info?.name ? <> · lo recomendó <b>{info.name}</b></> : null}
          </p>
          {info && Number(info.percent) > 0 && <p className="text-xs font-semibold text-emerald-800">{percentText(info.percent)} de descuento para el cliente (ya aplicado; lo puedes ajustar).</p>}
        </div>
        <button type="button" onClick={onRemove} className="grid size-8 shrink-0 place-items-center rounded-full text-emerald-900 hover:bg-emerald-100" aria-label="Quitar el código de referido">
          <X className="size-4" aria-hidden />
        </button>
      </div>
    )
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 text-xs font-extrabold text-deep underline">
        <Gift className="size-4" aria-hidden /> ¿Viene recomendado? Poner código de referido
      </button>
    )
  }
  return (
    <div className="space-y-2">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Código de referido" hint="El que le dio quien lo recomendó. Ej. ANA7KX">
            {(id) => (
              <TextInput id={id} value={text} onChange={(e) => { setText(e.target.value); check.clear() }} maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (normCode(text).length >= 4) void check.run() } }} />
            )}
          </Field>
        </div>
        <Button busy={check.busy} disabled={normCode(text).length < 4} onClick={() => void check.run()} className="min-h-11">Aplicar</Button>
        <Button variant="ghost" className="min-h-11" onClick={() => { setOpen(false); setText(''); check.clear() }}>Cancelar</Button>
      </div>
      {check.error && <Notice tone="danger">{check.error}</Notice>}
    </div>
  )
}
