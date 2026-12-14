import { Trash2 } from 'lucide-react'
import { api } from '../api'
import { useAction } from '../hooks'
import { ROLES } from '../labels'
import { Button, Modal, Notice } from '../ui'

interface Target { user_id: string; full_name: string; email: string; role: 'admin' | 'advisor' | 'provider' | 'reception' | 'availability' | 'driver' }

/** Confirmación para eliminar a una persona del equipo (pierde el acceso de inmediato). */
export function DeleteUserModal({ u, onClose, onDone }: { u: Target; onClose: () => void; onDone: () => void }) {
  const act = useAction(async () => {
    await api.post(`users/${u.user_id}/delete`)
    onDone()
    onClose()
  })
  return (
    <Modal title="Eliminar usuario" onClose={onClose}>
      <div className="space-y-3">
        <Notice tone="danger">
          Vas a eliminar a <b>{u.full_name}</b> ({u.email} · {ROLES[u.role]}). Pierde el acceso al panel y <b>no se puede deshacer</b>.
        </Notice>
        <p className="text-sm text-slate-700">
          Sus reservas como asesor quedan «sin asesor». El historial (auditoría, pagos y novedades) se conserva, sin su nombre.
        </p>
        <p className="text-sm text-slate-700">Si solo quieres que no entre más, mejor desactiva la cuenta: se puede reactivar.</p>
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="danger" busy={act.busy} onClick={() => void act.run()}><Trash2 className="size-4" aria-hidden /> Eliminar definitivamente</Button>
        </div>
      </div>
    </Modal>
  )
}
