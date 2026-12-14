import { PDFName, PDFString, type RGB } from 'pdf-lib'
import { MONEY_INFO, PRODUCT_SHORT, type Agg, type CustomView } from '../../src/lib/customReport.js'
import { MASCOTS } from './report-art.js'
import { bars, buildPdf, C, cap, fmt, H, header, IN, int, M, money, monthName, paginate, pct, sectionTitle, W, type Canvas, type Item, type Logo } from './report-canvas.js'

/**
 * El PDF de un reporte a la medida: SOLO ventas (ventas, pasajeros y, si el reporte lo pide, valores) y las próximas salidas. Nunca
 * dice de dónde salió una venta ni quién compró. Mismo lienzo y marca que el reporte de Anuncios (`report-canvas.ts`).
 * Los bloques se acomodan solos: lo que no cabe en una página pasa a la siguiente.
 */

const ROW = 17

/** Cifras en fila sobre una tarjeta «sticker». */
function tiles(c: Canvas, top: number, title: string, tag: string, items: { k: string; v: string; s?: string }[], fill: RGB): void {
  c.sticker(M, top, IN, 86, { fill })
  c.text(title, M + 12, top + 19, { f: c.fonts.brand, size: 12.5, color: C.navy, max: IN - 130 })
  c.ribbon(tag, W - M - 10, top + 17.5, { fill: C.navy, color: C.cream, size: 6, align: 'right' })
  const gap = 6
  const tw = (IN - 20 - gap * (items.length - 1)) / items.length
  items.forEach((t, i) => {
    const x = M + 10 + i * (tw + gap)
    c.rect(x, top + 28, tw, 49, { fill: C.white, stroke: C.navy, sw: 0.8, r: 7 })
    c.text(t.k, x + 8, top + 41, { f: c.fonts.k, size: 6, color: C.muted, track: 0.6 })
    c.text(t.v, x + 8, top + 59, { f: c.fonts.brand, size: c.fit(t.v, c.fonts.brand, 15, tw - 14, 8), color: C.navy })
    if (t.s) c.text(t.s, x + 8, top + 70, { size: 6.4, color: C.muted, max: tw - 14 })
  })
}

const aggTiles = (a: Agg, label: string | null): { k: string; v: string; s?: string }[] => [
  { k: 'VENTAS', v: int(a.sales) },
  { k: 'PASAJEROS', v: int(a.people) },
  ...(label && a.value !== null ? [{ k: label.toUpperCase(), v: money(a.value) }] : []),
]

function pieces(v: CustomView): Item[] {
  const out: Item[] = []
  const month = cap(monthName(v.day))
  const prev = monthName(v.prev.monthFrom)

  if (v.has.yesterday) {
    out.push({ h: 98, draw: (c, top) => tiles(c, top, `Ayer, ${fmt(v.day, { day: 'numeric', month: 'long' })}`, 'EL DÍA', aggTiles(v.yesterday, v.moneyLabel), C.sun) })
  }
  if (v.has.month) {
    const vs = { k: `FRENTE A ${prev.toUpperCase()}`, v: v.vsPrev === null ? '—' : `${v.vsPrev >= 0 ? '+' : '−'}${pct(Math.abs(v.vsPrev) * 100)}`, s: v.vsPrev === null ? `sin ventas de ${prev} a esta fecha` : `${int(v.prev.people)} pasajeros al mismo día` }
    out.push({ h: 98, draw: (c, top) => tiles(c, top, `${month}, del 1 al ${v.dayN}`, 'ACUMULADO', [...aggTiles(v.month, v.moneyLabel), vs], C.sea) })
  }
  if (v.has.by_day) {
    out.push({
      h: 168,
      draw: (c, top) => {
        const any = v.byDay.some((d) => d.people > 0)
        const t = sectionTitle(c, `Pasajeros por día · ${month}`, `Promedio: ${v.avgPeople.toLocaleString('es-CO', { maximumFractionDigits: 1 })} al día${any ? ' · en amarillo, el mejor día' : ''}`, top + 14, C.sun)
        bars(c, M, t + 14, IN, 100, v.byDay.map((d) => d.people), v.byDay.map((d) => String(Number(d.day.slice(8, 10)))), { color: C.ocean, value: int, axis: int, empty: 'Todavía no hay ventas este mes.' })
      },
    })
  }
  if (v.has.by_product && v.byProduct.length > 0) {
    const rows = v.byProduct
    out.push({
      h: 44 + rows.length * 18 + 12,
      draw: (c, top) => {
        let y = sectionTitle(c, 'Ventas por producto', null, top + 14, C.palm) + 6
        const col = { bar: M + 120, barW: 110, sales: M + 290, people: M + 350, value: W - M - 6 }
        c.rect(M, y, IN, 16, { fill: C.navy, r: 8 })
        const hd = (t: string, x: number, align: 'left' | 'right' = 'right') => c.text(t, x, y + 10.5, { f: c.fonts.k, size: 6, color: C.white, track: 0.5, align })
        hd('PRODUCTO', M + 9, 'left')
        hd('VENTAS', col.sales)
        hd('PASAJEROS', col.people)
        if (v.moneyLabel) hd(v.moneyLabel.toUpperCase(), col.value)
        y += 16
        rows.forEach((r) => {
          const base = y + 12
          c.text(r.name, M + 9, base, { f: c.fonts.xb, size: 8, max: col.bar - M - 14 })
          if (r.people > 0) c.rect(col.bar, base - 6, Math.max(r.share * col.barW, 2), 6, { fill: C.ocean, r: 3 })
          c.text(int(r.sales), col.sales, base, { size: 8, align: 'right' })
          c.text(int(r.people), col.people, base, { f: c.fonts.b, size: 8, align: 'right' })
          if (v.moneyLabel && r.value !== null) c.text(money(r.value), col.value, base, { f: c.fonts.b, size: 8, align: 'right' })
          c.line(M, y + 18, W - M, y + 18, C.line, 0.5)
          y += 18
        })
      },
    })
  }
  if (v.has.upcoming) out.push(upcoming(v))
  return out
}

