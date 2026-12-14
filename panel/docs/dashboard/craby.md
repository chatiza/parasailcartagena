# Cometa · el copiloto de Parasail Cartagena

Cometa acompaña al asesor y al administrador dentro del panel. Consulta el sistema por ellos, los ayuda a organizarse y a vender, y, en las
etapas siguientes, ejecutará tareas con confirmación. Este documento recoge la auditoría del sistema, la arquitectura elegida y el plan por
etapas.

## 1. Auditoría del sistema (noviembre de 2026)

### Arquitectura actual

| Capa | Qué es | Dónde |
|---|---|---|
| Panel | React 19 + Vite + Tailwind; cada página se descarga al abrirla (§8zh) | `src/admin` |
| Servidor | Funciones de Vercel; **una** ruta para todo el panel (`/api/admin/<ruta>`) con sesión por cookie | `api/admin.ts`, `api/_lib/admin/*` |
| Base | Supabase Postgres con RLS y funciones `security definer`; cada consulta del panel va **con la sesión de quien la hace** | `supabase/migrations` |
| Tareas | `/api/expire-bookings` cada 5 minutos (pasos 1a a 1g) | `vercel.json`, `api/expire-bookings.ts` |
| WhatsApp | Superchat (espacio compartido con otras marcas: se filtra por el canal de Parasail Cartagena) | `api/_lib/superchat.ts` |
| IA | Claude (Anthropic): la llave solo en Vercel (`ANTHROPIC_API_KEY`) | `api/_lib/aiAssist.ts`, `api/_lib/craby.ts` |

**Roles:** administrador (hace de gerente), asesor (vendedor: solo lo suyo), recepción, proveedor (la operación: todas las reservas), disponibilidad y conductor. No hay un rol de «gerente» aparte. Cometa solo lo usan el administrador y los asesores; un asesor solo consulta y prepara lo suyo (README §8zm).

### Lo que ya existe y Cometa reutiliza (sin duplicar)

- **Reservas** (`bookings`) con abonos, reembolsos y saldos (`booking_finance_def`). La vista `ops_bookings` ya recorta por rol: el asesor
  ve lo que le corresponde (`advisor_can_see`).
- **Cupos:** `inventory_turns` (capacidad por horario) con excepciones por fecha. `public_availability` da los cupos libres; el disparador
  `bookings_inventory_guard` toma un candado (`inventory_lock`) y rechaza con `sold_out` lo que no cabe. Es el **mismo motor** para la web,
  los asesores y el control de disponibilidad, así que no hay sobreventa ni con dos asesores vendiendo a la vez.
- **Clientes:** `customers` y `customers_panel`, uno por celular, armado solo desde reservas, cotizaciones, potenciales y «Sin pagar», con
  estadía en Cartagena y grupos. `customer_detail` da la ficha completa.
- **Seguimiento comercial:** potenciales de Superchat (`prospects`, con dueño desde Superchat), cotizaciones y «Hoy» (`crm_today`:
  atrasados, para hoy, cotizaciones que el cliente está mirando, por vencer, sin tomar, web sin pagar). También embudo, postventa,
  referidos, venta cruzada y recompra automáticas.
- **Metas y comisiones:** `team_month` (ventas del mes por asesor, meta, proyección, comisión, puesto).
- **Asistencia:** asistencia de las reservas (control de disponibilidad).
- **IA existente:** «Sugerir respuesta» (Paso 10): salida estructurada, sin herramientas. Tiene encendido, tope diario y registro de
  costo (`ai_settings`, `ai_usage`).

### Limitaciones encontradas

- No hay una tabla de **tareas** genérica: los pendientes son seguimientos de potenciales y recordatorios de cotizaciones.
- No había **memoria** del asistente ni **alertas para el asesor** (solo avisos por WhatsApp al equipo).
- Un producto **sin capacidad configurada** no tiene límite de cupos: Cometa lo dice así y no inventa cupos.
- Superchat **no ofrece su IA por API**; sí deja leer conversaciones y escribir campos del contacto.
- Cada llamada al servidor tiene un tope de **60 s** (Vercel).

## 2. Arquitectura de Cometa

