/**
 * Control de reservas y saldos en Google Sheets (Parasail Cartagena Experiences).
 *
 * Instalación / actualización:
 * 1) Hoja → Extensiones → Apps Script: pega este archivo completo y guarda.
 * 2) Configuración del proyecto → Propiedades del script: SECRET = (mismo valor que SHEETS_SECRET en Vercel).
 * 3) Elige la función `setup` y pulsa ▶ Ejecutar (arma el diseño).
 * 4) Implementar → Nueva implementación → Aplicación web → Ejecutar como: yo · Acceso: cualquier persona.
 *    Para ACTUALIZAR sin cambiar la URL: Implementar → Administrar implementaciones → ✏️ → Versión: Nueva versión.
 * 5) La URL de la implementación va en Vercel como SHEETS_WEBHOOK_URL.
 *
 * REGLA DEL SALDO (única, igual que balanceDue() en src/lib/pricing.ts):
 *   Saldo del contrato = Total − Pagado en línea.
 *   Saldo por cobrar   = Saldo del contrato SOLO si la reserva está pagada ("✅ Cupo reservado") y el saldo
 *                        aún no está marcado como cobrado. Vencidas, rechazadas y reembolsadas = $0.
 * Las columnas con encabezado verde son del equipo (cobrado, método, notas): el sistema NUNCA las sobrescribe.
 *
 * IMPORTANTE: las reservas nuevas se insertan en la fila 2. Por eso todos los rangos de las fórmulas y de los
 * formatos condicionales empiezan en la fila 1 (encabezado): si empezaran en la 2, Sheets los desplazaría hacia
 * abajo en cada inserción y dejaría fuera la reserva más reciente.
 */
var SHEET_NAME = 'Reservas';
var SUMMARY_NAME = 'Resumen';
var DAYS_NAME = 'Cobros por día';
var TIMEZONE = 'America/Bogota';
var LOCALE = 'es_CO';
var MAX_ROWS = 3000;

var STATUS = {
  paid: { label: '✅ Cupo reservado', strong: '#A7F3D0', soft: '#ECFDF5', text: '#065F46' },
  pending_payment: { label: '⏳ Pendiente de pago', strong: '#FDE68A', soft: '#FFFBEB', text: '#92400E' },
  payment_failed: { label: '❌ Pago rechazado', strong: '#FECACA', soft: '#FEF2F2', text: '#991B1B' },
  expired: { label: '⌛ Vencida', strong: '#D1D5DB', soft: '#F3F4F6', text: '#374151' },
  refunded: { label: '↩️ Reembolsada', strong: '#BFDBFE', soft: '#EFF6FF', text: '#1E40AF' }
};
var EXPERIENCES = { parasail: 'Parasail', parasail: 'Parasail', parasail: 'Parasail' };
var SLOTS = { morning: 'Mañana', morning_0530: 'Mañana 5:30 a. m.', morning_0630: 'Mañana 6:30 a. m.', afternoon: 'Tarde', afternoon_1600: 'Tarde 4:00 p. m.', afternoon_1730: 'Tarde 5:30 p. m.', sunset: 'Atardecer', night: 'Noche' };
var EVENTS = {
  created: 'Reserva creada',
  SALE_APPROVED: 'Pago aprobado',
  SALE_REJECTED: 'Pago rechazado',
  VOID_APPROVED: 'Anulación aprobada',
  VOID_REJECTED: 'Anulación rechazada',
  EXPIRED: 'Link vencido'
};
var PAY_METHODS = ['Efectivo', 'Transferencia', 'Nequi', 'Datáfono', 'Otro'];

/**
 * Orden de columnas: lo más importante primero.
 * - formula: la calcula la hoja (no se escribe desde el sistema).
 * - manual: la llena el equipo (no se sobrescribe).
 */
