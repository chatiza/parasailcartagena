/**
 * Respaldo de reservas para el PROVEEDOR de un producto (parasail, parasail o parasail) · Parasail Cartagena.
 *
 * Qué es: una hoja de Google de SOLO LECTURA que se llena sola cada 15 minutos con todas las reservas del producto que entran al
 * sistema (web pagadas, ventas por WhatsApp y llamada) y las ventas que registran los aliados en «Control de disponibilidad».
 * Supabase sigue siendo la fuente de verdad; esta hoja es una copia para que el proveedor tenga su propia base de respaldo.
 *  · Nunca borra filas: si una reserva desaparece del sistema, su fila se queda marcada «Ya no está en el sistema».
 *  · Las pestañas están protegidas: solo la cuenta dueña (la que corre este script) puede escribir. Compartir con el proveedor como LECTOR.
 *
 * Instalación (una sola vez, con la cuenta de Parasail Cartagena que será dueña de la hoja):
 * 1) Crea una hoja nueva en Google Drive (p. ej. «Respaldo Parasail · Parasail Cartagena»).
 * 2) Extensiones → Apps Script: borra lo que haya, pega este archivo completo y guarda.
 * 3) La clave: escríbela abajo en CLAVE_INICIAL (entre las comillas; el mismo valor que PROVIDER_SHEET_SECRET_<PRODUCTO> en Vercel),
 *    guarda, elige la función `configurar` y pulsa ▶ Ejecutar. Después BORRA la clave de CLAVE_INICIAL (deja '') y guarda: queda
 *    guardada aparte, en las propiedades del script (⚙️ Configuración del proyecto → Propiedades del script → SECRET).
 *    API_URL ya viene con la web de Parasail Cartagena y PRODUCT con «parasail». Para otro producto cambia DEFAULT_PRODUCT abajo (parasail o
 *    parasail) ANTES de ejecutar `configurar`, o pon la propiedad PRODUCT. Cada producto usa su propia hoja y su propia clave.
 * 4) Elige la función `instalar` y pulsa ▶ Ejecutar (acepta los permisos). Arma el diseño, trae los datos y programa la
 *    actualización automática cada 15 minutos.
 * 5) Compartir → agrega el correo del proveedor como «Lector». Puede verla, filtrarla, descargarla o hacer una copia; no puede editarla.
 *
 * Para cambiar el diseño: pega la versión nueva y vuelve a ejecutar `instalar` (conserva todas las filas, también las que ya no están
 * en el sistema).
 */
// Solo para el paso 3 de la instalación: pon la clave, ejecuta `configurar` y luego vuelve a dejarla vacía ('').
var CLAVE_INICIAL = '';
var DEFAULT_API_URL = 'https://reservas.parasailcartagena.com/api/provider-sheet';
var DEFAULT_PRODUCT = 'parasail';

var TIMEZONE = 'America/Bogota';
var LOCALE = 'es_CO';
var LAYOUT_VERSION = '2';
var FIRST_ROW = 4; // fila 1: marca · fila 2: actualización · fila 3: encabezados · desde la 4: datos

// Manual de marca de Parasail Cartagena (src/index.css): ocean = franja del logo (azul profundo), coral = acento (azul) con texto blanco.
var BRAND = {
  navy: '#2E3257', ocean: '#00456F', deep: '#015CA2', coral: '#015CA2', sea: '#4DB7CD', sun: '#F7C304', palm: '#9DCE3C',
  cream: '#F5F0E6', creamSoft: '#F7FAFB', white: '#FFFFFF', grey: '#5D6170', greyLight: '#8E909C',
  title: 'Archivo Black', body: 'Instrument Sans'
};

var STATES = {
  confirmed: { label: '🟢 Confirmada', bg: '#E3FBEC', fg: '#0B6B3A' },
  rescheduled: { label: '📅 Reprogramada', bg: '#E0F8FC', fg: '#015CA2' },
  reschedule_requested: { label: '🔄 Cambio solicitado', bg: '#FFF4DB', fg: '#8A5A00' },
  pending: { label: '⏳ Por confirmar', bg: '#FFF4DB', fg: '#8A5A00' },
  completed: { label: '🏁 Realizada', bg: '#E8EDFF', fg: '#2E3257' },
  attended: { label: '✅ Asistió', bg: '#E8EDFF', fg: '#2E3257' },
  no_show: { label: '🚫 No llegó', bg: '#FFE3EA', fg: '#B0123A' },
  cancelled: { label: '❌ Cancelada', bg: '#F2F2F5', fg: '#6B7280', muted: true },
  refunded: { label: '↩️ Reembolsada', bg: '#F2F2F5', fg: '#6B7280', muted: true },
  active: { label: '🟢 Activa', bg: '#E3FBEC', fg: '#0B6B3A' },
  voided: { label: '❌ Anulada', bg: '#F2F2F5', fg: '#6B7280', muted: true },
  removed: { label: '🗑 Ya no está en el sistema', bg: '#F2F2F5', fg: '#9CA3AF', muted: true }
};
// Reservas que aún van a operar (cuentan en «Próximos días»).
var OPERATING = { confirmed: true, rescheduled: true, reschedule_requested: true, pending: true, active: true };

