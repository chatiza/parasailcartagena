import fontkit from '@pdf-lib/fontkit'
import { appendBezierCurve, clip, closePath, endPath, LineCapStyle, lineTo, moveTo, PDFDocument, popGraphicsState, pushGraphicsState, rectangle, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib'
import type { Art } from './report-art.js'
import { display800, logoDarkPng, logoLightPng, parachutePng, sans400, sans600, sans700, symbolDarkPng } from './report-assets.js'

/**
 * El lienzo de los PDF de Parasail Cartagena (reporte diario de Anuncios, reportes a la medida, cotización y liquidación): formato celular
 * (480 × 853 pt) y el lenguaje del manual de marca — banda azul profundo con el logo negativo y un filo turquesa, tarjetas limpias con
 * sombra suave, etiquetas en mayúsculas espaciadas, Archivo expandido en títulos y cifras, e Instrument Sans en el texto.
 * Se dibuja con coordenadas desde ARRIBA a la izquierda (como en pantalla): `top` es la distancia al borde superior.
 */

export const W = 480
export const H = 853
export const M = 22
export const IN = W - 2 * M

export const hex = (h: string): RGB => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255)
export const C = {
  // Paleta del manual (los nombres son los del panel original, para no reescribir cada reporte).
  navy: hex('#2e3257'), // marino
  navy2: hex('#454a75'),
  navyWave: hex('#00365a'), // noche
  navyText: hex('#cde8f4'), // cielo: texto claro sobre la banda
  band: hex('#00456f'), // azul profundo: banda del encabezado
  deep: hex('#015ca2'), // azul
  ocean: hex('#4db7cd'), // turquesa
  ink: hex('#1d1d1b'), // tinta
  muted: hex('#5d6170'),
  line: hex('#dde6ec'),
  sheet: hex('#f7fafb'),
  cream: hex('#f5f0e6'), // arena
  sticker: hex('#dfe7ee'), // sombra suave de las tarjetas
  white: rgb(1, 1, 1),
  coral: hex('#015ca2'), // acento (azul): lleva texto blanco
  coralStrong: hex('#c8322f'), // rojo funcional: cifras en contra
  alert: hex('#c8322f'),
  sun: hex('#f7c304'), // sol: lleva texto marino
  sea: hex('#4db7cd'), // turquesa
  palm: hex('#9dce3c'), // lima
  bubble: hex('#6fc2a9'), // aguamarina
  gray: hex('#8e909c'), // grafito
  light: hex('#cde8f4'), // cielo
  good: hex('#3f6212'),
  goodBg: hex('#e8f5d0'),
  warn: hex('#7a5a00'),
  warnBg: hex('#fdf0bf'),
  bad: hex('#a32623'),
  badBg: hex('#fde2e1'),
  neutralBg: hex('#eef6f8'), // bruma
}
export type Tone = { fg: RGB; bg: RGB }
export const SERIES = [C.deep, C.sun, C.ocean, C.palm, C.bubble, C.navy]
/* ------------------------------------------------------------------ Formatos ------------------------------------------------------------------ */