var COLUMNS = [
  { key: 'estado', title: 'Estado', width: 170 },
  { key: 'fecha', title: 'Fecha de la actividad', width: 130, format: 'ddd dd/mm/yyyy' },
  { key: 'experiencia', title: 'Experiencia', width: 150 },
  { key: 'horario', title: 'Horario', width: 90 },
  { key: 'cliente', title: 'Cliente', width: 170 },
  { key: 'whatsapp', title: 'WhatsApp (clic para escribir)', width: 190 },
  { key: 'personas', title: 'Personas', width: 150 },
  { key: 'total', title: 'Total', width: 100, format: '$#,##0' },
  { key: 'cobrar', title: 'Pagado en línea', width: 120, format: '$#,##0' },
  { key: 'pendiente', title: 'Saldo por cobrar', width: 130, format: '$#,##0', formula: true },
  { key: 'cobrado', title: 'Saldo cobrado ☑', width: 110, manual: true, checkbox: true,
    note: 'Marca la casilla cuando cobres el saldo el día de la experiencia.' },
  { key: 'metodo', title: 'Cómo pagó el saldo', width: 150, manual: true, options: PAY_METHODS },
  { key: 'notas', title: 'Notas', width: 220, manual: true },
  { key: 'saldo', title: 'Saldo del contrato', width: 120, format: '$#,##0' },
  { key: 'correo', title: 'Correo', width: 220 },
  { key: 'recogida', title: 'Alojamiento / recogida', width: 200 },
  { key: 'pagado', title: 'Pagado el', width: 130, format: 'dd/mm/yyyy hh:mm' },
  { key: 'creada', title: 'Creada el', width: 130, format: 'dd/mm/yyyy hh:mm' },
  { key: 'evento', title: 'Último evento', width: 150 },
  { key: 'pago_bold', title: 'ID de pago (Bold)', width: 150 },
  { key: 'id', title: 'ID de reserva', width: 270 }
];

function colIndex(key) {
  for (var i = 0; i < COLUMNS.length; i++) if (COLUMNS[i].key === key) return i + 1;
  throw new Error('columna desconocida: ' + key);
}