var MONEY = '$#,##0';
var DAY = 'ddd dd/mm/yyyy';
var STAMP = 'dd/mm/yyyy hh:mm';

var TABS = {
  bookings: {
    name: 'Reservas Parasail Cartagena', tab: BRAND.coral, title: 'Reservas',
    unitsKey: 'personas', sums: ['personas', 'total', 'pagado', 'saldo'], oneLabel: 'reserva', manyLabel: 'reservas',
    columns: [
      { key: 'estado', title: 'Estado', width: 190 },
      { key: 'fecha', title: 'Fecha', width: 125, format: DAY },
      { key: 'hora', title: 'Salida', width: 90 },
      { key: 'cliente', title: 'Cliente', width: 190 },
      { key: 'celular', title: 'Celular (WhatsApp)', width: 160, format: '@', link: true },
      { key: 'personas', title: 'Personas', width: 85, format: '0', center: true, bold: true },
      { key: 'detalle', title: 'Adultos · niños · infantes', width: 190 },
      { key: 'alojamiento', title: 'Alojamiento / recogida', width: 210 },
      { key: 'recogida', title: 'Hora de recogida', width: 115 },
      { key: 'canal', title: 'Canal de venta', width: 150 },
      { key: 'total', title: 'Total', width: 110, format: MONEY, right: true },
      { key: 'pagado', title: 'Pagado', width: 110, format: MONEY, right: true },
      { key: 'saldo', title: 'Saldo por cobrar', width: 125, format: MONEY, right: true, bold: true, accent: true },
      { key: 'asistencia', title: 'Asistencia', width: 100 },
      { key: 'original', title: 'Fecha original (si se reprogramó)', width: 150, format: DAY },
      { key: 'creada', title: 'Registrada el', width: 135, format: STAMP },
      { key: 'modificada', title: 'Último cambio', width: 135, format: STAMP },
      { key: 'id', title: 'ID de reserva', width: 270, format: '@' }
    ]
  },
  partners: {
    name: 'Ventas de aliados', tab: BRAND.sea, title: 'Ventas de aliados',
    unitsKey: 'cupos', sums: ['cupos'], oneLabel: 'venta', manyLabel: 'ventas',
    columns: [
      { key: 'estado', title: 'Estado', width: 190 },
      { key: 'fecha', title: 'Fecha', width: 125, format: DAY },
      { key: 'hora', title: 'Salida', width: 90 },
      { key: 'cupos', title: 'Cupos', width: 80, format: '0', center: true, bold: true },
      { key: 'cliente', title: 'Cliente', width: 190 },
      { key: 'alojamiento', title: 'Alojamiento', width: 200 },
      { key: 'contacto', title: 'Contacto', width: 160, format: '@' },
      { key: 'vendedor', title: 'Registró', width: 170 },
      { key: 'nota', title: 'Nota', width: 220 },
      { key: 'creada', title: 'Registrada el', width: 135, format: STAMP },
      { key: 'id', title: 'ID de venta', width: 270, format: '@' }
    ]
  }
};
var DAYS_NAME = 'Próximos días';

/* ============================================================== instalación y menú */

/** Ejecútala una vez (▶): arma el diseño, trae los datos y programa la actualización cada 15 minutos. */
function instalar() {
  // Google pide los permisos con casillas; si alguna quedó sin marcar, esto vuelve a pedirlos TODOS de una vez.
  if (typeof ScriptApp.requireAllScopes === 'function') ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  config(); // falla aquí, con un mensaje claro, si faltan las propiedades
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizar') ScriptApp.deleteTrigger(t);
  });
  PropertiesService.getDocumentProperties().deleteProperty('LAYOUT'); // fuerza a rearmar el diseño
  sincronizar();
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(15).create();
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🪂 Parasail Cartagena').addItem('Actualizar ahora', 'sincronizar').addToUi();
}