```
Panel (CrabyLauncher → CrabyPanel)
   │  POST /api/admin/craby/ask { messages, context }
   ▼
api/_lib/craby.ts
   ├─ copilot_claim()        ← la base decide: encendido y tope por persona al día
   ├─ Claude (tool runner, claude-opus-5-5, esfuerzo bajo, instrucciones en caché)
   │     ⇄ herramientas (validan sus datos, consultan CON LA SESIÓN de quien pregunta)
   │        search_clients · get_client_profile · get_reservations · get_reservation_details
   │        check_availability · get_today_agenda · get_sales_summary · get_whatsapp_conversation
   │        + el resto del panel (crabyInsights.ts): anuncios, leads, negocio, mes, pagos, proveedores, embudo,
   │          postventa, referidos, campañas, visitas (administrador) · operación, cotizaciones, novedades, grupos (todos)
   │        + preparar acciones (crabyActions.ts)
   └─ copilot_finish()       ← tokens, costo y herramientas usadas (no la conversación)
```

- **Permisos:** cada herramienta usa las funciones y listados del panel (`listRows`, `customer_detail`, `crm_today`, `team_month`,
  `public_availability`, Superchat) con el token de quien pregunta. El RLS de la base es la barrera real. No hay SQL libre ni llaves en
  el navegador.
- **No le cree al modelo:** la librería no valida lo que el modelo manda a las herramientas, así que cada herramienta revisa fechas
  (AAAA-MM-DD, rango máximo de 62 días o 31 para cupos), ids y productos. Un error vuelve como texto y Claude sigue.
- **Límites:**
  - hasta 6 vueltas con Claude y 48 s por pregunta;
  - resultados de herramientas recortados a 7.000 caracteres;
  - una consulta idéntica no se repite en la misma pregunta;
  - tope de preguntas por persona al día (`ai_settings.copilot_limit`).
- **Nunca inventa:** solo afirma lo que devolvieron las herramientas. Los cupos se consultan siempre en vivo. Las tarjetas
  (`[[ref:id]]`) solo se muestran si el registro vino de una herramienta.
- **Resumen al abrir (sin IA):** `GET /api/admin/craby/briefing` arma el saludo y las alertas con datos reales. Abrir Cometa no gasta
  nada.
- **Por qué la API de mensajes con herramientas (y no Managed Agents):** las herramientas tienen que correr dentro del servidor del panel
  con la sesión de cada usuario. Las respuestas son de segundos y el ciclo es corto. Una sesión gestionada agregaría latencia y otra capa
  de permisos sin aportar nada en esta etapa.

### Ficha del cliente en Superchat

`api/_lib/superchatCard.ts` deja una **nota interna** en la conversación de WhatsApp del cliente (canal de Parasail Cartagena) con su resumen y el
enlace a su ficha. Hay una sola por cliente: cuando el resumen cambia, crea la nueva y después borra la anterior. **No toca los datos del
contacto.**

La primera versión escribía en dos campos del contacto, pero Superchat reemplaza **todos** los datos del contacto en cada actualización y
solo acepta reenviar teléfonos y correos (no el usuario de WhatsApp). Rechazó la escritura completa, así que no se tocó nada. Además, el
campo se veía demasiado pequeño en Superchat.

## 3. Plan por etapas

