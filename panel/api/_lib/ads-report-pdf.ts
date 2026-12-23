import { LineCapStyle, type RGB } from 'pdf-lib'
import { DECISION_LABEL, type Decision } from '../../src/lib/adDecision.js'
import { reportStory, type Mood, type Play, type Report } from './ads-report.js'
import { MASCOTS } from './report-art.js'
import { axisMoney, bars, buildPdf, C, cap, clamp, fmt, H, header, IN, int, M, money, monthName, niceSteps, pct, rowKV, sectionTitle, SERIES, W, xr, xRule, type Canvas, type Logo, type Tone } from './report-canvas.js'

/**
 * El PDF del reporte diario de Anuncios: 3 páginas. En la portada, el paracaídas vuela por la pista hacia la meta y dice el titular del
 * día. El lienzo y las piezas de marca (ondas, stickers, cintas, mascotas) están en `report-canvas.ts`.
 */

const DECISION_TONE: Record<Decision, Tone> = {
  escalar: { fg: C.good, bg: C.goodBg },
  optimizar: { fg: C.warn, bg: C.warnBg },
  pausar: { fg: C.bad, bg: C.badBg },
  esperar: { fg: C.muted, bg: C.neutralBg },
  trafico: { fg: C.deep, bg: C.neutralBg },
}
/** El color del titular y de la pista según cómo va el mes frente al ritmo de la meta. */
const MOOD: Record<Mood, { fill: RGB; ribbon: RGB; ink: RGB }> = {
  fiesta: { fill: C.palm, ribbon: C.palm, ink: C.navy },
  bien: { fill: C.palm, ribbon: C.palm, ink: C.navy },
  cerca: { fill: C.sun, ribbon: C.sun, ink: C.navy },
  remar: { fill: C.coralStrong, ribbon: C.coralStrong, ink: C.white },
  calma: { fill: C.sea, ribbon: C.sea, ink: C.navy },
}
const plural = (n: number, one: string, many: string): string => `${int(n)} ${n === 1 ? one : many}`

/** La frase con la que cierra el informe: una distinta cada día del mes. */
const PHRASES = [
  'La marea sube para el que rema.',
  'Lead que se contesta rápido, venta que no se escapa.',
  'Hoy también hay playa: ¡a vender se dijo!',
  'El que le sigue al lead se lleva la venta.',
  'Cada chat es una reserva esperando respuesta.',
  'Buen viento y buena caja.',
  'Sin seguimiento no hay vuelo.',
]

/* ------------------------------------------------------------------ Página 1 ------------------------------------------------------------------ */

/** Alto de la banda de arriba. Sin meta no hay pista: la banda se encoge y ese espacio pasa a la gráfica. */
const HERO = 336
const TRACK = 74