/** Paso 3 de la instalación: guarda la clave (y los valores por defecto) en las propiedades del script. */
function configurar() {
  var clave = clean(CLAVE_INICIAL);
  if (clave.length < 24) {
    throw new Error('Escribe la clave en CLAVE_INICIAL (arriba, entre las comillas), guarda y vuelve a ejecutar «configurar». ' +
      'Tiene ' + clave.length + ' caracteres y debe tener mínimo 24: es el mismo valor de PROVIDER_SHEET_SECRET_' + DEFAULT_PRODUCT.toUpperCase() + ' en Vercel.');
  }
  var p = PropertiesService.getScriptProperties();
  p.setProperty('SECRET', clave);
  if (!clean(p.getProperty('API_URL'))) p.setProperty('API_URL', DEFAULT_API_URL);
  if (!clean(p.getProperty('PRODUCT'))) p.setProperty('PRODUCT', DEFAULT_PRODUCT);
  Logger.log('Listo: clave guardada (' + clave.length + ' caracteres). Ahora borra la clave de CLAVE_INICIAL, guarda y ejecuta «instalar».');
}

/** Quita espacios y comillas que se cuelan al copiar y pegar. */
function clean(v) { return String(v || '').trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim(); }

function config() {
  var p = PropertiesService.getScriptProperties();
  // Tolera nombres en minúsculas o con espacios (p. ej. «secret » o «Api_Url»).
  var all = p.getProperties(), byName = {};
  Object.keys(all).forEach(function (k) { byName[k.trim().toUpperCase()] = all[k]; });
  var c = {
    url: clean(byName.API_URL) || DEFAULT_API_URL,
    product: (clean(byName.PRODUCT) || DEFAULT_PRODUCT).toLowerCase(),
    secret: clean(byName.SECRET) || clean(CLAVE_INICIAL)
  };
  if (!/^https:\/\/[^\/]+\/api\/provider-sheet$/.test(c.url)) {
    throw new Error('API_URL no es válida: «' + c.url + '». Debe ser ' + DEFAULT_API_URL + ' (sin espacios ni nada al final).');
  }
  if (['parasail', 'parasail', 'parasail'].indexOf(c.product) < 0) throw new Error('PRODUCT debe ser parasail, parasail o parasail (está «' + c.product + '»).');
  if (c.secret.length < 24) {
    throw new Error(c.secret ? 'La clave (SECRET) tiene ' + c.secret.length + ' caracteres; debe tener mínimo 24 y ser igual a PROVIDER_SHEET_SECRET_' + c.product.toUpperCase() + ' en Vercel.'
      : 'Falta la clave. Escríbela en CLAVE_INICIAL (arriba), guarda, ejecuta «configurar» y luego «instalar». Propiedades encontradas: ' +
        (Object.keys(all).join(', ') || 'ninguna') + '.');
  }
  return c;
}

/* ============================================================== sincronización */

/** Trae la copia del sistema y la escribe. La corre el activador cada 15 minutos (o el menú «Actualizar ahora»). */
function sincronizar() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) return; // otra actualización en curso
  try {
    var c = config();
    var ss = SpreadsheetApp.getActive();
    var res = UrlFetchApp.fetch(c.url + '?product=' + encodeURIComponent(c.product), {
      headers: { Authorization: 'Bearer ' + c.secret }, muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) {
      var code = res.getResponseCode();
      var why = { 401: 'la clave no coincide con PROVIDER_SHEET_SECRET_' + c.product.toUpperCase() + ' de Vercel',
        503: 'falta PROVIDER_SHEET_SECRET_' + c.product.toUpperCase() + ' en Vercel (o no se volvió a desplegar después de crearla)',
        404: 'la web aún no tiene esta función publicada (falta unir los cambios a main y desplegar)' }[code] || ('el sistema respondió ' + code);
      markFailure(ss, why);
      throw new Error('Respaldo: ' + why + '. (' + code + ' ' + res.getContentText().slice(0, 120) + ')');
    }
    var data = JSON.parse(res.getContentText());
    // Primero se leen las filas que ya existen (por el título de cada columna), así un cambio de diseño no pierde nada.
    var kept = { bookings: readExisting(ss, TABS.bookings), partners: readExisting(ss, TABS.partners) };
    var props = PropertiesService.getDocumentProperties();
    var missing = [TABS.bookings.name, TABS.partners.name, DAYS_NAME].some(function (name) { return !ss.getSheetByName(name); });
    if (missing || props.getProperty('LAYOUT') !== LAYOUT_VERSION) {
      buildAll(ss, data.product_name);
      props.setProperty('LAYOUT', LAYOUT_VERSION);
    }
    var bookings = merge(kept.bookings, (data.bookings || []).map(bookingRow));
    var partners = merge(kept.partners, (data.partner_sales || []).map(partnerRow));
    writeRows(ss.getSheetByName(TABS.bookings.name), TABS.bookings, bookings);
    writeRows(ss.getSheetByName(TABS.partners.name), TABS.partners, partners);
    buildDays(ss, bookings, partners);
    markSuccess(ss, data.product_name, bookings.length, partners.length);
  } finally {
    lock.releaseLock();
  }
}

