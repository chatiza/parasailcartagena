import { CHANNEL_LABEL } from '../lib/channel.js'
/**
 * Etiquetas en español y tonos de color para los estados del dashboard.
 *
 * UN COLOR = UN SIGNIFICADO, en todos los módulos (reservas, pagos, cotizaciones, recepción, proveedores…):
 *  · success (verde)  → listo: pagado, confirmado, asistió, vendido, aprobado.
 *  · warning (amarillo) → esperando a alguien: por confirmar, debe plata, por aprobar, por verificar, por liquidar, abierta.
 *  · danger (rojo)    → urgente, atrasado o falló: vencida, no asistió, rechazado, falló, pagó y nadie lo ha confirmado.
 *  · info (azul)      → solo para saber: vista por el cliente, reprogramada, en curso.
 *  · neutral (gris)   → cerrado, ya no pide nada: cancelada, anulada, finalizada, reembolsada.
 * La misma palabra lleva el mismo color en todas partes («Confirmada» siempre verde). labels.test.ts lo vigila.
 */
export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'

type Dict = Record<string, { label: string; tone: Tone }>

export const BOOKING_STATUS: Dict = {
  pending_confirmation: { label: 'Por confirmar', tone: 'warning' },
  confirmed: { label: 'Confirmada', tone: 'success' },
  reschedule_requested: { label: 'Reprogramación solicitada', tone: 'warning' },
  rescheduled: { label: 'Reprogramada', tone: 'info' }, // estado antiguo: ya no se usa (una reprogramada sigue «Confirmada»); se conserva para mostrar datos viejos
  cancelled: { label: 'Cancelada', tone: 'neutral' },
  completed: { label: 'Finalizada', tone: 'neutral' },
}
export const PAYMENT_STATUS: Dict = {
  pending: { label: 'Pendiente de pago', tone: 'warning' },
  partial: { label: 'Pago parcial', tone: 'warning' },
  paid: { label: 'Pagada', tone: 'success' },
  in_verification: { label: 'Pago en verificación', tone: 'warning' },
  partial_refund: { label: 'Reembolso parcial', tone: 'info' },
  refunded: { label: 'Reembolsada', tone: 'neutral' },
  // El dinero de una actividad cancelada se usó en otra del mismo cliente (no es reembolso ni pago nuevo).
  transferred: { label: 'Saldo trasladado', tone: 'info' },
  partial_transfer: { label: 'Saldo trasladado en parte', tone: 'info' },
}
/** Por qué no se realizó (o se canceló) una actividad. «uncategorized» = cancelaciones anteriores sin motivo clasificado. */
export const CANCEL_CATEGORY: Dict = {
  weather: { label: 'No realizada por clima', tone: 'info' },
  operator: { label: 'Cancelada por el operador', tone: 'warning' },
  client: { label: 'Cancelada por el cliente', tone: 'neutral' },
  logistics: { label: 'No realizada por problemas operativos o logísticos', tone: 'warning' },
  other: { label: 'Cancelada por otro motivo', tone: 'neutral' },
  uncategorized: { label: 'Sin clasificar', tone: 'neutral' },
}
/** Nombre corto de cada motivo (botones y tablas). */
export const CANCEL_CATEGORY_SHORT: Record<string, string> = {
  weather: 'Clima', operator: 'Operador', client: 'Cliente', logistics: 'Operativo / logístico', other: 'Otro motivo', uncategorized: 'Sin clasificar',
}
export const ATTENDANCE: Dict = {
  pending: { label: 'Pendiente', tone: 'neutral' },
  attended: { label: 'Asistió', tone: 'success' },
  no_show: { label: 'No asistió', tone: 'danger' },
  incident: { label: 'Incidencia operativa', tone: 'warning' },
}
export const LEDGER_STATUS: Dict = {
  initiated: { label: 'Iniciado', tone: 'neutral' },
  approved: { label: 'Aprobado', tone: 'success' },
  rejected: { label: 'Rechazado', tone: 'danger' },
  pending_verification: { label: 'Por verificar', tone: 'warning' },
  expired: { label: 'Vencido', tone: 'neutral' },
}
export const RECEIVED_BY: Record<string, string> = { us: 'Nosotros', provider: 'Proveedor', owner: 'Dueño de la embarcación' }
export const LEDGER_KIND: Record<string, string> = { online: 'En línea', manual: 'Manual', refund: 'Reembolso' }
export const APPROVAL: Dict = {
  pending: { label: 'Por aprobar', tone: 'warning' },
  approved: { label: 'Aprobada', tone: 'success' },
  rejected: { label: 'Rechazada', tone: 'danger' },
  not_required: { label: 'Registrada', tone: 'neutral' },
}
export const COMMISSION_STATUS: Dict = {
  none: { label: 'Sin comisión', tone: 'neutral' },
  pending: { label: 'Por liquidar', tone: 'warning' },
  in_settlement: { label: 'En liquidación', tone: 'info' },
  paid: { label: 'Pagada', tone: 'success' },
  void: { label: 'Anulada', tone: 'neutral' },
}
export const SETTLEMENT_STATUS: Dict = {
  draft: { label: 'Borrador', tone: 'warning' },
  paid: { label: 'Pagada', tone: 'success' },
  void: { label: 'Anulada', tone: 'neutral' },
}

