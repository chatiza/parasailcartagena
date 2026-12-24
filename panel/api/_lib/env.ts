/** Variables de entorno del servidor (Vercel). NINGUNA lleva prefijo VITE_: nunca llegan al navegador. */
const read = (name: string): string | undefined => {
  const v = process.env[name]
  return v === undefined ? undefined : v.trim()
}
/** La primera palabra de una variable (para llaves: un valor pegado dos veces o con texto de más no se usa entero). */
const firstWord = (name: string): string | undefined => read(name)?.split(/\s+/)[0] || undefined

export const env = {
  boldApiKey: () => read('BOLD_API_KEY'),
  /** Llave secreta de Bold. En modo pruebas Bold firma con cadena vacía (BOLD_MODE=test). */
  boldSecretKey: () => read('BOLD_SECRET_KEY'),
  boldMode: () => (read('BOLD_MODE') === 'test' ? 'test' : 'live'),
  /**
   * Pago desde la web (`/api/checkout`): APAGADO salvo WEB_CHECKOUT=on. La web de Parasail no tiene botón de pago (todo va a WhatsApp) y,
   * por decisión de Jaider (14-dic-2026), Bold cobra solo los links de las cotizaciones del panel. Apagado, nadie puede crear reservas
   * con link de pago llamando a la función directamente. Las cotizaciones (`/api/quote`, `/pagar/…`) no dependen de esta variable.
   */
  webCheckout: () => read('WEB_CHECKOUT') === 'on',
  /**
   * Wompi (Bancolombia). Llaves del panel de Wompi → Desarrolladores: pública (pub_…), privada (prv_…), secreto de Eventos (…events_…)
   * y secreto de Integridad (…integrity_…). El ambiente sale de la llave pública: pub_test_ = pruebas (sandbox), pub_prod_ = producción.
   */
  // Llaves de Wompi: solo la primera palabra. Una llave pegada dos veces (con un salto de línea) llegaba entera al checkout y Wompi no
  // reconocía el comercio («No se pudo cargar la información del undefined»). Las llaves nunca llevan espacios.
  wompiPublicKey: () => firstWord('WOMPI_PUBLIC_KEY'),
  wompiPrivateKey: () => firstWord('WOMPI_PRIVATE_KEY'),
  wompiEventsSecret: () => firstWord('WOMPI_EVENTS_SECRET'),
  wompiIntegritySecret: () => firstWord('WOMPI_INTEGRITY_SECRET'),
  wompiMode: (): 'test' | 'live' => ((firstWord('WOMPI_PUBLIC_KEY') ?? '').startsWith('pub_test_') ? 'test' : 'live'),
  supabaseUrl: () => read('SUPABASE_URL')?.replace(/\/+$/, ''),
  supabaseKey: () => read('SUPABASE_SERVICE_ROLE_KEY'),
  /** Llave pública (anon / publishable) de Supabase: el dashboard consulta con el JWT del usuario + esta llave, para que RLS aplique. */
  supabaseAnonKey: () => read('SUPABASE_ANON_KEY'),
  /** «Anuncios de Meta» del panel (Marketing API, SOLO lectura): llave con permiso ads_read y cuenta publicitaria (act_… o solo los dígitos). */
  metaAccessToken: () => read('META_ACCESS_TOKEN'),
  metaAdAccountId: () => read('META_AD_ACCOUNT_ID'),
  sheetsUrl: () => read('SHEETS_WEBHOOK_URL'),
  sheetsSecret: () => read('SHEETS_SECRET'),
  /** Hoja de respaldo de solo lectura para el proveedor de un producto (api/provider-sheet.ts): mismo valor que SECRET en su Apps Script. */
  providerSheetSecret: (product: string) => read(`PROVIDER_SHEET_SECRET_${product.toUpperCase()}`),
  /** Datos legales del emisor de cotizaciones (PDF). Pendientes: sin ellos el PDF no muestra razón social ni NIT. */
  legalName: () => read('LEGAL_NAME'),
  legalNit: () => read('LEGAL_NIT'),
  /** Instagram oficial (sin @). Pendiente: sin él no se muestra. */
  instagramHandle: () => read('INSTAGRAM_HANDLE'),
  /** WhatsApp comercial para mostrar en documentos («+57 300 132 5957»). */
  contactPhoneDisplay: () => read('CONTACT_PHONE_DISPLAY'),
  /** Superchat: atributos de contacto «Origen del Lead» e «ID_ANUNCIO» (ca_…) y la primera conversación de la línea (cv_…, opcional). */
  superchatAttrLeadOrigin: () => read('SUPERCHAT_ATTR_LEAD_ORIGIN'),
  superchatAttrAdId: () => read('SUPERCHAT_ATTR_AD_ID'),
  superchatFirstConversation: () => read('SUPERCHAT_FIRST_CONVERSATION'),
  /** Superchat: plantilla «02: Pago mensaje» que sigue a los datos de la cuenta para transferir (tn_…). */
  superchatTemplateTransferAfter: () => read('SUPERCHAT_TEMPLATE_TRANSFER_AFTER'),
  siteUrl: () => (read('SITE_URL') ?? read('VITE_SITE_URL'))?.replace(/\/+$/, ''),
  /** Porcentaje del total que se cobra en línea (1-100). 100 = pago completo. Por defecto 20 (reserva de cupo). */
  depositPercent: () => {
    const n = Number(read('DEPOSIT_PERCENT') ?? 20)
    return Number.isFinite(n) && n >= 1 && n <= 100 ? n : 20
  },
  /**
   * Minutos que dura el link de pago de Bold. Pasado ese tiempo (más un margen) la reserva sin pago pasa a "vencida"
   * para que el equipo le escriba al cliente cuanto antes. Por defecto 30; mínimo 10 (Bold usa 10 min en sus ejemplos).
   */
  expireAfterMinutes: () => {
    const n = Number(read('EXPIRE_AFTER_MINUTES') ?? 30)
    return Number.isInteger(n) && n >= 10 && n <= 1440 ? n : 30
  },
  /** Correos transaccionales con Resend. Sin RESEND_API_KEY no se envía nada (solo se registra en el log). */
  resendApiKey: () => read('RESEND_API_KEY'),
  emailFrom: () => read('EMAIL_FROM') || 'Parasail Cartagena <reservas@parasailcartagena.com>',
  /** Correo(s) del equipo que reciben cada reserva pagada y a donde responden los clientes (separados por coma). */
  teamEmails: () =>
    (read('TEAM_EMAIL') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)),
  /** WhatsApp comercial (solo dígitos) para el botón de contacto del correo. */
  whatsappNumber: () => (read('VITE_WHATSAPP_NUMBER') ?? '').replace(/\D/g, '') || undefined,
  /** WhatsApp con plantillas de Utilidad vía Superchat (https://developers.superchat.com). Sin estas variables no se envía nada. */
  superchatApiKey: () => read('SUPERCHAT_API_KEY'),
  /** Asistente de ventas con IA (Paso 10): la llave de la API de Anthropic (Claude). La lee el SDK; aquí solo se mira si está. */
  anthropicApiKey: () => read('ANTHROPIC_API_KEY'),
  /** Radar de chats: la IA que clasifica los chats (CHAT_RADAR_AI=off la apaga; las estadísticas de «visto» siguen). */
  chatRadarAi: (): boolean => (read('CHAT_RADAR_AI') ?? '').trim().toLowerCase() !== 'off',
  /** Cometa en Telegram: la llave del bot (de @BotFather). Solo aquí, nunca en la base ni en el navegador. */
  telegramBotToken: () => read('TELEGRAM_BOT_TOKEN'),
  /**
   * Cometa en WhatsApp: un número EXCLUSIVO del equipo con la API oficial de Meta (Cloud API), no el de ventas. La llave (token de un
   * usuario del sistema), el id del número y el secreto de la app solo viven aquí. El id de la app y el de la cuenta de WhatsApp Business
   * son opcionales: con ellos «Conectar» registra el aviso solo; sin ellos se registra a mano en Meta.
   */
  crabyWaToken: () => read('WHATSAPP_CRABY_TOKEN'),
  crabyWaPhoneId: () => (/^\d{5,25}$/.test(read('WHATSAPP_CRABY_PHONE_ID') ?? '') ? read('WHATSAPP_CRABY_PHONE_ID') : undefined),
  crabyWaAppSecret: () => read('WHATSAPP_CRABY_APP_SECRET'),
  crabyWaAppId: () => (/^\d{5,25}$/.test(read('WHATSAPP_CRABY_APP_ID') ?? '') ? read('WHATSAPP_CRABY_APP_ID') : undefined),
  crabyWaWabaId: () => (/^\d{5,25}$/.test(read('WHATSAPP_CRABY_WABA_ID') ?? '') ? read('WHATSAPP_CRABY_WABA_ID') : undefined),
  /** Versión de la API Graph de Meta (cada una dura unos 2 años). */
  crabyWaGraphVersion: () => (/^v\d{2,3}\.0$/.test(read('WHATSAPP_CRABY_GRAPH_VERSION') ?? '') ? read('WHATSAPP_CRABY_GRAPH_VERSION')! : 'v23.0'),
  superchatChannelId: () => read('SUPERCHAT_CHANNEL_ID'),
  /**
   * Los canales PROPIOS de Parasail Cartagena en Superchat (la cuenta puede ser compartida con otras marcas): el de WhatsApp (`SUPERCHAT_CHANNEL_ID`) más
   * `SUPERCHAT_EXTRA_CHANNEL_IDS` (separados por coma, p. ej. el Instagram de la marca; vacío = solo WhatsApp). Solo un
   * contacto con conversación en alguno de ellos entra como potencial. Lista vacía si `SUPERCHAT_CHANNEL_ID` no está configurado (no se filtra).
   */
  superchatOwnChannelIds: (): string[] => {
    const main = read('SUPERCHAT_CHANNEL_ID')
    if (!main) return []
    const extra = (read('SUPERCHAT_EXTRA_CHANNEL_IDS') ?? '').split(',').map((s) => s.trim()).filter((s) => /^mc_[A-Za-z0-9]{1,64}$/.test(s))
    return [...new Set([main, ...extra])]
  },
  /** Número(s) del asesor que reciben los avisos, en formato internacional (+57…); varios separados por coma. */
  advisorWhatsapp: () =>
    (read('ADVISOR_WHATSAPP') ?? '')
      .split(',')
      .map((s) => s.replace(/[^\d+]/g, ''))
      .map((s) => (s.startsWith('+') ? s : s ? `+${s}` : ''))
      .filter((s) => /^\+\d{8,15}$/.test(s)),
  /**
   * «Completa tu pago» para cobros de Wompi: la misma plantilla `pago_pendiente`, pero con el botón a nuestra web
   * (`https://<dominio>/?reserva={{1}}`, la variable del botón es el id de la reserva). Sin ella, al cliente de Wompi no se le envía.
   */
  superchatPendingSiteTemplate: () => read('SUPERCHAT_TPL_PENDING_CUSTOMER_SITE'),
  /** IDs de las plantillas en Superchat (avisos de venta al equipo, mensajes al cliente y recordatorios). */
  superchatTemplate: (kind: 'paidCustomer' | 'pendingCustomer' | 'paidAdvisor' | 'closedAdvisor' | 'operatorChangeAdvisor' | 'receiptAdvisor' | 'pendingAdvisor' | 'leadCustomer' | 'prospectReminder' | 'quoteExpiry' | 'reviewRequest' | 'onsiteCustomer' | 'paymentReceived' | 'dayBefore' | 'cancelCustomer' | 'confirmCustomer' | 'quotePdf' | 'payChoice' | 'transferData') =>
    read(
      {
        paidCustomer: 'SUPERCHAT_TPL_PAID_CUSTOMER',
        pendingCustomer: 'SUPERCHAT_TPL_PENDING_CUSTOMER',
        paidAdvisor: 'SUPERCHAT_TPL_PAID_ADVISOR',
        closedAdvisor: 'SUPERCHAT_TPL_CLOSED_ADVISOR',
        operatorChangeAdvisor: 'SUPERCHAT_TPL_OPERATOR_CHANGE',
        receiptAdvisor: 'SUPERCHAT_TPL_RECEIPT_ADVISOR',
        pendingAdvisor: 'SUPERCHAT_TPL_PENDING_ADVISOR',
        leadCustomer: 'SUPERCHAT_TPL_LEAD_CUSTOMER',
        prospectReminder: 'SUPERCHAT_TPL_PROSPECT_REMINDER',
        quoteExpiry: 'SUPERCHAT_TPL_QUOTE_EXPIRY',
        reviewRequest: 'SUPERCHAT_TPL_REVIEW_REQUEST',
        onsiteCustomer: 'SUPERCHAT_TPL_ONSITE_CUSTOMER',
        paymentReceived: 'SUPERCHAT_TPL_PAYMENT_RECEIVED',
        dayBefore: 'SUPERCHAT_TPL_DAY_BEFORE',
        cancelCustomer: 'SUPERCHAT_TPL_CANCEL_CUSTOMER',
        confirmCustomer: 'SUPERCHAT_TPL_CONFIRM_CUSTOMER',
        quotePdf: 'SUPERCHAT_TPL_QUOTE_PDF',
        payChoice: 'SUPERCHAT_TPL_PAY_CHOICE',
        transferData: 'SUPERCHAT_TPL_TRANSFER_DATA',
      }[kind],
    ),
  /**
   * Buzón de Superchat al que se mueven las conversaciones de las ventas web (los mensajes al cliente), para separarlas
   * del buzón de pauta y orgánicos. Vacío = no se mueven.
   */
  superchatWebInboxId: () => read('SUPERCHAT_WEB_INBOX_ID') ?? '',
  /**
   * Etiqueta «Confirmada»: se pone a la conversación del cliente cuando compra (pago aprobado, venta manual o cotización vendida), junto con la
   * del tour que compró, y en ese momento se le quitan «Cotizacion», «Pago pendiente» y «Potencial». Vacío = sin etiqueta.
   */
  superchatLabelConfirmed: () => read('SUPERCHAT_LABEL_CONFIRMED') ?? '',
  /** Etiquetas «Pago pendiente» y «Potencial» : se le QUITAN a la conversación cuando compra. Vacía = no se toca. */
  superchatLabelPendingPayment: () => read('SUPERCHAT_LABEL_PENDING_PAYMENT') ?? '',
  superchatLabelProspect: () => read('SUPERCHAT_LABEL_PROSPECT') ?? '',
  /**
   * Etiqueta «Cotizacion»: se le pone a la conversación cuando le llega la cotización (enlace + PDF) y se le QUITA cuando compra (pasa a
   * «Confirmada»). Vacía = sin etiqueta.
   */
  superchatLabelQuoteSent: () => read('SUPERCHAT_LABEL_QUOTE_SENT') ?? '',
  /**
   * Etiqueta del producto en Superchat (SUPERCHAT_LABEL_PARASAIL): la del que se cotizó al enviar la cotización y la del que compró al
   * confirmarse la venta. Productos sin experiencia (p. ej. transporte) no llevan. Vacía = sin etiqueta.
   */
  superchatLabelExperience: (experienceId: string): string | undefined =>
    experienceId === 'parasail' ? read('SUPERCHAT_LABEL_PARASAIL') || undefined : undefined,
  /**
   * Clientes potenciales desde Superchat: clave secreta que va en la URL del webhook (`/api/superchat-webhook?token=…`).
   * Superchat no documenta cómo firma sus avisos, así que se autentica con esta clave y, además, el servidor vuelve a leer el
   * contacto en Superchat con la llave de la API (nunca usa los datos que trae el aviso). Sin ella el webhook responde 503.
   */
  superchatWebhookToken: () => read('SUPERCHAT_WEBHOOK_TOKEN'),
  /**
   * Atributo de contacto de Superchat que lleva cada dato del potencial: su id (`ca_…`, lo más seguro) o su nombre (sin mayúsculas ni tildes).
   *  - trigger «Potencial»: cuando vale SI, el contacto pasa al panel (Reservas → Potenciales). Es el disparador.
   *  - date «Fecha Xperiences» (el día de la experiencia) · pax «Pasajeros» · document «Documento» (si lo tiene). plan: no se usa en Parasail (un solo producto).
   *  - followup «Fecha de seguimiento» y note «Nota de seguimiento»: opcionales (si no existen en Superchat, no pasa nada).
   */
  superchatAttr: (kind: 'trigger' | 'plan' | 'date' | 'pax' | 'followup' | 'note' | 'document') =>
    read({ trigger: 'SUPERCHAT_ATTR_TRIGGER', plan: 'SUPERCHAT_ATTR_PLAN', date: 'SUPERCHAT_ATTR_DATE', pax: 'SUPERCHAT_ATTR_PAX', followup: 'SUPERCHAT_ATTR_FOLLOWUP', note: 'SUPERCHAT_ATTR_NOTE', document: 'SUPERCHAT_ATTR_DOCUMENT' }[kind]) ||
    {
      trigger: 'Potencial',
      plan: 'Selección de experiencia',
      date: 'Fecha Xperiences',
      pax: 'Pasajeros',
      followup: 'Fecha de seguimiento',
      note: 'Nota de seguimiento',
      document: 'Documento',
    }[kind],
  /** Minutos sin pagar tras los que se avisa al cliente y al asesor (el link de pago dura EXPIRE_AFTER_MINUTES). */
  abandonedAfterMinutes: () => {
    const n = Number(read('ABANDONED_AFTER_MINUTES') ?? 10)
    return Number.isInteger(n) && n >= 5 && n <= 25 ? n : 10
  },
  /** Minutos sin actividad tras los que se avisa de un cliente que dejó sus datos y no pagó (reserva abandonada antes del pago). */
  leadRemindAfterMinutes: () => {
    const n = Number(read('LEAD_REMIND_AFTER_MINUTES') ?? 20)
    return Number.isInteger(n) && n >= 10 && n <= 180 ? n : 20
  },
  /** Hora (Colombia) desde la que sale el recordatorio del día anterior a las reservas sin pago (venta rápida sin abono). */
  dayBeforeRemindHour: () => {
    const n = Number(read('DAY_BEFORE_REMIND_HOUR') ?? 18)
    return Number.isInteger(n) && n >= 9 && n <= 21 ? n : 18
  },
  /** Hora (Colombia) desde la que sale el recordatorio programado de un potencial: así nunca llega de madrugada (la tarea corre cada 5 min). */
  prospectRemindHour: () => {
    const n = Number(read('PROSPECT_REMIND_HOUR') ?? 9)
    return Number.isInteger(n) && n >= 6 && n <= 20 ? n : 9
  },
  /** Secreto de Vercel Cron: Vercel lo envía como `Authorization: Bearer <CRON_SECRET>`. */
  cronSecret: () => read('CRON_SECRET'),
  /** Medición de anuncios. Pixel y GA4 son públicos (también van al navegador); el token de Meta y el secreto de GA4 NO. */
  metaPixelId: () => read('META_PIXEL_ID') ?? read('VITE_META_PIXEL_ID'),
  metaCapiToken: () => read('META_CAPI_TOKEN'),
  /** Código de "Probar eventos" de Meta (TEST12345); solo mientras se verifica la integración. */
  metaTestEventCode: () => read('META_TEST_EVENT_CODE'),
  ga4Id: () => read('GA4_ID') ?? read('VITE_GA4_ID'),
  ga4ApiSecret: () => read('GA4_API_SECRET'),
  minAdvanceDays: () => {
    const n = Number(read('MIN_ADVANCE_DAYS') ?? 0)
    return Number.isInteger(n) && n >= 0 ? n : 0
  },
}