function bookingRow(b) {
  var detail = [plural(b.adults, 'adulto', 'adultos')];
  if (b.children > 0) detail.push(plural(b.children, 'niño', 'niños'));
  if (b.infants > 0) detail.push(plural(b.infants, 'infante', 'infantes'));
  return {
    _state: b.state, estado: label(b.state), fecha: toDay(b.date), hora: b.time, cliente: b.customer, celular: b.phone,
    personas: b.pax, detalle: detail.join(' · '), alojamiento: b.lodging, recogida: b.pickup_time, canal: b.channel,
    total: b.payable_cop, pagado: b.paid_cop, saldo: b.balance_cop, asistencia: b.attendance,
    original: b.original_date ? toDay(b.original_date) : '', creada: toStamp(b.created_at), modificada: toStamp(b.updated_at), id: b.id
  };
}

function partnerRow(s) {
  return {
    _state: s.state, estado: label(s.state), fecha: toDay(s.date), hora: s.time, cupos: s.units, cliente: s.customer,
    alojamiento: s.lodging, contacto: s.contact, vendedor: s.seller, nota: s.note, creada: toStamp(s.created_at), id: s.id
  };
}

/** Une lo que llegó del sistema con lo que ya estaba en la hoja: nada se borra; lo que ya no llega queda marcado. */
function merge(existing, fresh) {
  var seen = {};
  fresh.forEach(function (r) { seen[r.id] = true; });
  Object.keys(existing).forEach(function (id) {
    if (seen[id]) return;
    var r = existing[id];
    r._state = 'removed';
    r.estado = STATES.removed.label;
    fresh.push(r);
  });
  return fresh.sort(function (a, b) {
    var d = time(b.fecha) - time(a.fecha);
    if (d) return d;
    return minutesOf(a.hora) - minutesOf(b.hora) || time(a.creada) - time(b.creada);
  });
}

/** Filas que ya están en la pestaña, por ID, leyendo cada columna por su título. */
function readExisting(ss, spec) {
  var sh = ss.getSheetByName(spec.name);
  var out = {};
  if (!sh || sh.getLastRow() < FIRST_ROW) return out;
  var width = sh.getLastColumn();
  var titles = sh.getRange(FIRST_ROW - 1, 1, 1, width).getValues()[0];
  var keyAt = {};
  spec.columns.forEach(function (c) { keyAt[c.title] = c.key; });
  var values = sh.getRange(FIRST_ROW, 1, sh.getLastRow() - FIRST_ROW + 1, width).getValues();
  values.forEach(function (row) {
    var r = {};
    titles.forEach(function (t, i) { if (keyAt[t]) r[keyAt[t]] = row[i]; });
    var id = String(r.id || '').trim();
    if (!id) return;
    r.id = id;
    r._state = stateFromLabel(r.estado);
    out[id] = r;
  });
  return out;
}

/**
 * Escribe la pestaña agrupada por día: antes de las filas de cada fecha va una fila de «cierre del día» (resaltada) con la fecha,
 * cuántas reservas activas hay, las salidas y los totales del día en sus columnas. Las filas de cierre no tienen ID: al releer la hoja
 * se ignoran, así que nunca se confunden con una reserva. Entre un día y el siguiente queda una fila en blanco.
 */