function page1(c: Canvas, r: Report, logo: Logo): void {
  const m = r.month
  const story = reportStory(r)
  const mood = MOOD[story.mood]
  const goal = m.goal
  const hero = goal ? HERO : HERO - TRACK
  c.band(hero, { shift: 140 })

  // Marca y fecha.
  const lh = 54
  const lw = (logo.width / logo.height) * lh
  c.page.drawImage(logo, { x: M, y: H - 12 - lh, width: lw, height: lh })
  const tx = M + lw + 12
  c.ribbon('INFORME DIARIO', tx, 28, { fill: C.sun })
  const date = `${cap(fmt(r.day, { weekday: 'long' }))} ${fmt(r.day, { day: 'numeric', month: 'long' })}`
  c.text(date, tx, 50, { f: c.fonts.brand, size: c.fit(date, c.fonts.brand, 18, W - M - tx), color: C.white })
  c.text(`Día ${r.dayN} de ${r.daysInMonth} del mes · ${fmt(r.day, { year: 'numeric' })}`, tx, 63, { size: 8.3, color: C.navyText })

  // El globo: «Parasail Cartagena dice». Tan alto como su texto.
  const by = 78
  const says = story.lines.join(' ')
  const bh = 46 + (Math.min(c.lines(says, c.fonts.b, 7.8, IN - 24).length, 2) - 1) * 10
  const tx0 = M + 4
  const tw = IN - 26
  const ty = 184
  const at = (f: number) => tx0 + clamp(f, 0, 1) * tw
  const markW = 42
  const markH = c.artHeight(MASCOTS.simbolo, markW)
  const markX = clamp(at(m.pct ?? 0) - markW / 2, M, W - M - markW - 24)
  if (goal) {
    const tail = clamp(markX + markW / 2, M + 26, W - M - 26)
    c.path(`M${tail - 8} ${by + bh - 1}L${tail} ${by + bh + 7}L${tail + 8} ${by + bh - 1}Z`, { fill: C.cream })
  }
  c.rect(M, by, IN, bh, { fill: C.cream, r: 12 })
  const rw = c.ribbon('PARASAIL CARTAGENA DICE', M + 12, by + 19, { fill: mood.ribbon, color: mood.ink, size: 6 })
  c.text(story.title, M + 12 + rw + 9, by + 21, { f: c.fonts.brand, size: c.fit(story.title, c.fonts.brand, 13.5, IN - rw - 34), color: C.navy })
  c.para(says, M + 12, by + 36, IN - 24, { f: c.fonts.b, size: 7.8, color: C.ink, lh: 10, maxLines: 2 })

  // La pista hacia la meta: el paracaídas va donde va la caja; la raya blanca, donde iríamos vendiendo parejo.
  if (goal) {
    c.rect(tx0, ty, tw, 10, { fill: C.navy2, r: 5 })
    if (m.pct !== null && m.pct > 0) c.rect(tx0, ty, Math.max(clamp(m.pct, 0, 1) * tw, 10), 10, { fill: mood.fill, r: 5 })
    // Banderín de la meta.
    const fx = tx0 + tw + 8
    c.line(fx, ty - 22, fx, ty + 12, C.white, 1.4)
    c.path(`M${fx} ${ty - 22}L${fx + 14} ${ty - 16.5}L${fx} ${ty - 11}Z`, { fill: C.sun })
    // Ritmo parejo.
    const px = at(m.pace)
    c.line(px, ty - 4, px, ty + 14, C.white, 1.5)
    c.text(`Ritmo parejo ${pct(m.pace * 100)}`, clamp(px, tx0 + 34, tx0 + tw - 34), ty + 23, { f: c.fonts.b, size: 6.8, color: C.navyText, align: 'center' })
    c.art(MASCOTS.simbolo, markX, ty - 5 - markH, markW)
  }

  // Caja del mes (`d` = lo que sube todo cuando no hay pista).
  const d = hero - HERO
  c.text(`CAJA DE ${monthName(r.day).toUpperCase()}`, M, 226 + d, { f: c.fonts.k, size: 6.8, color: C.navyText, track: 1.2 })
  c.text(money(m.revenue), M, 256 + d, { f: c.fonts.brand, size: 30, color: C.white })
  c.text(goal ? `de ${money(goal)} de meta` : 'vendidos en el mes', M, 270 + d, { f: c.fonts.b, size: 9, color: C.navyText })
  if (m.pct !== null) {
    c.text(pct(m.pct * 100), W - M, 256 + d, { f: c.fonts.brand, size: 30, color: story.mood === 'remar' ? C.sun : mood.fill, align: 'right' })
    c.text('de la meta', W - M, 270 + d, { f: c.fonts.b, size: 9, color: C.navyText, align: 'right' })
  }

  c.line(M, 281 + d, W - M, 281 + d, C.navy2, 0.8)
  const prevName = monthName(r.prevMonthFrom)
  const cols: [string, string, string | null][] = [
    m.missing === null
      ? ['META DEL MES', 'Sin definir', 'se fija en Anuncios']
      : ['FALTAN', m.missing === 0 ? '¡Cumplida!' : money(m.missing), m.missing === 0 ? `${money(m.revenue - (goal ?? 0))} por encima` : m.neededPerDay === null ? null : `${money(m.neededPerDay)} al día`],
    ['A ESTE RITMO CIERRA EN', m.projection === null ? '—' : money(m.projection), goal && m.projection !== null ? `${pct((m.projection / goal) * 100)} de la meta` : null],
    [`FRENTE A ${prevName.toUpperCase()}`, m.vsPrev === null ? 'Sin ventas' : `${m.vsPrev >= 0 ? '+' : ''}${pct(m.vsPrev * 100)}`, m.vsPrev === null ? `en ${prevName} a esta fecha` : 'al mismo día del mes'],
  ]
  cols.forEach(([k, v, s], i) => {
    const x = M + i * (IN / 3)
    c.text(k, x, 295 + d, { f: c.fonts.k, size: 6.3, color: C.navyText, track: 0.7 })
    c.text(v, x, 310 + d, { f: c.fonts.brand, size: c.fit(v, c.fonts.brand, 12.5, IN / 3 - 10), color: C.white })
    if (s) c.text(s, x, 320.5 + d, { size: 6.8, color: C.navyText, max: IN / 3 - 6 })
  })

  // Ayer.
  const y0 = hero + 10
  c.sticker(M, y0, IN, 90, { fill: C.sun })
  c.text(`Ayer, ${fmt(r.day, { day: 'numeric', month: 'long' })}`, M + 12, y0 + 19, { f: c.fonts.brand, size: 12.5, color: C.navy })
  c.ribbon('RESULTADO DEL DÍA', W - M - 10, y0 + 17.5, { fill: C.navy, color: C.cream, size: 6, align: 'right' })
  const y = r.yesterday
  const below = y.roas !== null && y.roas < r.rules.optimize
  const above = y.roas !== null && y.roas >= r.rules.scale
  const tiles: { k: string; v: string; s: string; badge?: { t: string; tone: Tone } }[] = [
    { k: 'CAJA', v: money(y.revenue), s: y.ticket === null ? 'sin ventas' : `ticket ${money(y.ticket)}` },
    { k: 'VENTAS', v: int(y.sales), s: y.convPct === null ? '—' : `${pct(y.convPct, 1)} de los leads` },
    { k: 'LEADS', v: int(y.leads), s: y.qualPct === null ? '—' : `${pct(y.qualPct)} cualificados` },
    { k: 'INVERSIÓN', v: y.spend === null ? '—' : money(y.spend), s: y.budgetPct === null ? (y.spend === null ? 'Meta sin datos' : '') : `${pct(y.budgetPct)} del presupuesto` },
    { k: 'ROAS', v: xr(y.roas), s: '', badge: y.roas === null ? undefined : below ? { t: `BAJO ${xRule(r.rules.optimize)}`, tone: DECISION_TONE.pausar } : above ? { t: `SOBRE ${xRule(r.rules.scale)}`, tone: DECISION_TONE.escalar } : { t: 'EN RANGO', tone: DECISION_TONE.optimizar } },
  ]
  const gap = 5
  const tw5 = (IN - 20 - gap * 4) / 5
  tiles.forEach((t, i) => {
    const x = M + 10 + i * (tw5 + gap)
    c.rect(x, y0 + 28, tw5, 52, { fill: C.white, stroke: C.navy, sw: 0.8, r: 7 })
    c.text(t.k, x + 7, y0 + 41, { f: c.fonts.k, size: 6, color: C.muted, track: 0.6 })
    c.text(t.v, x + 7, y0 + 57, { f: c.fonts.brand, size: c.fit(t.v, c.fonts.brand, 12, tw5 - 15, 8), color: C.navy })
    if (t.badge) c.badge(t.badge.t, x + 7, y0 + 73, t.badge.tone, 'left', 5.6)
    else if (t.s) c.para(t.s, x + 7, y0 + 68, tw5 - 12, { size: 6.4, color: C.muted, lh: 7.6, maxLines: 2 })
  })

  // Jugadas de hoy: qué escalar, qué optimizar y qué pausar.
  const p0 = y0 + 90 + 12
  const ph = 42
  c.sticker(M, p0, IN, ph, { fill: C.white })
  c.text('Jugadas', M + 11, p0 + 18, { f: c.fonts.brand, size: c.fit('Jugadas', c.fonts.brand, 11, 56), color: C.navy })
  c.text('de hoy', M + 11, p0 + 31, { f: c.fonts.brand, size: c.fit('Jugadas', c.fonts.brand, 11, 56), color: C.deep })
  const plays: [string, Tone, Play[]][] = [['ESCALAR', DECISION_TONE.escalar, r.plays.scale], ['OPTIMIZAR', DECISION_TONE.optimizar, r.plays.optimize], ['PAUSAR', DECISION_TONE.pausar, r.plays.pause]]
  const px0 = M + 82
  const pw = (IN - 82 - 8) / 3
  if (r.metaError) {
    c.para('Hoy no hay datos de Meta: sin el gasto no hay con qué decidir qué escalar o pausar.', px0, p0 + 19, IN - 94, { f: c.fonts.b, size: 7.5, color: C.muted, lh: 10 })
  } else {
    plays.forEach(([label, tone, list], i) => {
      const x = px0 + i * pw
      if (i > 0) c.line(x - 5, p0 + 9, x - 5, p0 + ph - 9, C.line, 0.8)
      c.badge(label, x, p0 + 16, tone, 'left', 5.8)
      const shown = list.slice(0, 3).map((a) => a.label).join(' · ')
      const more = list.length > 3 ? ` +${list.length - 3}` : ''
      c.text(list.length ? `${shown}${more}` : 'Ninguno hoy', x, p0 + 31, { f: list.length ? c.fonts.xb : c.fonts.r, size: 8, color: list.length ? C.ink : C.muted, max: pw - 10 })
    })
  }

  // ROAS del mes · presupuesto en Meta.
  const y1 = p0 + ph + 12
  const cw = (IN - 12) / 2
  const ch = 145
  c.sticker(M, y1, cw, ch)
  c.sticker(M + cw + 12, y1, cw, ch)
  let x = M + 12
  const iw = cw - 24
  c.text('ROAS DEL MES', x, y1 + 17, { f: c.fonts.k, size: 6.5, color: C.muted, track: 0.8 })
  const rw2 = c.text(xr(m.roas), x, y1 + 42, { f: c.fonts.brand, size: 22, color: C.navy })
  if (m.decision) c.badge(DECISION_LABEL[m.decision].toUpperCase(), x + rw2 + 8, y1 + 33, DECISION_TONE[m.decision])
  c.para(r.metaError ? 'Meta no respondió hoy: el ROAS sale sin datos.' : m.roas === null ? 'Sin gasto de Meta para comparar este mes.' : `Cada $1 en Meta trajo $${xr(m.roas).replace('x', '')} en ventas.`, x, y1 + 55, iw, { size: 7.2, color: C.muted, lh: 9, maxLines: 2 })
  // Termómetro: pausar · optimizar · escalar. Escala fija (hasta 1,5 veces «escalar»): un ROAS mayor se queda en el extremo derecho.
  const max = r.rules.scale * 1.5
  const bx = (v: number) => x + Math.min(v / max, 1) * iw
  const tby = y1 + 78
  c.rect(x, tby, bx(r.rules.optimize) - x - 1, 6, { fill: C.coralStrong, r: 3 })
  c.rect(bx(r.rules.optimize) + 1, tby, bx(r.rules.scale) - bx(r.rules.optimize) - 2, 6, { fill: C.sun, r: 3 })
  c.rect(bx(r.rules.scale) + 1, tby, x + iw - bx(r.rules.scale) - 1, 6, { fill: C.palm, r: 3 })
  if (m.roas !== null) c.circle(bx(m.roas), tby + 3, 4.6, { fill: C.navy, stroke: C.white, sw: 1.6 })
  c.text(`Optimizar ${xRule(r.rules.optimize)}`, bx(r.rules.optimize), tby + 16, { f: c.fonts.b, size: 6.3, align: 'center' })
  c.text(`Escalar ${xRule(r.rules.scale)}`, bx(r.rules.scale), tby + 16, { f: c.fonts.b, size: 6.3, align: 'center' })
  rowKV(c, x, y1 + 107, iw, 'Ventas', int(m.sales), { line: true })
  rowKV(c, x, y1 + 121, iw, 'Ticket promedio', m.ticket === null ? '—' : money(m.ticket), { line: true })
  rowKV(c, x, y1 + 135, iw, `${cap(prevName)} cerró en`, xr(m.prevRoas))

  x = M + cw + 24
  const b = r.budget
  c.text('PRESUPUESTO DIARIO EN META', x, y1 + 17, { f: c.fonts.k, size: 6.5, color: C.muted, track: 0.8 })
  c.text(b.daily === null ? '—' : money(b.daily), x, y1 + 42, { f: c.fonts.brand, size: 22, color: C.navy })
  c.para(r.metaError ? 'Meta no respondió hoy: sale sin datos.' : 'Lo que está activo hoy en todas las campañas.', x, y1 + 55, iw, { size: 7.2, color: C.muted, lh: 9 })
  const spent = b.spent ?? 0
  const rem = b.remaining ?? 0
  c.rect(x, tby, iw, 6, { fill: C.light, r: 3 })
  if (spent + rem > 0) c.rect(x, tby, Math.max((spent / (spent + rem)) * iw, 6), 6, { fill: C.ocean, r: 3 })
  rowKV(c, x, y1 + 107, iw, 'Gastado en el mes', b.spent === null ? '—' : money(b.spent), { square: C.ocean, line: true })
  rowKV(c, x, y1 + 121, iw, `Falta por gastar (${r.daysLeft} ${r.daysLeft === 1 ? 'día' : 'días'})`, b.remaining === null ? '—' : money(b.remaining), { square: C.light, line: true })
  rowKV(c, x, y1 + 135, iw, 'ROAS para llegar a la meta', m.missing === null ? 'Sin meta' : m.missing === 0 ? 'Cumplida' : xr(b.roasNeeded))

  // Caja de cada día.
  const t0 = y1 + ch + 24
  const t = sectionTitle(c, `Caja de cada día · ${cap(monthName(r.day))}`, `Promedio: ${money(m.avgPerDay)} al día${m.neededPerDay === null || m.missing === 0 ? '' : ` · para la meta: ${money(m.neededPerDay)} al día`}${r.dailyRevenue.some((d) => d.revenue > 0) ? ' · en amarillo, el mejor día' : ''}`, t0, C.sun)
  bars(c, M, t + 16, IN, 815 - (t + 16) - 16, r.dailyRevenue.map((d) => d.revenue), r.dailyRevenue.map((d) => String(Number(d.day.slice(8, 10)))), { color: C.ocean, value: axisMoney, axis: axisMoney, empty: 'Todavía no hay ventas este mes.' })
}