/** Único producto de la web. Lo opera Marine Parasail. */
export const EXPERIENCES: Record<string, string> = { parasail: 'Parasail' }
/** Ventas manuales fuera del catálogo de la web (no se ofrecen en los filtros: solo se usan para mostrar la etiqueta). */
export const MANUAL_EXPERIENCES: Record<string, string> = { otro: 'Otros planes (venta manual)', hotel: 'Hotel' }
export const SALE_CHANNEL: Record<string, string> = { web: 'Web', whatsapp: 'WhatsApp', call: 'Llamada' }
export const expLabel = (id: string, plan?: string | null, hotel?: string | null): string => (plan || hotel ? [plan, hotel].filter(Boolean).join(' · ') : (EXPERIENCES[id] ?? MANUAL_EXPERIENCES[id] ?? id))
export const SLOTS: Record<string, string> = { morning: 'Mañana', morning_0530: 'Mañana', morning_0630: 'Mañana', morning_0900: 'Mañana', morning_1100: 'Mañana', afternoon: 'Tarde', afternoon_1400: 'Tarde', afternoon_1600: 'Tarde', afternoon_1730: 'Tarde', sunset: 'Atardecer', night: 'Noche' }
/** Horarios de la web por experiencia (id → hora). Iguales a src/config/experiences.ts y a la base (valid_slot, inventory_slot_time). */
export const SLOT_TIME: Record<string, Record<string, string>> = {
  parasail: { morning_0900: '9:00 a. m.', morning_1100: '11:00 a. m.', afternoon_1400: '2:00 p. m.', afternoon_1600: '4:00 p. m.' },
}
/** Horarios que se pueden elegir para una experiencia de la web: [id, texto]. */
/** Salidas que hoy se pueden elegir (SLOT_TIME conserva también las antiguas para mostrar bien las reservas ya hechas). */
const RETIRED_SLOTS: Record<string, string[]> = {}
/** Con `current`, una salida retirada que la reserva todavía tiene se conserva en la lista (para que el panel no muestre otra hora distinta de la guardada). */
export const slotOptions = (experienceId: string, current?: string | null): [string, string][] =>
  Object.entries(SLOT_TIME[experienceId] ?? {}).filter(([k]) => k === current || !RETIRED_SLOTS[experienceId]?.includes(k))
/** Solo la hora de un horario de la web («5:00 p. m.»), para las listas (sin la aclaración de la recogida). Vacío si no se conoce. */
export const slotClock = (experienceId: string, slotId: string | null | undefined): string => (slotId ? (SLOT_TIME[experienceId]?.[slotId]?.split(' (')[0] ?? '') : '')
/** «5:00 p. m.» para un horario de la web; para una venta manual, la hora «HH:MM» ya escrita. */
export const slotText = (experienceId: string, slotId: string | null | undefined): string => (slotId ? (SLOT_TIME[experienceId]?.[slotId] ?? SLOTS[slotId] ?? slotId) : '')
export const ROLES: Record<string, string> = { admin: 'Administrador', advisor: 'Asesor (vendedor)', provider: 'Proveedor (operación)', availability: 'Control de disponibilidad', driver: 'Conductor' }

export const PAY_METHODS: Record<string, string> = { efectivo: 'Efectivo', transferencia: 'Transferencia', nequi: 'Nequi', datafono: 'Datáfono', otro: 'Otro', bold: 'Bold', wompi: 'Wompi' }

export const CHANGE_KINDS: Record<string, string> = {
  weather_reschedule: 'Fecha u horario · por clima',
  client_reschedule: 'Fecha u horario · lo pide el cliente',
  provider_reschedule: 'Fecha u horario · lo decide el proveedor',
  client_cancel: 'Cancelación por el cliente',
  provider_cancel: 'Cancelación por el proveedor',
  no_show: 'Inasistencia',
  experience_change: 'Cambio de experiencia',
  data_correction: 'Corrección de datos',
  admin_reschedule: 'Fecha u horario · cambio del administrador',
  other: 'Otra incidencia',
}

/** Origen de una venta web. Las reservas nuevas guardan el canal (ver src/lib/channel.ts); las viejas, solo utm_source o el clic. */
export const SOURCES: Record<string, string> = { ...CHANNEL_LABEL, facebook: 'Facebook / Instagram', google: 'Google', directo: 'Directo / sin rastro', ig: 'Instagram', fb: 'Facebook' }

