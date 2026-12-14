import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Minus, Move, Plus } from 'lucide-react'
import { cropToJpeg } from './photo'
import { useAction } from './hooks'
import { ERRORS } from './labels'
import { Button, Modal, Notice } from './ui'

const MAX_ZOOM = 4

/**
 * Elegir qué parte de la foto se ve: un marco cuadrado (como sale en las cotizaciones) sobre la imagen; se arrastra para moverla y se
 * acerca con el deslizador, los botones o la rueda del ratón. Al guardar se recorta en el navegador y se entrega el JPG listo para subir.
 */
export function PhotoCropper({ src, title, onCancel, onSave }: { src: string; title: string; onCancel: () => void; onSave: (jpg: Blob) => Promise<void> }) {
  const frame = useRef<HTMLDivElement>(null)
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [size, setSize] = useState(320) // lado del marco en pantalla (px)
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 }) // esquina de la imagen respecto al marco (≤ 0)
  const drag = useRef<{ id: number; x: number; y: number; px: number; py: number } | null>(null)

  useEffect(() => {
    const el = frame.current
    if (!el) return
    const measure = () => setSize(el.clientWidth || 320)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const w = img?.naturalWidth || 1
  const h = img?.naturalHeight || 1
  const base = Math.max(size / w, size / h) // escala que cubre el marco con zoom 1
  const scale = base * zoom
  const dw = w * scale
  const dh = h * scale
  const clamp = (x: number, y: number, dW = dw, dH = dh) => ({ x: Math.min(0, Math.max(size - dW, x)), y: Math.min(0, Math.max(size - dH, y)) })

  // Al cargar, la imagen queda centrada.
  const onLoad = (el: HTMLImageElement) => {
    const b = Math.max(size / el.naturalWidth, size / el.naturalHeight)
    setImg(el)
    setZoom(1)
    setPos({ x: (size - el.naturalWidth * b) / 2, y: (size - el.naturalHeight * b) / 2 })
  }

  // Cambiar el acercamiento sin mover el centro de lo que se ve.
  const setZoomKeep = (z: number) => {
    const nz = Math.min(MAX_ZOOM, Math.max(1, z))
    const cx = (size / 2 - pos.x) / scale
    const cy = (size / 2 - pos.y) / scale
    const ns = base * nz
    setZoom(nz)
    setPos(clamp(size / 2 - cx * ns, size / 2 - cy * ns, w * ns, h * ns))
  }

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!img) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }
  }
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    setPos(clamp(d.px + e.clientX - d.x, d.py + e.clientY - d.y))
  }
  const up = () => { drag.current = null }

  const save = useAction(async () => {
    if (!img) return
    let jpg: Blob
    try {
      jpg = await cropToJpeg(img, -pos.x / scale, -pos.y / scale, size / scale)
    } catch {
      throw new Error(ERRORS.invalid_photo)
    }
    await onSave(jpg)
  })

  return (
    <Modal title={title} onClose={onCancel}>
      <div className="space-y-3">
        <p className="flex items-center gap-1.5 text-sm text-slate-700"><Move className="size-4 shrink-0" aria-hidden /> Arrastra y acerca la foto: el cuadro es lo que sale en las cotizaciones.</p>
        <div
          ref={frame}
          data-testid="crop-frame"
          className="relative mx-auto aspect-square w-full max-w-[360px] cursor-grab touch-none select-none overflow-hidden rounded-2xl bg-cream ring-2 ring-navy active:cursor-grabbing"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onWheel={(e) => { if (img) setZoomKeep(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)) }}
        >
          <img
            src={src}
            alt="Foto a recortar"
            draggable={false}
            onLoad={(e) => onLoad(e.currentTarget)}
            onError={() => setFailed(true)}
            className="pointer-events-none absolute max-w-none"
            style={img ? { left: pos.x, top: pos.y, width: dw, height: dh } : { opacity: 0 }}
          />
          {/* Guías de tercios para encuadrar. */}
          <div aria-hidden className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
            {Array.from({ length: 9 }, (_, i) => <span key={i} className="border border-white/30" />)}
          </div>
        </div>
        <div className="mx-auto flex max-w-[360px] items-center gap-2">
          <Button small aria-label="Alejar" onClick={() => setZoomKeep(zoom - 0.25)} disabled={!img || zoom <= 1}><Minus className="size-4" aria-hidden /></Button>
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={zoom} onChange={(e) => setZoomKeep(Number(e.target.value))} aria-label="Acercar la foto" className="w-full accent-navy" disabled={!img} />
          <Button small aria-label="Acercar" onClick={() => setZoomKeep(zoom + 0.25)} disabled={!img || zoom >= MAX_ZOOM}><Plus className="size-4" aria-hidden /></Button>
        </div>
        {failed && <Notice tone="danger">{ERRORS.invalid_photo}</Notice>}
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onCancel}>Cancelar</Button>
          <Button variant="primary" busy={save.busy} disabled={!img} onClick={() => void save.run()}>Guardar foto</Button>
        </div>
      </div>
    </Modal>
  )
}