/** 1 → A, 2 → B … (para armar rangos y fórmulas). */
function letter(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/**
 * Columna completa de la hoja de reservas, DESDE LA FILA 1 (encabezado): así las filas insertadas en la 2
 * quedan siempre dentro del rango. El encabezado es texto y no afecta a COUNTIF/SUMIF.
 */
function colRange(key) {
  var l = letter(colIndex(key));
  return "'" + SHEET_NAME + "'!$" + l + '$1:$' + l + '$' + MAX_ROWS;
}

/** Cambia las comas por ";" FUERA de las comillas (en es_CO el separador de argumentos puede ser ";"). */
function swapSeparators(formula) {
  var out = '';
  var inQuotes = false;
  for (var i = 0; i < formula.length; i++) {
    var ch = formula.charAt(i);
    if (ch === '"') inQuotes = !inQuotes;
    out += !inQuotes && ch === ',' ? ';' : ch;
  }
  return out;
}

/** Escribe una fórmula tolerando el idioma regional: prueba con comas y, si Sheets la rechaza, con ";". */
function setFormulaSafe(range, formula) {
  range.setFormula(formula);
  SpreadsheetApp.flush();
  if (String(range.getDisplayValue()).indexOf('#ERROR') === 0) {
    range.setFormula(swapSeparators(formula));
    SpreadsheetApp.flush();
  }
}

function toDate(iso) {
  return iso ? new Date(iso) : '';
}

/** "2026-10-31" → fecha real a medianoche (la hoja usa zona America/Bogota). */
function toDay(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : iso || '';
}

function plural(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}

/** Saldo del contrato (misma regla que balanceDue en el sistema): total − pagado en línea, nunca negativo. */
function balanceOf(b) {
  if (typeof b.balance_cop === 'number') return b.balance_cop;
  return Math.max(0, (Number(b.total_cop) || 0) - (Number(b.amount_due_cop) || 0));
}

function whatsappFormula(b) {
  var digits = String(b.holder_phone || '').replace(/\D/g, '');
  return digits ? '=HYPERLINK("https://wa.me/' + digits + '","' + String(b.holder_phone).replace(/"/g, '') + '")' : '';
}

/**
 * Texto seguro para una celda: las hojas interpretan como fórmula lo que empieza por = + - @ (también tab o CR).
 * Los datos del cliente llegan sin autenticar (nombre, alojamiento), así que se fuerzan a texto con una comilla.
 * Los números y las fechas se dejan intactos para que sigan siendo números y fechas.
 */
function safeText(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

/** Convierte la reserva (fila de Supabase) en los valores de la fila, en el orden de COLUMNS. */
function buildRow(b, event) {
  var st = STATUS[b.status];
  var people = plural(Number(b.adults) || 0, 'adulto', 'adultos');
  if (Number(b.children) > 0) people += ' · ' + plural(Number(b.children), 'niño', 'niños');
  var v = {
    estado: st ? st.label : b.status,
    fecha: toDay(b.date),
    experiencia: EXPERIENCES[b.experience_id] || b.experience_id,
    horario: SLOTS[b.slot_id] || b.slot_id,
    cliente: b.holder_name,
    whatsapp: whatsappFormula(b),
    personas: people,
    total: Number(b.total_cop) || 0,
    cobrar: Number(b.amount_due_cop) || 0,
    saldo: balanceOf(b),
    correo: b.holder_email,
    recogida: b.lodging,
    pagado: toDate(b.paid_at),
    creada: toDate(b.created_at),
    evento: EVENTS[event] || event || '',
    pago_bold: b.bold_payment_id || '',
    id: b.id
  };
  // Las columnas de fórmula y las del equipo van vacías: no se escriben desde el sistema.
  // WhatsApp se arma con los dígitos del teléfono (no lleva datos libres), por eso conserva su fórmula.
  return COLUMNS.map(function (c) {
    if (c.formula || c.manual) return '';
    return c.key === 'whatsapp' ? v[c.key] : safeText(v[c.key]);
  });
}

/** Grupos de columnas contiguas que escribe el sistema (excluye fórmula y equipo). */
function systemRuns() {
  var runs = [];
  COLUMNS.forEach(function (c, i) {
    if (c.formula || c.manual) return;
    var last = runs[runs.length - 1];
    if (last && last.end === i) last.end = i + 1;
    else runs.push({ start: i + 1, end: i + 1 });
  });
  return runs;
}

/** Fórmula del saldo por cobrar de la fila r: saldo del contrato si está pagada y sin marcar como cobrada. */
function pendingFormula(r) {
  var a = '$' + letter(colIndex('estado')) + r;
  var cobrado = '$' + letter(colIndex('cobrado')) + r;
  var saldo = '$' + letter(colIndex('saldo')) + r;
  return '=IF(AND(' + a + '="' + STATUS.paid.label + '",' + cobrado + '<>TRUE),' + saldo + ',0)';
}

/** Compara el secreto en tiempo constante (hash SHA-256 + XOR de todos los bytes): no revela por dónde coincide. */
function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  var x = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a);
  var y = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b);
  var diff = 0;
  for (var i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data;
    try {
      data = JSON.parse(e.postData.contents);
    } catch (err) {
      return out({ ok: false });
    }
    if (!data || typeof data !== 'object') return out({ ok: false });
    if (!sameSecret(data.secret, PropertiesService.getScriptProperties().getProperty('SECRET'))) return out({ ok: false });
    // Solo acciones conocidas: sin `action` = alta/actualización de una reserva.
    if (data.action !== undefined && data.action !== 'export' && data.action !== 'delete') return out({ ok: false });
    var sheet = ensureLayout();
    // Lectura (solo lectura, sin cambios en la hoja): el dashboard importa lo que el equipo captura SOLO aquí
    // (casilla "Saldo cobrado", método y notas) para conciliarlo con Supabase. Ver docs/dashboard/.
    if (data.action === 'export') return out({ ok: true, rows: exportManual(sheet) });
    // Borrado (solo lo pide el dashboard al eliminar reservas): quita de la hoja las filas cuyo ID de reserva esté en la lista.
    if (data.action === 'delete') return out({ ok: true, removed: deleteRows(sheet, data.ids) });
    var b = data.booking;
    var row = buildRow(b, data.event);
    var n = COLUMNS.length;
    var at = findRow(sheet, b.id);
    var isNew = at < 0;
    if (isNew) {
      sheet.insertRowBefore(2); // la reserva más reciente queda arriba
      at = 2;
      // La fila nueva hereda formato y validaciones (casilla, lista) de la que quedó debajo.
      sheet.getRange(3, 1, 1, n).copyTo(sheet.getRange(2, 1, 1, n), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      sheet.getRange(3, 1, 1, n).copyTo(sheet.getRange(2, 1, 1, n), SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    }
    // Solo se escriben las columnas del sistema; las del equipo (cobrado, método, notas) quedan intactas.
    systemRuns().forEach(function (run) {
      var len = run.end - run.start + 1;
      sheet.getRange(at, run.start, 1, len).setValues([row.slice(run.start - 1, run.end)]);
    });
    var wa = whatsappFormula(b);
    if (wa) setFormulaSafe(sheet.getRange(at, colIndex('whatsapp')), wa);
    if (isNew) setFormulaSafe(sheet.getRange(at, colIndex('pendiente')), pendingFormula(at));
    return out({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

/** Borra las filas de las reservas indicadas (por ID). Recorre de abajo hacia arriba para no desplazar índices. Devuelve cuántas borró. */
function deleteRows(sheet, ids) {
  if (!ids || !ids.length) return 0;
  var wanted = {};
  for (var k = 0; k < ids.length; k++) wanted[String(ids[k])] = true;
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var col = sheet.getRange(2, colIndex('id'), last - 1, 1).getValues();
  var removed = 0;
  for (var i = col.length - 1; i >= 0; i--) {
    if (wanted[String(col[i][0]).trim()]) { sheet.deleteRow(i + 2); removed++; }
  }
  return removed;
}

/** Columnas del equipo por reserva: { id, cobrado, metodo, notas }. No modifica nada. */
function exportManual(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var width = COLUMNS.length;
  var values = sheet.getRange(2, 1, last - 1, width).getValues();
  var iId = colIndex('id') - 1, iCobrado = colIndex('cobrado') - 1, iMetodo = colIndex('metodo') - 1, iNotas = colIndex('notas') - 1;
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    var id = String(values[i][iId] || '').trim();
    if (!id) continue;
    rows.push({ id: id, cobrado: values[i][iCobrado] === true, metodo: String(values[i][iMetodo] || ''), notas: String(values[i][iNotas] || '') });
  }
  return rows;
}

function findRow(sheet, id) {
  var last = sheet.getLastRow();
  if (last < 2) return -1;
  var ids = sheet.getRange(2, colIndex('id'), last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (ids[i][0] === id) return i + 2;
  return -1;
}

/** Crea la hoja con el diseño actual. Si existe una con otro diseño, la conserva renombrada. */
function ensureLayout() {
  var ss = SpreadsheetApp.getActive();
  if (ss.getSpreadsheetTimeZone() !== TIMEZONE) ss.setSpreadsheetTimeZone(TIMEZONE);
  if (ss.getSpreadsheetLocale() !== LOCALE) ss.setSpreadsheetLocale(LOCALE); // días, meses y números en español
  var titles = COLUMNS.map(function (c) { return c.title; });
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (sheet) {
    var current = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), titles.length)).getValues()[0] : [];
    var same = titles.every(function (t, i) { return current[i] === t; });
    if (same) return sheet;
    if (sheet.getLastRow() > 1 || current[0]) {
      sheet.setName('Reservas (anterior ' + Utilities.formatDate(new Date(), TIMEZONE, 'dd-MM-yyyy HHmm') + ')');
      sheet = null;
    }
  }
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME, 0);
  buildLayout(sheet);
  buildSummary(ss);
  buildDays(ss);
  return sheet;
}

function buildLayout(sheet) {
  var n = COLUMNS.length;
  if (sheet.getMaxRows() < MAX_ROWS) sheet.insertRowsAfter(sheet.getMaxRows(), MAX_ROWS - sheet.getMaxRows());
  if (sheet.getMaxColumns() > n) sheet.deleteColumns(n + 1, sheet.getMaxColumns() - n);
  sheet.clear();
  sheet.clearConditionalFormatRules();

  var header = sheet.getRange(1, 1, 1, n);
  header.setValues([COLUMNS.map(function (c) { return c.title; })])
    .setBackground('#1D4ED8').setFontColor('#FFFFFF').setFontWeight('bold')
    .setVerticalAlignment('middle').setHorizontalAlignment('left').setWrap(true);
  // Columnas del equipo: encabezado verde; saldo por cobrar: naranja.
  COLUMNS.forEach(function (c, i) {
    if (c.manual) sheet.getRange(1, i + 1).setBackground('#0F766E');
    if (c.formula) sheet.getRange(1, i + 1).setBackground('#C2410C');
    if (c.note) sheet.getRange(1, i + 1).setNote(c.note);
  });
  sheet.setRowHeight(1, 40);
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(1);

  var body = sheet.getRange(2, 1, MAX_ROWS - 1, n);
  body.setVerticalAlignment('middle').setFontSize(10);
  COLUMNS.forEach(function (c, i) {
    var col = sheet.getRange(2, i + 1, MAX_ROWS - 1, 1);
    sheet.setColumnWidth(i + 1, c.width);
    if (c.format) col.setNumberFormat(c.format);
    if (c.checkbox) col.insertCheckboxes();
    if (c.options) col.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(c.options, true).setAllowInvalid(true).build());
  });
  ['total', 'cobrar', 'pendiente', 'saldo'].forEach(function (k) {
    sheet.getRange(2, colIndex(k), MAX_ROWS - 1, 1).setHorizontalAlignment('right');
  });
  ['estado', 'total', 'pendiente'].forEach(function (k) {
    sheet.getRange(2, colIndex(k), MAX_ROWS - 1, 1).setFontWeight('bold');
  });
  sheet.getRange(2, colIndex('saldo'), MAX_ROWS - 1, 1).setFontColor('#6B7280');

  // Formatos condicionales. Los rangos empiezan en la fila 1 (ver nota arriba), así que las fórmulas se escriben
  // para la fila 1 (referencias relativas). El saldo por cobrar va primero: naranja con saldo pendiente, verde si ya se cobró.
  var estadoCol = '$' + letter(colIndex('estado'));
  var pendCol = '$' + letter(colIndex('pendiente'));
  var cobradoCol = '$' + letter(colIndex('cobrado'));
  var pendRange = sheet.getRange(1, colIndex('pendiente'), MAX_ROWS, 1);
  var stateRange = sheet.getRange(1, 1, MAX_ROWS, 1);
  var rowRange = sheet.getRange(1, 2, MAX_ROWS, n - 1);
  var rules = [];
  rules.push(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND(' + estadoCol + '1="' + STATUS.paid.label + '",' + pendCol + '1>0)')
    .setBackground('#FED7AA').setFontColor('#9A3412').setRanges([pendRange]).build());
  rules.push(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND(' + estadoCol + '1="' + STATUS.paid.label + '",' + cobradoCol + '1=TRUE)')
    .setBackground('#A7F3D0').setFontColor('#065F46').setRanges([pendRange]).build());
  Object.keys(STATUS).forEach(function (k) {
    var s = STATUS[k];
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=' + estadoCol + '1="' + s.label + '"').setBackground(s.strong).setFontColor(s.text).setRanges([stateRange]).build());
  });
  Object.keys(STATUS).forEach(function (k) {
    var s = STATUS[k];
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=' + estadoCol + '1="' + s.label + '"').setBackground(s.soft).setRanges([rowRange]).build());
  });
  sheet.setConditionalFormatRules(rules);

  sheet.getRange(1, 1, MAX_ROWS, n).createFilter();
  sheet.setTabColor('#1D4ED8');
}