| Etapa | Qué | Estado |
|---|---|---|
| 1 | Motor con herramientas de solo consulta, interfaz (botón, resumen sin IA, alertas, accesos rápidos, tarjetas, mensajes para copiar), ajustes y uso, ficha en Superchat | Hecha (#241) |
| 2 | Acciones con confirmación (nivel 2 y 3): registrar o agendar seguimiento (con recordatorio automático), tomar, reasignar o marcar perdido un potencial, recordatorio y envío de cotización, plantilla de WhatsApp. Cada acción con «Confirmar», una sola ejecución, vencimiento a los 15 min, historial y «solo dice que lo hizo si el panel lo confirmó» (`craby_actions`, `api/_lib/crabyActions.ts`) | Hecha (#242) |
| 2b | **Cometa en Telegram:** el mismo Cometa por otro canal (vinculación con código, comandos, botones de confirmar, memoria por persona, resúmenes de la mañana y del cierre, sección del administrador) | Hecha (#244) |
| 2c | **Todo el panel:** anuncios de Meta con ventas atribuidas y ROAS, leads de anuncios, resumen del negocio, el mes, pagos, proveedores, embudo, postventa, referidos, campañas, visitas, operación, cotizaciones, novedades y grupos de clientes (`api/_lib/crabyInsights.ts`, reutiliza las funciones de cada pantalla) | Hecha (#245) |
| 2d | **Cometa en WhatsApp:** el mismo Cometa por un número exclusivo del equipo con la API oficial de Meta (vinculación con código, palabras clave, botones de confirmar, memoria por persona, resúmenes con la regla de las 24 horas y plantillas, sección del administrador) | Hecha (#247) |
| 3 | **Cambios en todo el panel:** una lista cerrada de operaciones del panel (ventas, cambios y cancelaciones de reservas, asistencia, abonos, novedades, cotizaciones, potenciales, clientes, tareas, cupos, visitas, anuncios, metas, comisiones, productos, proveedores, referidos y la guía de ventas), cada una con «Confirmar» y ejecutada por la misma puerta del panel (`api/_lib/crabyOps.ts`). Más las **tareas** (`craby_tasks`) en «Hoy», en los resúmenes y en los 3 canales | **Este PR** |
| 4 | Alertas proactivas programadas (cron): reservas de mañana con saldo, cotizaciones que están mirando, seguimientos vencidos, cupos agotados. Con prioridad y sin ruido (máximo por día y por persona) | |
| 5 | Memoria (conversaciones con tiempo de retención, preferencias del asesor) y aprendizaje (👍/👎 con motivo, sugerencias que terminan en venta) | |
| 6 | Panel del gerente: acciones de la IA, errores, herramientas por rol, impacto en ventas | |
| 7 | Ayudante de recepción: llegadas, pendientes por llegar, asistencia con validación | |

## 4. Cometa en Telegram

### Arquitectura

```
Telegram ──POST /api/admin/telegram/webhook (cabecera secreta)──▶ api/_lib/telegram/handler.ts
                                                                    ├─ telegram_seen(update_id)       ← una sola vez
                                                                    ├─ telegram_identity(id Telegram) ← vínculo activo, rol, encendido
                                                                    ├─ session.ts: sesión de ESA persona (enlace de un solo uso, sin correo)
                                                                    ├─ runCraby(sesión, memoria + pregunta, canal 'telegram')  ← el MISMO Cometa
                                                                    ├─ respuesta en HTML de Telegram + un mensaje con botones por acción
                                                                    └─ cierra la sesión (solo esa: scope=local)
Botón «✅ Confirmar» ─▶ confirmAction(sesión, id)  ← la misma función del panel: una vez, solo su dueño, antes de 15 min
Cada 5 min (paso 1h) ─▶ summary.ts: resumen de la mañana y cierre del día (sin IA), apartado antes de mandarlo
```

* **Un solo cerebro:** `runCraby` (instrucciones, herramientas, topes, registro de costo) lo usan el panel y Telegram. Lo único distinto es
  una nota de formato para Telegram en las instrucciones y que las acciones se confirman con botones.
* **Identidad:** la persona vincula su cuenta con un código del panel. El bot la reconoce por su **id de usuario de Telegram**, nunca por su
  @nombre. Sin un vínculo activo no muestra ni un dato.
* **Permisos:** no hay una «cuenta del bot» con más permisos. El servidor abre una sesión normal de Supabase **de esa persona** para cada
  mensaje:
  1. pide un enlace de acceso de un solo uso con la llave de servicio (no se envía ningún correo);
  2. lo canjea al instante;
  3. al terminar la cierra (`scope=local`).

  El RLS, los permisos de cada función y la Auditoría son los del panel.
* **Secretos:** la llave del bot vive solo en Vercel (`TELEGRAM_BOT_TOKEN`). El secreto del aviso sale de ella (HMAC), así que no hay otro
  secreto que guardar. Nada de esto va a la base ni al navegador, y los errores nunca llevan la llave.

### Configuración en producción

Antes: Cometa necesita la llave de IA `ANTHROPIC_API_KEY` en Vercel (Production, **Sensitive**). Sin ella, el bot no responde preguntas.

1. **Crear el bot:** en Telegram, escribe a **@BotFather** → `/newbot`, ponle nombre (por ejemplo, «Cometa · Parasail Cartagena») y un usuario que termine
   en `bot`. Te da la **llave** (token). Recomendado:
   * `/setjoingroups` → **Disable**: que nadie lo meta en grupos (igual los ignora).
   * `/setdescription`: una línea para el equipo.
2. **Guardar la llave:** en **Vercel → Settings → Environment Variables**, agrega `TELEGRAM_BOT_TOKEN` (Production, **Sensitive**). No la
   pegues en el chat ni en el panel. Vercel la usa desde el siguiente despliegue.
3. **La base:** no hay nada que aplicar. Las tablas y funciones de Telegram vienen con las migraciones (`20270201000000_craby_telegram.sql`), ya aplicadas en Supabase.
4. **Conectar:** en el panel, **Ajustes → Asistente IA → Cometa en Telegram → «Conectar»**. Hace estos pasos y dice cómo salió cada uno:
   1. revisa la llave;
   2. guarda el @ del bot;
   3. registra el aviso con su secreto (solo mensajes y botones);
   4. carga los comandos del menú;
   5. comprueba que la dirección del aviso no redirige (Telegram no sigue redirecciones: `SITE_URL` debe ser `https://parasailcartagena.com`, sin www);
   6. prueba que el servidor puede abrir y cerrar una sesión como el panel.
5. **Encender** y elegir las horas de los resúmenes en la misma sección → «Guardar».
6. **Cada persona** se vincula: Cometa → avión de papel («Cometa en Telegram y WhatsApp») → «Vincular mi Telegram» → «Abrir Telegram y vincular» → «Iniciar». Para comprobar,
   escribe `/hoy`.

**Cambiar la llave** (si se filtró):

1. En @BotFather, `/revoke`.
2. Pon la llave nueva en Vercel y vuelve a desplegar.
3. Toca «Volver a conectar» (el secreto cambia con la llave).

**Quitarle el acceso a alguien:** «Revocar» en la lista de personas. Si deja el equipo o su rol cambia, el bot deja de responderle solo,
porque cada mensaje revisa que siga activo como administrador o asesor.

### Límites y comportamiento

* Cada mensaje en lenguaje natural (y los atajos que son preguntas) cuenta como una pregunta a Cometa del tope del día. `/hoy`, `/ayuda`,
  `/nuevo` y los resúmenes programados no usan IA.
* **Enviar una cotización** desde Telegram manda los 4 mensajes en el servidor. Si Superchat tarda mucho en confirmar, el mensaje queda en
  «Enviando…» y el avance se ve en la cotización del panel.
* Cada mensaje abre y cierra una sesión de Supabase de esa persona, así que en Supabase cuenta como un inicio de sesión. Supabase limita los
  canjes de enlaces por hora: para el equipo actual sobra.
* Solo chats privados de texto: grupos, canales, otros bots, fotos y audios no se procesan.

### Lo que sigue

* Etapa 3: hecha (sección 6).
* Etapa 4: avisos en el momento por Telegram (un cliente abrió su cotización, una reserva de mañana sigue sin pagar), con tope por persona.

## 5. Cometa en WhatsApp

El mismo Cometa que en el panel y en Telegram, por un **número de WhatsApp exclusivo del equipo** con la API oficial de Meta (WhatsApp
Cloud API). No usa el número de ventas ni Superchat: los clientes siguen donde están y los mensajes internos nunca se mezclan con sus
conversaciones.

### Arquitectura

```
WhatsApp ──POST /api/admin/whatsapp/webhook (firma X-Hub-Signature-256)──▶ api/_lib/whatsapp/handler.ts
                                                                            ├─ solo el número de Cometa (phone_number_id)
                                                                            ├─ craby_wa_seen(id del mensaje)    ← una sola vez
                                                                            ├─ craby_wa_identity(WhatsApp)       ← vínculo activo, rol, encendido
                                                                            ├─ telegram/session.ts: sesión de ESA persona (la misma de Telegram)
                                                                            ├─ runCraby(sesión, memoria + pregunta, canal 'whatsapp')  ← el MISMO Cometa
                                                                            ├─ texto con formato de WhatsApp + cada mensaje para el cliente aparte
                                                                            └─ un mensaje con botones «Confirmar / Cancelar» por acción
Botón «✅ Confirmar» ─▶ confirmAction(sesión, id)   ← la misma función del panel: una vez, solo su dueño, antes de 15 min
Cada 5 min (paso 1i) ─▶ whatsapp/summary.ts: resumen de la mañana y cierre (sin IA). Ventana de 24 h abierta: texto; cerrada: plantilla
```

* **Un solo cerebro:** `runCraby` con una nota de formato para WhatsApp. Los atajos (`PROMPTS`), la sesión, los resúmenes y el envío de
  cotizaciones se reutilizan de Telegram; WhatsApp solo agrega lo suyo (`api/_lib/whatsapp/`).
* **Identidad:** la persona vincula su WhatsApp con un código del panel. Cometa la reconoce por su **id de WhatsApp** (el celular que Meta
  verifica). Sin vínculo activo no muestra ni un dato: a un desconocido (por ejemplo, un cliente que encontró el número) le dice que es un
  número del equipo y le da el WhatsApp de ventas.
* **Permisos:** igual que Telegram, una sesión normal de Supabase de esa persona por mensaje, cerrada al terminar.
* **Botones:** WhatsApp no deja quitar los botones de un mensaje ya enviado. Por eso la base acepta la acción una sola vez y un segundo
  toque solo recibe «Esa acción ya se había procesado».
* **Regla de las 24 horas:** WhatsApp solo deja escribir libremente a quien escribió en las últimas 24 horas. Las respuestas de Cometa
  siempre están dentro de esa ventana (gratis). Los resúmenes programados:
  1. si la persona le escribió a Cometa en las últimas 24 horas, salen completos como texto (gratis);
  2. si no, salen con la **plantilla** aprobada: su nombre, el resumen en una línea y un botón «Ver detalle». Al tocarlo se abre la
     ventana y Cometa responde el resumen completo;
  3. sin plantilla configurada, ese día no le llega (queda anotado y en Integraciones).
* **Secretos:** la llave (token de usuario del sistema), el id del número y el secreto de la app viven solo en Vercel. La clave de
  verificación del aviso sale del secreto de la app (HMAC), así que no hay otro secreto que guardar.

### Configuración en producción

1. **El número:** consigue un número que **no** tenga WhatsApp activo (una SIM nueva o una línea fija que reciba SMS o llamada). Si tenía
   WhatsApp, elimina esa cuenta primero.
2. **La app de Meta:** en [developers.facebook.com](https://developers.facebook.com) → «Crear app» → tipo **Business** → agrega el
   producto **WhatsApp** y elige el portafolio comercial de Parasail Cartagena.
3. **Agregar el número:** WhatsApp → Configuración de la API → «Agregar número de teléfono». Nombre visible: por ejemplo «Cometa · Parasail Cartagena»
   (Meta lo revisa). Verifícalo con el código por SMS o llamada. Si queda «Pendiente», regístralo con un PIN de 6 dígitos (verificación en
   dos pasos) desde WhatsApp Manager.
4. **La llave permanente:** Configuración del negocio → Usuarios → **Usuarios del sistema** → crea uno (administrador) → asígnale la app y
   la cuenta de WhatsApp con control total → «Generar token» con los permisos `whatsapp_business_messaging` y
   `whatsapp_business_management`, **sin vencimiento**.
5. **Guardar en Vercel** (Settings → Environment Variables, Production, marcadas como **Sensitive**). No las pegues en el chat ni en el
   panel:

   | Variable | De dónde sale |
   |---|---|
   | `WHATSAPP_CRABY_TOKEN` | El token del paso 4 |
   | `WHATSAPP_CRABY_PHONE_ID` | WhatsApp → Configuración de la API → «Identificador del número de teléfono» (no es el número) |
   | `WHATSAPP_CRABY_APP_SECRET` | Configuración de la app → Básica → «Clave secreta de la app» |
   | `WHATSAPP_CRABY_APP_ID` (opcional) | Configuración de la app → Básica → «Identificador de la app» |
   | `WHATSAPP_CRABY_WABA_ID` (opcional) | WhatsApp → Configuración de la API → «Identificador de la cuenta de WhatsApp Business» |

   Con los dos opcionales, «Conectar» registra el aviso y suscribe la app solo. Sin ellos, se hace a mano (paso 8). Después, vuelve a
   desplegar.
6. **La base:** no hay nada que aplicar. Las tablas y funciones de WhatsApp vienen con las migraciones (`20270203000000_craby_whatsapp.sql`), ya aplicadas en Supabase.
7. **Conectar:** en el panel, **Ajustes → Asistente IA → Cometa en WhatsApp → «Conectar»**. Hace estos pasos y dice cómo salió cada uno:
   1. verifica el número con Meta (nombre y calidad) y lo guarda;
   2. comprueba que la dirección del aviso no redirige (`SITE_URL` sin www);
   3. suscribe la app a la cuenta de WhatsApp Business (con `WHATSAPP_CRABY_WABA_ID`);
   4. registra el aviso con su clave de verificación, solo el campo «messages» (con `WHATSAPP_CRABY_APP_ID`);
   5. prueba que el servidor puede abrir y cerrar una sesión como el panel.
8. **Aviso a mano** (solo si no pusiste los opcionales): en la app → WhatsApp → Configuración → Webhook, pega la **URL** y el **token de
   verificación** que muestra el panel en «Datos para Meta», toca «Verificar y guardar» y suscribe el campo **messages**.
9. **Publicar la app:** en el panel de la app, cambia el modo de «Desarrollo» a **«Activo»** (pide la URL de la política de privacidad del
   sitio). En desarrollo, Meta no entrega los mensajes reales.
10. **Plantillas de los resúmenes** (opcional, para quien no haya escrito en 24 horas): en WhatsApp Manager → Plantillas, crea dos de
    categoría **Utilidad**, idioma español, con **2 variables** y **1 botón de respuesta rápida** «Ver detalle». Por ejemplo:
    * `craby_resumen_manana`: «Buenos días, {{1}} ☀️ Tu día en Parasail Cartagena: {{2}}. Toca el botón para ver el detalle.»
    * `craby_cierre_dia`: «Cierre del día, {{1}} 🌙 {{2}}. Toca el botón para ver cómo te fue hoy.»

    Cuando Meta las apruebe, escribe sus nombres y el idioma exacto (`es` o `es_CO`, el mismo de la plantilla) en la sección del panel.
11. **Encender** y elegir las horas en la misma sección → «Guardar».
12. **Cada persona** se vincula: Cometa → avión de papel («Cometa en Telegram y WhatsApp») → **«Vincular mi WhatsApp»** → «Abrir WhatsApp y
    vincular» → «Enviar». Tiene que hacerlo desde **su** WhatsApp. Para comprobar, escribe `hoy`.

**Cambiar la llave** (si se filtró): en Usuarios del sistema, revoca el token y genera otro, ponlo en Vercel y vuelve a desplegar. Si
cambias el secreto de la app, cambia también la clave de verificación: toca «Volver a conectar» (o vuelve a registrar el aviso a mano).

**Quitarle el acceso a alguien:** «Revocar» en la lista de personas. Si deja el equipo o cambia su rol, Cometa deja de responderle solo.
Si pierde el celular o cambia de número, se revoca y se vincula de nuevo con un código.

### Límites y comportamiento

* Igual que en Telegram, cada pregunta en lenguaje natural cuenta para el tope del día. `hoy`, `ayuda`, `nuevo`, los botones del menú y los
  resúmenes programados no usan IA.
* **Palabras clave sin barra:** `hoy`, `pendientes`, `mañana`, `ventas`, `seguimientos`, `anuncios`, `nuevo`, `ayuda` (o `menú`) y
  `desvincular`. Con barra funcionan todos los atajos de Telegram (`/reservas sábado`, `/cupos parasail sábado`, `/mes`…).
* **Costos de Meta:** las respuestas de Cometa son gratis (la persona escribió primero). Solo se pagan los resúmenes que salen con plantilla
  (categoría Utilidad, tarifa de Meta para Colombia). La sección del administrador muestra cuántos salieron con plantilla.
* Un mensaje que llega con más de 30 minutos de atraso (Meta reintenta hasta 7 días si el panel no responde) no se responde: queda anotado
  en Integraciones.
* Solo mensajes de texto y botones: audios, fotos y documentos reciben «por ahora solo entiendo texto».

## 6. Etapa 3: cambios en todo el panel y tareas

Cometa ya no solo consulta y prepara seguimientos: le das la indicación en palabras («registra la venta de Ana, parasail el sábado a las
5, dos adultos, abonó 100 mil por Nequi», «Ana llegó», «pásale la reserva de Luis al domingo», «baja a 0 los cupos del parasail el 24»,
«recuérdame mañana llamar a Eva») y te deja el cambio listo con su botón. **Nada se hace hasta que lo confirmas**, en el panel, en Telegram
o en WhatsApp.

### Cómo funciona

```
«pásale la reserva de Luis al domingo» ──▶ Cometa busca la reserva (get_reservations, con la sesión de quien pregunta)
                                         └▶ prepare_change(operación, datos)          api/_lib/crabyOps.ts
                                              ├─ ¿esta persona puede hacer esa operación en el panel? (el rol de RPC)
                                              ├─ revisa cada dato con los mismos tipos del panel (y dice CUÁL está mal)
                                              ├─ busca el registro con SU sesión: si no lo ve, no se prepara
                                              ├─ completa lo de siempre (producto por su nombre, total = precio × personas,
                                              │  la cotización actual al cambiarla, la persona del equipo por su nombre)
                                              └─ craby_action_propose('platform_op', …) + la tarjeta que arma EL SERVIDOR
«Confirmar» ──▶ craby_action_claim (una vez, solo quien la preparó, 15 min) ──▶ callRpc(…)   la MISMA puerta del panel:
                lista permitida, rol, revisión de datos, efectos (hoja de Google, WhatsApp al cliente) y la base revisa todo otra vez
```

* **Un solo tipo de acción nuevo** (`platform_op`): guarda la operación y sus datos. Por eso agregar una operación al catálogo no necesita
  migración: basta con que el panel ya la permita (`RPC` en `api/_lib/admin/handlers.ts`) y con agregarla a `OPS` en `crabyOps.ts`.
* **La tarjeta la arma el servidor** con los datos reales (el nombre del cliente, la fecha, el monto, en palabras), no el texto de la IA:
  lo que confirmas es lo que se hace.
* **Los mismos permisos del panel:** el asesor reporta novedades (las aprueba el administrador) y registra abonos (quedan por verificar);
  el administrador cambia y cancela reservas directo, aprueba novedades y pagos, y también cupos, visitas, anuncios, metas, comisiones,
  productos, proveedores, referidos y la guía de ventas.
* **Fuera de la lista, a propósito:** usuarios, roles y contraseñas; borrar en bloque; cierres contables; llaves e integraciones.
* Después de crear una venta o una cotización, la tarjeta trae el botón para abrirla (en Telegram y WhatsApp, el enlace).

### Tareas

Pendientes con fecha que no son un seguimiento de potencial («llamar a Ana mañana para cobrar el saldo»), ligados opcionalmente a una
reserva o a un potencial. Cada quien ve las suyas; el administrador ve las de todo el equipo y puede asignarlas.

* **Dónde se ven:** en **Resumen → Hoy** (marcar hecha con ✓, borrar las que creaste, agregar a mano), en el resumen de Cometa, en los
  resúmenes de Telegram y WhatsApp (las atrasadas primero), con `/tareas` y preguntándole a Cometa.
* **Base:** `craby_tasks` con `craby_task_add`, `craby_task_done`, `craby_task_delete` y `craby_tasks_list` (migración
  `20270204000000_craby_stage3.sql`). Una tarea ligada a una reserva que la persona no ve no le muestra el nombre del cliente.

### Pruebas

* `supabase/tests/craby_stage3_scenarios.sql` (49 comprobaciones): el tipo `platform_op`, las tareas, quién ve y hace qué.
* `api/crabyOps.test.ts` (23): el catálogo según el rol, revisar los datos, la tarjeta del servidor, confirmar por la puerta del panel,
  acciones armadas a mano que no pasan, y las tareas.
* `src/admin/todayTasks.test.tsx` (7): las tareas en «Hoy» y el botón para abrir lo que se creó.

