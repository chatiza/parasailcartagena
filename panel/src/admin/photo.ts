/**
 * Prepara una foto para subirla: acepta cualquier imagen que llegue del celular o del computador (JPG, PNG, WebP, GIF, AVIF, BMP, HEIC/HEIF
 * del iPhone…), la achica y la convierte a JPG de buena calidad y poco peso, en el navegador. Si aun así pesa mucho, baja la calidad y
 * luego el tamaño hasta que quepa. Así sirve igual para la web, el enlace del cliente y el PDF (que solo lee JPG), y nunca se sube una
 * foto de 8 MB.
 */
export const MAX_SIDE = 1200
/** Lado mayor de la foto que se abre en el recortador: con detalle para acercar, pero liviana para el celular. */
export const CROP_SIDE = 2400
/** Tope del JPG que se sube (el servidor acepta hasta 2 MB; se deja margen). */
export const MAX_UPLOAD_BYTES = 1_800_000

const HEIC_NAME = /\.(heic|heif)$/i
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'])

/** ¿Es HEIC/HEIF (fotos del iPhone)? Por su tipo, su extensión o la marca «ftyp» del archivo (el sistema a veces no dice el tipo). */
async function isHeic(f: Blob): Promise<boolean> {
  if (/^image\/hei[cf]/i.test(f.type) || (f instanceof File && HEIC_NAME.test(f.name))) return true
  const head = new Uint8Array(await f.slice(4, 12).arrayBuffer().catch(() => new ArrayBuffer(0)))
  if (head.length < 8) return false
  const txt = String.fromCharCode(...head)
  return txt.startsWith('ftyp') && HEIC_BRANDS.has(txt.slice(4))
}

type Decoded = { src: CanvasImageSource; width: number; height: number; close: () => void }

/** Abre la imagen con lo que tenga el navegador; si es HEIC y el navegador no la entiende (Chrome, Android), la convierte con libheif. */
async function decode(file: Blob): Promise<Decoded> {
  try {
    const b = await createImageBitmap(file)
    return { src: b, width: b.width, height: b.height, close: () => b.close?.() }
  } catch {
    /* sigue con <img> */
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const el = new Image()
      el.onload = () => ok(el)
      el.onerror = () => fail(new Error('not_image'))
      el.src = url
    })
    if (img.naturalWidth && img.naturalHeight) return { src: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined }
  } catch {
    /* sigue con HEIC */
  } finally {
    URL.revokeObjectURL(url)
  }
  if (await isHeic(file)) {
    // Solo se descarga si llega una HEIC que el navegador no abre (Safari sí las abre).
    const { heicTo } = await import('heic-to/csp')
    const b = await heicTo({ blob: file, type: 'bitmap' })
    return { src: b, width: b.width, height: b.height, close: () => b.close?.() }
  }
  throw new Error('not_image')
}

const encode = (canvas: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('encode_failed'))), 'image/jpeg', quality))

/** Dibuja `draw` en un lienzo de w × h (fondo blanco) y lo entrega como JPG de menos de `maxBytes`: baja la calidad y, si no basta, el tamaño. */
async function renderJpeg(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, quality: number, maxBytes: number): Promise<Blob> {
  let scale = 1
  for (;;) {
    const cw = Math.max(1, Math.round(w * scale))
    const ch = Math.max(1, Math.round(h * scale))
    const canvas = document.createElement('canvas')
    canvas.width = cw
    canvas.height = ch
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no_canvas')
    // Fondo blanco: una foto PNG con transparencia no queda negra en el JPG.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, cw, ch)
    ctx.imageSmoothingQuality = 'high'
    draw(ctx, cw, ch)
    for (let q = quality; q >= 0.5; q -= 0.1) {
      const blob = await encode(canvas, q)
      if (blob.size <= maxBytes) return blob
    }
    if (cw <= 300 && ch <= 300) return encode(canvas, 0.5)
    scale *= 0.75
  }
}

/** Cualquier imagen → JPG con lado mayor ≤ `maxSide` y menos de `maxBytes`. */
export async function toJpeg(file: Blob, maxSide = MAX_SIDE, quality = 0.82, maxBytes = MAX_UPLOAD_BYTES): Promise<Blob> {
  const img = await decode(file)
  try {
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
    const w = Math.max(1, Math.round(img.width * scale))
    const h = Math.max(1, Math.round(img.height * scale))
    return await renderJpeg(w, h, (ctx, cw, ch) => ctx.drawImage(img.src, 0, 0, cw, ch), quality, maxBytes)
  } finally {
    img.close()
  }
}

/**
 * Recorta un cuadrado de la imagen (en píxeles de la imagen original) y lo entrega como JPG de `size` × `size` (o menor, si hiciera falta
 * para no pasar del tope de peso). Es lo que sale en las cotizaciones (enlace del cliente y PDF), que muestran la foto cuadrada: así se ve
 * exactamente el encuadre que eligió el administrador.
 */
export async function cropToJpeg(img: CanvasImageSource, sx: number, sy: number, side: number, size = 1000, quality = 0.85): Promise<Blob> {
  return renderJpeg(size, size, (ctx, cw, ch) => ctx.drawImage(img, sx, sy, side, side, 0, 0, cw, ch), quality, MAX_UPLOAD_BYTES)
}