export const money = (n: number): string => `$${Math.round(n).toLocaleString('es-CO')}`
export const int = (n: number): string => Math.round(n).toLocaleString('es-CO')
export const pct = (n: number | null, d = 0): string => (n === null ? '—' : `${n.toLocaleString('es-CO', { maximumFractionDigits: d, minimumFractionDigits: 0 })}%`)
export const xr = (n: number | null): string => (n === null ? '—' : `${n.toLocaleString('es-CO', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}x`)
export const xRule = (n: number): string => `${n.toLocaleString('es-CO', { maximumFractionDigits: 2 })}x`
export const shortMoney = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })}M` : n >= 1_000 ? `${Math.round(n / 1_000)}K` : `${Math.round(n)}`)
export const axisMoney = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : n >= 1_000 ? `${Math.round(n / 1_000)} mil` : int(n))
export const dateParts = (iso: string) => new Date(`${iso}T12:00:00Z`)
export const fmt = (iso: string, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', ...o }).format(dateParts(iso))
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
export const monthName = (iso: string): string => fmt(iso, { month: 'long' })
export const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)
/** Quita lo que las fuentes no pueden dibujar (emojis, símbolos raros). */
export const safe = (t: string): string => t.replace(/[^\x20-\x7E\xA0-\xFF–—•…‘’“”·]/g, '')

/* ------------------------------------------------------------------ Lienzo ------------------------------------------------------------------ */

export interface Fonts {
  r: PDFFont
  b: PDFFont
  xb: PDFFont
  /** Instrument Sans 700: rótulos pequeños en mayúsculas y cifras de tablas. */
  k: PDFFont
  /** Archivo expandido 800: títulos y cifras grandes (la letra de la marca). */
  brand: PDFFont
  /** Etiquetas (cintas): Instrument Sans 700 en mayúsculas espaciadas (IBM Plex Mono, la del manual, no la lee @pdf-lib/fontkit). */
  mono: PDFFont
}
/** Imágenes de la marca que el lienzo puede dibujar (ver report-art.ts). */
export interface Marks {
  simbolo: PDFImage
  paracaidas: PDFImage
}
export interface TextOpts {
  f?: PDFFont
  size?: number
  color?: RGB
  align?: 'left' | 'right' | 'center'
  /** Espacio extra entre letras (rótulos en mayúsculas). */
  track?: number
  /** Ancho máximo: se recorta con «…». */
  max?: number
  opacity?: number
}

/** Contorno de un rectángulo de esquinas redondeadas en operadores de PDF (para recortar); x, y desde ABAJO a la izquierda. */
function roundedPath(x: number, y: number, w: number, h: number, r: number) {
  const k = r * 0.5523
  return [
    moveTo(x + r, y), lineTo(x + w - r, y), appendBezierCurve(x + w - r + k, y, x + w, y + r - k, x + w, y + r),
    lineTo(x + w, y + h - r), appendBezierCurve(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h),
    lineTo(x + r, y + h), appendBezierCurve(x + r - k, y + h, x, y + h - r + k, x, y + h - r),
    lineTo(x, y + r), appendBezierCurve(x, y + r - k, x + r - k, y, x + r, y), closePath(),
  ]
}

/** El sol del símbolo, en fracciones del ancho de la imagen. */
const SUN = { cx: 0.8365, cy: 0.5565, r: 0.1575, bottom: 0.714 }

export class Canvas {
  constructor(
    readonly page: PDFPage,
    readonly fonts: Fonts,
    readonly marks?: Marks,
  ) {}

  /** Lo que se dibuja: en Instrument Sans el «·» no trae aire a los lados, así que se le dobla el espacio. */
  private clean(t: string, f: PDFFont): string {
    return f === this.fonts.brand ? safe(t) : safe(t).replace(/ +· +/g, '  ·  ')
  }

  width(t: string, f: PDFFont, size: number, track = 0): number {
    const s = this.clean(t, f)
    return f.widthOfTextAtSize(s, size) + track * Math.max(s.length - 1, 0)
  }

  /** Texto con la línea base a `top` puntos del borde superior. */
  text(t: string, x: number, top: number, o: TextOpts = {}): number {
    const f = o.f ?? this.fonts.r
    const size = o.size ?? 9
    const track = o.track ?? 0
    let s = this.clean(t, f)
    if (o.max && this.width(s, f, size, track) > o.max) {
      while (s.length > 1 && this.width(`${s}…`, f, size, track) > o.max) s = s.slice(0, -1)
      s = `${s}…`
    }
    const w = this.width(s, f, size, track)
    const x0 = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x
    if (!track) {
      this.page.drawText(s, { x: x0, y: H - top, size, font: f, color: o.color ?? C.ink, opacity: o.opacity })
    } else {
      let cx = x0
      for (const ch of s) {
        this.page.drawText(ch, { x: cx, y: H - top, size, font: f, color: o.color ?? C.ink, opacity: o.opacity })
        cx += f.widthOfTextAtSize(ch, size) + track
      }
    }
    return w
  }

  /** El texto más grande (entre `min` y `size`) que cabe en `max` puntos de ancho. */
  fit(t: string, f: PDFFont, size: number, max: number, min = 6): number {
    let s = size
    while (s > min && this.width(t, f, s) > max) s -= 0.5
    return s
  }

  /** El texto repartido en renglones que caben en `width`. */
  lines(t: string, f: PDFFont, size: number, width: number): string[] {
    const lines: string[] = []
    let cur = ''
    for (const word of safe(t).split(/\s+/)) {
      const next = cur ? `${cur} ${word}` : word
      if (cur && this.width(next, f, size) > width) {
        lines.push(cur)
        cur = word
      } else cur = next
    }
    if (cur) lines.push(cur)
    return lines
  }

  /** Párrafo con salto de línea; devuelve el `top` de la última línea. */
  para(t: string, x: number, top: number, width: number, o: TextOpts & { lh?: number; maxLines?: number } = {}): number {
    const f = o.f ?? this.fonts.r
    const size = o.size ?? 8
    const lines = this.lines(t, f, size, width)
    const shown = o.maxLines ? lines.slice(0, o.maxLines) : lines
    const lh = o.lh ?? size * 1.3
    shown.forEach((l, i) => this.text(l, x, top + i * lh, { ...o, f, size, max: i === shown.length - 1 && o.maxLines && lines.length > shown.length ? width : undefined }))
    return top + (shown.length - 1) * lh
  }

  path(d: string, o: { fill?: RGB; stroke?: RGB; sw?: number; opacity?: number; dash?: number[]; cap?: LineCapStyle }): void {
    this.page.drawSvgPath(d, { x: 0, y: H, color: o.fill, borderColor: o.stroke, borderWidth: o.stroke ? o.sw ?? 1 : 0, opacity: o.opacity, borderOpacity: o.opacity, borderDashArray: o.dash, borderLineCap: o.cap })
  }

  rect(x: number, top: number, w: number, h: number, o: { fill?: RGB; stroke?: RGB; sw?: number; r?: number; opacity?: number }): void {
    const r = Math.min(o.r ?? 0, w / 2, h / 2)
    if (w <= 0 || h <= 0) return
    if (!r) return this.path(`M${x} ${top}H${x + w}V${top + h}H${x}Z`, o)
    this.path(`M${x + r} ${top}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${top + r}V${top + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${top + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${top + h - r}V${top + r}A${r} ${r} 0 0 1 ${x + r} ${top}Z`, o)
  }

  /** Tarjeta de la marca: fondo limpio, sombra suave debajo y un filo fino (`outline: null` lo quita). `shadow` tiñe la sombra. */
  sticker(x: number, top: number, w: number, h: number, o: { fill?: RGB; r?: number; shadow?: RGB; outline?: RGB | null; d?: number } = {}): void {
    const r = o.r ?? 10
    this.rect(x, top + (o.d ?? 2), w, h, { fill: o.shadow ?? C.sticker, r })
    this.rect(x, top, w, h, { fill: o.fill ?? C.white, r, ...(o.outline === null || o.fill ? {} : { stroke: o.outline ?? C.line, sw: 0.6 }) })
  }

  /** Etiqueta de la marca (mayúsculas espaciadas sobre una píldora); `top` es la línea base del texto. Devuelve el ancho. */
  ribbon(t: string, x: number, top: number, o: { fill: RGB; color?: RGB; size?: number; align?: 'left' | 'right' | 'center' }): number {
    const size = o.size ?? 6.5
    const track = 0.6
    const pad = 7
    const w = this.width(t, this.fonts.mono, size, track) + pad * 2
    const h = size + 7
    const x0 = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x
    const y0 = top - size - 2.8
    this.rect(x0, y0, w, h, { fill: o.fill, r: h / 2 })
    this.text(t, x0 + pad, top, { f: this.fonts.mono, size, color: o.color ?? C.navy, track })
    return w
  }

  line(x1: number, y1: number, x2: number, y2: number, color: RGB, sw = 0.6, dash?: number[]): void {
    this.path(`M${x1} ${y1}L${x2} ${y2}`, { stroke: color, sw, dash })
  }

  circle(cx: number, cy: number, r: number, o: { fill?: RGB; stroke?: RGB; sw?: number }): void {
    this.page.drawCircle({ x: cx, y: H - cy, size: r, color: o.fill, borderColor: o.stroke, borderWidth: o.stroke ? o.sw ?? 1 : 0 })
  }

  /** Arco de anillo de `a0` a `a1` (fracciones de vuelta, 0 = arriba, sentido horario). */
  arc(cx: number, cy: number, r: number, a0: number, a1: number, color: RGB, sw: number, cap = LineCapStyle.Butt): void {
    const span = Math.min(Math.max(a1 - a0, 0), 0.9999)
    if (span <= 0) return
    // La vuelta completa es un anillo cerrado (como arco le quedaría una rendija).
    if (span > 0.999) {
      this.circle(cx, cy, r, { stroke: color, sw })
      return this.arc(cx, cy, r, 0.7, 0.8, color, sw)
    }
    const pt = (a: number) => [cx + r * Math.sin(a * 2 * Math.PI), cy - r * Math.cos(a * 2 * Math.PI)] as const
    const [x0, y0] = pt(a0)
    const [x1, y1] = pt(a0 + span)
    this.path(`M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${span > 0.5 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`, { stroke: color, sw, cap })
  }

  badge(t: string, x: number, top: number, tone: Tone, align: 'left' | 'right' = 'left', size = 6.5): number {
    const w = this.width(t, this.fonts.k, size, 0.4) + 10
    const x0 = align === 'right' ? x - w : x
    this.rect(x0, top - size - 3.5, w, size + 7, { fill: tone.bg, r: (size + 7) / 2 })
    this.text(t, x0 + 5, top, { f: this.fonts.k, size, color: tone.fg, track: 0.4 })
    return w
  }

  /** Alto de un adorno de `w` puntos de ancho. */
  artHeight(a: Art, w: number): number {
    if (a === 'sol') return w / 2
    if (a === 'simbolo') return SUN.bottom * w
    const img = this.marks?.[a]
    return img ? (img.height / img.width) * w : 0
  }

  /** Un adorno de la marca, de `w` puntos de ancho, con la esquina superior izquierda en (`x`, `top`). Devuelve el alto. */
  art(a: Art, x: number, top: number, w: number): number {
    if (a === 'sol') {
      // Medio sol del logo, apoyado en el horizonte (la base queda en top + w / 2).
      const r = w / 2
      this.path(`M${x} ${top + r}A${r} ${r} 0 0 1 ${x + w} ${top + r}Z`, { fill: C.sun })
      return r
    }
    const img = this.marks?.[a]
    if (!img) return 0
    const h = (img.height / img.width) * w
    this.page.drawImage(img, { x, y: H - top - h, width: w, height: h })
    if (a !== 'simbolo') return h
    // El sol del símbolo viene mordido (ahí va la palabra «Parasail» en el logo completo): sin la palabra, se dibuja entero.
    this.circle(x + SUN.cx * w, top + SUN.cy * w, SUN.r * w, { fill: C.sun })
    return SUN.bottom * w
  }

  /** Lo que dibuje `draw` solo se ve dentro del rectángulo (con `r`, de esquinas redondeadas). */
  clipped(x: number, top: number, w: number, h: number, draw: () => void, r = 0): void {
    this.page.pushOperators(pushGraphicsState(), ...(r > 0 ? roundedPath(x, H - top - h, w, h, Math.min(r, w / 2, h / 2)) : [rectangle(x, H - top - h, w, h)]), clip(), endPath())
    draw()
    this.page.pushOperators(popGraphicsState())
  }

  /** Banda del encabezado: azul profundo con un halo turquesa arriba a la derecha y un filo turquesa abajo (el horizonte). */
  band(h: number, o: { fill?: RGB; wave?: RGB; shift?: number } = {}): void {
    this.rect(0, 0, W, h, { fill: o.fill ?? C.band })
    this.clipped(0, 0, W, h - 4, () => {
      this.circle(W - 40, -30, 170, { fill: o.wave ?? C.ocean })
      this.rect(0, 0, W, h, { fill: o.fill ?? C.band, opacity: 0.86 })
    })
    this.rect(0, h - 4, W, 4, { fill: C.ocean })
  }
}

/* ------------------------------------------------------------------ Piezas ------------------------------------------------------------------ */

export type Logo = Awaited<ReturnType<PDFDocument['embedPng']>>

/** Encabezado de las páginas interiores: banda azul profundo, título en Archivo expandido y el símbolo de la marca a la derecha. */
export function header(c: Canvas, title: string, sub: string, mascot: Art, mw: number): number {
  c.band(84)
  c.text(title, M, 38, { f: c.fonts.brand, size: c.fit(title, c.fonts.brand, 20, IN - mw - 10, 11), color: C.white, max: IN - mw - 10 })
  c.text(sub, M, 55, { size: 8.5, color: C.navyText, max: IN - mw - 10 })
  const sw = Math.min(mw, 66)
  c.art(mascot, W - M - sw, (80 - c.artHeight(mascot, sw)) / 2, sw)
  return 84
}

/** Alto de la banda del encabezado con el logo (cotización y reserva). */
export const BRAND_HEADER = 112

/**
 * Encabezado con el logo oficial (versión negativa) a la izquierda, la etiqueta con el código, el título y el medio sol a la derecha: como
 * la página de la cotización en línea, para que el PDF y el enlace se vean de la misma marca. Devuelve dónde termina la cinta del código (para
 * poner al lado, si hace falta, la del estado).
 */
export function brandHeader(c: Canvas, logo: Logo, o: { code: string; title: string; sub: string; mascot: Art; mw: number }): number {
  c.band(BRAND_HEADER)
  const lh = 66
  const lw = (logo.width / logo.height) * lh
  c.page.drawImage(logo, { x: M - 4, y: H - 14 - lh, width: lw, height: lh })
  const tx = M - 4 + lw + 8
  const max = W - M - o.mw - 10 - tx
  const rw = c.ribbon(o.code, tx, 32, { fill: C.sun, size: 6.5 })
  c.text(o.title, tx, 60, { f: c.fonts.brand, size: c.fit(o.title, c.fonts.brand, 22, max, 11), color: C.white, max })
  c.text(o.sub, tx, 76, { f: c.fonts.b, size: 8.5, color: C.navyText, max })
  if (o.mw > 0) c.art(o.mascot, W - M - o.mw, BRAND_HEADER - 4 - o.mw / 2, o.mw)
  return tx + rw
}

/** Pie de página: el logo (si no va ya arriba), la etiqueta del reporte y, si hay varias páginas, en cuál vamos. */
export function footer(c: Canvas, logo: Logo | null, label: string, n: number, of: number): void {
  const lh = 20
  const lw = logo ? (logo.width / logo.height) * lh : 0
  if (logo) c.page.drawImage(logo, { x: M, y: H - 843.5, width: lw, height: lh })
  c.text(label, logo ? M + lw + 5 : M, 836, { f: c.fonts.b, size: 7, color: C.muted, max: IN - lw - 80 })
  if (of < 2) return
  // Los puntos de página: el de la página actual, en azul.
  for (let i = 0; i < of; i++) c.circle(W - M - 3 - (of - 1 - i) * 9, 833.5, 2.6, { fill: i + 1 === n ? C.coral : C.light })
  c.text(`${n} de ${of}`, W - M - of * 9 - 5, 836, { f: c.fonts.b, size: 7, color: C.muted, align: 'right' })
}

/** Título de sección: un punto de color y el título en Archivo expandido. */
export function sectionTitle(c: Canvas, title: string, sub: string | null, top: number, dot: RGB = C.coral): number {
  c.circle(M + 4, top - 4.4, 3.6, { fill: dot })
  c.text(title, M + 13, top, { f: c.fonts.brand, size: c.fit(title, c.fonts.brand, 12, IN - 13, 9), color: C.navy })
  if (sub) return c.para(sub, M, top + 13, IN, { size: 7.6, color: C.muted }) + 6
  return top + 6
}

export function rowKV(c: Canvas, x: number, top: number, w: number, k: string, v: string, o: { square?: RGB; line?: boolean } = {}): void {
  let kx = x
  if (o.square) {
    c.rect(x, top - 6, 6, 6, { fill: o.square, r: 1.5 })
    kx += 10
  }
  c.text(k, kx, top, { size: 7.5, color: C.ink, max: w - 70 })
  c.text(v, x + w, top, { f: c.fonts.xb, size: 8, align: 'right' })
  if (o.line) c.line(x, top + 5, x + w, top + 5, C.line, 0.5)
}

/** Barras verticales con su valor encima y el día debajo; la más alta va en sol (el mejor día). */
export function bars(c: Canvas, x: number, top: number, w: number, h: number, values: number[], labels: string[], o: { color: RGB; value: (n: number) => string; axis: (n: number) => string; empty: string }): void {
  if (!values.some((v) => v > 0)) {
    c.rect(x, top, w, h, { fill: C.cream, r: 10 })
    c.text(o.empty, x + w / 2, top + h / 2 + 3, { f: c.fonts.b, size: 8.5, color: C.muted, align: 'center' })
    return
  }
  const max = Math.max(...values, 1)
  const steps = niceSteps(max, 3)
  const top0 = steps[steps.length - 1]!
  const plotX = x + 30
  const plotW = w - 30
  const y = (v: number) => top + h - (v / top0) * h
  for (const s of steps) {
    c.line(plotX, y(s), plotX + plotW, y(s), C.line, 0.5)
    c.text(o.axis(s), plotX - 4, y(s) + 2.5, { size: 6.5, color: C.muted, align: 'right' })
  }
  const n = values.length
  const slot = plotW / Math.max(n, 1)
  const bw = Math.min(slot * 0.82, 44)
  // Con muchos días solo caben todos los valores si casi no hay barras; si no, va el del mejor día.
  const showValues = n <= 16 || values.filter((v) => v > 0).length <= 8
  const every = n <= 16 ? 1 : n <= 31 ? 2 : 5
  const best = values.some((v) => v > 0) ? values.indexOf(Math.max(...values)) : -1
  values.forEach((v, i) => {
    const bx = plotX + i * slot + (slot - bw) / 2
    if (v > 0) c.rect(bx, y(v), bw, top + h - y(v), { fill: i === best ? C.sun : o.color, r: Math.min(3, bw / 3) })
    if ((showValues || i === best) && v > 0) c.text(o.value(v), bx + bw / 2, y(v) - 3, { f: i === best ? c.fonts.k : c.fonts.b, size: n > 10 ? 6 : 7, align: 'center', color: i === best ? C.navy : C.ink })
    if (i % every === 0 || i === n - 1) c.text(labels[i] ?? '', bx + bw / 2, top + h + 10, { f: i === best ? c.fonts.k : c.fonts.r, size: 6.5, color: i === best ? C.navy : C.muted, align: 'center' })
  })
}

export function niceSteps(max: number, count = 4): number[] {
  const raw = max / count
  const mag = 10 ** Math.floor(Math.log10(raw || 1))
  // Pesos y leads son enteros: el paso nunca baja de 1 (si no, el eje repetiría marcas).
  const step = Math.max(([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag, 1)
  const top = Math.max(Math.ceil(max / step), 1) * step
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
}

/* ------------------------------------------------------------------ Documento ------------------------------------------------------------------ */

const bytes = (b64: string): Uint8Array => Uint8Array.from(Buffer.from(b64, 'base64'))

/**
 * Arma un PDF: abre el documento con las fuentes y el logo, dibuja cada página sobre la hoja clara del panel y le pone el pie.
 * `draw` recibe el lienzo y el logo; el pie (logo, etiqueta y puntos de página) es el mismo en todos los reportes. `pages` también puede ser
 * una función que recibe las fuentes y devuelve las páginas (para medir textos antes de repartirlos).
 */
export async function buildPdf(o: {
  title: string
  footer: string
  pages: ((c: Canvas, logo: Logo) => void)[] | ((fonts: Fonts, images: Record<string, PDFImage>) => ((c: Canvas, logo: Logo) => void)[])
  /** Fotos JPG para dibujar (por clave). Una que no se pueda leer se omite: el PDF sale igual, sin esa foto. */
  images?: Record<string, Uint8Array>
  /** false: el pie va sin el logo (el documento ya lo lleva grande en el encabezado). */
  footerLogo?: boolean
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  doc.setTitle(o.title)
  doc.setAuthor('Parasail Cartagena')
  doc.setCreator('Panel Parasail Cartagena')
  const base = {
    r: await doc.embedFont(bytes(sans400), { subset: true }),
    b: await doc.embedFont(bytes(sans600), { subset: true }),
    xb: await doc.embedFont(bytes(sans700), { subset: true }),
    k: await doc.embedFont(bytes(sans700), { subset: true }),
    brand: await doc.embedFont(bytes(display800), { subset: true }),
  }
  const fonts: Fonts = { ...base, mono: base.k }
  // El logo negativo va en las bandas oscuras de arriba; el positivo, en el pie (sobre la hoja clara).
  const logo = await doc.embedPng(bytes(logoDarkPng))
  const logoLight = await doc.embedPng(bytes(logoLightPng))
  const marks: Marks = { simbolo: await doc.embedPng(bytes(symbolDarkPng)), paracaidas: await doc.embedPng(bytes(parachutePng)) }
  // Las páginas pueden armarse con las fuentes ya cargadas (para medir párrafos antes de repartir los bloques entre páginas).
  const images: Record<string, PDFImage> = {}
  for (const [k, bytes] of Object.entries(o.images ?? {})) {
    try {
      images[k] = await doc.embedJpg(bytes)
    } catch {
      // Foto dañada o que no es JPG: se deja por fuera.
    }
  }
  const pages = typeof o.pages === 'function' ? o.pages(fonts, images) : o.pages
  pages.forEach((draw, i) => {
    const page = doc.addPage([W, H])
    const c = new Canvas(page, fonts, marks)
    // La hoja clara del panel, en vez de blanco.
    c.rect(0, 0, W, H, { fill: C.sheet })
    draw(c, logo)
    footer(c, o.footerLogo === false ? null : logoLight, o.footer, i + 1, pages.length)
  })
  return doc.save()
}

/* ------------------------------------------------------------------ Páginas ------------------------------------------------------------------ */

/** Hasta dónde se puede dibujar en una página (debajo va el pie). */
export const BOTTOM = 812

export interface Piece {
  h: number
  draw: (c: Canvas, top: number) => void
}
/** Una tabla que puede partirse entre páginas: en cada trozo se repite el encabezado; el total va solo al final. */
export interface Table {
  headH: number
  /** Dibuja el título y la cabecera; devuelve dónde empieza la primera fila. */
  head: (c: Canvas, top: number, continued: boolean) => number
  rowH: number
  rows: ((c: Canvas, y: number, firstOfPage: boolean) => void)[]
  tailH: number
  tail: (c: Canvas, y: number) => void
}
export type Item = Piece | Table

/** Reparte las piezas en páginas: la primera empieza bajo la portada; las demás, bajo un encabezado corto. Las tablas se parten por filas. */
export function paginate(list: Item[], firstTop: number, nextTop: number): { piece: Piece; top: number }[][] {
  const pages: { piece: Piece; top: number }[][] = [[]]
  let top = firstTop
  const current = () => pages[pages.length - 1]!
  const newPage = () => {
    pages.push([])
    top = nextTop
  }
  const place = (piece: Piece) => {
    current().push({ piece, top })
    top += piece.h
  }
  for (const item of list) {
    if (!('rows' in item)) {
      if (top + item.h > BOTTOM && current().length > 0) newPage()
      place(item)
      continue
    }
    for (let i = 0, part = 0; i < item.rows.length; part++) {
      const left = item.rows.length - i
      // Filas que caben dejando sitio para el total. Menos de 3 (habiendo más) no vale la pena: la tabla empieza en la otra página.
      const room = Math.floor((BOTTOM - top - item.headH - item.tailH) / item.rowH)
      if (room < Math.min(3, left) && current().length > 0) {
        newPage()
        part--
        continue
      }
      const slice = item.rows.slice(i, i + Math.max(Math.min(room, left), 1))
      i += slice.length
      const last = i >= item.rows.length
      const continued = part > 0
      place({
        h: item.headH + slice.length * item.rowH + (last ? item.tailH : 0),
        draw: (c, t) => {
          let y = item.head(c, t, continued)
          slice.forEach((row, k) => {
            row(c, y, k === 0)
            y += item.rowH
          })
          if (last) item.tail(c, y)
        },
      })
      if (!last) newPage()
    }
  }
  return pages
}