function writeRows(sh, spec, rows) {
  var n = spec.columns.length;
  var display = withDayHeaders(spec, rows);
  var need = FIRST_ROW + Math.max(display.length, 1) - 1;
  if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
  var area = sh.getRange(FIRST_ROW, 1, sh.getMaxRows() - FIRST_ROW + 1, n);
  area.clearContent().setBackground(null).setFontColor(BRAND.navy).setFontLine('none').setFontStyle('normal').setFontWeight('normal').setFontSize(10);
  sh.setRowHeights(FIRST_ROW, sh.getMaxRows() - FIRST_ROW + 1, 21);
  if (!display.length) {
    sh.getRange(FIRST_ROW, 1).setValue('Aún no hay registros.').setFontColor(BRAND.grey);
    return;
  }
  var values = [], bgs = [], fgs = [], weights = [], zebra = 0;
  display.forEach(function (r) {
    if (r._spacer) {
      values.push(spec.columns.map(function () { return ''; }));
      bgs.push(spec.columns.map(function () { return BRAND.white; }));
      fgs.push(spec.columns.map(function () { return BRAND.navy; }));
      weights.push(spec.columns.map(function () { return 'normal'; }));
      return;
    }
    if (r._header) {
      zebra = 0;
      var hb = r._today ? '#FFE7A8' : '#DCE4FF';
      values.push(spec.columns.map(function (c, j) { return j === 0 ? r._text : r[c.key] === undefined ? '' : r[c.key]; }));
      bgs.push(spec.columns.map(function () { return hb; }));
      fgs.push(spec.columns.map(function (c) { return c.accent ? '#B0123A' : BRAND.navy; }));
      weights.push(spec.columns.map(function () { return 'bold'; }));
      return;
    }
    var st = STATES[r._state] || STATES.confirmed;
    var z = zebra++ % 2 ? BRAND.creamSoft : BRAND.white;
    values.push(spec.columns.map(function (c) { return c.link ? '' : safeText(r[c.key] === undefined ? '' : r[c.key]); }));
    bgs.push(spec.columns.map(function (c) { return c.key === 'estado' ? st.bg : z; }));
    fgs.push(spec.columns.map(function (c) { return c.key === 'estado' ? st.fg : st.muted ? BRAND.greyLight : c.accent ? '#B0123A' : BRAND.navy; }));
    weights.push(spec.columns.map(function (c) { return c.bold || c.key === 'estado' ? 'bold' : 'normal'; }));
  });
  var data = sh.getRange(FIRST_ROW, 1, display.length, n);
  data.setValues(values).setBackgrounds(bgs).setFontColors(fgs).setFontWeights(weights);
  // Celular: texto con enlace a WhatsApp (sin fórmulas, así no depende del idioma de la hoja).
  spec.columns.forEach(function (c, j) {
    if (!c.link) return;
    var rich = display.map(function (r) {
      var text = r._header || r._spacer ? '' : String(r[c.key] || '');
      var digits = text.replace(/\D/g, '');
      var b = SpreadsheetApp.newRichTextValue().setText(text);
      if (digits.length >= 7) b.setLinkUrl('https://wa.me/' + (digits.length === 10 ? '57' + digits : digits));
      return [b.build()];
    });
    sh.getRange(FIRST_ROW, j + 1, display.length, 1).setRichTextValues(rich);
  });
  display.forEach(function (r, i) {
    if (r._spacer) {
      sh.setRowHeight(FIRST_ROW + i, 16);
    } else if (r._header) {
      sh.setRowHeight(FIRST_ROW + i, 30);
      sh.getRange(FIRST_ROW + i, 1).setFontSize(11);
    } else if (r._state === 'removed' || r._state === 'voided') {
      // Las anuladas y las que ya no están en el sistema van tachadas (todas las que no operan ya van en gris).
      sh.getRange(FIRST_ROW + i, 2, 1, n - 1).setFontLine('line-through');
    }
  });
}

