import { balanceSentence, payPlanOf } from '../../src/lib/payPlans.js'
import { LineCapStyle, PDFName, PDFString, type PDFFont, type PDFImage, type RGB } from 'pdf-lib'
import { copMoney, longDate, moneyStatus, peopleLine, priceLine, quoteRef, shortDate, whenLine, type PublicQuote, type PublicQuoteItem } from '../../src/lib/quotes.js'
import { hasParasail, PARASAIL_PLAN } from '../../src/lib/parasailPlan.js'
import { MASCOTS } from './report-art.js'
import { env } from './env.js'
import { BRAND_HEADER, brandHeader, buildPdf, C, H, IN, M, safe, W, type Canvas, type Fonts, type Logo } from './report-canvas.js'

/**
 * El PDF de una cotización (lo que el cliente descarga y lo que el asesor envía): formato celular y la marca de Parasail Cartagena, como los
 * reportes. Cliente y vigencia arriba, una tarjeta por producto (fecha, personas, cálculo y valor), qué incluye el plan y el punto de salida (si lleva el vuelo), el total con lo que se paga para
 * confirmar y, si hay enlace, el botón «Ver y pagar en línea». Al final, si caben, «Así confirmas tu reserva» y quién emite la
 * cotización (razón social, NIT y contacto). Lo que no cabe en una página pasa a la siguiente.
 */

/** Hasta dónde se dibuja en una página (debajo va el pie). */
const BOTTOM = 805
const GAP = 10

type Block = { h: number; draw: (c: Canvas, top: number) => void }

const STATE_TAG: Record<PublicQuote['state'], { t: string; fill: RGB; color: RGB } | null> = {
  open: null,
  paid: { t: 'PAGO RECIBIDO', fill: C.palm, color: C.navy },
  // Vendida, el sello verde de «¡Reserva confirmada!» ya lo dice.
  sold: null,
  expired: { t: 'VENCIDA', fill: C.alert, color: C.white },
  cancelled: { t: 'ANULADA', fill: C.gray, color: C.white },
}

/** Cuántas líneas ocupa un párrafo con la fuente real (para reservar su altura antes de dibujarlo). Mismo corte que `Canvas.para`. */
function lines(f: PDFFont, t: string, width: number, size: number): number {
  let n = 1
  let cur = ''
  for (const w of safe(t).split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w
    if (cur && f.widthOfTextAtSize(next.replace(/ +· +/g, '  ·  '), size) > width) {
      n++
      cur = w
    } else cur = next
  }
  return n
}

function clientBlock(q: PublicQuote): Block {
  return {
    h: 78,
    draw: (c, top) => {
      c.sticker(M, top, IN, 70, { fill: C.cream })
      c.ribbon('PARA', M + 12, top + 17, { fill: C.sun, size: 6 })
      const name = `${q.first_name} ${q.last_name}`.trim()
      c.text(name, M + 12, top + 38, { f: c.fonts.brand, size: c.fit(name, c.fonts.brand, 16, IN / 2, 10), color: C.navy, max: IN / 2 })
      const rx = W - M - 12
      // Vendida, la vigencia ya no aplica: se muestra el estado.
      c.text(q.state === 'sold' ? 'ESTADO' : 'VIGENTE HASTA', rx, top + 18, { f: c.fonts.k, size: 6, color: C.muted, align: 'right', track: 0.6 })
      c.text(q.state === 'sold' ? 'Reserva confirmada' : longDate(q.valid_until), rx, top + 32, { f: c.fonts.xb, size: 8.5, color: q.state === 'sold' ? C.good : C.ink, align: 'right' })
      if (q.seller) {
        c.text('TE ATIENDE', rx, top + 47, { f: c.fonts.k, size: 6, color: C.muted, align: 'right', track: 0.6 })
        c.text(q.seller, rx, top + 59, { f: c.fonts.xb, size: 8.5, color: C.ink, align: 'right', max: IN / 2 - 10 })
      }
    },
  }
}

/**
 * Reserva (vendida): en vez de «Para / Vigente hasta», el sello de confirmada, a nombre de quién está y el número de la reserva. Así el
 * comprobante no se confunde con la cotización. Pagada al 100 % se ve distinta a la que tiene saldo: tarjeta verde fuerte, «¡Reserva
 * pagada!» y «Pagada al 100 %»; con saldo, verde claro, «¡Reserva confirmada!» y el saldo que falta.
 */