/** Próximas salidas: una fila por salida, por fecha de la actividad. Si no cabe en lo que queda de la página, sigue en la siguiente. */
function upcoming(v: CustomView): Item {
  const t = v.upcomingTotals
  const range = `Del ${fmt(t.from, { day: 'numeric', month: 'long' })} al ${fmt(t.to, { day: 'numeric', month: 'long' })}, por fecha de la actividad.`
  const occ = v.has.occupancy
  const sub = occ ? `${range} «Aliados» = cupos que registraron los aliados; «Libres» = lo que queda del cupo de la salida.` : range
  const col = { date: M + 9, turn: M + 92, product: M + 138, people: occ ? M + 290 : W - M - 8, partner: M + 350, free: W - M - 8 }
  const headH = occ ? 68 : 58

  const head = (c: Canvas, top: number, continued: boolean): number => {
    let y = sectionTitle(c, continued ? 'Próximas salidas (continúa)' : 'Próximas salidas', sub, top + 14, C.coral) + 6
    c.rect(M, y, IN, 16, { fill: C.navy, r: 8 })
    const hd = (s: string, x: number, align: 'left' | 'right' = 'right') => c.text(s, x, y + 10.5, { f: c.fonts.k, size: 6, color: C.white, track: 0.5, align })
    hd('FECHA', col.date, 'left')
    hd('HORA', col.turn, 'left')
    if (!v.single) hd('PRODUCTO', col.product, 'left')
    hd('PASAJEROS PARASAIL CARTAGENA', col.people)
    if (occ) {
      hd('ALIADOS', col.partner)
      hd('LIBRES', col.free)
    }
    y += 16
    return y
  }

  if (!v.upcoming.length) {
    return {
      h: headH + 40,
      draw: (c, top) => {
        const y = head(c, top, false)
        c.rect(M, y + 6, IN, 28, { fill: C.cream, r: 8 })
        c.text('Parasail Cartagena no tiene ventas para los próximos 7 días.', W / 2, y + 23.5, { f: c.fonts.b, size: 8, color: C.muted, align: 'center' })
      },
    }
  }

  const rows = v.upcoming.flatMap((d) =>
    d.rows.map((r, i) => (c: Canvas, y: number, firstOfPage: boolean) => {
      const base = y + 11.5
      // La fecha solo en la primera salida del día (o al empezar página); una raya más fuerte separa los días.
      if (i === 0 || firstOfPage) c.text(cap(fmt(r.date, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '')), col.date, base, { f: c.fonts.xb, size: 8, color: C.navy })
      c.text(r.turn ?? '—', col.turn, base, { f: c.fonts.b, size: 8 })
      if (!v.single) c.text(PRODUCT_SHORT[r.product] ?? r.product, col.product, base, { size: 8, max: col.people - col.product - 60 })
      c.text(int(r.people), col.people, base, { f: c.fonts.brand, size: 9.5, color: r.people > 0 ? C.navy : C.gray, align: 'right' })
      if (occ) {
        c.text(r.partner_units ? int(r.partner_units) : '—', col.partner, base, { size: 8, align: 'right' })
        if (r.free === null) c.text('—', col.free, base, { size: 8, color: C.gray, align: 'right' })
        else c.badge(r.free === 0 ? 'LLENO' : `${int(r.free)} LIBRES`, col.free + 2, base, r.free === 0 ? { fg: C.bad, bg: C.badBg } : { fg: C.good, bg: C.goodBg }, 'right', 5.6)
      }
      const lastOfDay = i === d.rows.length - 1
      c.line(M, y + ROW, W - M, y + ROW, lastOfDay ? C.light : C.line, lastOfDay ? 0.9 : 0.5)
    }),
  )
  return {
    headH,
    head,
    rowH: ROW,
    rows,
    tailH: 24,
    tail: (c, y) => {
      c.line(M, y, W - M, y, C.navy, 1.1)
      c.text(`Total: ${int(t.departures)} ${t.departures === 1 ? 'salida' : 'salidas'}`, col.date, y + 13, { f: c.fonts.k, size: 8.5 })
      c.text(int(t.people), col.people, y + 13, { f: c.fonts.brand, size: 10, color: C.navy, align: 'right' })
      if (occ) c.text(int(t.partner), col.partner, y + 13, { f: c.fonts.b, size: 8, align: 'right' })
    },
  }
}