/** Inserta una fila de cierre antes de cada fecha (las filas ya vienen ordenadas por fecha). */
function withDayHeaders(spec, rows) {
  var out = [], group = null;
  var today = time(toDay(Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd')));
  function close() {
    if (!group) return;
    var h = group.header, act = group.active, slots = {}, order = [];
    var units = spec.unitsKey;
    act.forEach(function (r) {
      var k = String(r.hora || '');
      if (!(k in slots)) { slots[k] = 0; order.push(k); }
      slots[k] += Number(r[units]) || 0;
    });
    (spec.sums || []).forEach(function (k) { h[k] = act.reduce(function (s, r) { return s + (Number(r[k]) || 0); }, 0); });
    var parts = [dayLabel(group.date) + (time(group.date) === today ? ' · HOY' : '')];
    parts.push(plural(act.length, spec.oneLabel, spec.manyLabel));
    var muted = group.rows.length - act.length;
    if (muted) parts.push(plural(muted, 'anulada/cancelada', 'anuladas/canceladas'));
    if (order.length > 1) {
      order.sort(function (a, b) { return minutesOf(a) - minutesOf(b); });
      parts.push(order.map(function (k) { return k + ': ' + slots[k]; }).join(' · '));
    }
    h._text = parts.join('  ·  ');
    h._today = time(group.date) === today;
    if (out.length) out.push({ _spacer: true }); // espacio entre un día y el siguiente
    out.push(h);
    group.rows.forEach(function (r) { out.push(r); });
  }
  rows.forEach(function (r) {
    var key = r.fecha instanceof Date ? time(r.fecha) : 'sin';
    if (!group || group.key !== key) {
      close();
      group = { key: key, date: r.fecha, header: { _header: true }, rows: [], active: [] };
    }
    group.rows.push(r);
    if (!(STATES[r._state] || {}).muted) group.active.push(r);
  });
  close();
  return out;
}

var DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Fecha → "📅 Sábado 30 de noviembre de 2026". */
function dayLabel(d) {
  if (!(d instanceof Date)) return '📅 Sin fecha';
  return '📅 ' + DIAS[d.getDay()] + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()] + ' de ' + d.getFullYear();
}

/* ============================================================== diseño */

function buildAll(ss, productName) {
  if (ss.getSpreadsheetTimeZone() !== TIMEZONE) ss.setSpreadsheetTimeZone(TIMEZONE);
  if (ss.getSpreadsheetLocale() !== LOCALE) ss.setSpreadsheetLocale(LOCALE);
  var order = 0;
  [TABS.bookings, TABS.partners].forEach(function (spec) {
    var sh = ss.getSheetByName(spec.name) || ss.insertSheet(spec.name, order);
    order++;
    buildTab(sh, spec, productName);
  });
  var days = ss.getSheetByName(DAYS_NAME) || ss.insertSheet(DAYS_NAME, 0);
  days.setTabColor(BRAND.sun);
  protect(days);
  // La hoja en blanco con la que nace el archivo sobra.
  var blank = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);
  ss.setActiveSheet(days);
}

function buildTab(sh, spec, productName) {
  var n = spec.columns.length;
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  if (sh.getMaxColumns() > n) sh.deleteColumns(n + 1, sh.getMaxColumns() - n);
  var filter = sh.getFilter();
  if (filter) filter.remove();
  sh.getRange(1, 1, sh.getMaxRows(), n).breakApart();
  sh.clear();
  sh.getRange(1, 1, sh.getMaxRows(), n).setFontFamily(BRAND.body).setFontSize(10).setVerticalAlignment('middle').setFontColor(BRAND.navy);
  banner(sh, n, spec.title + ' · ' + productName);
  var head = sh.getRange(FIRST_ROW - 1, 1, 1, n);
  head.setValues([spec.columns.map(function (c) { return c.title; })])
    .setBackground(BRAND.navy).setFontColor(BRAND.cream).setFontWeight('bold').setWrap(true).setHorizontalAlignment('center');
  spec.columns.forEach(function (c, i) {
    sh.setColumnWidth(i + 1, c.width);
    if (c.accent) sh.getRange(FIRST_ROW - 1, i + 1).setBackground(BRAND.coral).setFontColor(BRAND.white);
    var col = sh.getRange(FIRST_ROW, i + 1, sh.getMaxRows() - FIRST_ROW + 1, 1);
    if (c.format) col.setNumberFormat(c.format);
    if (c.right) col.setHorizontalAlignment('right');
    if (c.center) col.setHorizontalAlignment('center');
    if (c.bold || c.key === 'estado') col.setFontWeight('bold');
  });
  sh.setRowHeight(FIRST_ROW - 1, 42);
  sh.setFrozenRows(FIRST_ROW - 1);
  sh.getRange(FIRST_ROW - 1, 1, sh.getMaxRows() - FIRST_ROW + 2, n).createFilter();
  sh.setTabColor(spec.tab);
  protect(sh);
}

/** Fila 1: logo + título con la marca. Fila 2: estado de la actualización. */
function banner(sh, n, title) {
  sh.setRowHeight(1, 78);
  sh.setRowHeight(2, 26);
  sh.getRange(1, 1, 1, n).setBackground(BRAND.ocean);
  putLogo(sh);
  sh.getRange(1, 2, 1, n - 1).merge().setValue('Parasail Cartagena  ·  ' + title)
    .setFontFamily(BRAND.title).setFontSize(22).setFontColor(BRAND.white).setVerticalAlignment('middle');
  sh.getRange(2, 1, 1, n).merge().setBackground(BRAND.cream).setFontColor(BRAND.navy).setFontSize(9).setFontFamily(BRAND.body)
    .setValue('Respaldo de solo lectura · se actualiza solo cada 15 minutos.');
}

/**
 * Logo blanco «Parasail Cartagena» sobre la franja azul (celda A1). Se descarga con la misma conexión que los datos y se pega como
 * imagen (no con =IMAGE(), que depende de que los servidores de Google alcancen la web). Solo se pega si la pestaña aún no lo tiene.
 */