function reservationBlock(q: PublicQuote): Block {
  const h = 72
  const { balance } = moneyStatus(q)
  const full = balance === 0
  return {
    h: h + GAP,
    draw: (c, top) => {
      c.sticker(M, top, IN, h, { fill: full ? C.palm : C.goodBg, shadow: full ? C.navy : C.palm })
      // Sello con el chulo: verde sobre la tarjeta clara; marino sobre la verde (pagada).
      const cx = M + 34
      const cy = top + h / 2
      c.circle(cx, cy, 20, { fill: full ? C.navy : C.palm, stroke: C.navy, sw: 1.1 })
      c.path(`M${cx - 9} ${cy + 0.5}L${cx - 2.5} ${cy + 7}L${cx + 9.5} ${cy - 6}`, { stroke: full ? C.palm : C.navy, sw: 3.2, cap: LineCapStyle.Round })
      const tx = M + 66
      const rx = W - M - 14
      const textW = rx - tx - 110
      const title = full ? '¡Reserva pagada!' : '¡Reserva confirmada!'
      c.text(title, tx, top + 30, { f: c.fonts.brand, size: c.fit(title, c.fonts.brand, 16, textW, 11), color: C.navy })
      const name = `${q.first_name} ${q.last_name}`.trim()
      c.text(`A nombre de ${name}`, tx, top + 45, { f: c.fonts.xb, size: 8, color: C.ink, max: textW })
      c.text(full ? 'Pagada al 100 %: no tienes saldo pendiente' : `Saldo pendiente: ${copMoney(balance)}`, tx, top + 57, { f: c.fonts.b, size: 7.5, color: full ? C.navy : C.muted, max: textW })
      const label = full ? C.navy : C.good
      c.text('RESERVA', rx, top + 20, { f: c.fonts.k, size: 6, color: label, align: 'right', track: 0.6 })
      // En Instrument Sans (la del texto), igual que en el panel.
      c.text(quoteRef(q.code, q.state), rx, top + 37, { f: c.fonts.k, size: 14, color: C.navy, align: 'right' })
      if (q.seller) {
        c.text('TE ATIENDE', rx, top + 51, { f: c.fonts.k, size: 6, color: label, align: 'right', track: 0.6 })
        c.text(q.seller, rx, top + 62, { f: c.fonts.xb, size: 8, color: C.ink, align: 'right', max: 100 })
      }
    },
  }
}

/**
 * Lados posibles de la foto cuadrada del producto (a la izquierda del texto), de la más grande a la de siempre: se usa la más grande con la
 * que toda la cotización, con los pasos y el contacto, cabe en una hoja. Hasta 76: más grande, la foto se come la tarjeta y no combina con
 * el resto de la hoja (se probó 112). Con muchos productos vuelve a 62.
 */
const THUMBS = [76, 68, 62]
/** Con la versión corta de «Qué incluye» (cotización larga), la foto baja un poco más si así todo cabe en una hoja. */
const THUMBS_TIGHT = [56, 52]
/** Esquinas de la foto: redondeadas como las tarjetas. */
const PHOTO_R = 6

/**
 * Dibuja una foto «cubriendo» el cuadro (como object-fit: cover): se recorta lo que sobra. Centrada a lo ancho y un poco hacia arriba a lo
 * alto (35 %): en las fotos de las experiencias las caras y el horizonte quedan arriba. Igual que la página del cliente.
 */
const FOCUS_Y = 0.35
function coverPhoto(cv: Canvas, img: PDFImage, x: number, top: number, w: number, h: number): void {
  const s = Math.max(w / img.width, h / img.height)
  const dw = img.width * s
  const dh = img.height * s
  cv.clipped(x, top, w, h, () => cv.page.drawImage(img, { x: x - (dw - w) / 2, y: H - top - h - (dh - h) * (1 - FOCUS_Y), width: dw, height: dh }), PHOTO_R)
}