const COVER = 160

/** Portada: marca, el nombre del reporte y el resumen en palabras. */
function cover(c: Canvas, v: CustomView, logo: Logo): void {
  c.band(COVER, { shift: 140 })
  const lh = 54
  const lw = (logo.width / logo.height) * lh
  c.page.drawImage(logo, { x: M - 4, y: H - 10 - lh, width: lw, height: lh })
  const tx = M + lw + 8
  c.ribbon('REPORTE DE VENTAS', tx, 27, { fill: C.sun })
  c.text(v.name, tx, 49, { f: c.fonts.brand, size: c.fit(v.name, c.fonts.brand, 18, W - M - tx, 10), color: C.white, max: W - M - tx })
  c.text(`${cap(fmt(v.day, { weekday: 'long' }))} ${fmt(v.day, { day: 'numeric', month: 'long' })} · ${v.productsLabel}`, tx, 62, { size: 8.3, color: C.navyText, max: W - M - tx })
  // El resumen en palabras.
  const by = 76
  const bh = 58
  c.rect(M, by, IN, bh, { fill: C.cream, r: 12 })
  const rw = c.ribbon('EN RESUMEN', M + 12, by + 15, { fill: C.palm, size: 6 })
  c.text(v.headline.title, M + 12 + rw + 8, by + 17, { f: c.fonts.brand, size: c.fit(v.headline.title, c.fonts.brand, 14, IN - rw - 34), color: C.navy })
  c.para(v.headline.lines.join(' '), M + 12, by + 32, IN - 24, { f: c.fonts.b, size: 7.8, color: C.ink, lh: 10, maxLines: 2 })
}

/** Cierre: qué incluye el reporte (para que nadie lo lea como «todas las ventas del producto») y, si hay enlace en vivo, el botón. */
function closing(c: Canvas, v: CustomView, top: number, liveUrl: string | null): void {
  const h = liveUrl ? 86 : 62
  c.sticker(M, top, IN, h, { fill: C.cream })
  c.art(MASCOTS.paracaidas, M + 10, top + 14, 36)
  const tx = M + 58
  c.ribbon('QUÉ INCLUYE', tx, top + 18, { fill: C.coral, color: C.white, size: 6 })
  const note = MONEY_INFO[v.money].note
  c.para(`Solo las ventas hechas por Parasail Cartagena (web y asesores) de ${v.productsLabel.toLowerCase()}, por fecha de venta.${note ? ` ${note}` : ''} Información confidencial, de uso exclusivo de sus destinatarios.`, tx, top + 32, IN - 70, { size: 6.8, color: C.muted, lh: 8.6, maxLines: 3 })
  if (!liveUrl) return
  // Botón «Ver en vivo»: abre la página privada del contacto con estos mismos datos al día.
  const bw = 150
  const bx = tx
  const byy = top + 60
  c.rect(bx, byy + 2, bw, 19, { fill: C.sticker, r: 9.5 })
  c.rect(bx, byy, bw, 19, { fill: C.sun, r: 9.5 })
  c.text('Ver en vivo y cambiar fechas  >', bx + bw / 2, byy + 12.6, { f: c.fonts.k, size: 7.5, color: C.navy, align: 'center' })
  const link = c.page.doc.context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [bx, H - byy - 19, bx + bw, H - byy], Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of(liveUrl) },
  })
  const annots = c.page.node.Annots()
  if (annots) annots.push(c.page.doc.context.register(link))
  else c.page.node.set(PDFName.of('Annots'), c.page.doc.context.obj([c.page.doc.context.register(link)]))
}

/**
 * El PDF de un reporte a la medida. `liveUrl`: la página privada del contacto (solo si el reporte tiene el enlace en vivo encendido).
 */
export function renderCustomPdf(v: CustomView, liveUrl: string | null = null): Promise<Uint8Array> {
  const closeH = (liveUrl ? 86 : 62) + 16
  const list: Item[] = [...pieces(v), { h: closeH, draw: (c, top) => closing(c, v, top + 12, liveUrl) }]
  const pages = paginate(list, COVER + 10, 96)
  return buildPdf({
    title: `${v.name} · ${v.day}`,
    footer: `${v.name} · ${fmt(v.day, { day: 'numeric', month: 'long' })}`,
    pages: pages.map((items, i) => (c: Canvas, logo: Logo) => {
      if (i === 0) cover(c, v, logo)
      else header(c, v.name, `${cap(fmt(v.day, { weekday: 'long' }))} ${fmt(v.day, { day: 'numeric', month: 'long' })} · ${v.productsLabel}`, MASCOTS.simbolo, 62)
      for (const { piece, top } of items) piece.draw(c, top)
    }),
  })
}