function putLogo(sh) {
  if (sh.getImages().length) return;
  sh.setColumnWidth(1, 190); // la columna A mide lo mismo en todas las pestañas
  try {
    var m = /^(https:\/\/[^\/]+)/.exec(config().url);
    if (!m) return;
    var res = UrlFetchApp.fetch(m[1] + '/brand/sheet-logo-white.png', { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return;
    var img = sh.insertImage(res.getBlob().setName('logo-parasail.png'), 1, 1);
    var h = 70; // la fila 1 mide 78 px
    var w = Math.round(h * img.getWidth() / img.getHeight());
    img.setHeight(h).setWidth(w).setAnchorCellXOffset(Math.max(4, Math.round((190 - w) / 2))).setAnchorCellYOffset(4);
  } catch (e) {
    console.warn('No se pudo poner el logo: ' + e); // el logo es decorativo: nunca frena el respaldo
  }
}

/** Solo la cuenta dueña (la que corre el script) puede escribir. Quien tenga permiso de edición no puede tocar las celdas. */
function protect(sh) {
  if (sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) return;
  var p = sh.protect().setDescription('Respaldo automático: no se edita a mano.');
  var me = Session.getEffectiveUser();
  p.addEditor(me);
  p.removeEditors(p.getEditors().filter(function (u) { return u.getEmail() !== me.getEmail(); }));
  if (p.canDomainEdit()) p.setDomainEdit(false);
}

function markSuccess(ss, productName, nBookings, nPartners) {
  var when = Utilities.formatDate(new Date(), TIMEZONE, "dd/MM/yyyy 'a las' h:mm a");
  var text = '✅ Actualizada el ' + when + ' · ' + plural(nBookings, 'reserva', 'reservas') + ' de Parasail Cartagena · ' +
    plural(nPartners, 'venta de aliados', 'ventas de aliados') + ' · Solo lectura, se actualiza sola cada 15 minutos.';
  [TABS.bookings.name, TABS.partners.name, DAYS_NAME].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh) sh.getRange(2, 1).setValue(text).setFontColor(BRAND.navy);
  });
}

function markFailure(ss, why) {
  var when = Utilities.formatDate(new Date(), TIMEZONE, 'dd/MM/yyyy h:mm a');
  [TABS.bookings.name, TABS.partners.name, DAYS_NAME].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh && sh.getLastRow() >= 2) sh.getRange(2, 1).setValue('⚠️ No se pudo actualizar (' + when + '): ' + why + '. Los datos de abajo son los de la última actualización.').setFontColor('#B0123A');
  });
}

/* ============================================================== pestaña «Próximos días» */

/**
 * Desde hoy, por día y salida: personas de Parasail Cartagena, cupos de aliados y saldo por cobrar. Productos con varias salidas al día
 * (la parasail: 5:30 y 6:30 a. m., 4:00 y 5:30 p. m.) salen en filas separadas. Se rearma completa en cada actualización.
 */