function itemBlock(fonts: Fonts, it: PublicQuoteItem, n: number, photo: PDFImage | undefined, thumb: number): Block {
  // Con foto, el texto empieza después de la miniatura; sin foto, después del número.
  const tx = photo ? M + 8 + thumb + 10 : M + 30
  const priceW = 112
  const textW = W - M - 12 - priceW - tx
  const descW = W - M - 12 - tx
  const descLines = it.description ? Math.min(lines(fonts.r, it.description, descW, 7.4), 3) : 0
  // Alto: nombre, fecha y personas (58) + las líneas del detalle; con foto, al menos la miniatura y su margen.
  const textH = 58 + (descLines ? descLines * 9.4 + 5 : 0)
  const h = photo ? Math.max(textH, thumb + 16) : textH
  // Si la foto es más alta que el texto, el texto (y el valor) van centrados a lo alto de la tarjeta.
  const dy = (h - textH) / 2
  return {
    h: h + GAP,
    draw: (cv, top) => {
      cv.sticker(M, top, IN, h, { fill: C.white })
      if (photo) {
        coverPhoto(cv, photo, M + 8, top + 8, thumb, thumb)
        cv.rect(M + 8, top + 8, thumb, thumb, { stroke: C.navy, sw: 0.8, r: PHOTO_R })
        // El número del producto, como ficha sobre la esquina de la foto.
        cv.circle(M + 12, top + 12, 7, { fill: C.sea, stroke: C.navy, sw: 0.9 })
        cv.text(String(n), M + 12, top + 14.8, { f: cv.fonts.k, size: 7.5, color: C.navy, align: 'center' })
      } else {
        cv.circle(M + 16, top + 18, 8, { fill: C.sea, stroke: C.navy, sw: 0.9 })
        cv.text(String(n), M + 16, top + 21, { f: cv.fonts.k, size: 8, color: C.navy, align: 'center' })
      }
      const t = top + dy
      cv.text(it.name, tx, t + 22, { f: cv.fonts.brand, size: cv.fit(it.name, cv.fonts.brand, 13, textW, 9), color: C.navy, max: textW })
      cv.text(whenLine(it), tx, t + 36, { f: cv.fonts.b, size: 7.8, color: C.ink, max: textW })
      cv.text(peopleLine(it), tx, t + 48, { size: 7.4, color: C.muted, max: textW })
      if (it.description) cv.para(it.description, tx, t + 60, descW, { size: 7.4, color: C.muted, lh: 9.4, maxLines: 3 })
      const rx = W - M - 12
      cv.text(copMoney(it.total_cop), rx, t + 23, { f: cv.fonts.brand, size: 13, color: C.navy, align: 'right' })
      cv.text(priceLine(it, copMoney), rx, t + 36, { f: cv.fonts.b, size: 7, color: C.muted, align: 'right' })
      // El descuento en una ficha verde: se nota sin competir con el precio (como en Wayuu).
      if (it.discount_cop > 0) cv.badge(`AHORRAS ${copMoney(it.discount_cop)}`, rx, t + 49, { fg: C.white, bg: C.good }, 'right', 7)
    },
  }
}

function totalBlock(q: PublicQuote): Block {
  const plan = payPlanOf(q.pay_plan)
  const partial = q.deposit_cop < q.total_cop
  const m = moneyStatus(q)
  // «Todo en la actividad»: no paga nada hoy (ni después de confirmar su asistencia, hasta que le pague al guía).
  if (plan === 'onsite' && m.paid === 0 && q.state !== 'cancelled') return onsiteBlock(q, m.balance || q.total_cop)
  // Ya pagó algo (vendida o pagada en línea): se muestra lo abonado y el saldo, no lo que «paga para confirmar».
  if (m.settled) return settledBlock(q, m.paid, m.balance)
  const h = partial ? 92 : 64
  return {
    h: h + GAP,
    draw: (c, top) => {
      c.sticker(M, top, IN, h, { fill: C.navy, shadow: C.coral })
      c.text('TOTAL', M + 14, top + 22, { f: c.fonts.k, size: 7, color: C.navyText, track: 0.8 })
      c.text(copMoney(q.total_cop), M + 14, top + 48, { f: c.fonts.brand, size: 24, color: C.white })
      const rx = W - M - 14
      if (partial) {
        c.text('PARA RESERVAR', rx, top + 22, { f: c.fonts.k, size: 6.5, color: C.navyText, align: 'right', track: 0.6 })
        c.text(copMoney(q.deposit_cop), rx, top + 42, { f: c.fonts.brand, size: 17, color: C.sun, align: 'right' })
        c.text(`Resto ${copMoney(q.total_cop - q.deposit_cop)} al guía`, rx, top + 56, { f: c.fonts.b, size: 7, color: C.navyText, align: 'right' })
        c.line(M + 14, top + 66, W - M - 14, top + 66, C.navy2, 0.8)
        c.text(`${plan === 'commission' ? 'Pagas solo la reserva' : 'Pagas el abono'} para separar tus cupos. ${balanceSentence(plan, q.total_cop - q.deposit_cop) ?? ''}`, M + 14, top + 81, { f: c.fonts.b, size: 7, color: C.navyText, max: IN - 28 })
      } else {
        c.text('Pagas el total para confirmar', rx, top + 30, { f: c.fonts.b, size: 7.5, color: C.navyText, align: 'right' })
        c.text('Precios en pesos colombianos (COP)', rx, top + 44, { f: c.fonts.b, size: 7, color: C.navyText, align: 'right' })
      }
    },
  }
}

