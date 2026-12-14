/**
 * Lee en el NAVEGADOR el archivo de clientes que se carga en Comunicación → Campañas → Contactos: CSV (coma, punto y coma o tabulador;
 * UTF-8 o el Windows-1252 con que Excel guarda en español) y Excel .xlsx (la primera hoja). El archivo nunca viaja completo al servidor:
 * aquí se convierte en filas y luego viajan solo los contactos válidos, por lotes.
 *
 * Sin librerías: un .xlsx es un ZIP con XML. Se lee su índice, se descomprime cada parte con `DecompressionStream` (del navegador) y se
 * interpreta con `DOMParser`. Solo se leen valores (no fórmulas, estilos ni varias hojas). Las fechas de Excel llegan como su número de
 * serie (45999) y las entiende `parseDate`.
 */

export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_ROWS = 20_000

export interface Sheet {
  headers: string[]
  rows: string[][]
}

/** Separa encabezados y filas, descarta filas vacías y recorta a `MAX_ROWS`. */
export function toSheet(all: string[][]): Sheet {
  const rows = all.filter((r) => r.some((c) => c.trim() !== ''))
  const width = Math.max(0, ...rows.map((r) => r.length))
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => (r[i] ?? '').trim())
  const [head, ...body] = rows.map(pad)
  return { headers: head ?? [], rows: body.slice(0, MAX_ROWS) }
}

/** CSV según RFC 4180 (comillas dobles, saltos de línea dentro de comillas). Elige el separador por la primera línea. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
  const count = (ch: string) => firstLine.split('"').filter((_, i) => i % 2 === 0).join('').split(ch).length - 1
  const sep = [';', ',', '\t'].reduce((best, ch) => (count(ch) > count(best) ? ch : best), ',')
  const out: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      out.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    out.push(row)
  }
  return out
}

/** Texto de un CSV: UTF-8; si trae caracteres inválidos, se lee como Windows-1252 (así guarda Excel «CSV» en español). */
export function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8').decode(bytes)
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : utf8
}

/* ------------------------------ ZIP mínimo (solo lectura) ------------------------------ */

interface ZipEntry {
  name: string
  method: number
  compressed: number
  offset: number
}

function zipEntries(buf: Uint8Array): ZipEntry[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('not_zip')
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const names = new TextDecoder()
  const out: ZipEntry[] = []
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad_zip')
    const method = dv.getUint16(p + 10, true)
    const compressed = dv.getUint32(p + 20, true)
    const nameLen = dv.getUint16(p + 28, true)
    const extraLen = dv.getUint16(p + 30, true)
    const commentLen = dv.getUint16(p + 32, true)
    const offset = dv.getUint32(p + 42, true)
    out.push({ name: names.decode(buf.subarray(p + 46, p + 46 + nameLen)), method, compressed, offset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(data as BodyInit).body!.pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function zipRead(buf: Uint8Array, e: ZipEntry): Promise<string> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  if (dv.getUint32(e.offset, true) !== 0x04034b50) throw new Error('bad_zip')
  const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true)
  const raw = buf.subarray(start, start + e.compressed)
  const bytes = e.method === 0 ? raw : e.method === 8 ? await inflateRaw(raw) : null
  if (!bytes) throw new Error('unsupported_zip')
  return new TextDecoder('utf-8').decode(bytes)
}

/* ------------------------------ XLSX ------------------------------ */

const xml = (text: string): Document => new DOMParser().parseFromString(text, 'application/xml')
const byTag = (node: Document | Element, tag: string): Element[] => Array.from(node.getElementsByTagNameNS('*', tag))
const textOf = (node: Element): string => byTag(node, 't').map((t) => t.textContent ?? '').join('')

/** «C12» → 2 (columna, desde 0). */
export function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref.toUpperCase())?.[0] ?? ''
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Filas de la PRIMERA hoja de un .xlsx (valores como texto). */
export async function readXlsx(data: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data)
  const entries = zipEntries(buf)
  const find = (name: string) => entries.find((e) => e.name.replace(/^\//, '') === name)
  const read = async (name: string): Promise<string | null> => {
    const e = find(name)
    return e ? zipRead(buf, e) : null
  }

  // Hoja: la primera del libro según sus relaciones; si algo falta, la de siempre.
  let sheetPath = 'xl/worksheets/sheet1.xml'
  const wb = await read('xl/workbook.xml')
  const rels = await read('xl/_rels/workbook.xml.rels')
  if (wb && rels) {
    const first = byTag(xml(wb), 'sheet')[0]
    const rid = first?.getAttribute('r:id') ?? first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
    const target = byTag(xml(rels), 'Relationship').find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target')
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
  }
  const sheetXml = await read(sheetPath)
  if (!sheetXml) throw new Error('no_sheet')

  const sstXml = await read('xl/sharedStrings.xml')
  const shared = sstXml ? byTag(xml(sstXml), 'si').map(textOf) : []

  const out: string[][] = []
  for (const row of byTag(xml(sheetXml), 'row')) {
    if (out.length > MAX_ROWS) break
    const cells: string[] = []
    let next = 0
    for (const c of byTag(row, 'c')) {
      const ref = c.getAttribute('r')
      const col = ref ? columnIndex(ref) : next
      next = col + 1
      const type = c.getAttribute('t')
      const v = byTag(c, 'v')[0]?.textContent ?? ''
      let value: string
      if (type === 's') value = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') value = textOf(c)
      else if (type === 'b') value = v === '1' ? 'VERDADERO' : 'FALSO'
      else value = v
      cells[col] = value
    }
    out.push(Array.from(cells, (x) => x ?? ''))
  }
  return out
}

/** El archivo que eligió el usuario → encabezados y filas. Lanza un Error con un mensaje para mostrar. */
export async function readSpreadsheet(file: File): Promise<Sheet> {
  if (file.size > MAX_FILE_BYTES) throw new Error('El archivo pesa más de 10 MB. Divídelo en partes.')
  const name = file.name.toLowerCase()
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (name.endsWith('.xls')) throw new Error('Ese es el formato viejo de Excel (.xls). Ábrelo en Excel y guárdalo como .xlsx o .csv.')
  if (name.endsWith('.xlsx')) {
    try {
      return toSheet(await readXlsx(bytes))
    } catch {
      throw new Error('No se pudo leer el Excel. Guárdalo de nuevo como .xlsx (o como .csv) e inténtalo otra vez.')
    }
  }
  if (name.endsWith('.csv') || name.endsWith('.txt')) return toSheet(parseCsv(decodeText(bytes)))
  throw new Error('Sube un archivo de Excel (.xlsx) o CSV (.csv).')
}