/** Pestaña "Resumen": totales y cuadre del dinero, por fórmulas (se actualizan solas). */
function buildSummary(ss) {
  var sh = ss.getSheetByName(SUMMARY_NAME) || ss.insertSheet(SUMMARY_NAME, 1);
  sh.clear();
  var estado = colRange('estado');
  var paid = '"' + STATUS.paid.label + '"';
  var rows = [
    ['Resumen de reservas', ''],
    ['', ''],
    ['Cupos reservados (pagaron)', '=COUNTIF(' + estado + ',' + paid + ')'],
    ['Total vendido (COP)', '=SUMIF(' + estado + ',' + paid + ',' + colRange('total') + ')'],
    ['Cobrado en línea (COP)', '=SUMIF(' + estado + ',' + paid + ',' + colRange('cobrar') + ')'],
    ['SALDO PENDIENTE POR COBRAR (COP)', '=SUM(' + colRange('pendiente') + ')'],
    ['Saldo ya cobrado el día (COP)', '=SUMIFS(' + colRange('saldo') + ',' + estado + ',' + paid + ',' + colRange('cobrado') + ',TRUE)'],
    ['Control: vendido − (cobrado + pendiente + ya cobrado) → debe ser 0', '=B4-(B5+B6+B7)'],
    ['', ''],
    ['Pendientes de pago (cantidad)', '=COUNTIF(' + estado + ',"' + STATUS.pending_payment.label + '")'],
    ['Por cobrar si pagan (COP)', '=SUMIF(' + estado + ',"' + STATUS.pending_payment.label + '",' + colRange('cobrar') + ')'],
    ['Pago rechazado', '=COUNTIF(' + estado + ',"' + STATUS.payment_failed.label + '")'],
    ['Vencidas (no pagaron)', '=COUNTIF(' + estado + ',"' + STATUS.expired.label + '")'],
    ['Reembolsadas', '=COUNTIF(' + estado + ',"' + STATUS.refunded.label + '")']
  ];
  // Los títulos van como texto y solo las celdas que empiezan con "=" como fórmula.
  rows.forEach(function (r, i) {
    r.forEach(function (cell, j) {
      var target = sh.getRange(i + 1, j + 1);
      if (typeof cell === 'string' && cell.charAt(0) === '=') setFormulaSafe(target, cell);
      else target.setValue(cell);
    });
  });
  sh.getRange('A1').setFontSize(14).setFontWeight('bold').setFontColor('#1D4ED8');
  sh.getRange('A3:A14').setFontWeight('bold');
  sh.getRange('B3:B14').setHorizontalAlignment('right').setFontWeight('bold');
  ['B4', 'B5', 'B6', 'B7', 'B8', 'B11'].forEach(function (a) { sh.getRange(a).setNumberFormat('$#,##0'); });
  sh.getRange('B3:B5').setBackground(STATUS.paid.strong);
  sh.getRange('A6:B6').setBackground('#FED7AA').setFontColor('#9A3412').setFontSize(12);
  sh.getRange('B7').setBackground(STATUS.paid.strong);
  sh.getRange('A8:B8').setFontWeight('normal').setFontColor('#6B7280').setFontSize(9);
  sh.getRange('B10:B11').setBackground(STATUS.pending_payment.strong);
  sh.getRange('B12').setBackground(STATUS.payment_failed.strong);
  sh.getRange('B13').setBackground(STATUS.expired.strong);
  sh.getRange('B14').setBackground(STATUS.refunded.strong);
  sh.setColumnWidth(1, 430);
  sh.setColumnWidth(2, 150);
  sh.setTabColor('#10B981');
}

