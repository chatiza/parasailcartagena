import { useState } from 'react'
import { api } from '../api'
import { useAction } from '../hooks'
import { ModalFooter } from '../Actions'
import { Button, Field, Modal, Notice, TextInput } from '../ui'

interface Result {
  deleted: string[]
  missing: string[]
}

/**
 * Eliminar clientes «Sin pagar» (solo administrador), pensado para limpiar registros de prueba. Irreversible: pide motivo y escribir ELIMINAR.
 * Queda una constancia sin datos personales (quién, cuándo y por qué). Las reservas reales no se tocan.
 */
export function DeleteLeadsModal({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const act = useAction(async () => {
    const r = await api.rpc<Result>('admin_delete_booking_leads', { p_ids: ids, p_reason: reason.trim(), p_confirm: confirm })
    setResult(r.result)
    onDone()
  })
  const what = `${ids.length} cliente${ids.length === 1 ? '' : 's'}`

  if (result) {
    return (
      <Modal title="Eliminación terminada" onClose={onClose}>
        <div className="space-y-3 text-sm">
          <Notice tone="info"><b>{result.deleted.length}</b> cliente{result.deleted.length === 1 ? '' : 's'} eliminado{result.deleted.length === 1 ? '' : 's'}.</Notice>
          {result.missing.length > 0 && <Notice tone="warning"><b>{result.missing.length}</b> ya no existía{result.missing.length === 1 ? '' : 'n'} (alguien los eliminó antes).</Notice>}
          <ModalFooter><Button variant="primary" onClick={onClose}>Cerrar</Button></ModalFooter>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title="Eliminar clientes sin pagar" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void act.run()
        }}
      >
        <Notice tone="danger">
          Vas a eliminar <b>{what}</b> de «Sin pagar». <b>No se puede deshacer.</b> Se borran sus datos de contacto.
        </Notice>
        <p className="text-xs text-slate-600">
          Para registros de prueba: las reservas y pagos reales no se tocan. Queda una constancia sin datos personales (estado, actividad y total, quién y por qué).
        </p>
        <Field label="Motivo">{(id) => <TextInput id={id} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={300} placeholder="Ej. Pruebas del sistema" />}</Field>
        <Field label="Escribe ELIMINAR para confirmar">{(id) => <TextInput id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />}</Field>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <ModalFooter>
          <Button onClick={onClose}>Volver</Button>
          <Button type="submit" variant="danger" busy={act.busy} disabled={confirm !== 'ELIMINAR' || reason.trim().length < 3}>
            Eliminar definitivamente
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  )
}
