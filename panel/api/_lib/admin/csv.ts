/**
 * CSV compatible con Excel/Google Sheets (UTF-8 con BOM, separador coma, saltos CRLF).
 * Defensa contra "inyección de fórmulas": un nombre de cliente como `=HYPERLINK(...)` se exportaría como fórmula viva; las celdas
 * de texto que empiezan con = + - @ (o tab/CR) se prefijan con comilla simple.
 */
const FORMULA_START = /^[=+\-@\t\r]/

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  // Los números negativos legítimos (ej. -2000) no son texto de usuario: se dejan tal cual.
  if (typeof v !== 'number' && FORMULA_START.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '﻿Sin datos\r\n'
  const cols = Object.keys(rows[0]!)
  const lines = [cols.map(csvCell).join(',')]
  for (const r of rows) lines.push(cols.map((c) => csvCell(r[c])).join(','))
  return `\uFEFF${lines.join('\r\n')}\r\n`
}