/** «Todo en la actividad»: hoy $0, todo al guía. Abierta: confirma tu asistencia en el enlace. Vendida: tus cupos están separados. */
function onsiteBlock(q: PublicQuote, due: number): Block {
  const h = 92
  return {
    h: h + GAP,
    draw: (c, top) => {
      c.sticker(M, top, IN, h, { fill: C.navy, shadow: C.coral })
      c.text('TOTAL', M + 14, top + 22, { f: c.fonts.k, size: 7, color: C.navyText, track: 0.8 })
      c.text(copMoney(q.total_cop), M + 14, top + 48, { f: c.fonts.brand, size: 24, color: C.white })
      const rx = W - M - 14
      c.text('HOY PAGAS', rx, top + 22, { f: c.fonts.k, size: 6.5, color: C.navyText, align: 'right', track: 0.6 })
      c.text(copMoney(0), rx, top + 42, { f: c.fonts.brand, size: 17, color: C.sun, align: 'right' })
      c.text(`${copMoney(due)} al guía el día de la actividad`, rx, top + 56, { f: c.fonts.b, size: 7, color: C.navyText, align: 'right' })
      c.line(M + 14, top + 66, W - M - 14, top + 66, C.navy2, 0.8)
      const note = q.state === 'sold'
        ? 'Tus cupos están separados. Si no puedes ir, avísanos por WhatsApp para liberarlos.'
        : 'Para separar tus cupos, confirma tu asistencia en el enlace de tu cotización.'
      c.text(note, M + 14, top + 81, { f: c.fonts.b, size: 7, color: C.navyText, max: IN - 28 })
    },
  }
}

/** Total, ABONADO y SALDO de una cotización que ya tiene pago. */
function settledBlock(q: PublicQuote, paid: number, balance: number): Block {
  const h = 92
  const done = balance === 0
  return {
    h: h + GAP,
    draw: (c, top) => {
      c.sticker(M, top, IN, h, { fill: C.navy, shadow: C.palm })
      c.text(done ? 'TOTAL PAGADO' : 'TOTAL', M + 14, top + 22, { f: c.fonts.k, size: 7, color: C.navyText, track: 0.8 })
      c.text(copMoney(q.total_cop), M + 14, top + 48, { f: c.fonts.brand, size: 24, color: C.white })
      const rx = W - M - 14
      if (done) {
        // Pagada al 100 %: una ficha verde «PAGADO 100 %» en vez de ABONADO y saldo.
        const t = 'PAGADO 100 %'
        const pw = c.width(t, c.fonts.k, 9, 0.8) + 24
        c.rect(rx - pw, top + 20, pw, 24, { fill: C.palm, stroke: C.navy2, sw: 0.8, r: 12 })
        c.text(t, rx - pw / 2, top + 35.5, { f: c.fonts.k, size: 9, color: C.navy, align: 'center', track: 0.8 })
        c.text('Sin saldo pendiente', rx, top + 56, { f: c.fonts.xb, size: 7.5, color: C.palm, align: 'right' })
      } else {
        c.text('ABONADO', rx, top + 22, { f: c.fonts.k, size: 6.5, color: C.navyText, align: 'right', track: 0.6 })
        c.text(copMoney(paid), rx, top + 42, { f: c.fonts.brand, size: 17, color: C.palm, align: 'right' })
        c.text(`Saldo pendiente ${copMoney(balance)}`, rx, top + 56, { f: c.fonts.xb, size: 7.5, color: C.sun, align: 'right' })
      }
      c.line(M + 14, top + 66, W - M - 14, top + 66, C.navy2, 0.8)
      const note = q.state === 'sold'
        ? done ? 'Tu reserva está confirmada y pagada. ¡Nos vemos en Cartagena!' : `Tu reserva está confirmada. ${balanceSentence(payPlanOf(q.pay_plan), balance) ?? ''}`
        : 'Recibimos tu pago: tu asesor confirma tus cupos y te escribe por WhatsApp.'
      c.text(note, M + 14, top + 81, { f: c.fonts.b, size: 7, color: C.navyText, max: IN - 28 })
    },
  }
}