/** Pestaña "Cobros por día": cuántas reservas hay cada día y cuánto saldo se debe cobrar ese día. */
function buildDays(ss) {
  var sh = ss.getSheetByName(DAYS_NAME) || ss.insertSheet(DAYS_NAME, 2);
  sh.clear();
  var last = letter(COLUMNS.length);
  var d = letter(colIndex('fecha'));
  var e = letter(colIndex('estado'));
  var paidCol = letter(colIndex('cobrar'));
  var pendCol = letter(colIndex('pendiente'));
  sh.getRange('A1').setValue('Cobros por día de la actividad').setFontSize(14).setFontWeight('bold').setFontColor('#1D4ED8');
  sh.getRange('A2').setValue('Solo reservas con cupo reservado. "Saldo por cobrar" es lo que el equipo debe recibir ese día.').setFontColor('#6B7280').setFontSize(9);
  // El rango empieza en la fila 1 con 1 fila de encabezado (ver nota arriba).
  var q = "=IFERROR(QUERY('" + SHEET_NAME + "'!A1:" + last + MAX_ROWS + ',"select ' + d + ', count(' + e + '), sum(' + paidCol + '), sum(' + pendCol +
    ") where " + e + " = '" + STATUS.paid.label + "' group by " + d + " order by " + d + " label " + d + " 'Fecha', count(" + e + ") 'Reservas', sum(" +
    paidCol + ") 'Pagado en línea', sum(" + pendCol + ") 'Saldo por cobrar'\",1),\"Aún no hay reservas pagadas\")";
  setFormulaSafe(sh.getRange('A4'), q);
  sh.getRange('A4:D4').setBackground('#1D4ED8').setFontColor('#FFFFFF').setFontWeight('bold');
  sh.getRange('A5:A400').setNumberFormat('ddd dd/mm/yyyy').setHorizontalAlignment('left');
  sh.getRange('B5:B400').setHorizontalAlignment('center');
  sh.getRange('C5:D400').setNumberFormat('$#,##0').setHorizontalAlignment('right');
  sh.getRange('D5:D400').setFontWeight('bold').setFontColor('#9A3412');
  sh.setColumnWidth(1, 180);
  sh.setColumnWidth(2, 100);
  sh.setColumnWidth(3, 140);
  sh.setColumnWidth(4, 150);
  sh.setTabColor('#F97316');
}

/**
 * Ejecútala una vez a mano (▶). Arma el diseño y reconstruye el Resumen y los cobros por día.
 * No borra reservas: si existe una hoja con otro diseño, la conserva renombrada.
 */
function setup() {
  var ss = SpreadsheetApp.getActive();
  ensureLayout();
  buildSummary(ss);
  buildDays(ss);
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
