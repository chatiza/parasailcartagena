import { useState } from 'react'
import { api } from '../../api'
import { useAction } from '../../hooks'
import { money } from '../../format'
import { Button, Field, Modal, Notice, TextInput } from '../../ui'
import type { DecisionRules } from './decision'

/**
 * La regla de decisión por anuncio (Escalar · Optimizar · Pausar · Esperar): se cambia aquí, donde se usa («Atribución»), y vale también
 * para el reporte diario por WhatsApp. ROAS = lo vendido a los leads de ese anuncio ÷ lo gastado en él.
 */
export default function ReglaModal({ rules, onClose, onSaved }: { rules: DecisionRules; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ scale: String(rules.scale), optimize: String(rules.optimize), minSpend: String(rules.minSpend), minDays: String(rules.minDays) })
  const save = useAction(async () => {
    await api.post('ads-report/settings', { rule_scale: Number(f.scale.replace(',', '.')), rule_optimize: Number(f.optimize.replace(',', '.')), rule_min_spend: Number(f.minSpend.replace(/\D/g, '')), rule_min_days: Number(f.minDays) })
    onSaved()
    onClose()
  })
  return (
    <Modal title="Regla de decisión por anuncio" onClose={onClose} wide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save.run() }}>
        <p className="text-sm text-slate-700">La usan esta tabla y el reporte diario por WhatsApp. ROAS = lo vendido a los leads del anuncio ÷ lo gastado en él.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Escalar desde (ROAS)" hint="Desde aquí, el anuncio merece más presupuesto.">{(id) => <TextInput id={id} inputMode="decimal" value={f.scale} onChange={(e) => setF({ ...f, scale: e.target.value })} required autoFocus />}</Field>
          <Field label="Optimizar desde (ROAS)" hint="Por debajo: Pausar.">{(id) => <TextInput id={id} inputMode="decimal" value={f.optimize} onChange={(e) => setF({ ...f, optimize: e.target.value })} required />}</Field>
          <Field label="Gasto mínimo para decidir" hint={`Antes: Esperar. Hoy ${money(rules.minSpend)}.`}>{(id) => <TextInput id={id} inputMode="numeric" value={f.minSpend} onChange={(e) => setF({ ...f, minSpend: e.target.value })} required />}</Field>
          <Field label="Días con gasto mínimos" hint="Antes: Esperar.">{(id) => <TextInput id={id} inputMode="numeric" value={f.minDays} onChange={(e) => setF({ ...f, minDays: e.target.value })} required />}</Field>
        </div>
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.busy}>Guardar regla</Button>
        </div>
      </form>
    </Modal>
  )
}