function messageBlock(fonts: Fonts, msg: string): Block {
  const n = Math.min(lines(fonts.b, msg, IN - 28, 7.8), 12)
  const h = 30 + n * 10.2
  return {
    h: h + GAP,
    draw: (cv, top) => {
      cv.sticker(M, top, IN, h, { fill: C.cream })
      cv.ribbon('NOTA DE TU ASESOR', M + 12, top + 17, { fill: C.sea, size: 6 })
      cv.para(msg, M + 14, top + 32, IN - 28, { f: cv.fonts.b, size: 7.8, color: C.ink, lh: 10.2, maxLines: 12 })
    },
  }
}

/** Deja un rectángulo de la hoja como enlace (se toca y abre `url`). */
function linkArea(c: Canvas, url: string, x: number, top: number, w: number, h: number): void {
  const link = c.page.doc.context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [x, H - top - h, x + w, H - top], Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
  })
  const annots = c.page.node.Annots()
  if (annots) annots.push(c.page.doc.context.register(link))
  else c.page.node.set(PDFName.of('Annots'), c.page.doc.context.obj([c.page.doc.context.register(link)]))
}

/** Lo que incluye el plan (izquierda) y el punto de salida con su mapa (derecha). Va debajo de los productos, antes del total. */
function planBlock(): Block {
  const p = PARASAIL_PLAN
  const h = 98
  return {
    h: h + GAP,
    draw: (c, top) => {
      c.sticker(M, top, IN, h, { fill: C.white })
      const x = M + 12
      c.ribbon('QUÉ INCLUYE', x, top + 17, { fill: C.goodBg, size: 6 })
      const mid = M + IN * 0.53
      p.includes.forEach((t, i) => {
        const y = top + 36 + i * 13
        c.path(`M${x + 1} ${y - 2.6}L${x + 3.4} ${y - 0.2}L${x + 7.6} ${y - 5}`, { stroke: C.good, sw: 1.5, cap: LineCapStyle.Round })
        c.text(t, x + 13, y, { f: c.fonts.b, size: 7.6, color: C.ink, max: mid - x - 20 })
      })
      c.text(p.notIncluded, x, top + 89, { size: 6.6, color: C.muted, max: mid - x - 8 })
      c.line(mid, top + 14, mid, top + h - 14, C.line, 0.8)
      const rx = mid + 14
      const rw = W - M - 12 - rx
      c.ribbon('PUNTO DE SALIDA', rx, top + 17, { fill: C.sun, size: 6 })
      c.text(p.meetingPoint, rx, top + 41, { f: c.fonts.brand, size: c.fit(p.meetingPoint, c.fonts.brand, 12, rw, 8), color: C.navy, max: rw })
      c.text(p.flightArea, rx, top + 54, { size: 7, color: C.muted, max: rw })
      const label = 'Ver en el mapa  >'
      const bw = c.width(label, c.fonts.k, 7) + 22
      c.rect(rx, top + 66, bw, 18, { fill: C.light, r: 9 })
      c.text(label, rx + bw / 2, top + 77.6, { f: c.fonts.k, size: 7, color: C.navy, align: 'center' })
      linkArea(c, p.mapsUrl, rx, top + 66, bw, 18)
    },
  }
}

/** Lo mismo en pocas líneas: para una cotización larga que con la tarjeta completa pasaría a otra hoja. */
function planBlockCompact(fonts: Fonts): Block {
  const p = PARASAIL_PLAN
  const text = `Incluye: ${p.includes.join(' · ')}. ${p.notIncluded}.`
  const n = lines(fonts.r, text, IN, 6.8)
  const start = `Punto de salida: ${p.meetingPoint} (ver en el mapa)`
  return {
    h: 14 + n * 8.6 + 4,
    draw: (c, top) => {
      c.text(start, M, top + 7, { f: c.fonts.xb, size: 7.6, color: C.navy })
      linkArea(c, p.mapsUrl, M, top - 1, c.width(start, c.fonts.xb, 7.6), 11)
      c.para(text, M, top + 18, IN, { size: 6.8, color: C.muted, lh: 8.6, maxLines: n })
    },
  }
}

