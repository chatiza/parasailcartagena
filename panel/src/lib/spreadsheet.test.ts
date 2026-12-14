import { describe, expect, it } from 'vitest'
import { columnIndex, decodeText, parseCsv, readXlsx, toSheet } from './spreadsheet'

/** Arma un ZIP (guardado sin comprimir o con deflate) como los que escribe Excel. */
async function zip(files: Record<string, string>, deflate: boolean): Promise<Uint8Array> {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const raw = enc.encode(text)
    const data = deflate ? new Uint8Array(await new Response(new Response(raw).body!.pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) : raw
    const n = enc.encode(name)
    const local = new Uint8Array(30 + n.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(8, deflate ? 8 : 0, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, raw.length, true)
    lv.setUint16(26, n.length, true)
    local.set(n, 30)
    const c = new Uint8Array(46 + n.length)
    const cv = new DataView(c.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(10, deflate ? 8 : 0, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, raw.length, true)
    cv.setUint16(28, n.length, true)
    cv.setUint32(42, offset, true)
    c.set(n, 46)
    parts.push(local, data)
    central.push(c)
    offset += local.length + data.length
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, central.length, true)
  ev.setUint16(10, central.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  const all = [...parts, ...central, end]
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0))
  let p = 0
  for (const a of all) {
    out.set(a, p)
    p += a.length
  }
  return out
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const book = (sheetXml: string, shared?: string[]) => ({
  'xl/workbook.xml': `<?xml version="1.0"?><workbook ${NS}><sheets><sheet name="Clientes" sheetId="1" r:id="rId3"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId3" Type="x" Target="worksheets/hoja.xml"/></Relationships>',
  'xl/worksheets/hoja.xml': `<?xml version="1.0"?><worksheet ${NS}><sheetData>${sheetXml}</sheetData></worksheet>`,
  ...(shared ? { 'xl/sharedStrings.xml': `<?xml version="1.0"?><sst ${NS}>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>` } : {}),
})

describe('lector de archivos de clientes', () => {
  it('lee un CSV con punto y coma, comillas y saltos de línea', () => {
    const rows = parseCsv('\uFEFFNombre;WhatsApp;Observaciones\r\n"Pérez, Ana";3001110001;"Viene con ""niños""\ny abuela"\r\nLuis;3001110002;\n')
    expect(rows).toEqual([
      ['Nombre', 'WhatsApp', 'Observaciones'],
      ['Pérez, Ana', '3001110001', 'Viene con "niños"\ny abuela'],
      ['Luis', '3001110002', ''],
    ])
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']])
  })

  it('entiende el CSV de Excel en español (Windows-1252)', () => {
    const bytes = new Uint8Array([0x42, 0x6f, 0x67, 0x6f, 0x74, 0xe1]) // «Bogotá» en Windows-1252
    expect(decodeText(bytes)).toBe('Bogotá')
    expect(decodeText(new TextEncoder().encode('Medellín'))).toBe('Medellín')
  })

  it('separa encabezados, quita filas vacías y completa columnas', () => {
    expect(toSheet([['A', 'B'], ['', ''], ['1'], [' x ', 'y', 'z']])).toEqual({ headers: ['A', 'B', ''], rows: [['1', '', ''], ['x', 'y', 'z']] })
  })

  it('lee la primera hoja de un .xlsx (comprimido o no)', async () => {
    const sheet =
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Llegada</t></is></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>573001110001</v></c><c r="D2"><v>46376</v></c></row>'
    for (const deflate of [false, true]) {
      const rows = await readXlsx(await zip(book(sheet, ['Nombre', 'WhatsApp', 'Ana Pérez']), deflate))
      expect(rows).toEqual([
        ['Nombre', 'WhatsApp', '', 'Llegada'],
        ['Ana Pérez', '573001110001', '', '46376'],
      ])
    }
  })

  it('rechaza lo que no es un .xlsx', async () => {
    await expect(readXlsx(new TextEncoder().encode('esto no es un zip'))).rejects.toThrow()
    expect(columnIndex('AB12')).toBe(27)
  })
})