/** Mensajes para los códigos de error estables de la API. */
export const ERRORS: Record<string, string> = {
  // Copiloto · Etapa 3: cambios en el panel y tareas
  unknown_operation: 'Copiloto no puede hacer ese cambio. Hazlo desde el panel.',
  invalid_text: 'Escribe la tarea (de 3 a 300 letras).',
  user_not_found: 'Esa persona no está activa en el equipo comercial.',
  already_done: 'Esa tarea ya estaba hecha.',
  not_done: 'Esa tarea no estaba hecha.',
  // Cotizaciones (Nueva venta → Cotizar)
  invalid_photo: 'No pudimos abrir ese archivo como foto. Prueba con otra imagen (JPG, PNG, HEIC del iPhone, WebP…).',
  photo_too_large: 'La foto pesa demasiado. Intenta de nuevo o prueba con otra imagen.',
  photo_upload_failed: 'No se pudo guardar la foto. Intenta de nuevo en un momento.',
  past_date: 'La fecha de un producto ya pasó. Elige una fecha de hoy en adelante.',
  invalid_email: 'El correo no es válido.',
  invalid_message: 'La nota para el cliente es muy larga (máx. 1.000 letras).',
  invalid_notes: 'La nota interna es muy larga (máx. 500 letras).',
  invalid_valid_until: 'La vigencia debe ser de hoy en adelante (máx. 1 año).',
  quote_items_required: 'Agrega al menos un producto (hasta 20).',
  invalid_item: 'Revisa los productos de la cotización.',
  invalid_description: 'El detalle de un producto es muy largo (máx. 500 letras).',
  invalid_deposit: 'Lo que paga para confirmar debe ser mayor que 0 y no superar el total.',
  quote_closed: 'Esta cotización ya se vendió o se anuló.',
  pay_plan_failed: 'La cotización se guardó, pero no su forma de pago «Todo en la actividad»: falta aplicar la actualización de la base (aplicar-formas-de-pago.sql). Avísale al administrador.',
  invalid_pay_plan: 'Forma de pago no válida.',
  onsite_no_show: 'Este cliente no llegó a una reserva en los últimos 12 meses: no puede reservar sin pagar. La cotización quedó guardada; elige «Abono» o «Solo comisión».',
  onsite_not_allowed: 'Un producto de la cotización no se reserva sin pagar (o pasa del máximo de personas). La cotización quedó guardada; elige «Abono» o «Solo comisión».',
  already_paid_online: 'El cliente ya pagó en línea: no se puede pasar a «Todo en la actividad».',
  quote_paid_online: 'El cliente ya pagó en línea: confirma la venta (no se edita ni se anula).',
  quote_date_passed: 'La fecha de un producto o del viaje ya pasó: usa «Editar» para cambiarla y elegir la vigencia.',
  quote_not_cancelled: 'Esta cotización no está anulada.',
  quote_item_date_required: 'Cada producto necesita fecha para confirmar la venta. Edita la cotización.',
  quote_sold: 'Esta cotización ya es venta: no se puede eliminar.',
  quote_bookings_locked: 'No se eliminó nada: una de sus reservas tiene la comisión liquidada, es de un mes cerrado o tiene dinero trasladado.',
  quote_not_yours: 'Esta cotización es de otra persona: solo quien la creó o el administrador puede tocarla.',
  prospect_not_yours: 'Este potencial no es tuyo: solo lo atiende quien lo tiene asignado (el administrador asigna los que no tienen dueño).',
  quote_payment_in_progress: 'El cliente abrió el pago hace menos de 35 min. Anúlala o espera a que venza el link.',
  quote_expired: 'Cotización vencida: extiende la vigencia para enviarla.',
  // «Perdido» con su motivo (mark_prospect_lost)
  invalid_reason: 'Elige por qué se perdió.',
  prospect_won: 'Este potencial ya está vendido: no se puede marcar perdido.',
  already_owned: 'Este potencial ya lo atiende otra persona. Si hace falta, el administrador te lo puede pasar.',
  prospect_closed: 'Este potencial ya está cerrado.',
  invalid_owner: 'Elige a alguien del equipo de ventas.',
  // Estadía del cliente en Cartagena (set_customer_stay)
  stay_before_arrival: 'La salida de Cartagena es antes de la llegada (o de su actividad): revisa las fechas.',
  // Vender desde un potencial (link_prospect)
  not_a_sale: 'Esa reserva no es una venta confirmada (no está pagada o está anulada): el potencial no se puede pasar a Vendidos con ella.',
  quote_just_sent: 'Ya se envió hace menos de un minuto.',
  // Envío de la cotización por WhatsApp en 4 pasos (quote_wa_step y POST /api/admin/quotes/:id/send).
  invalid_input: 'Datos del envío no válidos. Recarga la página e inténtalo de nuevo.',
  quote_not_sold: 'El PDF actualizado se envía cuando la cotización ya es venta.',
  site_url_missing: 'Falta SITE_URL en Vercel: sin el enlace no se puede enviar la cotización.',
  db_unavailable: 'No se pudo registrar el envío. Inténtalo de nuevo en un momento.',
  // Comunicación → Campañas
  campaign_changed: 'La lista cambió desde la vista previa. Calcula la vista previa otra vez.',
  campaign_empty: 'Nadie recibiría esta campaña con esos filtros.',
  campaign_name_required: 'Ponle un nombre a la campaña (2 a 80 letras).',
  campaign_not_sending: 'La campaña no está enviando.',
  campaign_not_paused: 'La campaña no está en pausa.',
  campaign_closed: 'La campaña ya terminó o fue cancelada.',
  template_blocked: 'Esa plantilla no sirve para campañas: debe ser de Marketing y estar aprobada por Meta.',
  template_not_found: 'Superchat no encuentra esa plantilla.',
  superchat_inbox_failed: 'Superchat no creó el buzón. Revisa la llave o créalo en Superchat.',
  invalid_inbox: 'El ID del buzón no es válido (empieza por ib_).',
  inbox_not_found: 'Superchat no tiene un buzón con ese ID.',
  invalid_label: 'El ID de la etiqueta no es válido (empieza por la_).',
  label_not_found: 'Superchat no tiene una etiqueta con ese ID.',
  inbox_not_configured: 'Primero conecta el buzón de campañas.',
  pace_invalid: 'Revisa el ritmo: minutos (5 o más), tandas y hora de inicio (máx. 60 días).',
  template_positions_mismatch: 'La plantilla nueva debe tener el mismo número de comodines que la de la campaña.',
  variables_incomplete: 'Falta decir de dónde sale alguna variable de la plantilla.',
  missing_variables: 'A ese contacto le falta un dato de la plantilla y no hay texto de respaldo.',
  consent_source_required: 'Escribe dónde autorizaron los contactos (formulario, reserva, feria…).',
  too_many_contacts: 'La base tiene demasiados contactos para una sola campaña (máx. 50.000).',
  superchat_unavailable: 'Superchat no respondió. Intenta de nuevo en un momento.',
  superchat_webhook_failed: 'Superchat no creó la conexión de avisos. Revisa la llave de la API.',
  site_not_configured: 'Falta el dominio del sitio (SITE_URL en Vercel).',
  days_required: 'Elige al menos un día de envío.',
  hours_invalid: 'La hora final debe ser después de la inicial.',
  confirmation_required: 'Escribe ELIMINAR para confirmar.',
  no_advisor: 'No hay número de asesor configurado (ADVISOR_WHATSAPP).',
  unauthorized: 'Tu sesión venció. Inicia sesión de nuevo.',
  no_role: 'Tu cuenta no tiene un rol activo. Pide al administrador que la habilite.',
  forbidden: 'No tienes permiso para hacer esto.',
  csrf: 'La solicitud fue rechazada por seguridad. Recarga la página.',
  invalid_credentials: 'Correo o contraseña incorrectos.',
  too_many_attempts: 'Demasiados intentos. Espera unos minutos.',
  dashboard_not_configured: 'El panel no está configurado en el servidor (falta SUPABASE_ANON_KEY).',
  storage_error: 'La base de datos no respondió. Intenta de nuevo.',
  not_found: 'No se encontró el registro.',
  already_marked: 'Esta venta ya está marcada como «Perdida por el operador».',
  invalid_category: 'Elige el motivo de la cancelación.',
  detail_required: 'Describe el motivo (mínimo 5 letras).',
  auto_cancelled: 'Esta reserva se canceló sola (pago en línea vencido): no fue una venta y no lleva motivo.',
  origin_not_cancelled: 'Primero registra la actividad como no realizada o cancelada, con su motivo.',
  destination_not_active: 'La actividad que recibe el saldo debe estar activa (no cancelada).',
  different_customer: 'Solo se traslada a otra actividad del mismo cliente (mismo celular o misma compra).',
  transfer_exceeds_paid: 'El valor es mayor a lo que el cliente tiene pagado en esta actividad.',
  transfer_provider_money: 'Parte de ese dinero lo cobró el proveedor: solo pasa a otra actividad del mismo proveedor (a otra, solo lo que recibimos nosotros).',
  transfer_exceeds_balance: 'El valor es mayor al saldo pendiente de la actividad que lo recibe. Elige «Sumar al valor» o traslada menos.',
  transfer_in_use: 'Ese dinero ya se usó en la otra actividad (se reembolsó o se volvió a trasladar): deshaz eso primero.',
  already_voided: 'Este traslado ya estaba anulado.',
  has_transfers: 'El dinero de esta reserva se trasladó a otra actividad: anula el traslado antes de reactivarla.',
  invalid_data: 'Revisa los datos: hay un campo inválido.',
  invalid_provider: 'Elige una pasarela válida: Bold o Wompi.',
  waba_not_found: 'Superchat no devolvió la cuenta de WhatsApp Business del canal (revisa SUPERCHAT_CHANNEL_ID).',
  superchat_channel_not_configured: 'Falta SUPERCHAT_CHANNEL_ID en Vercel.',
  template_create_failed: 'Superchat no aceptó la plantilla. Revisa Auditoría → Errores de integración o créala a mano en Superchat.',
  site_url_not_configured: 'Falta SITE_URL en Vercel.',
  already_attributed: 'Esa venta ya tiene anuncio de origen: no se puede marcar como «otros».',
  reason_required: 'Escribe el motivo (mínimo 3 letras).',
  already_paid: 'Esta reserva ya figura pagada. Actualiza para verla.',
  not_confirmable: 'Esta reserva no se puede confirmar así: el pago no está pendiente.',
  comment_required: 'Escribe un comentario para rechazar.',
  period_closed: 'Ese mes está cerrado. Solo el administrador puede autorizar una corrección.',
  amount_exceeds_balance: 'El abono no puede superar el valor de la venta.',
  invalid_kind: 'Elige si es un tour o un hotel.',
  invalid_channel: 'Elige si fue por WhatsApp o llamada.',
  invalid_name: 'Escribe el nombre y el apellido.',
  invalid_phone: 'El número de celular no es válido.',
  contact_required: 'Escribe el celular del cliente o, si no muestra su número, su usuario de WhatsApp.',
  invalid_url: 'El enlace no es válido: debe empezar por https://.',
  invalid_percent: 'El porcentaje va de 0 a 50 (con hasta 2 decimales).',
  duplicate_rate: 'Hay dos reglas iguales (mismo asesor y mismo producto): deja solo una.',
  month_not_over: 'Ese mes aún no termina: se cierra cuando acabe.',
  commissions_closed: 'Las comisiones de ese mes ya están cerradas.',
  nothing_to_close: 'En ese mes no hay ventas de asesores ni metas: no hay nada que cerrar.',
  commissions_paid: 'Ya hay comisiones pagadas en ese mes: no se puede reabrir.',
  referrals_off: 'El programa de referidos está apagado: el administrador lo enciende en Postventa → Referidos.',
  referral_not_found: 'Ese código de referido no existe o está desactivado. Revisa que esté bien escrito.',
  self_referral: 'Ese código es del mismo cliente: el código es para recomendar a otras personas.',
  not_new_customer: 'El código de referido es para clientes nuevos y esta persona ya compró antes (o ya la refirió alguien).',
  already_referred: 'Esa venta ya tiene un código de referido.',
  referral_sale_required: 'El código se pone sobre una venta en pie (confirmada, reprogramada o realizada).',
  referral_not_earned: 'El premio se paga cuando el amigo ya viajó (su experiencia pasó y asistió).',
  ai_off: 'El asistente de ventas con IA está apagado: el administrador lo enciende en Ajustes → Asistente IA.',
  ai_limit: 'Llegaste al tope de sugerencias de hoy. Mañana se renueva (el administrador lo puede subir en Ajustes → Asistente IA).',
  ai_not_configured: 'Falta la llave de la API de Anthropic en Vercel (ANTHROPIC_API_KEY). Ver Ajustes → Asistente IA.',
  ai_key_invalid: 'La llave de la API de Anthropic no sirve o no tiene permiso. Revísala en Vercel (ANTHROPIC_API_KEY).',
  ai_busy: 'El asistente está ocupado en este momento. Intenta de nuevo en un minuto.',
  ai_unavailable: 'El asistente no respondió a tiempo. Intenta de nuevo.',
  ai_failed: 'El asistente no pudo responder. Si sigue pasando, revisa los créditos de la cuenta de Anthropic.',
  ai_refused: 'El asistente no quiso redactar esta respuesta. Escríbela tú o intenta con otra indicación.',
  ai_invalid: 'El asistente respondió algo que no se pudo leer. Intenta de nuevo.',
  invalid_limit: 'El tope va de 1 a 500 por persona al día.',
  copilot_off: 'Copiloto está apagado: el administrador lo enciende en Ajustes → Asistente IA.',
  copilot_limit: 'Llegaste al tope de preguntas a Copiloto de hoy. Mañana se renueva (el administrador lo puede subir en Ajustes → Asistente IA).',
  ai_timeout: 'Copiloto tardó demasiado buscando la respuesta. Pregúntale algo más puntual (un día, un producto o un cliente).',
  superchat_failed: 'Superchat no respondió bien. Intenta de nuevo en un momento.',
  superchat_busy: 'Superchat pidió esperar un momento. Intenta de nuevo en unos segundos.',
  // Origen del Lead (Anuncios → Ventas)
  lead_origin_not_configured: 'Falta configurar el atributo «Origen del Lead»: agrega SUPERCHAT_ATTR_LEAD_ORIGIN (ca_…) en Vercel.',
  lead_origin_missing: 'Superchat ya no tiene el atributo «Origen del Lead». Revisa los campos de contacto en Superchat.',
  invalid_option: 'Esa opción ya no existe en el «Origen del Lead» de Superchat. Recarga e intenta de nuevo.',
  no_contact: 'Este cliente no está en Superchat (o su celular no coincide).',
  lead_origin_paused: 'Cambiar el origen desde el panel está frenado porque Superchat borró datos de un contacto en un intento anterior. Revisa la bitácora de integraciones.',
  lead_origin_lost_data: 'Superchat borró otros datos del contacto al guardar: se intentó dejarlo como estaba y la función quedó frenada. Revisa el contacto en Superchat.',
  lead_origin_unsafe: 'Este contacto tiene datos que no se pueden reenviar tal cual a Superchat: cambia el origen directamente en Superchat.',
  lead_origin_not_saved: 'Superchat respondió, pero el origen no quedó guardado. Se dejó como estaba; cámbialo directamente en Superchat.',
  // (de la primera versión de la ficha en Superchat, que escribía en campos del contacto; sus funciones ya no existen)
  sc_card_not_connected: 'Primero conecta la ficha con Superchat.',
  invalid_attr: 'Los campos de Superchat no son válidos.',
  action_used: 'Esa acción ya se confirmó o se canceló (no se hace dos veces).',
  action_expired: 'Esa acción venció (pasaron más de 15 minutos). Pídele a Copiloto que la prepare de nuevo.',
  too_many_actions: 'Copiloto preparó demasiadas acciones en la última hora. Espera un rato.',
  wa_not_sent: 'WhatsApp no aceptó el mensaje. Revisa el número o inténtalo desde Potenciales → Enviar plantilla.',
  action_failed: 'La acción no se pudo hacer. Inténtalo desde el panel.',
  // Copiloto en Telegram
  telegram_off: 'Copiloto en Telegram está apagado: el administrador lo enciende en Ajustes → Asistente IA → Telegram.',
  not_linked: 'Esa cuenta no está vinculada.',
  telegram_not_configured: 'Falta la llave del bot de Telegram (TELEGRAM_BOT_TOKEN en Vercel).',
  telegram_bad_token: 'Telegram no reconoce la llave del bot. Revisa TELEGRAM_BOT_TOKEN en Vercel (cópiala de nuevo de @BotFather).',
  telegram_failed: 'Telegram no respondió bien. Intenta de nuevo en un momento.',
  telegram_webhook_redirect: 'La dirección del sitio redirige (por ejemplo, de www al dominio sin www): Telegram no sigue redirecciones. Revisa SITE_URL.',
  telegram_site_missing: 'Falta SITE_URL en Vercel: Telegram necesita la dirección del sitio para avisarle al bot.',
  telegram_session_failed: 'No se pudo abrir tu sesión del panel para Copiloto. Intenta de nuevo en un momento.',
  craby_wa_off: 'Copiloto en WhatsApp está apagado: el administrador lo enciende en Ajustes → Asistente IA → WhatsApp.',
  craby_wa_not_configured: 'Faltan las llaves del número de Copiloto en WhatsApp (WHATSAPP_CRABY_TOKEN, WHATSAPP_CRABY_PHONE_ID y WHATSAPP_CRABY_APP_SECRET en Vercel).',
  craby_wa_bad_token: 'Meta no reconoce la llave de WhatsApp. Revisa WHATSAPP_CRABY_TOKEN en Vercel (un token permanente de usuario del sistema).',
  craby_wa_bad_phone: 'Meta no encuentra ese número de WhatsApp. Revisa WHATSAPP_CRABY_PHONE_ID en Vercel (el «identificador del número de teléfono», no el número).',
  craby_wa_webhook_redirect: 'La dirección del sitio redirige (por ejemplo, de www al dominio sin www): Meta no sigue redirecciones. Revisa SITE_URL.',
  craby_wa_site_missing: 'Falta SITE_URL en Vercel: Meta necesita la dirección del sitio para avisarle al panel.',
  invalid_template_name: 'El nombre de la plantilla va en minúsculas, números y guion bajo (como aparece en Meta), y el idioma como es o es_CO.',
  whatsapp_failed: 'WhatsApp (Meta) no respondió bien. Intenta de nuevo en un momento.',
  not_allowed: 'Esta cuenta no puede usar Copiloto (solo administradores y asesores activos).',
  guide_too_long: 'La guía de ventas es muy larga (máximo 6.000 caracteres).',
  template_not_configured: 'Falta configurar la plantilla de WhatsApp (Comunicación → WhatsApp → Plantillas).',
  invalid_rating: 'La calificación va de 1 a 5 estrellas.',
  invalid_comment: 'El comentario es muy largo (máximo 1.000 caracteres).',
  review_closed: 'Esta encuesta ya se cerró.',
  invalid_wa_username: 'El usuario de WhatsApp no es válido: va sin espacios (por ejemplo, ana.sai).',
  no_whatsapp_chat: 'No encontramos su chat en Superchat por su usuario de WhatsApp. Pega el enlace de su conversación en «Conecta su chat de Superchat» y vuelve a enviar.',
  invalid_date: 'Elige la fecha.',
  // (de las funciones de anuncios internos, que quedan en la base sin uso; la regla de la migración debe tener su mensaje)
  announcement_title_required: 'Escribe el título del anuncio (hasta 120 letras).',
  superchat_not_configured: 'Falta conectar Superchat: agrega SUPERCHAT_API_KEY y SUPERCHAT_CHANNEL_ID en Vercel.',
  superchat_unauthorized: 'Superchat rechazó la llave: venció o no tiene permiso. Revísala en Vercel.',
  superchat_error: 'Superchat no respondió bien. Intenta de nuevo en un momento.',
  meta_not_configured: 'Falta conectar Meta: agrega META_ACCESS_TOKEN y META_AD_ACCOUNT_ID en Vercel.',
  titles_timeout: 'Meta tardó demasiado en responder; se reintenta en la próxima sincronización.',
  titles_failed: 'No se pudieron leer los anuncios de Meta.',
  meta_token_invalid: 'Meta rechazó la llave: venció o no tiene permiso ads_read. Crea una nueva y actualízala en Vercel.',
  meta_rate_limited: 'Meta pidió esperar unos minutos (demasiadas consultas). Intenta de nuevo en un rato.',
  meta_error: 'Meta no respondió bien. Intenta de nuevo en un momento.',
  date_after_trip: 'El recontacto debe ser antes de la llegada del cliente.',
  opted_out: 'Este cliente pidió no recibir mensajes (lista «no contactar»).',
  no_recipient: 'Sin número de WhatsApp: agrega su celular en la ficha.',
  invalid_check_out: 'La fecha de salida debe ser posterior a la de llegada.',
  hotel_required: 'Escribe el nombre del hotel.',
  plan_required: 'Escribe el plan.',
  invalid_infants: 'El número de infantes no es válido (de 0 a 20; son los de 0 a 4 años).',
  invalid_document: 'Documento no válido: de 4 a 20 letras o números.',
  invalid_pax: 'Personas no válidas: mínimo 1 adulto y máximo 200 en total.',
  invalid_total: 'El valor total no es válido.',
  refund_exceeds_paid: 'No se puede reembolsar más de lo pagado.',
  invalid_amount: 'El valor no es válido.',
  invalid_method: 'Elige el medio de pago.',
  future_date: 'La fecha no puede ser futura.',
  invalid_received_by: 'Elige quién recibió el dinero.',
  online_received_by_us: 'Un pago en línea siempre lo recibe la empresa.',
  online_method_locked: 'Un pago en línea (Bold o Wompi) no cambia de medio.',
  payment_rejected: 'Ese pago está rechazado: no se cambia.',
  payment_approved_immutable: 'Un pago aprobado no se edita (solo su valor, medio y referencia, con «Corregir pago»).',
  amount_manual_only: 'Solo se corrige el valor de un pago manual.',
  owner_only_parasail: 'Esa forma de recibir el pago no aplica en Parasail.',
  // Operador alternativo (venta por fuera de la capacidad habitual)
  owner_not_in_alternative: 'Esta reserva la opera un operador alternativo. Elige quién recibió el dinero.',
  owner_payment_exists: 'La reserva tiene un pago con un receptor que no aplica. Corrige primero quién recibió ese pago.',
  use_set_booking_fulfillment: 'El operador de la reserva se cambia con «Operador alternativo», no editando la reserva.',
  invalid_mode: 'Elige si la reserva va con la capacidad habitual o con un operador alternativo.',
  already_regular: 'La reserva ya está con la capacidad habitual.',
  provider_inactive: 'Ese proveedor está desactivado. Actívalo en Proveedores o elige otro.',
  operator_required: 'Elige el operador que prestará el servicio.',
  same_as_regular: 'Ese es el operador habitual. Para un operador alternativo elige otro.',
  cost_required: 'Escribe el valor que se le paga al operador alternativo (en pesos, sin puntos).',
  not_alternative: 'Esta reserva va con la capacidad habitual: no hay operador alterno a quien confirmarle.',
  quote_item_required: 'Elige qué producto de la cotización va con el operador alternativo.',
  quote_alternative_failed: 'No se pudo dejar el producto con el operador alternativo: no se guardó la venta. Avísale al administrador.',
  invalid_discount: 'El descuento debe ser menor que el valor.',
  web_price_locked: 'Compra web: el precio es fijo. No admite descuento y solo cambia si cambian las personas.',
  product_not_found: 'Ese producto ya no está disponible. Elige otro.',
  provider_not_found: 'Ese proveedor no existe o está inactivo. Elige otro.',
  product_exists: 'Ya existe un producto con ese nombre.',
  invalid_time: 'El horario no es válido.',
  invalid_duration: 'La duración no es válida (1 a 1440 minutos).',
  booking_cancelled: 'La reserva está cancelada.',
  activity_not_started: 'Todavía no es el día de la actividad.',
  invalid_new_date: 'La nueva fecha debe ser futura y distinta a la actual.',
  nothing_to_change: 'No hay ningún cambio: elige otra fecha u otro horario.',
  invalid_slot: 'Ese horario no existe para esta experiencia.',
  invalid_start_time: 'La hora no es válida (por ejemplo 09:00).',
  start_time_not_for_web: 'Esta reserva es de la web: su horario se elige de la lista, no se escribe una hora.',
  slot_not_for_manual_sale: 'Esta es una venta manual: se cambia la hora, no el horario de la web.',
  invalid_experience: 'Elige una experiencia distinta a la actual.',
  correction_required: 'Indica qué dato se corrige.',
  field_not_allowed: 'Ese campo no se puede modificar así.',
  already_decided: 'Esta novedad ya fue resuelta.',
  not_pending_verification: 'Este pago ya no está pendiente de verificación.',
  commission_locked: 'La comisión ya está liquidada. Anula la liquidación o registra un ajuste.',
  commission_rule_immutable: 'Las reglas no se editan: crea una nueva con su vigencia.',
  nothing_to_settle: 'No hay comisiones por liquidar en ese rango.',
  settlement_not_draft: 'La liquidación ya no está en borrador.',
  settlement_has_cancelled: 'La liquidación incluye una reserva cancelada o reembolsada. Anúlala y créala de nuevo.',
  settlement_inconsistent: 'El total de la liquidación no coincide con sus reservas. Anúlala y créala de nuevo.',
  already_settled: 'Esta reserva ya está en una liquidación.',
  no_provider_net: 'Esta reserva no tiene valor neto del proveedor por liquidar. Fíjalo en la ficha.',
  payment_pending_verification: 'Esta reserva tiene un pago por verificar: apruébalo o recházalo antes de liquidarla.',
  negative_total: 'El total de la liquidación es negativo.',
  period_not_finished: 'El mes todavía no termina.',
  already_closed: 'Ese mes ya está cerrado. Autoriza una corrección extraordinaria para volver a cerrarlo.',
  closing_blocked: 'Hay pagos por verificar o novedades por aprobar en el periodo.',
  period_not_closed: 'Ese mes aún no está cerrado.',
  visit_invalid_name: 'Escribe el nombre completo del visitante.',
  visit_invalid_phone: 'El número de WhatsApp no es válido.',
  visit_invalid_date: 'La fecha de la visita no puede ser anterior a hoy.',
  visit_invalid_time: 'La hora de llegada no es válida.',
  visit_invalid_count: 'La cantidad de visitantes debe ser un número entero de 1 en adelante.',
  visit_consent_required: 'Falta la aceptación del tratamiento de datos personales.',
  visit_day_closed: 'Ese día no tenemos operación. Elige otra fecha.',
  visit_outside_hours: 'Esa hora está fuera del horario de apertura.',
  visit_invalid_transition: 'Ese cambio de estado no está permitido desde el estado actual.',
  visit_cannot_reschedule: 'Una visita que ya llegó no se reprograma.',
  visit_nothing_to_change: 'No hay ningún cambio: elige otro día u otra hora.',
  visit_note_required: 'Escribe la nota (hasta 1.000 caracteres).',
  invalid_schedule: 'El horario no es válido: la hora de cierre debe ser posterior a la de apertura.',
  invalid_closure_range: 'Las fechas del cierre no son válidas (desde hoy y hasta 366 días).',
  cannot_delete_self: 'No puedes eliminar tu propia cuenta.',
  last_admin: 'No se puede eliminar al último administrador.',
  cannot_demote_self: 'No puedes quitarte tu propio rol de administrador ni desactivarte.',
  provider_required: 'Falta el proveedor: asígnalo en la reserva o en la cuenta. En un pago también puedes elegir «Nosotros».',
  weak_password: 'La contraseña debe tener entre 10 y 72 caracteres.',
  email_in_use: 'Ese correo ya tiene una cuenta.',
  duplicate: 'Ya existe un registro igual.',
  migration_pending: 'Falta aplicar una actualización de la base de datos.',
  // Finanzas → Cuentas para recibir
  bank_required: 'Escribe el banco o la billetera (Bancolombia, Nequi…).',
  number_or_key_required: 'La cuenta necesita el número o la llave (o una imagen con el QR).',
  invalid_account_number: 'El número de cuenta solo lleva números, espacios y guiones.',
  text_too_long: 'Ese texto es demasiado largo.',
  append_only: 'La bitácora no se edita ni se borra: agrega otra nota.',
  recipient_exists: 'Ese número ya está en la lista.',
  no_recipients: 'No hay números activos en la lista del reporte.',
  invalid_template: 'El ID de la plantilla no es válido (ejemplo: tn_2qjwHOXmbHUoA9DA9Ce1n).',
  invalid_rules: 'El ROAS para escalar debe ser mayor que el de optimizar.',
  // Reportes a la medida
  report_recipients_required: 'Agrega al menos un contacto.',
  report_name_required: 'Ponle un nombre al reporte (de 2 a 60 letras).',
  report_blocks_required: 'Elige al menos una cosa que lleve el reporte.',
  report_days_required: 'Elige al menos un día de envío.',
  template_required: 'Falta la plantilla de WhatsApp (ID tn_…): agrégala en «Editar».',
  too_many_reports: 'Ya hay 30 reportes: elimina uno para crear otro.',
  too_many_recipients: 'Este reporte ya tiene 30 contactos.',
  try_again: 'Algo cambió mientras tanto. Vuelve a intentarlo.',
  recipient_name_required: 'Escribe un nombre para reconocer el número (mínimo 2 letras).',
  recipient_alert_required: 'Elige al menos un aviso, o pausa el número.',
  in_use: 'No se puede porque está en uso.',
  rule_overlap: 'La vigencia se cruza con una regla existente.',
  rule_in_use: 'Este valor ya se usó en pagos de reservas: no se puede eliminar.',
  rule_is_current: 'Este valor está vigente: cámbialo o desactívalo antes de eliminarlo.',
  sheets_not_configured: 'Falta configurar SHEETS_WEBHOOK_URL y SHEETS_SECRET.',
  sheets_unavailable: 'No se pudo leer la hoja de Google.',
  auth_unavailable: 'El servicio de acceso no respondió.',
  too_large: 'La solicitud es demasiado grande.',
  invalid_range: 'El rango de fechas no es válido.',
  range_too_large: 'El rango de fechas es demasiado grande (máximo 13 meses).',
  // Control de disponibilidad (inventario)
  sold_out: 'No hay cupos para ese producto, fecha y horario. Elige otro horario o fecha.',
  turn_required: 'Este producto tiene cupos por horario: elige la hora de la actividad.',
  turn_not_available: 'Esa hora no es un horario con cupo de este producto. Elige uno de sus horarios.',
  turn_closed: 'Esa salida ya pasó (se vende hasta 30 min después de su hora). Elige otra fecha u horario.',
  product_not_authorized: 'No tienes autorizado ese producto. Pídeselo al administrador.',
  invalid_units: 'La cantidad no es válida (de 1 a 1.000).',
  no_change: 'Es la misma cantidad que ya tenía: no hay nada que corregir.',
  note_too_long: 'La observación es demasiado larga (máximo 300 caracteres).',
  invalid_capacity: 'La capacidad no es válida (de 0 a 10.000).',
  invalid_status: 'Ese estado no es válido.',
  too_late: 'Esa actividad ya pasó: ya no se puede cambiar.',
  invalid_lodging_name: 'Escribe el nombre del alojamiento (mínimo 2 letras).',
  invalid_location: 'La ubicación debe estar en Cartagena.',
  lodging_exists: 'Ya hay un alojamiento con ese nombre.',
  invalid_plate: 'La placa no es válida (solo letras y números, sin espacios).',
  inventory_movement_immutable: 'Los reportes no se editan ni se borran: registra una corrección.',
  invalid_customer_name: 'El nombre debe tener entre 2 y 120 letras.',
  invalid_lodging: 'El hotel debe tener entre 2 y 160 letras.',
  invalid_contact: 'WhatsApp no válido: un número o un usuario de 3 letras o más.',
  // Eliminar un cliente del directorio
  customer_has_sales: 'Este cliente tiene ventas reales: no se puede eliminar (son parte de la contabilidad).',
  customer_quote_paid_online: 'Una cotización de este cliente tiene un pago en línea de Bold: confírmalo como venta antes de eliminar al cliente.',
  customer_quote_payment_in_progress: 'El cliente abrió el pago de una de sus cotizaciones hace menos de 35 min. Espera a que venza el link antes de eliminarlo.',
}

/** Estado de una cotización en el panel (`adminState` en src/lib/quotes.ts). */
export const QUOTE_STATE: Dict = {
  open: { label: 'Abierta', tone: 'warning' },
  viewed: { label: 'Vista por el cliente', tone: 'info' },
  expired: { label: 'Vencida', tone: 'danger' },
  paid: { label: 'Pagó en línea · por confirmar', tone: 'danger' },
  sold: { label: 'Vendida', tone: 'success' },
  cancelled: { label: 'Anulada', tone: 'neutral' },
}

/** Por qué se perdió un potencial (Reservas → Potenciales → Perdido; Resumen → Embudo). */
export const LOST_REASON: Record<string, string> = {
  precio: 'Precio',
  fechas: 'Fechas / ya no viaja',
  no_respondio: 'No respondió',
  otro_proveedor: 'Compró con otro',
  cambio_plan: 'Cambió de plan',
  otro: 'Otro',
  sin_motivo: 'Sin motivo (de antes)',
}