function linkBlock(url: string, state: PublicQuote['state']): Block {
  const label = state === 'open' ? 'Ver y pagar en línea  >' : state === 'sold' ? 'Ver mi reserva en línea  >' : 'Ver la cotización en línea  >'
  // Para pagar, la confianza va pegada al botón: candado y los medios de pago (los de Bold y Wompi, sin nombrar la pasarela).
  const secure = state === 'open'
  return {
    h: secure ? 52 : 40,
    draw: (c, top) => {
      if (secure) {
        const t = 'Pago 100 % seguro en línea: tarjeta, PSE o Nequi'
        const tw = c.width(t, c.fonts.b, 7)
        const x = (W - tw - 11) / 2
        // Candado: el arco y el cuerpo.
        c.path(`M${x + 1.6} ${top + 37.5}V${top + 35.6}a2.4 2.4 0 0 1 4.8 0V${top + 37.5}`, { stroke: C.good, sw: 1.1 })
        c.rect(x, top + 37.3, 8, 5.6, { fill: C.good, r: 1.2 })
        c.text(t, x + 11, top + 42.6, { f: c.fonts.b, size: 7, color: C.good })
      }
      const bw = 220
      const bx = (W - bw) / 2
      c.rect(bx, top + 2, bw, 26, { fill: C.sticker, r: 13 })
      c.rect(bx, top, bw, 26, { fill: C.sun, r: 13 })
      c.text(label, W / 2, top + 16.8, { f: c.fonts.k, size: 8.5, color: C.navy, align: 'center' })
      linkArea(c, url, bx, top, bw, 26)
    },
  }
}

function termsBlock(sold: boolean): Block {
  const text = sold
    ? 'Tu reserva queda sujeta a los términos y la política de cancelación publicados en parasailcartagena.com.'
    : 'Los cupos se separan al recibir el pago. Precios sujetos a disponibilidad hasta la fecha de vigencia. Consulta términos y política de cancelación en parasailcartagena.com.'
  return {
    h: 34,
    draw: (c, top) => {
      c.para(text, M, top + 8, IN, { size: 6.6, color: C.muted, lh: 8.4, maxLines: 3 })
    },
  }
}

/** «Así confirmas tu reserva»: los tres pasos (solo mientras la cotización está abierta y tiene el botón para pagar). */
function stepsBlock(q: PublicQuote): Block {
  const plan = payPlanOf(q.pay_plan)
  const first: [string, string] = plan === 'onsite'
    ? ['Confirma tu asistencia', 'En el botón de esta cotización. Hoy no pagas nada.']
    : [plan === 'commission' ? 'Paga la reserva' : q.deposit_cop < q.total_cop ? 'Paga el abono' : 'Paga el total', 'En el botón de esta cotización: pago seguro en línea.']
  const steps: [string, string][] = [
    first,
    ['Recibe tu confirmación', 'Te llega por WhatsApp con los datos de tu reserva.'],
    ['Vive Cartagena', 'Tu asesor te acompaña hasta el día de la actividad.'],
  ]
  return threeSteps('ASÍ CONFIRMAS TU RESERVA', steps, { ribbon: C.light, dot: C.sea })
}

/** Reserva (vendida): lo que sigue después de pagar. El saldo sale de lo abonado en vivo (como el bloque del total). */
function nextStepsBlock(q: PublicQuote): Block {
  const m = moneyStatus(q)
  const onsite = payPlanOf(q.pay_plan) === 'onsite' && m.paid === 0
  const steps: [string, string][] = [
    m.balance > 0
      ? [onsite ? 'Paga en la actividad' : 'Paga el saldo', `${copMoney(m.balance)} al guía el día de la actividad.`]
      : ['Todo pagado', 'No tienes saldo pendiente: solo disfruta.'],
    ['Guarda este comprobante', 'Es el soporte de tu reserva.'],
    ['¿Cambios o dudas?', 'Escríbenos por WhatsApp: tu asesor te acompaña.'],
  ]
  return threeSteps('LO QUE SIGUE', steps, { ribbon: C.goodBg, dot: C.palm })
}