/* ------------------------------------------------------------------ Página 2 ------------------------------------------------------------------ */

function page2(c: Canvas, r: Report): void {
  const name = cap(monthName(r.day))
  const prevName = monthName(r.prevMonthFrom)
  header(c, '¿Cómo va el mes?', `${name}, del 1 al ${r.dayN} · ventas por fecha de venta`, MASCOTS.simbolo, 62)

  // Lo que sobra de la hoja (pocos orígenes o experiencias) se reparte entre la gráfica, las filas y los espacios; con todo lleno, es 0.
  const nRows = r.origins.length + (r.others ? 1 : 0) + 1
  const exps = r.experiences.slice(0, 5)
  // Con cinco experiencias y la tabla de orígenes llena, las filas van más juntas para no pisar el pie de página.
  const step = exps.length > 4 ? 26 : 29
  const free = Math.max(806 - (411 + nRows * 18 + Math.max(124, 24 + exps.length * step)), 0)
  const rowH = 18 + Math.min((free * 0.15) / nRows, 6)
  const air = Math.min(free * 0.08, 16)
  const hasPrev = (r.prevCumulative.at(-1) ?? 0) > 0

  // Línea: acumulado del mes vs mes pasado vs ritmo de la meta.
  let top = sectionTitle(c, '¿Vamos mejor que el mes pasado?', null, 112, C.sea)
  const prevSame = r.prevCumulative[Math.min(r.dayN, r.prevCumulative.length) - 1] ?? 0
  let lx = M
  const legend = (color: RGB, label: string, dashed = false) => {
    if (dashed) c.line(lx, top + 6, lx + 10, top + 6, C.navy, 1, [2, 2])
    else c.rect(lx, top + 3, 8, 6, { fill: color, r: 1.5 })
    lx += 13 + c.text(label, lx + 13, top + 9, { size: 7.3 }) + 12
  }
  legend(C.coral, `${name}: ${money(r.month.revenue)}`)
  legend(C.gray, hasPrev ? `${cap(prevName)} al mismo día: ${money(prevSame)}` : `${cap(prevName)}: sin ventas`)
  if (r.month.goal) legend(C.navy, `Ritmo de la meta (${axisMoney(r.month.goal)})`, true)
  top += 22
  const ch = 122 + Math.min(free * 0.45, 110)
  const days = Math.max(r.daysInMonth, r.prevCumulative.length)
  const steps = niceSteps(Math.max(r.month.goal ?? 0, r.prevCumulative.at(-1) ?? 0, r.cumulative.at(-1) ?? 0, 1), 3)
  const maxY = steps.at(-1)!
  const px = (d: number) => M + 26 + ((d - 1) / Math.max(days - 1, 1)) * (IN - 26)
  const py = (v: number) => top + ch - (v / maxY) * ch
  for (const v of steps) {
    c.line(M + 26, py(v), W - M, py(v), C.line, 0.5)
    c.text(axisMoney(v), M + 22, py(v) + 2.5, { size: 6.5, color: C.muted, align: 'right' })
  }
  const poly = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${px(i + 1).toFixed(1)} ${py(v).toFixed(1)}`).join('')
  if (r.month.goal) c.path(`M${px(1)} ${py(0)}L${px(r.daysInMonth)} ${py(r.month.goal)}`, { stroke: C.navy, sw: 0.9, dash: [2.5, 2.5] })
  if (hasPrev) c.path(poly(r.prevCumulative), { stroke: C.gray, sw: 1.6 })
  if (r.cumulative.length) {
    // Área suave bajo la línea del mes.
    c.path(`${poly(r.cumulative)}L${px(r.cumulative.length).toFixed(1)} ${py(0)}L${px(1)} ${py(0)}Z`, { fill: C.coral, opacity: 0.12 })
    c.path(poly(r.cumulative), { stroke: C.coral, sw: 2.6, cap: LineCapStyle.Round })
    c.circle(px(r.cumulative.length), py(r.cumulative.at(-1)!), 3.6, { fill: C.coral, stroke: C.white, sw: 1.4 })
  }
  for (const d of [1, Math.round(days / 2), days]) c.text(`Día ${d}`, px(d), top + ch + 10, { size: 6.5, color: C.muted, align: d === 1 ? 'left' : d === days ? 'right' : 'center' })

  // De dónde salen las ventas.
  top = sectionTitle(c, '¿De dónde salen las ventas?', `De mayor a menor caja. Cualif. = leads en proceso, calientes o cierre. Sin ROAS = sin gasto propio en Meta este mes. Decisión: escalar desde ${xRule(r.rules.scale)}, optimizar desde ${xRule(r.rules.optimize)}; con menos de ${money(r.rules.minSpend)} o ${r.rules.minDays} días de gasto, esperar.`, top + ch + 32 + air, C.coral)
  top += 6
  const col = { origin: M + 22, bar: M + 98, barW: 62, caja: M + 226, ventas: M + 266, leads: M + 300, cualif: M + 340, roas: M + 374, dec: W - M - 4 }
  c.rect(M, top, IN, 16, { fill: C.navy, r: 8 })
  const hd = (t: string, x: number, align: 'left' | 'right' = 'right') => c.text(t, x, top + 10.5, { f: c.fonts.k, size: 6, color: C.white, track: 0.5, align })
  hd('ORIGEN', M + 9, 'left')
  hd('CAJA', col.caja)
  hd('VENTAS', col.ventas)
  hd('LEADS', col.leads)
  hd('CUALIF.', col.cualif)
  hd('ROAS', col.roas)
  hd('DECISIÓN', col.dec)
  top += 16
  const maxRev = Math.max(...r.origins.map((o) => o.revenue), 1)
  const MEDAL = [C.sun, C.light, C.bubble]
  let rank = 0
  const row = (o: { label: string; revenue: number; sales: number; leads: number; qualified: number | null; roas: number | null; decision: Decision | null }, kind: 'row' | 'other' | 'total') => {
    const rh = rowH
    const base = top + rh / 2 + 3
    const f = kind === 'total' ? c.fonts.k : c.fonts.b
    const color = kind === 'other' ? C.muted : C.ink
    // Podio: los tres orígenes que más caja traen llevan su medalla.
    if (kind === 'row' && rank < 3 && o.revenue > 0) {
      c.circle(M + 11, base - 3, 6, { fill: MEDAL[rank]!, stroke: C.navy, sw: 0.8 })
      c.text(String(rank + 1), M + 11, base - 0.4, { f: c.fonts.brand, size: 7.5, color: C.navy, align: 'center' })
    }
    if (kind === 'row') rank++
    c.text(o.label, kind === 'total' ? M + 9 : col.origin, base, { f: kind === 'row' ? c.fonts.xb : f, size: 7.8, color, max: col.bar - col.origin - 4 })
    if (kind !== 'total' && o.revenue > 0) c.rect(col.bar, base - 6, Math.min(Math.max((o.revenue / maxRev) * col.barW, 2), col.barW), 6, { fill: kind === 'other' ? C.gray : C.ocean, r: 3 })
    c.text(money(o.revenue), col.caja, base, { f, size: 7.8, color, align: 'right' })
    c.text(int(o.sales), col.ventas, base, { size: 7.8, color, align: 'right', f: kind === 'total' ? f : c.fonts.r })
    c.text(int(o.leads), col.leads, base, { size: 7.8, color, align: 'right', f: kind === 'total' ? f : c.fonts.r })
    c.text(pct(o.qualified), col.cualif, base, { size: 7.8, color: C.muted, align: 'right', f: kind === 'total' ? f : c.fonts.r })
    c.text(xr(o.roas), col.roas, base, { f: kind === 'total' ? f : c.fonts.b, size: 7.8, color, align: 'right' })
    if (o.decision) c.badge(DECISION_LABEL[o.decision].toUpperCase(), col.dec, base, DECISION_TONE[o.decision], 'right', 5.6)
    if (kind === 'total') c.line(M, top, W - M, top, C.navy, 1.1)
    else c.line(M, top + rh, W - M, top + rh, C.line, 0.5)
    top += rh
  }
  if (!r.origins.length && !r.others) {
    c.text('Sin leads ni ventas este mes.', col.origin, top + 12, { size: 7.8, color: C.muted })
    top += 18
  }
  r.origins.forEach((o) => row(o, 'row'))
  if (r.others) row({ label: r.others.count === 1 ? 'Otro origen' : `Otros ${r.others.count}`, revenue: r.others.revenue, sales: r.others.sales, leads: r.others.leads, qualified: null, roas: null, decision: null }, 'other')
  row(r.total, 'total')
  if (r.others) top = c.para(r.others.sales > 0 ? `«Otros ${r.others.count}»: los orígenes con menos caja del mes.` : r.others.count === 1 ? '«Otro origen»: trajo leads pero no vendió este mes.' : `«Otros ${r.others.count}»: orígenes que trajeron leads pero no vendieron este mes.`, M, top + 9, IN, { size: 6.8, color: C.muted }) + 2

  // Ventas por experiencia.
  top = sectionTitle(c, 'Ventas por experiencia', 'Porcentaje y plata del mes. Ticket = plata ÷ ventas.', top + 28 + air, C.palm) + 8 + air / 2
  const cx = M + 62
  const cy = top + 62
  if (!exps.length) {
    c.text('Sin ventas este mes.', M, top + 14, { size: 8, color: C.muted })
    return
  }
  let a = 0
  exps.forEach((e, i) => {
    c.arc(cx, cy, 45, a, a + e.share, SERIES[i % SERIES.length]!, 24)
    a += e.share
  })
  c.text('Caja', cx, cy - 3, { size: 7, color: C.muted, align: 'center' })
  c.text(axisMoney(r.month.revenue), cx, cy + 10, { f: c.fonts.brand, size: 11, color: C.navy, align: 'center' })
  let ly = top + 10
  const lx0 = M + 140
  exps.forEach((e, i) => {
    c.rect(lx0, ly - 7, 8, 8, { fill: SERIES[i % SERIES.length]!, r: 2 })
    c.text(e.name, lx0 + 13, ly, { f: c.fonts.k, size: 9 })
    c.text(money(e.revenue), W - M - 40, ly, { f: c.fonts.k, size: 9, align: 'right' })
    c.text(pct(e.share * 100), W - M, ly, { f: c.fonts.k, size: 9, align: 'right' })
    c.text(`${plural(e.sales, 'venta', 'ventas')} · ${plural(e.people, 'persona', 'personas')} · ticket ${e.ticket === null ? '—' : money(e.ticket)}`, lx0 + 13, ly + 11, { size: 7, color: C.muted })
    c.line(lx0, ly + 16, W - M, ly + 16, C.line, 0.5)
    ly += step
  })
  c.text('Total', lx0, ly, { f: c.fonts.k, size: 9 })
  c.text(money(r.month.revenue), W - M - 40, ly, { f: c.fonts.k, size: 9, align: 'right' })
  c.text('100%', W - M, ly, { f: c.fonts.k, size: 9, align: 'right' })
  c.text(`${plural(r.month.sales, 'venta', 'ventas')} · ${plural(r.month.people, 'persona', 'personas')} · ticket ${r.month.ticket === null ? '—' : money(r.month.ticket)}`, lx0, ly + 11, { size: 7, color: C.muted })
}

/* ------------------------------------------------------------------ Página 3 ------------------------------------------------------------------ */

function page3(c: Canvas, r: Report): void {
  const l = r.leads
  const prevName = monthName(r.prevMonthFrom)
  header(c, 'Leads', 'Con la etapa que tienen hoy en Superchat · una venta manda sobre la etapa', MASCOTS.simbolo, 66)
  const tw = (IN - 20) / 3
  const tiles: [string, string, string, RGB][] = [
    ['LEADS DEL MES', int(l.month), `${l.perDay.toLocaleString('es-CO', { maximumFractionDigits: 0 })} al día${l.prevPerDay === null ? '' : ` · ${prevName}: ${l.prevPerDay.toLocaleString('es-CO', { maximumFractionDigits: 0 })}`}`, C.sea],
    ['CUALIFICADOS', pct(l.qualifiedPct), plural(l.qualified, 'lead', 'leads'), C.sun],
    ['CIERRE', pct(l.closePct, 1), `${plural(r.month.sales, 'venta', 'ventas')} de ${plural(l.month, 'lead', 'leads')}`, C.palm],
  ]
  tiles.forEach(([k, v, s, fill], i) => {
    const x = M + i * (tw + 10)
    c.sticker(x, 100, tw, 54, { fill })
    c.text(k, x + 10, 116, { f: c.fonts.k, size: 6.3, color: C.navy, track: 0.7 })
    c.text(v, x + 10, 135, { f: c.fonts.brand, size: 16, color: C.navy })
    c.text(s, x + 10, 146, { f: c.fonts.b, size: 6.8, color: C.navy, max: tw - 16 })
  })

  // Con la franja del operador alterno la gráfica cede espacio, para que el cierre no pise el pie de página.
  const bh = r.operatorLosses && r.alternative && r.alternative.month.count > 0 ? 110 : 126
  let top = sectionTitle(c, 'Leads por día', `Si caen de golpe, lo primero a revisar es la pauta.${l.byDay.some((d) => d.leads > 0) ? ' En amarillo, el día con más leads.' : ''}`, 182, C.sea)
  bars(c, M, top + 16, IN, bh, l.byDay.map((d) => d.leads), l.byDay.map((d) => String(Number(d.day.slice(8, 10)))), { color: C.ocean, value: int, axis: int, empty: 'Todavía no llegan leads este mes.' })

  // Embudo.
  const unlabeled = l.outside.find((s) => s.key === 'otros')?.month ?? 0
  top = sectionTitle(c, 'Embudo de ventas', unlabeled > l.month / 2
    ? `${int(unlabeled)} de ${plural(l.month, 'lead', 'leads')} siguen sin etiqueta en Superchat: pónganles la etapa para que el embudo muestre la realidad.`
    : 'Leads del mes y en qué etapa están hoy. Avanzó = de los que llegaron a esa etapa, cuántos siguieron adelante.', top + bh + 50, C.coral)
  const fy = top + 10
  const seg = 44
  const widths = [150, 112, 76, 40, 16]
  const colors = [C.light, C.ocean, C.deep, C.navy]
  const fcx = M + 160
  l.funnel.forEach((s, i) => {
    const y = fy + i * (seg + 2)
    const w0 = widths[i]!
    const w1 = widths[i + 1]!
    c.path(`M${fcx - w0 / 2} ${y}H${fcx + w0 / 2}L${fcx + w1 / 2} ${y + seg}H${fcx - w1 / 2}Z`, { fill: colors[i]! })
    c.text(s.label, M, y + 10, { f: c.fonts.k, size: 8.5 })
    c.text(int(s.month), M, y + 27, { f: c.fonts.brand, size: 15, color: C.navy })
    c.text(`${pct(s.share)} · ayer ${int(s.day)}`, M, y + 37, { size: 6.8, color: C.muted })
    // Sin nadie en la etapa, «100 % avanzó» no dice nada.
    if (s.advanced !== null && s.month > 0) {
      c.text(pct(s.advanced), M + 252, y + seg - 1, { f: c.fonts.brand, size: 10.5, color: C.navy })
      c.text('avanzó', M + 252, y + seg + 8, { size: 6.3, color: C.muted })
    }
  })
  // Fuera del embudo.
  const ox = M + 300
  const ow = W - M - ox
  const oh = 4 * (seg + 2) - 2
  c.sticker(ox, fy, ow, oh, { fill: C.white })
  c.text('FUERA DEL EMBUDO', ox + 10, fy + 16, { f: c.fonts.k, size: 6.3, color: C.muted, track: 0.7 })
  c.text(int(l.outFunnel), ox + 10, fy + 39, { f: c.fonts.brand, size: 18, color: C.navy })
  c.text(`leads · ${pct(l.month ? (l.outFunnel / l.month) * 100 : null)} del mes`, ox + 10, fy + 50, { size: 6.8, color: C.muted })
  const ocol = [C.muted, C.coral, C.light]
  l.outside.forEach((s, i) => {
    const y = fy + 72 + i * 34
    c.rect(ox + 10, y - 6, 6, 6, { fill: ocol[i]!, r: 1.5 })
    c.text(s.label, ox + 20, y, { f: c.fonts.b, size: 7.8 })
    c.text(int(s.month), ox + ow - 10, y, { f: c.fonts.k, size: 9, align: 'right' })
    c.text(`${pct(s.share)} · ayer ${int(s.day)}`, ox + 20, y + 10, { size: 6.5, color: C.muted })
    if (i < l.outside.length - 1) c.line(ox + 10, y + 18, ox + ow - 10, y + 18, C.line, 0.5)
  })

  top = fy + oh + 24
  c.line(M, top - 12, W - M, top - 12, C.navy, 1.1)
  c.text(`Total del mes: ${plural(l.month, 'lead', 'leads')}`, M, top, { f: c.fonts.k, size: 9 })
  c.text(`${int(l.inFunnel)} en el embudo + ${int(l.outFunnel)} fuera`, W - M, top, { size: 7.5, color: C.muted, align: 'right' })
  const rest = r.month.sales - r.fromMonthLeads
  const from =
    r.month.sales === 0
      ? 'Este mes todavía no hay ventas.'
      : rest <= 0
        ? r.month.sales === 1 ? 'La venta del mes es de un lead que llegó este mes.' : `Las ${int(r.month.sales)} ventas del mes son de leads que llegaron este mes.`
        : `De ${plural(r.month.sales, 'venta', 'ventas')} del mes, ${int(r.fromMonthLeads)} ${r.fromMonthLeads === 1 ? 'es' : 'son'} de leads que llegaron este mes; ${rest === 1 ? 'la otra, de un lead de meses anteriores o de alguien que no pasó' : 'las demás, de leads de meses anteriores o de clientes que no pasaron'} por Superchat.`
  c.para(from, M, top + 13, IN, { size: 7, color: C.muted })

  // Ventas perdidas por el operador: el asesor las cerró bien y se cayeron porque el operador no las reportó a tiempo (sin cupo).
  let after = top + 44
  const lo = r.operatorLosses
  if (lo) {
    const oy = top + 38
    const oh2 = 46
    c.sticker(M, oy, IN, oh2, { fill: lo.month.count > 0 ? C.sun : C.white })
    c.ribbon('PERDIDAS POR EL OPERADOR', M + 12, oy + 15, { fill: C.navy, color: C.cream, size: 6 })
    if (lo.month.count === 0) {
      c.text('Ninguna venta perdida por el operador este mes.', M + 12, oy + 33, { f: c.fonts.b, size: 8.5, color: C.navy })
    } else {
      const head = `${int(lo.month.count)} ${lo.month.count === 1 ? 'venta' : 'ventas'} · ${money(lo.month.revenue)}`
      const hw = c.text(head, M + 12, oy + 34, { f: c.fonts.brand, size: 13, color: C.navy })
      const who = lo.byProvider.slice(0, 3).map((p) => `${p.name} ${int(p.count)}`).join(' · ')
      c.text(`${who}${lo.day.count > 0 ? ` · ayer ${int(lo.day.count)}` : ''}`, M + 12 + hw + 10, oy + 33, { f: c.fonts.b, size: 7.5, color: C.navy, max: IN - hw - 34 })
    }
    const team = r.month.sales + lo.month.count
    c.text(`Cierres del equipo: ${int(team)} (${int(r.month.sales)} ${r.month.sales === 1 ? 'quedó' : 'quedaron'})`, W - M - 12, oy + 15, { f: c.fonts.k, size: 7, color: C.navy, align: 'right' })
    after = oy + oh2 + 8
  }

  // Ventas con operador alterno (el habitual no tenía cupos): solo si hubo en el mes. Cuentan como ventas; aquí, su costo y utilidad.
  const alt = r.alternative
  if (alt && alt.month.count > 0) {
    const ay = after
    const ah = 34
    c.sticker(M, ay, IN, ah, { fill: C.white })
    c.ribbon('CON OPERADOR ALTERNO', M + 12, ay + 14, { fill: C.coral, color: C.white, size: 6 })
    const head = `${int(alt.month.count)} ${alt.month.count === 1 ? 'venta' : 'ventas'} · ${money(alt.month.revenue)} · utilidad ${money(alt.month.margin)}`
    c.text(head, M + 12, ay + 28, { f: c.fonts.b, size: 8.5, color: C.navy, max: IN / 2 + 40 })
    const who = alt.byOperator.slice(0, 3).map((p) => `${p.name} ${int(p.count)}`).join(' · ')
    c.text(`${who}${alt.day.count > 0 ? ` · ayer ${int(alt.day.count)}` : ''}`, W - M - 12, ay + 28, { f: c.fonts.b, size: 7.5, color: C.muted, align: 'right', max: IN / 2 - 60 })
    after = ay + ah + 8
  }

  // Cierre: la frase del día y el aviso de confidencialidad.
  const cy = Math.max(after, 728)
  c.sticker(M, cy, IN, 76, { fill: C.cream })
  c.art(MASCOTS.paracaidas, M + 12, cy + 16, 46)
  const tx = M + 70
  c.ribbon('LA FRASE DE HOY', tx, cy + 19, { fill: C.coral, color: C.white, size: 6 })
  const phrase = PHRASES[Number(r.day.slice(8, 10)) % PHRASES.length]!
  c.text(phrase, tx, cy + 37, { f: c.fonts.brand, size: c.fit(phrase, c.fonts.brand, 12.5, IN - 82), color: C.navy })
  c.para('Información confidencial de Parasail Cartagena, de uso exclusivo de sus destinatarios. No debe compartirse ni reenviarse sin autorización. Si lo recibió por error, por favor elimínelo y avísenos.', tx, cy + 52, IN - 82, { size: 6.6, color: C.muted, lh: 8.4, maxLines: 3 })
}

/* ------------------------------------------------------------------ Documento ------------------------------------------------------------------ */

export function renderPdf(r: Report): Promise<Uint8Array> {
  return buildPdf({
    title: `Informe diario Parasail Cartagena · ${r.day}`,
    footer: `Informe del ${fmt(r.day, { day: 'numeric', month: 'long' })}`,
    pages: [(c, logo) => page1(c, r, logo), (c) => page2(c, r), (c) => page3(c, r)],
  })
}