function buildDays(ss, bookings, partners) {
  var sh = ss.getSheetByName(DAYS_NAME);
  var n = 6;
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  if (sh.getMaxColumns() > n) sh.deleteColumns(n + 1, sh.getMaxColumns() - n);
  sh.getRange(1, 1, sh.getMaxRows(), n).breakApart();
  sh.clear();
  sh.getRange(1, 1, sh.getMaxRows(), n).setFontFamily(BRAND.body).setFontSize(10).setVerticalAlignment('middle').setFontColor(BRAND.navy);
  banner(sh, n, 'Próximos días');
  [190, 110, 150, 150, 130, 160].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });

  var today = time(toDay(Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd')));
  var slots = {};
  function slot(d, hora) {
    var k = time(d) + '|' + hora;
    return slots[k] || (slots[k] = { date: d, hora: String(hora || ''), mc: 0, partners: 0, balance: 0, n: 0 });
  }
  bookings.forEach(function (r) {
    if (!OPERATING[r._state] || !(r.fecha instanceof Date) || time(r.fecha) < today) return;
    var x = slot(r.fecha, r.hora);
    x.mc += Number(r.personas) || 0;
    x.balance += Number(r.saldo) || 0;
    x.n++;
  });
  partners.forEach(function (r) {
    if (!OPERATING[r._state] || !(r.fecha instanceof Date) || time(r.fecha) < today) return;
    slot(r.fecha, r.hora).partners += Number(r.cupos) || 0;
  });
  var list = Object.keys(slots).map(function (k) { return slots[k]; })
    .sort(function (a, b) { return time(a.date) - time(b.date) || minutesOf(a.hora) - minutesOf(b.hora); });
  var totalPax = 0, totalBalance = 0, totalN = 0;
  list.forEach(function (x) { totalPax += x.mc + x.partners; totalBalance += x.balance; totalN += x.n; });

  // Indicadores.
  var kpis = [
    ['Reservas de Parasail Cartagena por operar', totalN, '0'],
    ['Personas por operar (Parasail Cartagena + aliados)', totalPax, '0'],
    ['Saldo por cobrar a clientes de Parasail Cartagena', totalBalance, MONEY]
  ];
  kpis.forEach(function (k, i) {
    var r = 4 + i;
    sh.getRange(r, 1, 1, 4).merge().setValue(k[0]).setFontWeight('bold');
    sh.getRange(r, 5, 1, 2).merge().setValue(k[1]).setNumberFormat(k[2]).setFontWeight('bold').setFontSize(13).setHorizontalAlignment('right');
    sh.getRange(r, 1, 1, n).setBackground(i === 2 ? '#FFE3EA' : BRAND.creamSoft);
    sh.setRowHeight(r, 30);
  });
  sh.getRange(6, 5).setFontColor('#B0123A');

  var head = 8;
  sh.getRange(head, 1, 1, n).setValues([['Fecha', 'Salida', 'Personas Parasail Cartagena', 'Cupos de aliados', 'Total personas', 'Saldo por cobrar']])
    .setBackground(BRAND.navy).setFontColor(BRAND.cream).setFontWeight('bold').setHorizontalAlignment('center').setWrap(true);
  sh.getRange(head, n).setBackground(BRAND.coral).setFontColor(BRAND.white);
  sh.setRowHeight(head, 34);
  if (!list.length) {
    sh.getRange(head + 1, 1, 1, n).merge().setValue('No hay salidas programadas desde hoy.').setFontColor(BRAND.grey);
  } else {
    // El color de fondo cambia con cada día (no con cada salida), para leer de un vistazo qué salidas son del mismo día.
    var band = -1, last = null;
    var bgs = list.map(function (x) {
      if (time(x.date) !== last) { band++; last = time(x.date); }
      var z = time(x.date) === today ? '#FFF0CC' : band % 2 ? BRAND.creamSoft : BRAND.white; // hoy en amarillo sol
      return [z, z, z, z, z, z];
    });
    var values = list.map(function (x) { return [x.date, x.hora, x.mc, x.partners, x.mc + x.partners, x.balance]; });
    sh.getRange(head + 1, 1, values.length, n).setValues(values.map(function (v) { return v.map(safeText); })).setBackgrounds(bgs);
    sh.getRange(head + 1, 1, values.length, 1).setNumberFormat(DAY).setFontWeight('bold');
    sh.getRange(head + 1, 2, values.length, 4).setNumberFormat('0').setHorizontalAlignment('center');
    sh.getRange(head + 1, 2, values.length, 1).setNumberFormat('@');
    sh.getRange(head + 1, 5, values.length, 1).setFontWeight('bold');
    sh.getRange(head + 1, 6, values.length, 1).setNumberFormat(MONEY).setHorizontalAlignment('right').setFontWeight('bold').setFontColor('#B0123A');
  }
  sh.setFrozenRows(head);
}

/* ============================================================== utilidades */

function label(state) { return (STATES[state] || STATES.confirmed).label; }

function stateFromLabel(text) {
  for (var k in STATES) if (STATES[k].label === text) return k;
  return 'confirmed';
}

/** "2026-11-20" → fecha a medianoche (zona de la hoja). */
function toDay(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : iso || '';
}

function toStamp(iso) { return iso ? new Date(iso) : ''; }

function time(v) { return v instanceof Date ? v.getTime() : 0; }

/** "5:30 a. m." → 330 · "4:00 p. m." → 960 (para ordenar las salidas de un mismo día). */
function minutesOf(hora) {
  var m = /(\d{1,2}):(\d{2})\s*([ap])/i.exec(String(hora || ''));
  if (!m) return 9999;
  var h = Number(m[1]) % 12 + (m[3].toLowerCase() === 'p' ? 12 : 0);
  return h * 60 + Number(m[2]);
}

function plural(n, one, many) { n = Number(n) || 0; return n + ' ' + (n === 1 ? one : many); }

/** Los datos del cliente vienen de formularios: lo que empieza por = + - @ se fuerza a texto para que la hoja no lo tome como fórmula. */
function safeText(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}