/** Tarjeta con una cinta y tres pasos numerados en columnas (título y una o dos líneas de detalle). */
function threeSteps(title: string, steps: [string, string][], o: { ribbon: RGB; dot: RGB }): Block {
  const h = 74
  return {
    h: h + GAP,
    draw: (c, top) => {
      c.sticker(M, top, IN, h, { fill: C.white })
      c.ribbon(title, M + 12, top + 17, { fill: o.ribbon, size: 6 })
      const colW = (IN - 24) / 3
      steps.forEach(([t, d], i) => {
        const x = M + 12 + i * colW
        c.circle(x + 8, top + 37, 7.5, { fill: o.dot, stroke: C.navy, sw: 0.9 })
        c.text(String(i + 1), x + 8, top + 39.8, { f: c.fonts.k, size: 7.5, color: C.navy, align: 'center' })
        c.text(t, x + 20, top + 40, { f: c.fonts.xb, size: 7.8, color: C.navy, max: colW - 24 })
        c.para(d, x + 20, top + 52, colW - 26, { size: 6.6, color: C.muted, lh: 8.2, maxLines: 2 })
      })
    },
  }
}

/** Quién emite la cotización y cómo contactarnos (credibilidad: razón social, NIT y contacto reales). */
function companyBlock(): Block {
  // Siempre es el último de la hoja: sin el espacio de abajo que llevan los demás.
  return {
    h: 50,
    draw: (c, top) => {
      c.line(M, top + 4, W - M, top + 4, C.line, 0.8)
      const co = company()
      c.text(co.brand, M, top + 20, { f: c.fonts.k, size: 7.5, color: C.navy, track: 0.8 })
      c.text(co.tagline, M, top + 32, { f: c.fonts.b, size: 7, color: C.muted, max: IN / 2 + 20 })
      if (co.legal) c.text(co.legal, M, top + 44, { f: c.fonts.b, size: 7, color: C.muted, max: IN / 2 + 20 })
      const rx = W - M
      c.text(`WhatsApp ${co.phone}`, rx, top + 20, { f: c.fonts.xb, size: 7.5, color: C.ink, align: 'right' })
      c.text(co.web, rx, top + 32, { f: c.fonts.b, size: 7, color: C.muted, align: 'right' })
      if (co.instagram) c.text(co.instagram, rx, top + 44, { f: c.fonts.b, size: 7, color: C.muted, align: 'right' })
    },
  }
}

/**
 * Quién emite la cotización. La razón social, el NIT y el Instagram aún no están confirmados: salen solo si se configuran
 * (LEGAL_NAME + LEGAL_NIT, INSTAGRAM_HANDLE). Nada se inventa. WhatsApp y web: los mismos de la web (src/config/site.ts del sitio).
 */
const company = (): { brand: string; tagline: string; phone: string; web: string; instagram: string | null; legal: string | null } => {
  const legalName = env.legalName()
  const nit = env.legalNit()
  const ig = env.instagramHandle()?.replace(/^@/, '')
  return {
    brand: 'PARASAIL CARTAGENA',
    tagline: 'Cartagena se vive desde el cielo.',
    phone: env.contactPhoneDisplay() ?? '+57 300 132 5957',
    web: 'parasailcartagena.com',
    instagram: ig ? `Instagram @${ig}` : null,
    legal: legalName && nit ? `${legalName} · NIT ${nit}` : legalName ?? null,
  }
}

/**
 * Cómo se nombra el documento. Vendida, ya es la RESERVA del cliente: «Reserva N.º 0013», nunca «Cotización» ni «COT-».
 * Si no, la cotización con su código: «Cotización COT-0013».
 */
const docName = (q: PublicQuote): { title: string; code: string } => ({ title: q.state === 'sold' ? 'Reserva' : 'Cotización', code: quoteRef(q.code, q.state) })

/**
 * PDF de la cotización (o de la reserva, cuando ya es venta). `url`: el enlace del cliente (botón para verla y pagarla en línea).
 * `photos`: los JPG de los productos por su ruta (`item.photo`); un producto cuya foto no llegó sale sin foto.
 */
export function renderQuotePdf(q: PublicQuote, url: string | null, photos: Record<string, Uint8Array> = {}): Promise<Uint8Array> {
  const doc = docName(q)
  return buildPdf({
    title: `${doc.title} ${doc.code} · Parasail Cartagena`,
    footer: `${doc.title} ${doc.code} · ${shortDate(q.created_at)} · Parasail Cartagena`,
    images: photos,
    pages: (fonts, images) => paginate(fonts, q, url, images),
    // El logo va grande en el encabezado: el pie queda solo con el código y la fecha.
    footerLogo: false,
  })
}

/** Reparte los bloques en páginas: el que no cabe pasa entero a la siguiente. */
function paginate(fonts: Fonts, q: PublicQuote, url: string | null, images: Record<string, PDFImage>): ((c: Canvas, logo: Logo) => void)[] {
  const first = BRAND_HEADER + 18
  const company = companyBlock()
  // Abierta: cómo confirmar. Vendida: lo que sigue. Las demás (pagada sin convertir, vencida, anulada): ninguno.
  const steps = q.state === 'open' && url ? stepsBlock(q) : q.state === 'sold' ? nextStepsBlock(q) : null
  const small = THUMBS[THUMBS.length - 1]!
  const oneSheet = (list: Block[]): boolean => list.reduce((y, b) => y + b.h, first) <= BOTTOM
  let planCard: Block | null = hasParasail(q.items) ? planBlock() : null
  const build = (thumb: number, plan = planCard): Block[] => {
    const blocks: Block[] = [q.state === 'sold' ? reservationBlock(q) : clientBlock(q), ...q.items.map((it, i) => itemBlock(fonts, it, i + 1, it.photo ? images[it.photo] : undefined, thumb)), ...(plan ? [plan] : []), totalBlock(q)]
    if (q.message) blocks.push(messageBlock(fonts, q.message))
    if (url) blocks.push(linkBlock(url, q.state))
    blocks.push(termsBlock(q.state === 'sold'))
    return blocks
  }
  // Si la tarjeta de «Qué incluye» manda la cotización a otra hoja, va la versión corta (cuando con ella sí cabe en una).
  const compact = planCard ? planBlockCompact(fonts) : null
  const tight = compact && !oneSheet(build(small)) ? [small, ...THUMBS_TIGHT].find((t) => oneSheet(build(t, compact))) : undefined
  if (tight) planCard = compact
  // La foto más grande con la que todo (pasos y contacto incluidos) cabe en una hoja; si ni con la de siempre cabe, la de siempre.
  const extras = company.h + (steps?.h ?? 0)
  const fits = (t: number) => build(t).reduce((y, b) => y + b.h, first) + extras <= BOTTOM
  const blocks = build(THUMBS.find(fits) ?? tight ?? small)
  const pages: Block[][] = [[]]
  let y = first
  for (const b of blocks) {
    if (y + b.h > BOTTOM && pages[pages.length - 1]!.length) {
      pages.push([])
      y = first
    }
    pages[pages.length - 1]!.push(b)
    y += b.h
  }
  // Contacto y los pasos («Así confirmas tu reserva» o «Lo que sigue»): van si caben en la última hoja (nunca agregan una hoja solo para ellos). Primero el contacto.
  // Orden en la hoja: …botón, pasos, términos, contacto.
  const last = pages[pages.length - 1]!
  const terms = last.pop()!
  let room = BOTTOM - y
  const withCompany = room >= company.h
  if (withCompany) room -= company.h
  if (steps && room >= steps.h) last.push(steps)
  last.push(terms)
  if (withCompany) last.push(company)
  const tag = STATE_TAG[q.state]
  return pages.map((list, p) => (c: Canvas, logo: Logo) => {
    // Ya vendida, el documento es la reserva del cliente, no una propuesta.
    const title = q.state === 'sold' ? 'Tu reserva' : 'Tu cotización'
    const end = brandHeader(c, logo, { code: docName(q).code, title: p === 0 ? title : `${title} (sigue)`, sub: `Parasail Cartagena · ${shortDate(q.created_at)}`, mascot: MASCOTS.sol, mw: 64 })
    if (tag && p === 0) c.ribbon(tag.t, end + 6, 32, { fill: tag.fill, color: tag.color, size: 6.5 })
    // Hoja con espacio de sobra: los bloques se separan un poco más (hasta 16 pt) y el contacto va abajo, al pie de la hoja, como un
    // membrete. Así la hoja se ve llena y ordenada, sin un bloque en blanco al final.
    const pinned = p === pages.length - 1 && withCompany ? list[list.length - 1]! : null
    const flow = pinned ? list.slice(0, -1) : list
    const slack = Math.max(BOTTOM - first - flow.reduce((y, b) => y + b.h, 0) - (pinned?.h ?? 0), 0)
    const extra = Math.min(slack / (flow.length + 1), 16)
    let top = first
    for (const b of flow) {
      b.draw(c, top)
      top += b.h + extra
    }
    pinned?.draw(c, BOTTOM - pinned.h)
  })
}
