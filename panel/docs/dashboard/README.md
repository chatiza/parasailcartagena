# Dashboard administrativo · Parasail Cartagena

> **Origen:** este panel es una réplica del panel de Mr. Crab adaptada a Parasail Cartagena (Cartagena de Indias): un solo producto,
> **Parasail**, operado por **Marine Parasail**. Se quitaron San Andrés, las visitas al club (rol Recepción), la carta, la landing y
> la web de reservas públicas. Este documento conserva el historial técnico de cada módulo; donde un ejemplo habla de varios productos,
> en Parasail aplica igual con el único producto.

Panel web (`https://<dominio>/#/admin`) para administrar reservas, pagos, proveedores, comisiones y cierres **sobre la infraestructura que ya existe**
(Supabase + Bold + Google Sheets). No es otro sistema de reservas: lee y escribe las mismas tablas.

* Diagnóstico y decisiones: [`01-diagnostico.md`](./01-diagnostico.md)
* Esquema nuevo: `supabase/migrations/20261101*` (solo **agrega**; no cambia nada que use el código vivo)
* API: `api/admin.ts` + `api/_lib/admin/*` · Interfaz: `src/admin/*` (se descarga solo en `#/admin`)

## 1. Puesta en marcha (en este orden)

1. **Aplicar las migraciones** en el proyecto de Supabase de Parasail Cartagena (`qatsjosazvpsjzmgkhdw`, us-east-1): **todas** las de
   `supabase/migrations/`, en orden. Hecho el 14 de diciembre de 2026, hasta `20270311000000`, con su historial; las nuevas se suben con
   `supabase link --project-ref qatsjosazvpsjzmgkhdw` y `supabase db push`. `20270309000000_parasail_seed.sql` crea el proveedor Marine Parasail
   y el producto Parasail (inactivo, precio 0 hasta poner la tarifa real). Después, `supabase/verificacion.sql` en el SQL Editor: 8 filas «OK».
2. **Variables de entorno** (Vercel → proyecto **parasailcartagena**, el mismo de la web → Settings → Environment Variables, solo servidor):
   `SUPABASE_URL`, `SUPABASE_ANON_KEY` (llave *anon/publishable*), `SUPABASE_SERVICE_ROLE_KEY` y `SITE_URL=https://parasailcartagena.com`
   (la API compara el `Origin` con ella). Lista completa en `.env.example`. El panel no tiene proyecto ni dominio propios (ver `README.md`).
3. **Crear el primer administrador.** El panel no tiene registro público, pero Supabase sí lo permite por defecto: en Authentication →
   Sign In / Providers desactiva *Allow new users to sign up*. Luego en Authentication → Users → *Add user* (correo + contraseña, "auto confirm"), y en el SQL Editor:
   ```sql
   insert into public.staff (user_id, role, full_name)
   select id, 'admin', 'Jaider Sánchez' from auth.users where email = 'TU_CORREO';
   ```
   Desde ahí, los demás usuarios se crean en **Usuarios** dentro del dashboard.
4. **Google Apps Script**: pega el `google-apps-script/Code.gs` actualizado y *Implementar → Administrar implementaciones → Nueva versión* (la URL no cambia).
   Solo agrega la acción de **lectura** `export` para conciliar saldos (ver §5). No cambia el respaldo existente.
5. **Proveedores y reglas**: en *Proveedores* crea cada proveedor y su regla de comisión; en *Reservas* asigna proveedor a las reservas (o edita desde la ficha).
6. Abre **`https://parasailcartagena.com/admin`** e inicia sesión. Ese es el enlace para compartir (WhatsApp muestra su propia tarjeta «Administración de reservas · Parasail Cartagena»); en el celular se puede *Añadir a pantalla de inicio* y se abre como app. `/#/admin` sigue funcionando.

## 2. Roles (la base los hace cumplir, no solo la pantalla)

> Y existe **Control de disponibilidad** (guías, proveedores y responsables de cada experiencia): un panel aparte, para el celular. Ve los cupos y las reservas de la empresa **solo de sus productos autorizados** (dinero solo de lectura), marca la asistencia y registra las unidades que vende por fuera. No crea reservas, clientes ni pagos, no ve métricas ni comisiones y no entra a los paneles de asesores ni de administración. Ver §8p.

> **Desde la migración `20270202000000_roles_seller_operations.sql` (§8zm):** el **asesor es vendedor** (solo lo suyo) y el **proveedor es la
> operación** (todas las reservas). La tabla de abajo ya está al día.

| | Administrador | Asesor (vendedor) | Proveedor (operación) |
|---|---|---|---|
| Reservas que ve | Todas | **Solo las que vendió él** (`advisor_id` = él), con pago confirmado | **Todas** las reservas con pago confirmado, de cualquier empresa y de cualquier vendedor |
| Información de cada reserva | Toda | Teléfono, recogida, valor, abonado y por cobrar (sin descuentos ni comisiones) | **Toda**: teléfono, recogida, hotel, valor, abonado, por cobrar, estado de pago, quién vendió y la empresa (sin descuentos ni comisiones) |
| Potenciales | Todos (también los sin dueño, que asigna él) | **Solo los asignados a él** | No |
| Cotizaciones | Todas | **Solo las que creó él** | No |
| Clientes | Todos | **Solo los suyos**, y de cada uno solo sus ventas, cotizaciones y potenciales | No |
| «Sin pagar» (reservas web sin pagar) | Sí | **No** | No |
| Panel | Todo | Resumen, Hoy y Metas (lo suyo), Reservas, Potenciales, Clientes, Cotizaciones, Novedades, Nueva venta, Operación y Disponibilidad | Resumen, **Reservas**, Operación y Novedades, con el dinero a la vista |
| Marca asistencia | Sí | Sí, en sus ventas (desde el día de la actividad) | Sí, en **cualquier** reserva (desde el día de la actividad) |
| Registra novedades | Sí (las aprueba él) | Sí, en sus ventas → **quedan pendientes**; ve las de sus ventas aunque las reporte otro | Sí, en cualquiera → quedan pendientes (salvo inasistencia/incidencia); **ve todas** |
| Reporta un abono | Sí (puede verificarlo al instante) | Sí, en sus ventas → queda **por verificar** | Sí, en **cualquiera** → queda **por verificar** |
| Vende o cotiza | Sí | Sí | **No** |
| Cambia precios, descuentos, pagos, comisiones, cierres, usuarios | Sí (con motivo, auditado) | **No** | **No** |
| Aprueba novedades / pagos / cierres | **Solo él** | No | No |

Cómo se garantiza: asesores y proveedores **no tienen permiso de tabla** sobre `bookings`/`payments`; las vistas `ops_bookings`/`my_changes` recortan filas y columnas por
rol, y cada función (`set_attendance`, `report_change`, `verify_payment`, …) valida el rol dentro de la base (`require_role`). La API usa el **JWT del usuario** con la llave
pública, nunca la `service_role`, para leer o escribir en nombre de una persona.

## 3. Estados (separados a propósito)

* **Reserva** (`booking_status`): pendiente de confirmación · confirmada · reprogramación solicitada (solo mientras haya un cambio pendiente de aprobar) · cancelada · finalizada. **Una reserva reprogramada (de fecha o de horario) sigue «Confirmada»** (en verde): que se reprogramó se ve aparte, con «(reprog.)» junto a la fecha, y en la ficha con la fecha original o el conteo de cambios (`reschedule_count`). El estado antiguo «reprogramada» ya no se usa: la migración `20261122` pasó las existentes a «Confirmada».
  Pasa sola a *confirmada* cuando Bold aprueba el anticipo (o el administrador verifica un pago manual), a *cancelada* si el link vence o hay reembolso total en Bold.
* **Pago** (derivado del ledger): pendiente · parcial · pagada · en verificación · reembolso parcial · reembolsada.
  *Pagada* solo si lo **aprobado neto** ≥ venta neta; un anticipo del 20 % es **pago parcial**.
* **Asistencia**: pendiente · asistió · no asistió · incidencia. Marcarla **nunca** toca lo financiero.
* `bookings.status` sigue siendo el estado del cobro en línea que usa el código vivo (webhook, cron, hoja de Google). No se cambió su significado.

## 4. Reglas de cálculo

* Todo en **pesos enteros** (`integer`; el COP no tiene centavos). Sin coma flotante en ningún importe.
* **Venta** = reserva confirmada/reprogramada/finalizada. **Venta neta** = total − descuento. Una reserva con el link de pago abierto **no** es venta ni dinero recibido.
* **Dinero recibido** = pagos **aprobados** (Bold firmado o manual verificado) por **fecha del pago** (hora de Colombia), menos reembolsos. Pendiente de verificación **no cuenta**.
* **Zona horaria: SIEMPRE la de Colombia (UTC−5, sin horario de verano)**, sin importar la del celular o el computador de quien abre el panel. En la base, los días se calculan con `bogota_date(now())` y los instantes se agrupan por hora de Colombia; en el panel, `stamp()` y el reloj del encabezado (`clockNow()`) usan `America/Bogota` (`ZONA_COLOMBIA` en `src/admin/format.ts`), «hoy» sale de `todayIso()` (UTC−5) y la fecha de una actividad es un día del calendario que no se corre. No se muestra ninguna etiqueta ni reloj de «Colombia»: la zona horaria se aplica por dentro; el encabezado solo dice «Hoy · sáb, 7 de nov». **Regla para el futuro:** nada del panel usa `getHours()`, `toLocaleString()` sin `timeZone` ni `new Date('YYYY-MM-DD')` local. Las pruebas del panel dan el mismo resultado con `TZ=UTC`, `Pacific/Auckland`, `Asia/Tokyo` y `America/Los_Angeles` (`src/admin/zonaHoraria.test.tsx`).
* **Saldo pendiente** = venta neta − neto pagado, solo para reservas con algún pago aprobado y no canceladas.
* **Fecha base** (selector del encabezado): *creación* (ventas) o *actividad* (operación). Son métricas distintas y el cierre mensual usa cada una donde corresponde.
* **Valor neto al proveedor** (lo que se le paga; internamente `commission_*`): el administrador define un valor fijo en pesos **por pasajero** o **por reserva**, por proveedor y experiencia (la opción de porcentaje se retiró de la pantalla; las reglas antiguas siguen funcionando). Se congela en la reserva (`commission_cop` + `commission_rule` con la regla usada) al confirmarse con proveedor.
  `percent_of_sale` = `round(venta_neta × puntos_básicos / 10000)` · `fixed_per_pax` = valor × (adultos + niños) · `fixed_per_booking` = valor.
  Las **reglas no se editan** (trigger): se crea una nueva con su vigencia y la anterior se cierra el día previo. Cambiar una tarifa **no** recalcula comisiones ya calculadas;
  reprogramar tampoco. Solo se recalcula mientras esté "por liquidar" y cambie algo económico de la propia reserva (precio, descuento, pasajeros, experiencia, proveedor).
  El administrador puede fijarla a mano (`set_booking_commission`, queda auditado como `manual_override`).
* **Generada** = por liquidar + en liquidación + pagada · **Pagada** = liquidación pagada · **Pendiente de liquidar** = estado `pending`.
* **Gastos y resultado operativo**: se muestran como «—» hasta que se definan costos y reglas; no se inventan.
* **Velocidad del Resumen**: `admin_dashboard` calcula la gráfica diaria en **una sola pasada** agrupada por día y cuenta las reservas (nuevas, sin proveedor, por asistir, links de pago) directo en la tabla `bookings`; no recorre la vista `admin_bookings` (que suma los pagos de todas las reservas) una vez por día. Con ~3.000 reservas pasó de ~3,3 s a ~0,01 s con exactamente el mismo resultado (migración `20261116000000_dashboard_fast.sql`; suelta: `aplicar-resumen-rapido.sql`, y su marcha atrás `revertir-resumen-rapido.sql`). **Regla para el futuro:** dentro de una función del panel no se consulta `admin_bookings`/`booking_finance` dentro de una subconsulta que se repite por fila o por día; si hace falta por día, se agrupa una vez. Las pruebas `W1–W6` (`supabase/tests/admin_scenarios.sql`) comprueban que la gráfica y las alertas cuadran con el resto del tablero.

## 5. Google Sheets y Apps Script

* Hoy la hoja es **respaldo + reporte + captura manual del saldo** (columnas verdes). La dirección sigue siendo **Supabase → Sheets**; el dashboard no escribe en la hoja ni sincroniza de vuelta (no hay bucle posible).
* Lo único que vivía solo en la hoja (casilla «Saldo cobrado», método, notas) se **concilia** desde *Pagos → Conciliar con Google Sheets*:
  1. *Revisar (sin guardar)* muestra el informe: filas de la hoja, coincidencias, huérfanas (ID que no existe en Supabase: **nunca se crean**), por importar y omitidas.
  2. *Importar* guarda antes una **copia de lo leído** en la bitácora de integraciones y crea cada saldo como pago manual **por verificar** con `source_key = sheet:<id>:saldo`
     (repetir no duplica). El administrador los aprueba en *Pagos*. Las notas solo entran donde la reserva no tiene notas.
* No se borra ni reemplaza nada de la hoja. Mientras la hoja siga recibiendo el respaldo, un pago manual aprobado en el dashboard **no** cambia la columna «Pagado en línea» (es del cobro Bold).
* Los fallos del respaldo y los pagos de Bold con monto distinto quedan en *Auditoría → Errores de integración*.

## 6. Pagos y Bold

* La confirmación sigue saliendo **solo** del webhook firmado (HMAC) y es idempotente por evento (`booking_events`). Un trigger copia cada cambio al ledger `payments`.
* **Dos avisos casi simultáneos del mismo pago** (Bold repite sus avisos) ya no envían todo dos veces: la reserva pasa a «pagada» con un solo cambio atómico en la base (`status=neq.paid`) y **solo el aviso que lo logra** manda los correos, el WhatsApp, las conversiones y el respaldo en la hoja. El segundo lo deja anotado («aviso repetido: la reserva ya estaba pagada») y no hace nada más. Antes los dos creían ser los primeros y Resend y Superchat respondían 409 (error de integración sin consecuencia visible para el cliente, pero con el aviso al asesor posiblemente duplicado). Si Bold aprueba y la reserva no se puede marcar como pagada, queda un error a la vista y la conciliación con Bold la recupera.
* **Monto distinto** al cobrado: la reserva NO se confirma (como antes), pero ahora el pago queda en el ledger como **por verificar** (`source_key = bold:<evento>`) y en la bitácora.
* El ledger **no se edita ni se borra** (triggers): un error se corrige con un reembolso/ajuste. Cada pago manual guarda quién lo **reportó** y quién lo **verificó**.
* *Registrar reembolso* **anota** un reembolso en el ledger; no mueve dinero (si fue por Bold, hay que hacerlo también en su panel).
* Si el aviso de Bold no llega, el sistema consulta a Bold por el estado del link de cada reserva pendiente (cada 5 min, solo links propios) y confirma cuando Bold dice pagado y el monto cuadra; el administrador también puede usar **«Confirmar pago de Bold»** en el detalle de la reserva. Lo que no cuadra (monto distinto, referencia ajena, pago de pruebas) no se confirma y queda en *Errores de integración* / pagos por verificar para revisión manual.

## 7. Cierres mensuales

*Cierres → elegir mes*: totales, por experiencia y proveedor, conciliación (bloqueos y advertencias) y las reservas incluidas. **Bloquea el cierre** si hay pagos por verificar o novedades por aprobar del mes.
Al aprobar se guarda una evidencia (snapshot) y se bloquean los cambios **ordinarios** a reservas cuya fecha de actividad cae en ese mes y a pagos fechados en él.
Corregir exige **«Corrección extraordinaria»** (motivo ≥ 10 letras, dura 2 h, auditada); al volver a aprobar se crea una **versión nueva** y la anterior queda como «reemplazada» (nunca se borra).
Los eventos *posteriores* al cierre (p. ej. un saldo cobrado en el mes siguiente) se contabilizan en el mes en que ocurren y se ven como «diferencias contra los datos de hoy».
El webhook de Bold y el cron **no** se bloquean (un pago real no puede perderse).

## 8. Pruebas

| Qué | Cómo | Resultado |
|---|---|---|
| Base de datos (Postgres 16 real: RLS, roles, triggers, dinero, cierres, auditoría, inventario y concurrencia) | `PGHOST=… PGUSER=… supabase/tests/run.sh` (cada archivo de escenarios corre en una base nueva) | 885 comprobaciones + prueba de concurrencia |
| API y frontend | `npm test` | ver resultado final |
| Tipos / lint / build | `npm run typecheck && npm run lint && npm run build` | limpios |

Los escenarios pedidos (1–15) están cubiertos en `supabase/tests/admin_scenarios.sql` (los números aparecen en cada aserción), `api/admin.test.ts` y `src/admin/admin.test.tsx`.

## 8b. Eliminar reservas (solo administrador)

*Reservas → casillas → **Eliminar (n)***, **Eliminar canceladas (n)**, o **Eliminar** en la ficha de una reserva. Pide motivo y escribir `ELIMINAR`.
Borra la reserva, sus pagos, novedades y eventos de Bold en Supabase, y después quita su fila de Google Sheets (necesita la versión nueva del `Code.gs`, con la acción `delete`).
**No se elimina** lo que ya está en una liquidación a proveedor ni lo de un mes con cierre aprobado: se omite y se informa. Es irreversible; el dinero cobrado de lo eliminado sale de los reportes.
Queda una constancia sin datos personales (`deleted_bookings`: qué fue, fecha, dinero que tenía, quién y por qué) y el renglón de auditoría (con datos personales enmascarados). Migración: `20261102000000_admin_delete_bookings.sql` (archivo suelto `aplicar-eliminar-reservas.sql`).

## 8c. Proveedor automático por experiencia

*Proveedores → Quién atiende cada experiencia*: eliges el proveedor de parasail. Desde ahí, **cada venta nueva de la web recibe sola ese proveedor** y, al confirmarse el pago, se calcula el valor neto a pagarle con su regla de *Valor a pagar*.
La casilla «Asignar también a las reservas que ya existen sin proveedor» regulariza las anteriores (omite canceladas y meses con cierre aprobado). Quitar la asignación solo afecta a las reservas futuras. Migración: `20261103000000_default_provider_per_experience.sql` (suelta: `aplicar-proveedor-por-experiencia.sql`).

## 8d. WhatsApp: tiempos y diagnóstico

*Auditoría → Mensajes* (antes «WhatsApp»; incluye también los avisos de Bold y los correos de Resend): cuándo sale cada mensaje, estado de las plantillas en Superchat (aprobada, variables que coinciden), botones **«Enviarme prueba»** (solo al número del asesor, con datos de ejemplo) y los **últimos envíos** con lo que respondió Superchat (cada envío queda registrado, enviado o rechazado, con el número enmascarado).
Tiempos: **pagó** → en segundos (webhook de Bold); **dejó el pago sin terminar** → a los `ABANDONED_AFTER_MINUTES` (10), revisando cada 5 min (llega entre el minuto 10 y el 15); el link dura `EXPIRE_AFTER_MINUTES` (30). Con llaves de pruebas de Bold no hay webhook automático.

## 8h. Avisos por WhatsApp (quién recibe cada aviso de venta)

Los números que reciben los avisos de WhatsApp no están fijos en variables de Vercel: se agregan, pausan y quitan desde el panel
(menú **Avisos WhatsApp**, solo administrador) y el cambio vale **de inmediato**.

* **Qué se envía:** **✅ Venta pagada** (en segundos, cuando la pasarela confirma el pago) y **⏳ Pago pendiente** (a los
  `ABANDONED_AFTER_MINUTES` sin pagar). Plantillas de Superchat `alerta_venta_pagada` y `alerta_venta_sin_pago`; cada número elige cuál recibe.
* **Qué se puede hacer:** *Agregar número* (nombre + WhatsApp: un celular de Colombia se escribe tal cual, `300 123 4567`; de otro país con `+`
  e indicativo), interruptor para pausar sin borrar, *Editar*, *Quitar* y **Probar** (mensaje de ejemplo solo a ese número). No se repiten números.
* **Aviso de configuración:** la pantalla avisa si faltan la llave/canal de Superchat o el ID de la plantilla, y si nadie está recibiendo.
* **Auditoría:** quién agregó, pausó, editó o quitó un número queda en *Auditoría → Movimientos*.
* **Respaldo:** mientras nadie toque la lista, los avisos van a `ADVISOR_WHATSAPP`; si la base no responde al enviar, también (nunca se
  pierde una venta) y queda una advertencia en *Auditoría → Errores de integración*.
* **Base:** migración `20261118000000_whatsapp_sales_recipients.sql` (`whatsapp_recipients`, `whatsapp_report_settings`).
  Pruebas: `supabase/tests/sales_recipients_scenarios.sql`.

## 8i. Cambiar el horario de una reserva (si el cliente lo decide)

Antes solo se podía cambiar la **fecha**. Ahora también el **horario**, de las dos maneras que ya existían para la fecha:

* **Administrador, directo:** en la ficha de la reserva → **Editar** → «Horario de la actividad». Queda en el historial y en la auditoría con quién y por qué.
* **Asesor, proveedor o administrador, por solicitud:** **Novedad** → «Fecha u horario · lo pide el cliente» (también «por clima» o «lo decide el proveedor»). La **fecha es opcional** si solo cambia la hora. La solicitud queda **pendiente** y la reserva en «cambio solicitado» hasta que el administrador la **aprueba** en *Novedades*; al aprobar cambian la fecha y/o el horario. Si la rechaza, no cambia nada.

Qué se puede elegir:

* **Reserva de la web** (`slot_id`): el horario sale de la lista de su experiencia. La **parasail** tiene seis (5:00, 5:30 y 6:30 a. m.; 4:00, 5:00 y 5:30 p. m.). El **parasail** (6:15 p. m.) y el **parasail** (5:30 a. m.) tienen uno solo: ahí solo se cambia la fecha.
* **Venta manual** (`start_time`): se escribe la hora (HH:MM); su horario de la web siempre es «manual».

Reglas:

* Un cambio **solo de horario** también cuenta como reprogramación (suma a «Reprogramaciones» y aparece «(reprog.)» junto a la fecha); la reserva **sigue «Confirmada»**. Si cambian fecha y horario a la vez, cuenta **una** sola.
* **No cambia** el precio, el descuento, lo pagado ni la comisión.
* No se cambia el horario de una reserva **cancelada**.
* **Aviso al cliente:** después de un cambio, la ficha muestra **«Avisar el cambio al cliente»**, que abre el chat de WhatsApp con el mensaje ya escrito (nombre, experiencia, fecha y hora nuevas). **Lo envía una persona**; el sistema no manda nada solo.
* La base valida que el horario sea de esa experiencia (`valid_slot`); una prueba comprueba que coincida con `src/config/experiences.ts`. Si algún día se agrega un horario, hay que agregarlo en los dos sitios.

SQL: `docs/dashboard/aplicar-cambio-de-horario.sql` (migración `20261121000000`) y después `docs/dashboard/aplicar-reprogramada-sigue-confirmada.sql` (migración `20261122000000`: una reprogramada sigue «Confirmada»; también devuelve a «Confirmada» las que ya estaban «Reprogramada»). Solo agrega columnas al historial y reemplaza `admin_update_booking`, `report_change` y `decide_change`; es idempotente y va en una transacción. **Aplícalo antes de usar la versión nueva del panel**: sin él, elegir un horario falla con un error claro. Pruebas en Postgres real: `supabase/tests/booking_time_scenarios.sql` (49 comprobaciones).

## 8j. Panel con la marca y portada del asesor

El panel (todos los roles) ahora usa la **paleta y la tipografía del manual de marca**: fondo azul vivo con las ondas del manual, menú lateral azul marino con la mascota, encabezado crema, y el contenido sobre una hoja clara con sombra «sticker». Desde el pase de marca de todas las secciones, también las tablas, cifras y formularios usan ese lenguaje (ver «Piezas compartidas con la marca» más abajo). En el celular el menú de abajo es una **barra flotante** con margen inferior: así no queda debajo de la barra de inicio de iPhone (el panel instalado en la pantalla de inicio no reporta la zona segura, por eso el margen es fijo y no depende de ella). Los colores y la letra de marca para el panel son `bg-crab`, `bg-sand`, `bg-lagoon`, `bg-sheet`, `font-brand` y `panel-bg` (definidos en `src/index.css`; los nombres `coral/sea/sun` del panel siguen siendo los de siempre).

**Piezas compartidas con la marca** (`src/admin/ui.tsx`; las usan todas las secciones, así una pantalla nueva sale con la marca sin hacer nada especial):

* `Card`: tarjeta con el título en Archivo expandido sobre arena y borde marino suave. `Kpi`: cifra tipo «sticker» sobre los colores de la marca (`tone` o `color`); con `onClick` o `href` es un botón con flecha que lleva a otra parte o filtra.
* `FilterBar` + `Segmented` + `SearchInput`: lo que se está viendo y cómo filtrarlo en **una sola barra** (opciones como pestañas, la elegida en marino suave y con contador cuando hay pendientes). Así están Reservas, Pagos, Sin pagar, Potenciales, Novedades, Recepción, Usuarios, Ventas de aliados, Auditoría y Reportes.
* `MenuButton` / `MenuItem`: acciones que se usan poco (p. ej. «Limpieza» en Reservas) en un menú, para que no llenen el encabezado. `LINK_BTN`: un enlace con el dibujo del botón secundario (descargas). `ROUND_BTN`: botón redondo (flechas, paginación).
* `DataTable`, `Pagination`, `PageTitle`, `Empty`, `Notice` y los campos: cabecera crema, filas que se resaltan al pasar, letra marina.
* Íconos del panel (lucide), no emojis, en etiquetas y botones. Los emojis quedan solo dentro de los mensajes de WhatsApp y en el panel del conductor, donde se eligieron a propósito.
* Las pestañas de Disponibilidad y del conductor siguen en azul claro (decisión de ese panel).

La **portada de asesores y proveedores** («Resumen») trae:

* **Bienvenida** con el saludo según la hora de Colombia y el resumen del día en una frase. Sin botones repetidos: *Nueva venta*, *Operación* y la búsqueda ya están en el menú y en el encabezado; en pantallas grandes queda solo *Actualizar* (en el celular, el botón de recargar del encabezado).
* **Progreso del día:** anillo con las actividades de hoy que ya tienen asistencia anotada, pasajeros atendidos y, para quien ve dinero, lo cobrado de las reservas de hoy. El proveedor no ve dinero.
* **Línea de tiempo del día:** las actividades de hoy por hora (horario de la web u hora escrita en la venta manual; sin hora, al final), con «Ahora», la siguiente destacada y un aviso de las asistencias sin marcar. Tocar una abre la misma hoja de acciones de la Agenda.
* **Celebraciones:** confeti y la mascota al marcar «Asistió», al registrar un cobro y cuando se completa la asistencia de todo el día. Solo se disparan por una acción de **esa persona** (no cuando otro dispositivo cambia los datos) y se apagan con «reducir movimiento».
* **La hoja de una reserva se cierra sola** (Agenda, línea de tiempo o Por cobrar) cuando el ajuste que haces deja la reserva sin nada pendiente, para no tener que pulsar «Cerrar». Reglas: marcar la asistencia cierra la hoja si no queda saldo por cobrar (si queda, sigue abierta para cobrar); cobrar el saldo la cierra si no queda asistencia por marcar (si es de hoy y falta, sigue abierta); registrar una novedad siempre la cierra. Una incidencia cuenta como asistencia marcada.
* **Tarjetas de conteo:** el número grande son **reservas** y debajo van los pasajeros («2 reservas · 4 pasajeros»). «Próximos 7 días» cuenta **desde mañana** hasta dentro de 7 días (hoy va aparte en «Actividades hoy»). El asesor ve las reservas de **todos** (web, administrador y otros asesores) con pago confirmado; no ve las «pendientes de confirmar» (link de pago abierto sin pagar) ni las canceladas. Si los conteos no cuadran, `docs/dashboard/diagnostico-reservas-asesor.sql` (solo lee) dice si falta la regla «asesores ven todo» y cuántas reservas quedan ocultas por estado.
* **«Más adelante»:** debajo de la Agenda salen las reservas que empiezan **después de los 7 días** del resumen (las 8 más cercanas, con el total «N reservas después de los 7 días» y un botón para ver todas). Así el asesor ve **todas** las reservas con pago confirmado, no solo las de la semana. Usa la lista de Reservas (`ops-bookings`, desde el día 8 en adelante), sin cambios en la base de datos. Se abren con la misma hoja de acciones.
* **«Actualizar» en las pantallas del asesor:** además de la actualización automática cada 30 segundos, el Resumen (en la bienvenida), Reservas, Operación y Novedades traen un botón **Actualizar** que vuelve a pedir los datos sin recargar la app (gira mientras actualiza). Es el mismo botón del Resumen del administrador (`RefreshButton` en `ui.tsx`).
* **La fecha en palabras:** bajo cada campo de fecha de una reserva (fecha de la venta y de la actividad en *Nueva venta*, editar reserva, novedad de cambio de fecha y cambiar el día de una visita) sale escrita, por ejemplo «Lunes, 16 de noviembre de 2026 · en 9 días», para notar un error de captura antes de guardar. Si la fecha está a más de 90 días, sale en ámbar con «revisa que sea la fecha correcta» (`DateInWords` en `ui.tsx`).
* **Hora de registro de cada venta y cada cambio** (siempre en hora de Colombia): la **venta** se muestra como «Registrada» (día y hora) en las listas de Reservas del administrador (con orden) y del asesor, y en la ficha; el **cambio** (novedad) como «Reportada … por …» con día y hora, y «Resuelta por … el …», en Novedades y en la ficha; los **pagos** y los **movimientos del historial** también traen día, hora y quién. **Límite:** una venta manual registrada con una *fecha de venta* anterior queda con esa fecha a las 12:00 p. m. como «Registrada» (así cuenta en el día correcto de los reportes); la hora real en que se escribió en el sistema está en la auditoría.
* **Botón de recargar (celular):** la app instalada en la pantalla de inicio no tiene barra de dirección ni botón de recargar del navegador, así que el encabezado trae uno («Recargar la app», solo en pantallas de menos de 1024 px). Recarga todo (datos y la versión más reciente del panel) y deja la pantalla en la que estabas.
* **Búsqueda rápida** (lupa del encabezado o **Ctrl/⌘ + K**, en todos los roles): salta a una pantalla o encuentra una reserva por nombre o celular y la abre (administrador en *Reservas*, asesor en *Consulta*). El proveedor y Recepción solo saltan a pantallas.

SQL: `docs/dashboard/aplicar-portada-del-asesor.sql` (migración `20261125000000`): solo agrega `start_time` a las listas de `ops_summary`. Es idempotente, va en una transacción y **no es obligatorio**: sin él, las ventas manuales salen en la línea de tiempo como «Sin hora». Pruebas en Postgres real: `supabase/tests/admin_scenarios.sql` (M20–M21); en pantalla: `src/admin/portada.test.tsx`.

## 8k. Adultos y niños: venta manual y cambio de personas

Para llevar el control de quién va a cada actividad:

* **Nueva venta:** en vez de un solo número de «Personas», hay dos contadores, **Adultos** (mínimo 1) y **Niños** (puede ser 0), hasta 200 entre los dos. El valor sigue siendo *precio por persona × (adultos + niños)*; si los niños tienen otra tarifa, se registra como **descuento**. La reserva guarda `adults` y `children`, y se ven en la ficha, en la lista de reservas («3 pax (2 adultos · 1 niño)»), en el CSV (columnas **Adultos** y **Niños**) y en la hoja de Google.
* **Cambiar las personas de una reserva (solo administrador):** ficha de la reserva → **Editar** → *Adultos* y *Niños*. Al cambiarlas se **propone el precio total** con el mismo valor por persona (se puede corregir a mano) y el formulario avisa si queda **saldo por cobrar** o si ya se pagó **más** que el valor nuevo (hay que registrar el reembolso). Pide motivo y queda en el *Historial de modificaciones* («Adultos: 2 → 3 · Niños: 0 → 1»).
* **Reserva de la web:** el precio sigue siendo fijo (se pagó en línea), **salvo el precio total cuando cambia el número de personas** (si se suma o se quita a alguien, el valor tiene que poder ajustarse). El descuento sigue bloqueado.
* **Comisión del proveedor:** si el proveedor cobra *valor neto por pasajero* y la comisión sigue pendiente, se **recalcula sola** con el nuevo número de personas. Si ya está en una liquidación (o el mes está cerrado) **no se puede cambiar** (`commission_locked` / `period_closed`): se anula la liquidación o se registra un ajuste.
* No se cambian las personas de una reserva **cancelada**. Cambiar las personas **no** cuenta como reprogramación.

SQL: `docs/dashboard/aplicar-personas-de-la-reserva.sql` (migración `20261126000000`). Reemplaza `create_manual_sale` (dos parámetros nuevos al final, con valor por defecto) y `admin_update_booking`; **no cambia datos**, es idempotente y va en una transacción. Es **compatible hacia atrás**: se puede aplicar antes o después de publicar el panel nuevo (un panel anterior sigue registrando las personas como adultos). Sin el SQL, el panel nuevo falla con un error claro al registrar una venta o al cambiar las personas. Pruebas en Postgres real: `supabase/tests/booking_people_scenarios.sql` (40 comprobaciones).

## 8l. Clientes potenciales desde Superchat (agenda de seguimientos)

Cuando un cliente escribe por WhatsApp y dice que le interesa una experiencia para cierta fecha, el asesor lo deja anotado **en Superchat**, en los atributos del contacto, y el contacto aparece solo en el panel → **Reservas → Potenciales**:

| Atributo en Superchat | Id | Para qué |
|---|---|---|
| **Potencial** | `ca_…` | **Disparador**: cuando dice **SI** y se guarda el contacto, pasa al panel. Con otro valor (o vacío) no se guarda nada. |
| Fecha Xperiences | `ca_…` (`SUPERCHAT_ATTR_DATE`) | Día de la **experiencia** (el vuelo): al vender o cotizar ya va puesto en la fecha de la actividad (acepta «solo fecha», «fecha y hora» o texto 20/12/2026, 20/12). Con ella se calcula el recontacto. |
| Pasajeros | `ca_…` | Cuántos van. |
| Documento | `ca_…` (`SUPERCHAT_ATTR_DOCUMENT`) | Opcional: pasa a la venta y a la cotización. Requiere la migración `20270313000000_prospect_document.sql`. |

La experiencia **no se pide**: Parasail es un solo producto. *Vender* y *Cotizar* eligen solos el único producto del catálogo y las plantillas que lo nombran dicen «Parasail».

Nombre, apellido, teléfono y usuario de WhatsApp salen del mismo contacto (`first_name`, `last_name`, `handles`). Opcionales: si se crean en Superchat los atributos «Fecha de seguimiento» y «Nota de seguimiento», también se usan.

* **Cómo llega:** al guardar el contacto Superchat avisa a `POST /api/superchat-webhook?token=…` (eventos `contact_created` y `contact_updated`). El servidor **no usa los datos del aviso**: vuelve a leer el contacto en Superchat con la llave de la API y lo guarda en `prospects` (una fila por contacto; volver a guardarlo la actualiza). Si Superchat o la base fallan responde 502 para que Superchat reintente y queda en *Auditoría → Errores de integración*.
* **Solo contactos de Parasail Cartagena:** la cuenta de Superchat es **una sola para todas las marcas** (Wayuu Adventures, Wayira, Mendihuaca, Volar…) y el atributo «Potencial» es compartido. Por eso, antes de guardar, el servidor lee las conversaciones del contacto y solo lo guarda si tiene alguna en un **canal de Parasail Cartagena**: el WhatsApp «Parasail Cartagena» (`SUPERCHAT_CHANNEL_ID`) o el Instagram «Parasail Cartagena Club de playa» (`mc_…`, por defecto en `SUPERCHAT_EXTRA_CHANNEL_IDS`). Si no, responde `ignored · other_channel` y no guarda nada. Si Superchat no deja leer las conversaciones, 502 (o 503 si limita) para que reintente. Sin `SUPERCHAT_CHANNEL_ID` no se filtra.
* **Agenda:** tira de la semana (Atrasados · Hoy · Mañana · cada día · Más adelante) y tarjetas agrupadas por el día del **próximo seguimiento**. Al llegar, el seguimiento queda en el **recontacto sugerido** (ver abajo). Botones: *Enviar plantilla* (por Superchat; ya no hay botón para abrir WhatsApp aparte), *Recordar el día*, *Ya le escribí* (registra el seguimiento, una nota y el próximo día: mañana, en 3 días, en 1 semana u otra fecha), *Vender* y *Perdido*. Pestañas *Vendidos* (con *Ver venta* cuando está enlazada) y *Perdidos* con *Reabrir*.
* **Recontacto según la llegada** (`src/lib/recontact.ts`, el mismo cálculo en el servidor y en el panel): llega hoy o mañana → hoy; en 2–7 días → la víspera; 8–21 → 3 días antes; 22–60 → 7 días antes; más de 60 → 15 días antes. Si llega en **temporada alta** (puente festivo, Semana Santa, 15 dic–15 ene, 15 jun–31 jul) la anticipación se duplica. Si el día cae en **domingo o festivo** de Colombia (Ley Emiliani y los de Pascua, calculados para cualquier año) se adelanta al día hábil anterior. Nunca en el pasado ni después de la llegada. La tarjeta dice por qué («7 días antes de llegar · llega en puente festivo (…)») y, si el asesor movió la fecha, ofrece *Usar esa fecha*. Si en Superchat cambia la llegada, el recontacto se recalcula (una «Fecha de seguimiento» nueva de Superchat sigue mandando).
* **Enviar plantilla** (sin buscar el chat): el asesor elige una plantilla aprobada de Superchat (queda elegida la última que usó, o la de *recordatorio a un potencial*), las variables se llenan solas desde la ficha (nombre, experiencia, llegada, pasajeros; se adivinan por el nombre de la variable o el texto alrededor) y se ve el mensaje tal como llega. Sale por la API de Superchat al **celular** del potencial y, si no hay número, al **handle de WhatsApp** del contacto (`ch_…`, se guarda desde el webhook). Respeta la lista «no contactar» de Campañas, queda como seguimiento (`prospect_template_sent`) y luego pide el próximo recontacto. Rutas: `GET /api/admin/prospect-templates`, `POST /api/admin/prospects/:id/send` (`api/_lib/admin/prospects.ts`).
* **Ficha editable** (lápiz en la tarjeta; *Editar* en Vendidos/Perdidos): nombre, celular, usuario de WhatsApp, experiencia, llegada, pasajeros, notas y día de recontacto (`update_prospect`; al cambiar la llegada se propone el recontacto nuevo). Lo editado en el panel **se respeta** cuando Superchat vuelve a avisar: el servidor guarda lo último leído de Superchat (`sc_snapshot`) y solo aplica los datos que cambiaron allá.
* **Vender desde el potencial (sin volver a escribir el cliente):** *Vender* en la tarjeta ofrece **Registrar venta** (ya pagó o abonó) o **Cotizar** (propuesta con enlace y PDF), y *Ya la registré: solo marcar como vendido* para cuando la venta se registró por otro lado. El formulario se abre con: **nombre y apellido** (separados del nombre de Superchat; si Superchat no tenía nombre —guarda el celular o «Sin nombre»— queda vacío para escribirlo), **celular** (uno colombiano sin el +57), **el producto del catálogo** que corresponde a su *Selección de experiencia* (sin importar tildes ni mayúsculas; si escribió varias, la cotización lleva un producto por cada una; si lo escrito sirve para dos productos no se adivina), su **precio**, el horario si el producto tiene uno solo y los **pasajeros como adultos**. Arriba se ve un recuadro con lo que el cliente dijo (experiencia, pasajeros, llegada y nota). La **fecha de la actividad no se llena sola**: la «Fecha» de Superchat es cuándo **llega** a Cartagena, así que se ofrece con un clic («Llega el … · usar ese día»).
  * **Al guardar** el panel llama `link_prospect`: la **venta** pasa el potencial a *Vendido* con esa reserva (aunque el celular se haya escrito distinto o el potencial no tuviera número); la **cotización** queda en la tarjeta del potencial («COT-0007 · enviada, sin abrir», «la abrió 3 veces», «vendida»…, con un clic se abre) y, **cuando se vende** (pago en línea o *El cliente pagó*), un disparador pasa el potencial a *Vendido* con la primera reserva de esa venta. Si el enlace falla, la venta o la cotización igual quedan guardadas (no se repiten) y la pantalla lo avisa; el cierre por celular de siempre sigue como respaldo.
  * Solo el administrador o quien hizo la venta / la cotización puede enlazarla; una reserva sin pagar o anulada no cierra un potencial (`not_a_sale`). No cambia `save_quote` ni `create_manual_sale`: solo agrega `quotes.prospect_id`, `link_prospect` y el disparador `quotes_close_prospect` (migración `20270116000000_prospect_sale.sql` → `docs/dashboard/aplicar-vender-desde-potenciales.sql`). Código: `src/admin/prospectSale.tsx` (armado de los datos) y `src/admin/pages/Prospects.tsx` (*Vender*).
* **Recordatorio:** el menú muestra cuántos seguimientos tocan **hoy o están atrasados** (Reservas y la pestaña Potenciales), y el Resumen muestra el aviso «Tienes N seguimientos pendientes para hoy → Ver agenda».
* **Se cierra solo:** si se paga una reserva web o se registra una venta manual con el **mismo celular** (últimos 10 dígitos), el potencial pasa a *Vendido* (y, si se vendió desde *Vender*, por el enlace aunque el celular no coincida). Si en Superchat cambian la experiencia o la fecha de alguien ya cerrado, se **reabre** (es un interés nuevo). Una «Fecha de seguimiento» nueva en Superchat manda; si no cambia, se respeta la que movió el asesor en el panel.
* **Permisos:** administrador y asesores (RLS). Solo el servidor da de alta (`upsert_superchat_prospect`, solo `service_role`); el panel cambia estados con `prospect_followup` y `set_prospect_status`. Auditoría registra cambios de estado, fecha y nota (sin datos personales).

**Puesta en marcha (una vez):**
1. Aplicar `docs/dashboard/aplicar-potenciales-superchat.sql` en Supabase (migración `20261201000000`). Sin él el webhook responde 502 y lo anota en Errores de integración.
   Luego `docs/dashboard/aplicar-recordatorio-potenciales.sql` y `docs/dashboard/aplicar-potenciales-v2.sql` (migración `20270111000000`: recontacto sugerido, ficha editable y envío de plantillas). **Aplicarlo antes de desplegar** el código nuevo: la lista de potenciales ya pide sus columnas.
   Después `docs/dashboard/aplicar-vender-desde-potenciales.sql` (migración `20270116000000`: *Vender* desde la tarjeta). **También antes de desplegar:** la lista de potenciales pide las cotizaciones de cada uno.
2. En Vercel crear `SUPERCHAT_WEBHOOK_TOKEN` (clave larga aleatoria) y redesplegar. Los ids de los atributos ya vienen por defecto (`SUPERCHAT_ATTR_*` solo si cambian).
3. Comprobar: `curl -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/superchat-webhook` → muestra si encontró cada atributo en Superchat y si el webhook está registrado.
4. Registrar el webhook en Superchat: `curl -H "Authorization: Bearer $CRON_SECRET" "https://<dominio>/api/superchat-webhook?setup=1"` (no lo duplica si ya existe).
5. Probar: marcar «Potencial: SI» en un contacto de prueba y guardar. Para forzar la lectura de un contacto sin esperar el aviso: `…/api/superchat-webhook?sync=ct_…`.

Pruebas: `supabase/tests/prospects_scenarios.sql`, `prospects_v2_scenarios.sql` y `prospect_sale_scenarios.sql` (Postgres real), `api/superchat-webhook.test.ts`, `api/prospect-send.test.ts`, `src/lib/recontact.test.ts`, `src/lib/prospectTemplate.test.ts`, `src/admin/prospectSale.test.ts` y `src/admin/prospects.test.tsx`.

## 8m. Número de documento del cliente (venta manual, opcional)

* **Nueva venta:** campo **«Número de documento (opcional)»** en la tarjeta *Cliente* (cédula, pasaporte o NIT). Se puede dejar vacío. Se guarda **sin puntos, guiones ni espacios y en mayúsculas** (`1.234.567-890` → `1234567890`); acepta de **4 a 20 letras o números**. Si no se escribe nada, el panel ni siquiera manda el campo: la venta se guarda como siempre.
* **Editar reserva (administrador):** el mismo campo en *Editar* para agregarlo, corregirlo o **borrarlo** (dejándolo vacío). Sirve también para reservas de la web. Queda en el *Historial de modificaciones* con quién y por qué (sin mostrar el número).
* **Dónde se ve:** en la ficha de la reserva («Documento del cliente», con puntos) y **solo para el administrador**. El asesor lo escribe al vender pero no lo vuelve a leer; el proveedor no lo ve. **No sale** en la lista de reservas, en el CSV ni en la hoja de Google.
* **Es un dato personal:** en la auditoría se registra como «[dato personal]» (la auditoría no se puede borrar, así que el número nunca debe guardarse ahí). Esa regla va **en la misma migración** y antes de que exista el primer documento.
* La política de privacidad de la web (`src/i18n/legal.ts`) enumera los datos que se recolectan (nombre, correo, WhatsApp, alojamiento…) y **no menciona el documento**. Conviene revisar con quien lleve lo legal si hay que agregarlo.

SQL: `docs/dashboard/aplicar-documento-del-cliente.sql` (migración `20261202000000`). Agrega la columna `bookings.holder_document`, reemplaza `create_manual_sale` (un parámetro nuevo al final), `admin_update_booking`, `audit_row` y la vista `admin_bookings` (columna nueva al final); no cambia datos, es idempotente y va en una transacción. **Compatible hacia atrás:** un panel anterior sigue vendiendo igual; el panel nuevo solo falla si se escribe un documento antes de aplicar el SQL. Pruebas en Postgres real: `supabase/tests/booking_document_scenarios.sql` (29 comprobaciones, incluida la de que ningún número aparece en claro en la auditoría).


## 8n. Infantes (0 a 4 años) en la venta manual

La web separa tres grupos y ahora la venta por WhatsApp/llamada también: **adultos (+12 años)**, **niños (5-11)** e **infantes (0-4)**. Los infantes **van gratis y no ocupan cupo**: solo se registran para que el equipo sepa cuántos llegan.

* **Nueva venta:** tercer contador **«Infantes (0-4 años)»** (0 a 20), con las edades junto a cada contador. El valor sigue siendo *precio por persona × (adultos + niños)*: el infante **no suma ni resta** y aparece aparte como «gratis». Un grupo necesita al menos 1 adulto. Si no hay infantes, el panel no manda el parámetro nuevo.
* **Editar reserva (administrador):** el mismo contador. Cambiar **solo** los infantes **no** toca el precio, **no** recalcula la comisión del proveedor y **no** abre el precio de una compra de la web (eso solo lo hace un cambio de adultos o niños). Se puede corregir aunque la comisión ya esté liquidada (no es dinero); los adultos y niños de una reserva liquidada siguen bloqueados. No en una reserva cancelada. Queda en el *Historial de modificaciones* («Infantes: 0 → 2»).
* **Dónde se ven:** ficha de la reserva, lista de reservas («3 pax (2 adultos · 1 niño · 2 infantes)»), la vista del asesor, **Operación** (asesores y proveedores: «+ 2 infantes (0-4 años, sin cupo)») y el CSV de reservas (columna **Infantes**). Las reservas de la **web** ya guardaban los infantes; hasta ahora el panel no los mostraba y ahora sí.
* **Las «personas» siguen siendo adultos + niños** (lo que cobra, lo que cuenta para la comisión por pasajero y lo que muestra «pax»).

SQL: `docs/dashboard/aplicar-infantes-en-la-venta-manual.sql` (migración `20261203000000`). Reemplaza `create_manual_sale` (un parámetro nuevo al final, con valor por defecto 0), `admin_update_booking` y las vistas `admin_bookings` y `ops_bookings` (columna `infants` al final); no cambia datos, es idempotente y va en una transacción. **Aplícalo ANTES de publicar el panel nuevo:** la lista de reservas y «Operación» piden la columna `infants` y fallan hasta que exista. (Aplicarlo antes es seguro: un panel anterior sigue funcionando igual.) Pruebas en Postgres real: `supabase/tests/manual_sale_infants_scenarios.sql` (35 comprobaciones).

## 8o. Anuncios (anuncios de Meta, ventas por anuncio y meta del mes) · solo administrador

Opción propia del menú, **al final de las opciones de trabajo** (después de Proveedores y antes de Configuración; `#/admin/anuncios`). **Es solo del administrador**: los asesores, recepción y proveedores no la ven en el menú, si abren la dirección se les lleva a su pantalla, la API les responde 403 y la base de datos tampoco les entrega nada (RLS y rol exigido en cada función). En el celular no entra en la barra de abajo (que conserva Resumen · Reservas · Nueva venta · Operación): se abre desde **«Más»**.

Inspirada en el «Dashboard de Meta Ads × reservas pagadas» de Jaider (aplicación aparte, hecha en Next.js). Lo que ya trae esta pantalla de ese panel: gasto y resultados de Meta, ROAS y costo por reserva, la tabla campaña → conjunto → anuncio **con las ventas de cada anuncio**, y la meta del mes. Falta traer (entregas siguientes): las vistas Leads y Funnel con etiquetas, la Bitácora de cambios de Meta y el Comparador antes/después, las decisiones por anuncio (ESCALAR / ITERAR / PAUSAR, que necesitan el margen por persona y el costo por reserva objetivo de cada experiencia), y lo que envía mensajes (Remarketing, Campañas, A/B).

* **Anuncios de Meta** (del mes que se esté viendo, solo lectura): gasto, conversaciones de WhatsApp iniciadas, costo por conversación, alcance (con frecuencia), impresiones (con CPM) y clics (con CTR); y la tabla **campaña → conjunto → anuncio** del que más gastó al que menos. Los totales son los de la cuenta (el alcance no se puede sumar anuncio por anuncio). Si el mes está en curso, llega hasta hoy.
* **ROAS de la cuenta y costo por reserva**, con **nuestras** ventas: ROAS = ventas netas del mes ÷ gasto de Meta; costo por reserva = gasto ÷ reservas del mes. Cuentan **todas** las ventas, vengan o no de anuncios. Si la cuenta de Meta no está en pesos, no se calculan (no se mezclan monedas) y se avisa.
* **Ventas por anuncio** (columnas Clientes · Ventas · Costo por reserva · ROAS de cada fila de la tabla): de qué anuncio vino cada venta, **todo automático**. Los anuncios son «Click-to-WhatsApp» y **cada lead de pauta llega a Superchat amarrado a un ID**: su atributo `ID_ANUNCIO` trae el título del anuncio y un **flujo automático de Superchat** lo traduce a un código en «Origen del Lead» (`ca_…`: p. ej. «Al mar a caballo» → `AD112`) y le pone la etiqueta de la experiencia; el mismo código va en el nombre del anuncio en Meta («MC-AD112 | Parasail | …»). Nadie anota nada a mano. Para cada venta **se lee el cliente de Superchat del número que la registró**: se enlazan por el **celular** (últimos 10 dígitos, sin importar cómo esté escrito). Reglas: gana el **primer** cliente con ese celular que tenga código y que escribió **antes** de crearse la venta (si el origen trae varios códigos, el primero); una venta cancelada o sin pagar no cuenta; si dos anuncios llevaran el mismo código, las ventas se cuentan una sola vez.
* **Las ventas de la web ya se registran como «web»**: se cuentan aparte (fila **«Ventas de la web»**) y **no** se enlazan con anuncios ni cuentan como «sin anuncio». La **cobertura** («X de Y ventas por WhatsApp y llamada tienen anuncio de origen») se calcula solo sobre las ventas por WhatsApp y llamada. Lo que no tiene anuncio aparece en **«Sin anuncio identificado»** (así la tabla cuadra con las ventas del mes) y la pantalla dice **por qué**, en cuatro causas que suman exactamente las que faltan: *sin ningún cliente de Superchat con ese celular* (la sincronización aún no lo trajo, o escribió desde otro número), *con cliente pero sin origen de anuncio* (el flujo no corrió: p. ej. un anuncio **nuevo** al que falta su rama en el flujo), *con un cliente que escribió después de la venta* y *sin un celular válido*. Un código que ya no está en Meta ese mes conserva sus ventas en una fila aparte.
* **«Ver cuáles ventas son (N)»** (debajo de las causas): lista las **50 ventas más recientes** por WhatsApp o llamada que no tienen anuncio de origen, con fecha, cliente, celular, producto, canal, valor y la causa en palabras, para buscarlas en Superchat por el celular en vez de adivinar. Si hay más de 50 lo dice. Solo el administrador (nombres y celulares no salen a ningún otro rol).
* **Anuncios que llegan sin código:** la sincronización guarda también el **título del anuncio** que trae `ID_ANUNCIO` (columna `ad_title`, máx. 200 caracteres; no es un dato personal). Cuando clientes del mes entraron por un anuncio y todavía no tienen código, la pantalla avisa cuántos son y de qué títulos (los 10 con más clientes): a esos anuncios les falta su rama en el flujo de Superchat o el título no coincide con el de Meta. Los clientes ya guardados reciben su título en los repasos de las siguientes horas (o pulsando «Sincronizar ahora» varias veces).
* **ROAS de los anuncios de tráfico:** los anuncios de tráfico a Instagram (`MC-TR`, y el conjunto o la campaña que solo los tiene) no buscan ventas: su ROAS sale «—», no «0×». Un anuncio de ventas que gasta y no vende sí marca «0×».
* **Cómo está ordenada la pantalla** (de arriba abajo, `src/admin/pages/AnnouncementsKpis.tsx` y `ads/tabs.ts`): 1) el **grupo** — cuatro tarjetas, cada una con la pregunta que responde: **Resultados** (¿cómo vamos?: Resumen · Atribución · Informe · Ventas), **Leads** (¿quién escribe?: Leads · Funnel), **Cambios** (¿qué movimos?: Bitácora · Comparador de cambios · A/B Testing) y **Reactivar** (volver a vender: Campañas · Remarketing · Próximas experiencias); 2) la **sección** de ese grupo, con una frase que dice qué muestra (nunca hay más de cuatro opciones a la vista; al volver a un grupo se abre la última sección que se estaba viendo); 3) el **periodo**, en una barra aparte que dice «Estás viendo …» y trae un control segmentado (solo aparece en las secciones que lo usan: el Comparador y las que están en construcción no lo llevan); 4) el contenido. Las cifras del Resumen son botones que llevan a su detalle (ROAS y gasto → Atribución, revenue → Informe, ventas → Ventas) y la meta del mes es una pista: el cangrejo camina hasta donde va el avance y una raya marca el ritmo parejo. El **reporte diario** ya no es una sección de «Anuncios»: es un aviso por WhatsApp y vive en *Configuración → Avisos WhatsApp → Reporte diario de anuncios* (ver [`reporte-diario.md`](./reporte-diario.md)); la **regla de decisión** se cambia en *Atribución → «Cambiar regla»*. En esa misma pantalla de avisos están los **reportes a la medida**: PDF de solo ventas (sin orígenes ni datos de clientes) que el administrador arma por producto, contenido, horario y contactos, con enlace en vivo opcional — ver [`reportes-a-la-medida.md`](./reportes-a-la-medida.md).
* **Secciones y periodo (tablero de performance):** «Anuncios» tiene un selector de **periodo** (el mes con sus flechas, **Hoy, Ayer, 7 días, 15 días, Este mes, Mes pasado y Personalizado**, de hasta 400 días y 24 meses atrás) que vale para todas las secciones que lo usan, y estas secciones (`#/admin/anuncios/<sección>`): **Resumen** (ROAS «de ventas» = todo lo vendido ÷ gasto de la campaña de ventas y ROAS de la cuenta = ÷ todo el gasto con tráfico; gasto separado en Ventas y Tráfico; revenue y ventas «de anuncios»; ticket; tabla **Por experiencia** con gasto, conversaciones, clientes, ventas, CAC y ROAS; y, cuando el periodo es un mes, la meta y los indicadores), **Atribución** (el árbol campaña → conjunto → anuncio de siempre), **Informe** (ventas por origen —anuncios de venta, de tráfico, WhatsApp y llamada sin anuncio, web—, por experiencia comprada, por experiencia de entrada con su conversión, la matriz de **venta cruzada** y las ventas por día; sin celulares ni correos) y **Ventas** (las 300 más recientes del periodo con su anuncio de origen). La experiencia de un anuncio sale del 2.º dígito del código (MC-AD1xx parasail, 2xx parasail, 3xx parasail). **Leads** (clientes que escribieron en el periodo: por día, por origen —código del anuncio, Web u Otro—, por etapa y los más recientes con solo los últimos 4 dígitos del celular) y **Funnel** (fríos → en proceso → calientes → **cierre**, lo que queda fuera del flujo —rechazada, basura, otros— y la tabla origen × etapa; el cierre cuadra con las ventas del Resumen y se reparte entre clientes de este periodo, anteriores y sin cliente en Superchat). La **etapa** de cada cliente sale de las **etiquetas de su conversación en Superchat** (con varias, gana la más avanzada) con un **mapeo provisional** —el del tablero original— que se ajusta en `src/lib/funnel.ts` cuando se defina el funnel de etiquetas; solo se guarda la etapa (`superchat_leads.stage`), **nunca las etiquetas**, y «cierre» no es una etiqueta sino tener una venta del mismo celular creada después de que escribió. **Bitácora** (los cambios de la cuenta de Meta —presupuesto, estado, público, meta de optimización, puja, creativo, nombre, creación— que el servidor trae de su registro de actividad cada hora y con «Actualizar desde Meta», más las **notas del equipo**; del más reciente al más viejo, con filtro por tipo) y **Comparador de cambios** (elige un cambio y compara el ANTES con el DESPUÉS en ventanas de igual duración de 3, 7 o 14 días, sin el día del cambio: la cuenta —campaña de ventas, sin tráfico—, el objeto que cambió si es de la campaña de ventas y cada experiencia; con porcentaje, signo y flecha, y promedios por día si el «después» aún no completa la ventana). La bitácora **solo agrega**: la base impide editar o borrar un cambio (ni siquiera la llave de servicio puede), cada cambio de Meta lleva una llave única (volver a leerlo no lo duplica) y **no se guarda quién hizo el cambio en Meta** (`actor_name` ni se pide). **Campañas, Remarketing, A/B Testing y Próximas experiencias** ya están en el menú y dicen «En construcción» con lo que harán (tampoco están construidas en el tablero original; las dos primeras envían mensajes y piden decisiones aparte). Lo vendido sale de NUESTRAS reservas (también las de la web), no de una carga manual.
* **Meta del mes.** Por mes, una meta de **venta neta en pesos** y/o de **número de reservas** (una fila por mes en `sales_goals`; dejar los dos campos vacíos la quita; hasta 12 meses adelante). Avance con barra, «al día» o «por debajo del ritmo», cuánto falta, cuántos días quedan y **cuánto hay que vender por día**; un mes cerrado dice «Cumplida» o «No se alcanzó». Los cambios de meta quedan en la Auditoría.
* **Indicadores de ventas** (con flechas para cambiar de mes, de 24 meses atrás a 12 adelante): ventas netas, reservas, pasajeros y ticket promedio, cada uno contra el **mes anterior hasta el mismo número de día**; ventas por día contra el ritmo diario de la meta; **ventas por asesor** (con «Web (sin asesor)»); y, en el mes en curso, **Clientes sin pagar** y **Seguimientos para hoy** (los mismos números del menú, con enlace).
* **Qué cuenta como venta:** la misma regla del Resumen (§4): reserva confirmada, reprogramada, con reprogramación solicitada o finalizada; **por fecha de creación** (hora de Colombia) y **valor neto** (total − descuento).

### Sincronización con Superchat (clientes y su anuncio)

* **Quién y cuándo:** una tarea programada de Vercel (`/api/leads-sync`, **cada hora al minuto 5**, protegida con `CRON_SECRET`) y el botón **«Sincronizar ahora»** de la pantalla (una corrida corta, solo administrador). Si ya hay una corrida en marcha, la segunda no hace nada.
* **Solo LEE Superchat** (todas las llamadas son `GET`): nunca envía mensajes ni cambia etiquetas o atributos. Usa las variables que ya existen, `SUPERCHAT_API_KEY` y `SUPERCHAT_CHANNEL_ID` (la línea de WhatsApp de Parasail Cartagena).
* **El workspace de Superchat es compartido con otras marcas** y la API no filtra por canal: la sincronización solo toma conversaciones de **la línea de Parasail Cartagena** (de las demás no lee ni el contacto) y arranca en la primera conversación de Parasail Cartagena, saltándose las ~132.000 anteriores. Avanza con un cursor guardado; si falla, el cursor **no avanza** (la corrida siguiente reintenta, no se salta nada).
* **Repaso — la conversación del número de la venta:** el flujo de Superchat puede tardar en escribir el origen, así que cada corrida **relee** (GET por id) primero a los clientes cuyo **celular es el de una venta de los últimos 60 días por WhatsApp o llamada, aunque hayan escrito hace más de 45 días**, y después a los que llegaron en los últimos 45 días (del menos recientemente repasado al más). A quien se leyó hace menos de 20 minutos no se le vuelve a leer. El origen solo mejora: un código nuevo o corregido manda, «Web» reemplaza a «Otro», y nunca se baja de un código a «Otro».
* **Ponerse al día:** la primera vez (o tras un atraso) la sincronización recorre las conversaciones del workspace desde la primera de Parasail Cartagena; si no alcanza en una corrida, la pantalla avisa «todavía se está poniendo al día» (se pulsa «Sincronizar ahora» o se espera a la tarea de cada hora). Mientras se pone al día, el repaso se limita a los clientes de celulares de ventas.
* **Qué se guarda (privacidad):** por cliente, **solo** los últimos 10 dígitos del celular, cuándo escribió por primera vez y el origen/código de anuncio (tabla `superchat_leads`, visible solo para el administrador). **No** se guarda nombre, mensajes (solo se mira cuándo se enviaron), correo ni etiquetas.
* **Estado:** la pantalla muestra cuándo se actualizó por última vez, cuántos clientes hay y, si la última corrida falló, por qué (llave rechazada, Superchat caído…); cada corrida queda en `superchat_sync_runs` (sin datos de clientes).

### Conectar Meta (una sola vez)

La conexión es de **solo lectura** y vive en el servidor; el navegador nunca ve la llave.
1. En Meta → *Business Settings* → *Usuarios del sistema*: crea (o usa) un usuario del sistema con acceso a la cuenta publicitaria y **genera un token con el permiso `ads_read`** (nada de escritura).
2. En Vercel (equipo **Chatiza** → proyecto **parasailcartagena** (web y panel) → *Settings* → *Environment Variables*) agrega, marcadas como **Sensitive**: `META_ACCESS_TOKEN` (ese token) y `META_AD_ACCOUNT_ID` (el `act_…` de la cuenta, o solo sus dígitos).
3. **Vuelve a desplegar el commit más reciente de `master`** (o promueve ese despliegue): las variables nuevas solo aplican a despliegues nuevos, y volver a desplegar uno **viejo** deja el código viejo.
4. Abre «Anuncios». Mientras falten las variables, la tarjeta de Meta dice «Falta conectar Meta» y **el resto de la pantalla funciona igual** (cada fuente falla sola). Si Meta rechaza la llave (venció o sin permiso) o pide esperar, la tarjeta lo dice con «Reintentar».

Cómo se cuida: la llave viaja **solo en la cabecera** `Authorization` (nunca en la URL ni en un log: el servidor la tacha de cualquier mensaje antes de registrarlo); solo se siguen las páginas siguientes que sean de `graph.facebook.com`; no se manda nada a Meta, solo se lee (`/insights`); el navegador recibe códigos estables, no mensajes de Meta; y un mismo mes se consulta a Meta como mucho cada 2 minutos por instancia. Los campos y la acción de «resultado» (`onsite_conversion.messaging_conversation_started_7d`) son los que ya se verificaron en la cuenta de Parasail Cartagena con la API v21.0. El `META_CAPI_TOKEN` (API de Conversiones) es **otra** llave y no sirve aquí.

### Base de datos

Tres SQL, **en este orden y ANTES de publicar** (cada uno solo agrega, es idempotente y va en una transacción):
1. `docs/dashboard/aplicar-anuncios-y-kpis.sql` (migración `20261205000000`, **ya aplicada**): `sales_goals` (la meta del mes) y las funciones `admin_save_goal` y `team_kpis`. Trae también `announcements` y sus tres funciones de una primera versión con anuncios internos del equipo, que **ya no se usan** (se quitaron de la pantalla y de la API) y quedan sin hacer daño.
2. `docs/dashboard/aplicar-atribucion-de-anuncios.sql` (migración `20261206000000`): `superchat_leads`, `superchat_sync_state`, `superchat_sync_runs` y la función `ad_attribution`. Hasta aplicarlo, la tabla de Meta se ve igual y, en lugar de las ventas por anuncio, dice «Falta aplicar una actualización de la base de datos…».
3. `docs/dashboard/aplicar-atribucion-desglose.sql` (migración `20261207000000`, **requiere el 2**): reemplaza `ad_attribution` para que separe las ventas de la web, explique por qué una venta no tiene anuncio y diga si la sincronización ya está al día (solo agrega campos al resultado). Si no se aplica, la pantalla sigue mostrando las ventas por anuncio, pero sin la fila de la web ni las causas.
4. `docs/dashboard/aplicar-atribucion-detalle.sql` (migración `20261210000000`, **requiere el 2 y el 3**): agrega la columna `ad_title` a `superchat_leads` y reemplaza `ad_attribution` para que devuelva la lista de ventas sin anuncio y los títulos de anuncio sin código (solo agrega campos al resultado). Idempotente y en una transacción. Si se publica el código antes de aplicarlo, nada se rompe: la sincronización sigue sin guardar títulos y la pantalla no muestra «Ver cuáles» ni el aviso hasta que se aplique.
5. `docs/dashboard/aplicar-tablero-por-periodo.sql` (migración `20261211000000`, **requiere el 2, el 3 y el 4**): agrega `ad_attribution_range`, `ads_summary` y `ads_sales` (y ayudas internas) para el periodo; `ad_attribution(mes)` sigue dando el mismo resultado. Idempotente y en una transacción. **Orden indiferente:** el código viejo sigue funcionando sin él, y sin él las secciones nuevas dicen que falta actualizar la base.
6. `docs/dashboard/aplicar-leads-y-funnel.sql` (migración `20261212000000`, **requiere el 2, el 3, el 4 y el 5**): agrega la columna `stage` a `superchat_leads` y la función `ads_leads` (solo administrador). Idempotente y en una transacción. **Orden indiferente:** sin él, la sincronización sigue igual (no guarda etapas) y «Leads» y «Funnel» dicen que falta actualizar la base; con él, las etapas se llenan en las siguientes sincronizaciones (cada repaso lee también la conversación de cada cliente).
7. `docs/dashboard/aplicar-bitacora.sql` (migración `20261213000000`, **requiere el 2 al 6**): la tabla `ads_changelog` (solo agrega, con disparadores que impiden editar, borrar y vaciar) y las funciones `ads_changelog_list` y `ads_add_note` (solo administrador). Idempotente y en una transacción. **Orden indiferente:** sin él, «Bitácora» y «Comparador» dicen que falta actualizar la base y la tarea de cada hora no guarda los cambios de Meta (los clientes sí).
8. `docs/dashboard/aplicar-codigo-por-titulo.sql` (migración `20261214000000`, **requiere el 2 al 6**): la tabla `ads_title_codes` (título normalizado → código MC-AD###; solo el servidor escribe, el administrador lee), la columna `superchat_leads.code_inferred` y `ad_attribution_range` con la clave `leads.inferred`. Idempotente y en una transacción. **Orden indiferente:** sin él, la sincronización sigue igual y simplemente no deduce códigos por título.

9. `docs/dashboard/aplicar-ventas-otros.sql` (migración `20261221000000`, **requiere el 2 al 8**): la tabla `ads_sale_marks` (una fila por venta marcada; solo el administrador lee, nadie escribe directo), las funciones `ads_mark_sale` y `ads_unmark_sale` (solo administrador) y reemplaza `ad_attribution_range`, `ads_summary` y `ads_sales` (mismo resultado + `other`, `other_sales` y el origen «otros»). Idempotente y en una transacción. **Orden indiferente:** sin él, «Marcar como otros» avisa que falta actualizar la base y todo lo demás sigue igual.

10. `docs/dashboard/aplicar-cambiar-origen.sql` (migración `20270105000000`, **requiere el 9**): agrega `ad_code` a `ads_sale_marks` (marca «ad» con su código, además de «otros»), la función `ads_set_sale_origin` (solo administrador) y reemplaza `ads_sales_base`, `ad_attribution_range`, `ads_summary`, `ads_sales` y `ads_mark_sale` (mismo resultado + el anuncio asignado a mano, `manual` y `lead_code`). Idempotente y en una transacción. Sin él, «Cambiar el origen» avisa que falta actualizar la base.

**Cambiar el origen de una venta.** Caso típico: el cliente llegó por un anuncio (escribió por WhatsApp con su código) pero el asesor le pasó el link de la web y compró en línea; la venta queda como «web» y el anuncio la perdía. En «Anuncios → Ventas» se toca el origen de cualquier venta y se elige **Un anuncio** (código MC-AD### o MC-TR##; se sugiere el código con que el cliente escribió por primera vez, también en ventas de la web), **Otros** (no viene de anuncios; no para ventas de la web) o **Automático** (quita la marca: vuelve a web o al anuncio que da el celular). La marca del administrador manda y se ve como «a mano». Cuenta en Atribución, Resumen, Informe, Ventas, el reporte diario y los reportes a la medida (todos usan `ads_sales_base`). **No cambia la venta**: en Reservas sigue con su canal. Pruebas O0–O13, R1–R4, X1–X2 (`supabase/tests/sale_origin_scenarios.sql`).

**Ventas «otros».** Hay ventas por WhatsApp o llamada que no pueden venir de un anuncio (p. ej. las de antes del primer gasto en Meta: del 1 al 3 de noviembre la cuenta tuvo gasto $0). En «Atribución → Ver cuáles ventas son» cada venta tiene «Marcar como otros»; la marcada sale de «sin anuncio», no cuenta como atribuible (la cobertura se calcula sin ella), tiene su fila «Otros (no vienen de anuncios)» y su origen en Resumen, Informe y Ventas, y se lista en «Ver las marcadas como otros» con «Deshacer». Reglas: solo una venta contada (confirmada, reprogramada, con reprogramación solicitada o finalizada), no de la web y **sin anuncio de origen** (`already_attributed` si ya lo tiene: se perdería la atribución); si después el cliente recibe un código, **la marca manda**. **No cambia la venta**: en Reservas sigue como WhatsApp o llamada (no toca Reservas, Operación, la Hoja ni los avisos de WhatsApp). El «Reporte diario» (`ads_daily_report_data`) todavía no distingue «otros»: esas ventas salen en su ranking como WhatsApp o Llamada.

**Código por título.** Los anuncios «Click-to-WhatsApp» le entregan a Superchat el título del anuncio por el que entró el cliente (atributo `ID_ANUNCIO`); si el flujo de Superchat no escribió el código, el servidor lo deduce: en cada sincronización lee los anuncios de Meta (solo lectura: `/act_…/ads?fields=name,creative{name,title,asset_feed_spec{titles}}`) y guarda «título → código» en `ads_title_codes` (el título se compara sin emojis, tildes ni mayúsculas: `src/lib/adTitles.ts`). Reglas: solo anuncios de venta (MC-AD…); un título compartido por dos anuncios queda con código nulo y **no se deduce**; solo a clientes con origen «Otro» (si el equipo anotó «Web», se respeta); **nunca encima de un código anotado** (el del equipo o el flujo manda y desmarca `code_inferred`); un código ya deducido no se pierde si el equipo borra el atributo. Los clientes ya guardados con título y sin código se asignan de una vez (retrocarga, sin leer a Superchat). La pantalla «Atribución» avisa cuántos clientes se asignaron por el título y «Sincronizar ahora» lo cuenta. Si Meta falla, la sincronización de clientes sigue igual (la respuesta trae `titles: {error}`).


API (todo solo administrador): `GET /api/admin/kpis?month=AAAA-MM`, `GET /api/admin/meta-ads?month=AAAA-MM`, `GET /api/admin/ad-attribution?month=AAAA-MM`, `POST /api/admin/leads-sync/run` y, por `rpc/`, `admin_save_goal`; más la tarea programada `GET /api/leads-sync`. Pruebas: `api/meta-ads.test.ts`, `api/leads-sync.test.ts` (Superchat y base simulados: no tocar otras marcas, no guardar datos personales, el anuncio anotado tarde, un fallo no salta conversaciones, solo lectura), `api/ad-attribution.test.ts`, `src/lib/adCodes.test.ts`, `src/admin/announcementsKpis.test.tsx` y, en Postgres real, `supabase/tests/announcements_kpis_scenarios.sql` y `supabase/tests/ad_attribution_scenarios.sql` (enlace por celular con distintos formatos, quién llegó antes de la venta, qué no cuenta, la web aparte, las cuatro causas, permisos y estado de la sincronización).

**No se probó contra el Superchat ni el Meta reales** (esta sesión no tiene sus llaves): el primer recorrido tras publicar es pulsar «Sincronizar ahora» y comparar contra el panel original.

## 8p. Control de disponibilidad (inventario centralizado) · rol «Control de disponibilidad» · avisos por producto

**Para qué:** saber en tiempo real cuántos cupos quedan de cada experiencia, fecha y horario, sin llamar ni escribir a los proveedores. La empresa vende como siempre (web y Nueva venta); los guías y proveedores solo reportan las unidades que venden **por fuera**. Todos comparten **un solo inventario**, pero no información comercial.

**La cuenta (una sola, en la base):** `disponibles = capacidad − reservas de la empresa − unidades de proveedores`. Ejemplo: capacidad 20 caballos; la empresa tiene 8; Oscar reporta 5 y Pedro 2 → **20 − 8 − 5 − 2 = 5**. Esos mismos 5 los ven la web, el administrador, los asesores y el panel de disponibilidad (`availability_board` / `public_availability`).

* **Qué cuenta como reserva de la empresa:** confirmadas, con cambio solicitado y finalizadas (adultos + niños; **los infantes no ocupan cupo**). Una reserva de la web con el **pago en curso** (link abierto o primer intento rechazado) **retiene su cupo 45 minutos** (link de 30 min + margen del vencimiento automático); después se libera aunque la tarea de vencidas no haya corrido. Canceladas, vencidas y reembolsadas no cuentan. Se ve aparte como «En pago».
* **Pantalla (administrador y asesores):** *Operación → Disponibilidad* muestra un producto a la vez (pestañas) y una semana como cuadrícula (días × salidas) con los cupos libres en grande y en color (verde hay cupo, ámbar pocos, rojo agotado); flechas para cambiar de semana. Al tocar una casilla: capacidad, reservas de Parasail Cartagena, «pagando ahora en la web», vendidas por proveedores (en total), libres, sobrecupo y cupo especial del día. Pensada para el celular (antes era una tabla ancha que se cortaba).
* **Capacidad:** *Operación → Disponibilidad → Configurar capacidad* (solo administrador). **Capacidad base** por producto y horario (la parasail tiene 4 salidas, cada una con su cupo; parasail, una). **Vacía = sin límite**: mientras no se configure, nada se bloquea (la web y la venta manual funcionan exactamente como antes). **Capacidad de días concretos**: cerrar un día (0) o cambiar el cupo esas fechas (rango, un horario o todos, con motivo); «Volver a la capacidad base» la quita. Se pueden agregar horarios (p. ej. una salida extra) o retirarlos. Todo queda en Auditoría. Las reservas existentes **no se cancelan solas** si se baja la capacidad: el tablero muestra el **sobrecupo** aparte.
* **Sin sobreventa, en ningún canal:** un disparador de la base (`bookings_zz_inventory_guard_t`) bloquea el cupo (producto, fecha, horario) con un candado transaccional y rechaza con `sold_out` lo que no cabe: la web (también con la llave de servicio), la venta manual, reprogramar (fecha u horario), cambiar de producto o sumar personas. El reporte de un proveedor usa el mismo candado. Probado con 20 ventas simultáneas por 5 cupos: entran exactamente 5. **Un pago real nunca se rechaza** (aviso de Bold, conciliación, verificar un pago): si un pago tardío deja sobrecupo, queda «Sobrecupo…» en *Auditoría → Errores de integración* y en el tablero.
* **Horario de la venta manual:** si el producto tiene cupos por horario, la venta manual debe llevar uno de sus horarios (`turn_required` / `turn_not_available`). Con un solo horario (parasail) cualquier hora cuenta en esa salida. *Nueva venta* muestra los cupos libres del día al elegir producto y fecha. Las reservas antiguas sin hora se avisan en el tablero («Reservas sin horario del inventario») para asignarles la hora.
* **Web:** `GET /api/availability?experience=…&from=…&to=…` (solo números, sin caché, límite por IP). En el paso 1 un horario sin cupos sale **«Agotado»** y no se puede elegir; con 5 o menos, **«¡Últimos N cupos!»**; un día sin cupo en ningún horario queda deshabilitado en el calendario. El paso de personas dice cuántos cupos quedan y no deja pasar de ahí. El pago vuelve a comprobarlo; si otro canal vendió el último cupo mientras el cliente llenaba sus datos, responde «se agotaron los cupos» y no crea el cobro (en una compra de varias actividades, las que alcanzaron a crearse se liberan).

**Panel «Control de disponibilidad»** (entra por `/admin` con su correo; panel aparte, minimalista y para el celular). Menú: **Inicio** (saludo, fecha, productos autorizados, cupos de hoy —una casilla por salida—, reservas de hoy, próximas experiencias y botón para registrar) · **Disponibilidad** (un producto a la vez y la semana como cuadrícula: días hacia abajo, salidas hacia el lado y los cupos libres en grande y en color; al tocar una casilla se ve de dónde sale el número —capacidad, Parasail Cartagena, lo suyo y otros canales en total— y «Registrar unidades en esta salida» abre el formulario con producto, fecha y salida ya elegidos) · **Reservas** (las de Parasail Cartagena de sus productos, completas: cliente, teléfono con llamada/WhatsApp, producto, fecha y hora, personas, **hotel de recogida** —con enlace al mapa y, en el parasail, la hora de recogida—, valor, abono, saldo, estado y **asistencia: pendiente / asistió / no asistió**, desde el día de la actividad) ; junto a ellas, ordenadas por día y salida, **las suyas** marcadas «Tu venta» con solo el nombre del cliente y los cupos) · **Registrar unidades vendidas** (producto, fecha, salida si aplica —con sus cupos—, **nombre del cliente** y **cupos reservados**; se descuenta al instante) · **Historial de movimientos** (solo los suyos, con el nombre de cada cliente y búsqueda por nombre; **Corregir** registra un ajuste con la cantidad correcta y su motivo: el reporte original nunca se borra) · **Mi perfil**. Sin gráficos, métricas, ingresos ni comisiones.

**Hotel de recogida** (migración `20261209000000_availability_pickup.sql`, suelta: `docs/dashboard/aplicar-hotel-de-recogida.sql`; **aplicarla antes de publicar**): el guía ve el hotel o alojamiento de cada reserva (`bookings.lodging`: el que dejó el cliente en la web o el que escribió el asesor en la venta manual), también en la lista de hoy del Inicio, y puede buscar por hotel. Sin hotel, la tarjeta dice «Sin hotel registrado». Solo se agregó una columna al final de la vista `availability_bookings`; el resto de lo que ve el guía no cambia.

**Nombre del cliente de las ventas del proveedor** (migración `20261215000000_availability_customer_name.sql`, suelta: `docs/dashboard/aplicar-nombre-del-cliente.sql`; **aplicarla antes de publicar**): cada venta que registra el proveedor guarda el nombre de su cliente (`inventory_movements.customer_name`, 2 a 120 letras; el panel lo pide). Lo ve **solo ese proveedor** (RLS de la tabla, sin auditoría): ni el administrador ni otros proveedores; ni el tablero ni la lista de usuarios lo devuelven (pruebas N1–N6). `record_inventory_units` recibe `p_customer` al final.

**Cierre de cada salida** (migración `20261216000001_availability_turn_closed.sql`, suelta: `docs/dashboard/aplicar-cierre-de-salidas.sql`; **aplicarla antes de publicar**): cada salida se cierra **30 minutos después de su hora** (hora de Colombia). La de 5:30 a. m. cierra a las 6:00 a. m. («el día se cierra a las 6 a. m. porque se sale a las 5 a. m.»); las de la tarde, 30 minutos después de la suya. Después del cierre el proveedor ya no registra ventas para ese día en esa salida: la base las rechaza (`turn_closed`, disparador en `inventory_movements`) y el panel la muestra **«Ya salió»** en gris, sin el botón de registrar. Los ajustes (correcciones) siguen permitidos. No toca las reservas de la empresa (la web ya cierra la salida de la mañana a las 8:00 p. m. del día anterior). Pruebas K1–K7.

**Hotel y contacto del cliente en las ventas del proveedor** (migración `20261217000000_availability_sale_contact.sql`, suelta: `docs/dashboard/aplicar-hotel-y-contacto-del-cliente.sql`): al registrar una venta, el proveedor puede anotar (opcional) el **hotel** del cliente y su **WhatsApp** (número o usuario de WhatsApp). Se ven en Reservas («Tu venta»: hotel con mapa y botón de WhatsApp si es un número) y en el Historial, donde **se pueden agregar o cambiar después** («Editar hotel y contacto»). Van en una tabla aparte (`inventory_sale_contacts`) porque los movimientos son inmutables; `set_sale_contact(id, hotel, contacto)` solo acepta ventas propias. Privacidad: lo ve **solo ese proveedor** (RLS por `created_by`; ni el administrador ni otros proveedores). Si el SQL no está aplicado, el panel funciona igual, sin esos dos datos. Pruebas HC1–HC7.

**Hotel y WhatsApp al registrar (panel de disponibilidad):** el **hotel** es un buscador: no despliega toda la lista; al escribir salen solo los hoteles que coinciden (los de las reservas de la empresa, los más usados primero, y los que ese proveedor ya anotó: `availability_hotel_names()`, migración `20261218000000_availability_hotel_names.sql`, suelta: `docs/dashboard/aplicar-lista-de-hoteles.sql`; solo nombres de hoteles). Si no está, **«Crear»** lo deja escrito y queda en la lista para la próxima vez. El **WhatsApp** del cliente es un **número con el país (+57 por defecto; todos los países con buscador, el mismo selector de la web)** o un **usuario de WhatsApp**; se guarda como «+57 3001234567» o «@usuario». Pruebas HC8–HC10.

**Pagos de saldo que registra el proveedor** (migración `20261222000000_availability_payments.sql`, suelta: `docs/dashboard/aplicar-pagos-del-proveedor.sql`): las reservas de Parasail Cartagena (web o WhatsApp) pueden llegar con saldo. En **Reservas**, cada reserva con saldo tiene **«Registrar pago del saldo»**: valor (no más que el saldo), medio y **quién recibió el dinero** («Yo, el proveedor» o «Parasail Cartagena»); en «Más datos», fecha, referencia y nota. Igual que el pago que registra un asesor, queda **«por verificar»** y no cuenta como recaudo hasta que el administrador lo apruebe en **Pagos → por verificar** (`verify_payment`; ahí sale quién lo reportó). La reserva muestra «Pago por verificar» y solo deja registrar lo que falta. Funciones: `availability_report_payment` (solo reservas de sus productos que ve en su panel) y `availability_pending_payments`. El proveedor sigue sin cambiar valores ni aprobar pagos. Pruebas PP1–PP8.

**Registrar con la salida de hoy cerrada:** si todas las salidas de hoy ya cerraron, el formulario pasa solo a mañana (la fecha mínima es mañana), sin avisos.

**Nombres en el panel de disponibilidad**: se muestran como «nombre apellido». Con dos nombres y dos apellidos, el primero de cada uno («Ana María Pérez Gómez» → «Ana Pérez»); con 3 palabras o menos, igual. La búsqueda usa el nombre completo.

**Configuración → Disponibilidad** (usuarios de disponibilidad): crear usuarios con correo y contraseña, activar/desactivar, autorizar **cada producto por separado** (Parasail / Parasail / Parasail) y ver la **última actualización** de cada uno. Quitarle un producto le quita el acceso de inmediato. (También aparecen en *Usuarios* con el rol «Control de disponibilidad».)

**Privacidad (la hace cumplir la base, no la pantalla):**
* Cada usuario de disponibilidad ve solo **sus** movimientos (`inventory_movements` con RLS); nadie los edita ni los borra (ni la llave de servicio).
* El **administrador NO** lee los movimientos (no tiene política RLS), ni su detalle en la auditoría (la tabla no se audita: ella misma es el registro inmutable). Solo recibe el **total** comprometido por proveedores y la fecha de última actualización de cada usuario.
* Un usuario de disponibilidad no ve ninguna otra tabla o vista del sistema (prueba P9k: recorre todo el esquema) y sus funciones validan rol y producto (`require_role('availability')` + `app_products()`). La API además corta por rol (primera barrera).

**Configuración → Notificaciones (WhatsApp por persona y producto):** matriz con un interruptor ON/OFF por persona y producto (Parasail · Parasail · Parasail). Cada interruptor se guarda solo y al instante (`whatsapp_recipient_products`) y no afecta a nadie más. Aplica a los avisos al equipo de **venta pagada** y **pago pendiente** (web, ventas manuales, clientes que no pagaron y recordatorios de potenciales); en una compra de varias actividades, recibe quien tenga encendida al menos una. **Sin configurar = encendido**, así los números que ya recibían avisos siguen recibiendo todo. Las ventas de otros planes (sin producto) llegan a todas las personas activas. Las personas son las mismas de *Avisos WhatsApp* (allí se elige qué aviso recibe cada una, se pausan o se quitan). Los mensajes al **cliente** no cambian.

**Puesta en marcha (sirve también en el plan gratuito de Supabase, que no tiene copias de seguridad):** en Supabase → SQL Editor, en este orden:
1. `docs/dashboard/verificar-antes-control-de-disponibilidad.sql` — **solo lee**. Devuelve 10 filas; todas deben decir ✅. Si alguna dice ❌, dice qué falta (casi siempre una actualización anterior sin aplicar): no seguir.
2. `docs/dashboard/probar-control-de-disponibilidad.sql` — **ensayo**: ejecuta todo el SQL en la base real y al final lo deshace (`rollback`). Debe terminar con «Success. No rows returned». Si sale un error, no se aplicó nada.
3. `docs/dashboard/aplicar-control-de-disponibilidad.sql` — el definitivo (migración `20261208000000_availability_control.sql`; idempotente, en una transacción, solo agrega). **Se puede aplicar antes de publicar:** sin capacidad configurada no cambia nada.
4. Publicar la versión nueva. 5. En *Configurar capacidad*, poner los cupos de cada salida. 6. Crear los usuarios de disponibilidad y autorizar sus productos. 7. En *Notificaciones*, apagar lo que no le corresponda a cada persona.

**Marcha atrás:** `docs/dashboard/revertir-control-de-disponibilidad.sql` quita todo lo que agrega (disparador, funciones, vistas y tablas nuevas), devuelve `admin_create_staff` / `admin_update_staff` a su versión anterior y desactiva a los usuarios de disponibilidad. No toca reservas, pagos ni ningún dato que existía antes (se pierden solo la capacidad, los productos autorizados, las unidades reportadas y la matriz de avisos). El SQL de aplicar no modifica ningún dato existente: lo único que cambia de lo que ya había son esas 2 funciones, la regla de roles de `staff` (acepta el rol nuevo) y el disparador nuevo en `bookings`.

**Cómo se probó la actualización** (`supabase/tests/inventory_upgrade.sh`, con los mismos archivos de `docs/dashboard/`): una base con todas las migraciones anteriores y llena de datos reales de los demás escenarios (reservas web y manuales, pagos, reembolsos, cierres, liquidaciones, visitas, potenciales, usuarios de todos los roles) → verificar (10 ✅) → ensayo (no deja nada) → aplicar (huella idéntica de reservas, pagos, usuarios, cierres y auditoría) → revertir (todo como antes) → aplicar de nuevo; con esos datos todo funciona sin capacidad, el tablero cuadra horario por horario con las reservas que ya existían y cerrar un día ya vendido no rompe esas reservas. Se repitió con un usuario **sin superusuario** (como `postgres` en Supabase) y sin las migraciones de Anuncios. Límite honesto: se probó con Postgres 16; Supabase usa 17 (nada de lo usado cambia entre versiones) y por eso el ensayo del paso 2 es la comprobación definitiva en la base real.

Pruebas: `supabase/tests/inventory_scenarios.sql` (123 comprobaciones en Postgres real, con las 10 obligatorias numeradas P1–P10), `supabase/tests/inventory_concurrency.sh` (concurrencia real), `api/availability.test.ts`, `src/admin/availability.test.tsx` y `src/lib/availability.test.tsx`.

## 8q. Rol «Conductor» (ruta de recogidas, aviso por WhatsApp y ruta en el mapa)

**Para qué:** que el transporte sepa a quién recoge, dónde y a qué hora, avise a cada cliente con un toque y lleve el control de quién ya subió, sin ver dinero ni poder vender.

**Quién lo crea:** el administrador en *Configuración → Conductores* (o en *Usuarios* con el rol «Conductor»): nombre, correo y contraseña. **Ve TODAS las reservas de la empresa que entren** (todos los productos y otros planes). Solo si un conductor debe ver únicamente algunos productos, se le marcan (los mismos `staff_products` de disponibilidad); desactivarlo le quita todo (migración `20261222000100_driver_all_bookings.sql`). Ahí también se ve su vehículo, su placa y su última actividad.

**Su panel** (entra por `/admin`; aparte de los demás, para el celular, barra de abajo con 3 botones):
* **Ventas de proveedores en la ruta** (migración `20261223000000_driver_provider_sales.sql`): las ventas que registra un proveedor en su panel (p. ej. el contacto del proveedor, parasail) también salen en la ruta del conductor de ese producto, marcadas «Venta de el contacto del proveedor», con el nombre del cliente, los cupos, el hotel y el contacto (WhatsApp o @usuario), y los mismos botones (avisos, Recogido, hora). La venta del proveedor no cambia; la recogida se guarda aparte (`movement_pickups`). Las ventas corregidas a 0 no salen.
* **Pensado para usarse fácil** (letra y botones grandes): arriba **HOY / MAÑANA** (y «Otro día»), y una tarjeta grande **«Lo que sigue»** con UN paso a la vez: la noche anterior, «Avisa a tus clientes» (botón «Avisar a Ana», con las instrucciones 1-2-3 y el siguiente cliente al volver de WhatsApp); el día de la recogida, el próximo cliente (hora, nombre, pasajeros y hotel) con **① Avisar: voy en camino → ② Cómo llegar → ③ Ya lo recogí**; al marcar sale «✅ Listo: Ana va a bordo» con **Deshacer** y pasa solo al siguiente; al final «🎉 ¡Todos recogidos!» con «Ir a Marine Parasail». Debajo, la lista completa de clientes.
* **Ruta** (lo que más usa): días en pastillas (hoy y los 6 siguientes, con «N por recoger»); tarjeta de **avance** (recogidos / total, pasajeros a bordo, barra de progreso, cuántos llevan cada uno de los 2 avisos y un botón para mandar el aviso que toca al **siguiente** cliente); filtros *Faltan / Listos / Todos*, búsqueda por nombre, hotel o celular y, si tiene varios productos, por producto. Las reservas se agrupan por salida y se ordenan por **hora de recogida**. Cada tarjeta: hora de recogida, cliente, pasajeros, hotel, y los botones grandes **Recogido** (verde; luego muestra «Recogido 5:02 a. m.» y se puede deshacer), **WhatsApp** y **Llamar**. La pantalla responde al instante (no espera la red) y se corrige sola si algo falla; se actualiza cada 30 s.
* **Detalle** (al tocar la tarjeta): datos completos del cliente, «Cómo llegar» al hotel, **hora de recogida** (la puede cambiar), el **mensaje exacto** que le llegará al cliente y los estados *Recogido / No salió / Por recoger*.
* **2 avisos por WhatsApp, con su botón en cada reserva** (se envían desde el WhatsApp del conductor con el texto ya escrito: WhatsApp se abre y él solo pulsa enviar; cada uno deja su constancia «✓ 8:15 p. m.»):
  1. **🌙 Confirmar recogida** (la noche anterior), corto: «Hola Ana 👋 Soy Jhon, tu conductor para la experiencia de *Parasail* 🚐 · Te recojo *mañana a las 5:00 a. m.* en *Hotel Sol Caribe* (2 personas). · 🚘 vehículo y placa · ⏰ Por favor estar listos en la entrada 5 minutos antes: salimos puntuales.» Sin hotel, pregunta dónde recogerlo.
  2. **🚐 Voy en camino** (al salir hacia su hotel), sin hora: «Ya voy en camino a *Hotel Sol Caribe*: te recojo *en unos minutos*. Por favor ya estar listos en la entrada (2 personas) 🙏».
  El que toca se ve resaltado (días siguientes: Confirmar recogida; el mismo día: Voy en camino).
  **Enviar en cadena:** el avance tiene un botón grande que abre el WhatsApp del siguiente cliente con el mensaje listo; al volver, ya muestra al siguiente («faltan 5»), con opción de *Saltar*. Así manda 10 avisos en un minuto.
  **Recordatorio en su panel (sin Superchat):** el conductor usa solo su WhatsApp personal. Desde las 7 p. m., si mañana tiene clientes sin el aviso de la noche, la Ruta le muestra arriba «Es hora del aviso de la noche: faltan N» (con el botón para ir a mañana); y el mismo día, desde 1 hora antes de su primera recogida, «Sales pronto: manda Voy en camino». WhatsApp no permite que un sistema escriba solo desde un número personal (arriesga su bloqueo): por eso cada aviso lo envía él con un toque.
  En el detalle se puede elegir cualquiera de los dos (y reenviarlo). El avance muestra cuántos van de cada aviso.
* **Hora de recogida:** la que asigne el conductor; si no asigna, la sugerida: en el parasail, la recogida de la web (5:30 p. m.); en lo demás, **30 minutos antes de la salida** (salida 5:30 a. m. → recogida **5:00 a. m.**). Regla en `src/admin/driver/model.ts` (`PICKUP_LEAD_MIN`).
* **Ruta aproximada:** paradas (un hotel = una parada, aunque tenga varias reservas) de los que **faltan** por recoger, en orden de hora de recogida, y al final la **oficina de Parasail Cartagena** (`business.driverMeetingPoint` en `src/config/business.ts`). «Abrir la ruta en Google Maps» arranca la navegación desde donde está el conductor. Google Maps acepta hasta 9 paradas por enlace: con más, la ruta sale en tramos encadenados. Cada parada tiene «Cómo llegar». Las reservas sin hotel se avisan aparte. El punto final es la oficina a donde llegan los clientes (`driverMeetingPoint` en `src/config/business.ts`). Su dirección es **solo interna**: se le pasa a Google Maps como destino y no se muestra en ninguna pantalla (el panel dice «Marine Parasail», el nombre de la oficina).
* **Cupos:** la misma cuadrícula semanal de disponibilidad, **solo lectura** (`driver_board`), de sus productos.
* **Mi perfil:** vehículo, placa y celular (van en el mensaje), y una vista previa del mensaje.

**Qué NO puede (lo hace cumplir la base):** crear ventas, clientes o pagos; registrar unidades vendidas; cambiar la asistencia, la reserva o los cupos; ver valores, abonos, saldos o comisiones; entrar a otros paneles. Marcar «Recogido» o «No salió» **no** cambia la reserva ni su asistencia: es el control de la ruta (`booking_pickups`, tabla aparte). Se puede marcar desde el día anterior (la recogida de la madrugada) hasta 2 días después.

**Base de datos** (migración `20261219000000_driver_role.sql`, suelta: `docs/dashboard/aplicar-rol-conductor.sql`; **aplicarla ANTES de publicar**; solo agrega, idempotente y en una transacción): rol `driver` en `staff`; `app_products()` también para conductores; `driver_profiles` (celular, vehículo, placa); `booking_pickups` (estado, hora asignada, cuándo se mandó cada aviso: `messaged_at` noche, `onway_at` en camino); vista `driver_bookings` (sin dinero); funciones `driver_set_pickup`, `driver_set_pickup_time`, `driver_mark_messaged`, `driver_profile`, `driver_save_profile`, `driver_board` y `admin_driver_users`. El administrador puede consultar `booking_pickups`. Ojo: si se vuelve a aplicar `20261208000000_availability_control.sql`, hay que volver a aplicar esta después (esa redefine `app_products` y la gestión de usuarios).

Pruebas: `supabase/tests/driver_scenarios.sql` (D1–D24, incluido el barrido de fugas: el conductor solo ve su ruta y su usuario), `api/availability.test.ts` (rol en la API) y `src/admin/driver.test.tsx` (panel, mensaje, hora sugerida y ruta).

## 8r. Hoteles y alojamientos de Cartagena (catálogo del lugar de recogida)

**Para qué:** escribir siempre igual el hotel de recogida y tener su **ubicación**, para que la ruta del conductor llegue al punto exacto.

* **Es interno de los buscadores** (no hay botón ni pantalla «Hoteles» para el equipo): el buscador del hotel en **Nueva venta** y en el panel de **disponibilidad** (Registrar e Historial) sugiere todo el catálogo al escribir. Si el hotel no está, «Crear»/«Agregar» lo deja escrito **y lo agrega al catálogo** para todos. En disponibilidad la lista es el catálogo completo + los hoteles de las reservas + los que ese proveedor anotó; un mismo hotel escrito distinto sale una sola vez, con el nombre del catálogo (migración `20261222000001_hotel_names_catalog.sql`).
* **Administrador:** *Configuración → Hoteles (catálogo)* para corregir nombres, tipo, sector y ubicación, o desactivar repetidos.
* **Agregar:** nombre, tipo (hotel, posada nativa, hostal, apartamento, casa, otro), sector (sugeridos), dirección o referencia, teléfono y **ubicación**: «Usar mi ubicación (estoy en el hotel)» con el GPS del celular, o pegar las coordenadas / el enlace largo de Google Maps. **Sin duplicados:** el nombre se compara sin tildes, mayúsculas, signos ni «Hotel»/«Posada» al inicio; si ya existe, avisa y usa el existente (y le completa la ubicación si no la tenía).
* **Carga inicial:** 86 alojamientos con ubicación tomados de OpenStreetMap (datos © colaboradores de OpenStreetMap, ODbL; 46 hoteles, 27 posadas, 10 hostales, apartamentos y casas; el sector se calculó por la ubicación y es aproximado). OpenStreetMap no tiene todas las posadas de Cartagena: el equipo agrega las que falten.
* **Ruta del conductor:** si el hotel de la reserva está en el catálogo con ubicación (aunque esté escrito con otras mayúsculas o tildes), la ruta y «Cómo llegar» usan las **coordenadas exactas** («📍 ubicación exacta»); si no, buscan por nombre.
* La reserva sigue guardando el hotel como texto (`bookings.lodging`): nada de lo anterior cambia.

**Base de datos** (migraciones `20261220000000_lodgings.sql` y `20261220000100_lodgings_seed.sql`, sueltas juntas: `docs/dashboard/aplicar-hoteles-de-san-andres.sql`; **aplicarlas antes de publicar**; solo agregan, se pueden repetir): tabla `lodgings` (RLS sin lectura directa; auditada), funciones `search_lodgings`, `add_lodging`, `admin_update_lodging` y `lodgings_by_names`. Pruebas: `supabase/tests/lodgings_scenarios.sql` (H1–H11), `src/admin/lodgings.test.tsx` y `api/availability.test.ts`.

## 8s. Botón «Actualizar» en todos los paneles

Todos los usuarios (administrador, asesores, recepción, control de disponibilidad y conductor, también los que se creen después) tienen en el encabezado el botón **«Actualizar»** (celular y computador): recarga la app completa, con los datos nuevos y la versión más reciente del panel, y se queda en la misma pantalla. Hace falta porque la app instalada en la pantalla de inicio no tiene barra de dirección ni botón de recargar. Componente único: `src/admin/RefreshButton.tsx`.

**Letra legible en el computador** (paneles de disponibilidad y del conductor): con la clase `panel-legible` (en `src/index.css`) los textos pequeños suben un escalón solo desde 768 px de ancho (10→13, 11→14, 12→14, 14→15 px); en el celular no cambia nada. Se midió: de 117 textos de menos de 14 px en el panel de disponibilidad quedan 3 (de 13 px).

## 8s-bis. ¿Salió o no se presentó? en las ventas de los aliados · casilla de una salida que ya pasó

- **Casilla de una salida que ya pasó** (Inicio y Disponibilidad del aliado; Operación → Disponibilidad del administrador): dice con cuántos cupos salió («Ya salió · con 4 cupos vendidos») y, si los hubo, cuántos **no se presentaron**. Antes decía siempre «sin ventas». Lo que no se presentó **sigue contando como vendido**: ocupó el cupo.
- **Ventas del aliado («Tu venta»)**: en Reservas, desde el día de la actividad, cada una tiene «Sin marcar · Salió · No se presentó». La marca queda anotada en las reservas del día y la venta pasa a «Ya atendidas» (se abre para corregirla). La puede poner quien registró la venta y el guía / admin del operador de ese producto.
- **Base:** `supabase/migrations/20261228000000_availability_sale_attendance.sql` (copia en `docs/dashboard/aplicar-asistencia-de-ventas-de-aliados.sql`): tabla `inventory_sale_attendance` (aparte, porque los movimientos son inmutables), `availability_set_sale_attendance(id, estado)` y `availability_no_shows(desde, hasta)` (solo totales por salida: reservas de Parasail Cartagena «no asistió» + ventas de aliados «no se presentó»). Solo agrega. Mientras no se aplique, la casilla muestra lo vendido sin ese dato y marcar una venta responde «falta aplicar una actualización».
- **Reservas con proveedor sin valor neto** (aviso del Resumen): ya no manda a Proveedores; despliega cuáles son y cada una abre su ficha, donde el administrador usa **«Poner el valor a pagar»** (total de la reserva + motivo; queda en el historial). Pasa cuando el valor del proveedor empezó a regir después del día de la actividad: un valor nuevo no cambia las reservas que ya existen.

## 8t. Tres niveles para los usuarios de disponibilidad · «Ventas de aliados» · «Día cerrado» del conductor

Cada usuario de **Control de disponibilidad** tiene un **nivel** (Configuración → Disponibilidad, al crearlo o editarlo):

| Nivel | Registra ventas | Ve | Dinero | Cupos y bloqueos |
|---|---|---|---|---|
| **Vendedor** (vendedores externos, p. ej. asesores de parasail) | Sí | Solo sus ventas + cupos libres | No | No |
| **Guía** | Sí | Todas las reservas de su producto: web, manuales de Parasail Cartagena y las ventas de todos los vendedores | Sí (para cobrar saldos) | No |
| **Admin del operador** (p. ej. el contacto del proveedor / Marine Parasail) | Sí | Todo lo del guía | Sí | Sí, solo de sus productos (botón «Configurar cupos y bloquear días» en Cupos) |

Los usuarios que ya existían quedan como **Guía** (lo que veían hasta hoy). El administrador del sistema ve todas las ventas de todos los aliados en **Operación → Ventas de aliados** (por fecha, producto, vendedor; con hotel y contacto).

**Eliminar una venta propia** (p. ej. registrada dos veces): en *Reservas* (botón «Eliminar venta» en la tarjeta) o en *Historial* (botón «Eliminar»), con un motivo («Venta registrada dos veces» viene marcado). No borra el registro: lo deja en 0 con un ajuste trazable (`correct_inventory_movement`), así el cupo se libera al instante, la venta sale de Reservas y de la ruta del conductor, y en el Historial queda «Eliminada» con el motivo (se puede reponer con «Corregir»). El Historial marca «¿Repetida? Hay otra igual» cuando hay dos ventas vivas del mismo cliente, producto, día y salida. Solo quien registró la venta puede eliminarla. Sin cambios en la base.

**Conductor:** cuando ya pasó la hora de salida del último turno y no queda nadie por recoger, la tarjeta cambia a **«✅ Día cerrado»** con el resumen (clientes, pasajeros llevados, no salieron) y el botón para avisar a los clientes de mañana. Si todos subieron antes de la salida sigue mostrando «¡Todos a bordo!» con el botón de la ruta a Marine Parasail.

**Base de datos** (migración `20261224000000_availability_levels.sql`, suelta en `docs/dashboard/aplicar-niveles-de-disponibilidad.sql`; solo agrega): columna `staff.availability_level`, funciones `app_av_level`, `av_sees_all`, `admin_set_staff_level`, `inventory_can_manage`; vista nueva `availability_partner_sales`; `availability_bookings`, asistencia, cobros, `admin_inventory_config`, `admin_save_inventory_turn` y `admin_set_inventory_override` respetan el nivel. Pruebas: `supabase/tests/availability_levels_scenarios.sql` (L1–L13) y `src/admin/driver.test.tsx`.

## 8u. Mensajes de WhatsApp del conductor editables · parasail ida y regreso

En **Configuración → Conductores → «Mensajes de WhatsApp del conductor»** el administrador edita el texto de los 2 avisos («🌙 Confirmar recogida» y «🚐 Voy en camino») de **cada producto**. Cada uno trae un **ejemplo** (el que se usaba hasta hoy); «Volver al ejemplo» o guardarlo vacío vuelve a él. Se ve la vista previa tal como le llega al cliente. Los datos se ponen solos con las marcas `{nombre}` `{conductor}` `{experiencia}` `{cuando}` `{hotel}` `{personas}` `{carro}` (la línea con `{carro}` no sale si el conductor no registró vehículo). Sin hotel, al aviso de la noche se le agrega «¿En qué hotel o dirección te recojo?».

**Destino de la ruta:** si hay transporte, la ruta del conductor termina en el punto de encuentro (`VITE_MEETING_POINT_QUERY`, PENDIENTE: dirección o coordenadas del muelle; `driverMeetingPoint` en `src/config/business.ts`). `driverDestinations` permite un destino distinto por producto (hoy vacío).

**Base de datos** (migración `20261225000001_driver_message_templates.sql`, suelta en `docs/dashboard/aplicar-mensajes-del-conductor.sql`; solo agrega): tabla `driver_message_templates` (sin lectura directa), funciones `driver_message_templates()` (administrador: todos; conductor: los de sus productos) y `admin_save_driver_message`. Pruebas: `supabase/tests/driver_scenarios.sql` (M1–M7) y `src/admin/driver.test.tsx`.

## 9. Pendientes y límites (honestos)

* **No se auditó la base de producción** ni se probó contra Supabase Auth/PostgREST reales: el conector de esta sesión no tiene el proyecto de Parasail Cartagena. Se probó con Postgres 16 real
  (stub de `auth`), la API con `fetch` simulado, y la interfaz con datos reales de esa base. Antes de usarlo: aplicar migraciones en un **proyecto/branch de prueba** y repetir un recorrido completo.
* **Tiempo real**: la interfaz se refresca sola cada 30 s (pestaña visible). Supabase Realtime queda como mejora.
* **No hay alta de reservas manuales** (ventas por teléfono/WhatsApp fuera de la web): `bookings.status` + el cron de vencimiento no lo permiten sin tocar el flujo de pago. Es la mejora más natural siguiente (`source = 'manual'` ya existe en el esquema).
* Las filas que el equipo haya escrito a mano en la hoja (sin ID de Supabase) **no se importan**: se reportan como huérfanas para decidir caso a caso.
* **Asesor**: el asesor ve **todas** las reservas con pago confirmado (regla única `advisor_can_see`, migración `20261115000000_advisors_see_all_bookings.sql`; suelta: `aplicar-asesores-ven-todo.sql`, y su marcha atrás `revertir-asesores-ven-todo.sql`). Antes veía solo las asignadas a él, sin asignar o subidas por el administrador (`20261114000000`). Como la misma regla gobierna abrir una reserva, el asesor también puede marcar asistencia y reportar novedades o abonos en las de otros asesores (todo auditado); si algún día se quiere separar «ver» de «actuar», hay que dividir `visible_booking` (una venta manual del administrador queda a su nombre y, sin esta regla, ningún asesor la veía; regla única `advisor_can_see`, migración `20261114000000_advisor_sees_admin_sales.sql`, suelta: `aplicar-asesor-ve-ventas-del-admin.sql`, y su marcha atrás `revertir-…`); y se le permite **reportar** (no aprobar) un pago manual para poder registrar el saldo cobrado el día. Si prefieres que solo el administrador los registre, quita `advisor` de `report_manual_payment` en `api/_lib/admin/handlers.ts` y en la función SQL.
* Una liquidación **pagada** no se anula desde la pantalla; se corrige con un ajuste en la siguiente.
* Sin límite de intentos de login compartido entre instancias (hay uno por instancia + el de Supabase Auth). Recomendado: regla de límite en el Firewall de Vercel para `/api/admin/auth/login`.
* **Revisión de seguridad independiente** (un agente intentó romper el SQL y la API contra Postgres real): sin hallazgos críticos; los de dinero se corrigieron y tienen prueba (`H1`–`H5`, `H11`):
  liquidaciones concurrentes (ahora se reclaman las reservas de forma atómica y el total sale de lo reclamado), reembolsos concurrentes o repetidos por Bold (bloqueo por reserva y tope al neto recibido),
  cierres (ni reembolsos, pagos ni comisiones manuales fechados en un mes cerrado; la corrección extraordinaria solo sirve al administrador), comisión que no puede hacer fallar un pago de Bold (tope y captura de errores),
  `report_change` de inasistencia/incidencia, y el ledger/cierres/auditoría sin `DELETE`/`TRUNCATE` ni para `service_role`.
* Límites conocidos que quedan: las notas, referencias y evidencias se enmascaran en la auditoría, pero **los motivos y el motivo de cancelación se guardan tal cual** (son la trazabilidad y el registro no se puede borrar): no escribir datos personales ahí.
  Las notas operativas (`ops_bookings.notes`) las ven proveedores y asesores: nada financiero en ellas. Cerrar sesión borra las cookies pero no revoca el refresh token en Supabase. El cambio de estado de comisión de reservas de un mes cerrado (liquidar/pagar) se permite a propósito: se paga en el mes en que ocurre.
* El administrador debería activar **MFA** en Supabase Auth para su cuenta.


## 8v. Nombre del producto en el Resumen (ventas manuales)

Una venta por WhatsApp/llamada de un **producto propio** (p. ej. «Tour Cabo de la Vela») se guarda con `experience_id = 'otro'` y el nombre real en `plan_name`. «Operación», la ficha y la lista de reservas ya mostraban el nombre; el **Resumen** (portada del asesor y proveedor, y su agenda) escribía el id interno **«otro»** porque la función `ops_summary` no entregaba el nombre.

* **Ahora:** la tarjeta de cada actividad, la línea «Sigue Mariana · Tour Cabo de la Vela · en 5 h» y la agenda muestran el nombre del producto. Las reservas de la web se ven igual que antes.
* **Mismos permisos que «Operación»:** el nombre del producto lo ven todos los roles; el hotel (`hotel_name`, dato antiguo) solo el administrador y el asesor, el proveedor lo recibe vacío. Los conteos, los importes y los permisos del resumen no cambian (el proveedor sigue sin ver dinero).
* **Sin el SQL no se rompe nada:** el panel funciona con o sin él; sin él, en vez de «otro» muestra «Otros planes (venta manual)».

SQL: `docs/dashboard/aplicar-nombre-del-producto-en-el-resumen.sql` (migración `20270115000000_ops_summary_product_name.sql`). Reemplaza solo la función `ops_summary` y agrega `plan_name` y `hotel_name` a sus tres listas (hoy, próximos 7 días y por cobrar); no toca datos, es idempotente y va en una transacción. **No hay orden obligatorio** (se puede aplicar antes o después de publicar el panel). Pruebas en Postgres real: `supabase/tests/ops_summary_product_scenarios.sql` (15 comprobaciones).

## 8w. Clientes: directorio automático (Reservas → Clientes)

Antes cada reserva, cotización, potencial y «Sin pagar» guardaba su propia copia del cliente y para vender había que escribirlo otra vez. Ahora existe **«el cliente»**: una ficha por persona, identificada por su **celular** (los últimos 10 dígitos, como ya compara todo el sistema: `+57 300 111 2233` = `3001112233`). **Nadie la llena a mano.**

* **Se llena sola:** cada reserva (web o venta manual, también la que se quedó sin pagar), cotización, potencial de Superchat y cliente «Sin pagar» crea o actualiza la ficha (disparadores en `bookings`, `quotes`, `prospects` y `booking_leads`). Al aplicar el SQL se carga con todo lo que ya existe (`customers_backfill`). Un potencial **sin celular** no entra (no hay con qué identificarlo); entra cuando aparece su número.
* **Qué nombre queda:** el que el cliente o el equipo **escribieron** (reserva, cotización, «Sin pagar») gana al del perfil de WhatsApp de Superchat; entre dos del mismo tipo, el **más reciente**. «Sin nombre», un número o el usuario de WhatsApp no cuentan como nombre. Celular, correo y hotel: los más recientes (un correo o un hotel vacío no borra el que había). **Sin documento:** es dato personal que el asesor no vuelve a leer; sigue solo en la reserva.
* **Al vender y cotizar** (*Registrar venta* y *Cotizar*): arriba de *Cliente* está **«Buscar cliente»** (nombre sin importar tildes, o parte del celular): al elegirlo se llenan nombre, apellido, celular y hotel (y el correo en la cotización). Debajo del celular, si ese número **ya es de alguien**, lo dice: «Cliente que vuelve · 2 compras · última: Parasail, 3 dic» o, si el nombre escrito es otro, «Este celular ya es de Ana Pérez · … · **Usar sus datos**».
* **Pestaña Clientes** (administrador y asesores): lista con búsqueda por nombre o celular, compras y valor comprado, última compra, si tiene potencial o cotización abiertos y último contacto (ordenable). Al tocar un cliente se abre su **ficha** (`#/admin/clientes/<id>`): datos, cifras e historial —reservas (cuáles son compras, cuáles se anularon o quedaron sin pagar), cotizaciones, potenciales y «Sin pagar»— con **Registrar venta** y **Cotizar** que abren el formulario con sus datos ya llenos.
* **Búsqueda rápida (Ctrl K):** también encuentra clientes (aparecen primero) y abre su ficha.
* **Compra** = reserva confirmada, reprogramada o realizada (lo mismo que «es venta» en Reservas). **Valor comprado** = total menos descuento de esas compras.
* **Nunca impide una venta:** si algo del directorio falla, la reserva, la cotización o el potencial se guardan igual (el error se ignora, como el cierre de potenciales por celular).
* **Permisos:** solo administrador y asesores ven el directorio (`customers` con RLS y la vista `customers_panel`, que filtra por rol); el proveedor no. Nadie escribe la tabla directo: solo los disparadores (`customer_touch` y `customers_backfill` no se pueden llamar desde el panel).
* **Rutas:** `GET /api/admin/customers` (lista: `q` busca por cada palabra del nombre sin tildes y/o los dígitos del celular; `phone` = un celular exacto) y `GET /api/admin/customers/:id` (ficha, `customer_detail`). Código: `src/admin/pages/Customers.tsx`, `src/admin/customers/` y `api/_lib/admin/customers.ts`.

SQL: `docs/dashboard/aplicar-directorio-de-clientes.sql` (migración `20270117000000_customers.sql`). **Solo agrega** (tabla, vista, funciones, disparadores e índices por celular) y carga los clientes existentes; no cambia ninguna función existente, es idempotente y va en una transacción. **Aplícalo ANTES de publicar el panel nuevo:** la pestaña Clientes, el buscador al vender y Ctrl K leen el directorio (sin el SQL, el buscador dice «No se pudo buscar clientes» y se escribe a mano; vender sigue funcionando). Pruebas en Postgres real: `supabase/tests/customers_scenarios.sql` (33 comprobaciones); del panel: `src/admin/customers.test.tsx` y `api/customers.test.ts`.

## 8x. Venta cruzada y recompra: estadía, grupos de clientes, el directorio en Campañas y la venta cruzada automática

Con el directorio (§8w) el sistema ya sabe quién es cada cliente y qué compró. Esta parte lo usa para **volver a venderle**, sobre todo mientras sigue en Cartagena.

* **Estadía en Cartagena** (`customers.stay_from` / `stay_until`, el viaje más reciente):
  * **Llegada:** la «Fecha» del potencial de Superchat (lo dijo el cliente) o, si no se sabe, el día de su primera actividad comprada.
  * **Salida:** la escribe el asesor en **«Se va de Cartagena (opcional)»** al *Registrar venta* o *Cotizar* (no puede ser antes de la actividad), o en la ficha del cliente (*Cambiar* / *Agregar*: llegada y salida). Al elegir un cliente con el buscador se propone su salida si aún no pasó.
  * **Viaje nuevo:** un día que cae más de 15 días antes de la llegada, o después de la salida (o de 15 días tras la llegada si no se sabe la salida), empieza otra estadía. Una salida escrita antes de saber la llegada se conserva cuando llega la primera actividad.
* **Grupos que se arman solos** (`customers_panel.segments`; los mismos en la lista, los contadores y la campaña). En **Reservas → Clientes**, una tira con cuántos hay en cada uno; tocarlo filtra la lista:
  * **En Cartagena sin plan**: están en Cartagena y no tienen otra actividad comprada → venta cruzada.
  * **Llegan esta semana**: llegan en 7 días y no han comprado.
  * **Cotización vencida**: su cotización venció sin pagar.
  * **Para volver**: su última compra fue hace 3 meses o más.
  * **En Cartagena** y **Nunca han comprado**.
  * «En Cartagena» = llegó y no ha salido; sin fecha de salida, si llegó hace 5 días o menos (la misma regla de Campañas). La ficha muestra la estadía y los grupos del cliente; la lista, la estadía y si tiene una cotización vencida.
* **El directorio entra solo a Campañas** (`campaign_contacts`): cada cliente con celular válido (E.164; un celular colombiano sin indicativo se toma como +57) con su nombre, llegada, salida, las etiquetas **«Directorio»** y **«Ya compró»** / **«No ha comprado»** y las variables **«Última experiencia»** y **«Hotel»** (para plantillas como «¿Qué tal tu {{Última experiencia}}?»). Se actualiza con cada venta, potencial o cambio de la ficha, y una compra anulada cambia la etiqueta.
  * **La autorización no se inventa:** un cliente nuevo entra **sin dato** (`consent = unknown`). Un contacto que ya venía de un Excel conserva su autorización, ciudad, tipo, estado, notas, sus etiquetas y su nombre.
* **«Crear campaña de WhatsApp con este grupo»** (solo administrador, en el grupo elegido): abre *Campañas → Nueva campaña* con los filtros puestos —p. ej. *En Cartagena sin plan* = «Ya llegaron» + etiqueta «Directorio» + «No escribirle a quien ya tiene una actividad comprada»— y el nombre. Un aviso recuerda que los clientes del directorio solo salen si en **Autorización** se elige «También quien no tiene el dato», y eso solo si consta que aceptan mensajes. De ahí en adelante es una campaña normal: plantilla, variables, vista previa, prueba, ritmo, topes, «no contactar» y **ventas después del envío** (mismo celular, hasta 30 días) en su detalle. *Cotización vencida* y *En Cartagena* no arman campaña: se trabajan cliente por cliente.
* **Nunca impide una venta:** la estadía y el paso a Campañas van cada uno en su propio bloque protegido; si fallan, la reserva, la cotización, el potencial y la ficha se guardan igual.
* **Permisos:** la estadía la cambian el administrador y los asesores (`set_customer_stay`); los grupos los ven ambos (`customer_segment_counts`); armar campañas, solo el administrador. `customer_trip`, `customer_to_campaign` y la carga inicial no se pueden llamar desde el panel.
* **Rutas:** `GET /api/admin/customers?segment=…` y `GET /api/admin/customer-segments`. Código: `src/admin/customers/StayFields.tsx`, `src/admin/customers/model.ts` (`SEGMENTS`), `src/admin/campaigns/prefill.ts` y `src/admin/pages/Customers.tsx`.

SQL: `docs/dashboard/aplicar-venta-cruzada-y-recompra.sql` (migración `20270118000000_customer_trips.sql`). **Solo agrega** columnas, funciones y disparadores; reemplaza los disparadores del directorio y la vista `customers_panel` (mismas columnas y nuevas al final). Al aplicarlo calcula la estadía de los clientes que ya existen y los pasa a Campañas; volver a aplicarlo no pisa las salidas escritas por los asesores. Es idempotente y va en una transacción. **Aplícalo ANTES de publicar el panel nuevo** (la pestaña Clientes pide la estadía y los grupos). Pruebas en Postgres real: `supabase/tests/customer_trips_scenarios.sql` (35 comprobaciones); del panel: `src/admin/customerTrips.test.tsx` y `api/customers.test.ts`.

### Parte B: venta cruzada automática (Campañas → Automática, solo administrador)

**Viene APAGADA.** Una vez encendida, cada día, desde la hora elegida (Colombia), el servidor arma una campaña **«Venta cruzada automática · <día>»** con los clientes que:

* tuvieron una actividad comprada **ayer** (o 2 o 3 días antes, según el ajuste);
* **siguen en Cartagena y no se van hoy** (salida después de hoy; sin fecha de salida, si llegaron hace 5 días o menos);
* **no tienen otra actividad comprada** desde hoy;
* **no la recibieron ya en este viaje**: un mensaje por cliente y por viaje (`auto_cross_sell_sent`);
* y pasan **las reglas de siempre de Campañas**: «no contactar», autorización (solo quien autorizó, o también sin dato), +1, descanso entre campañas, ya en otra campaña y variables completas.

Detalles:

* **Sale por la cola de siempre.** Interruptor general, horario, días, topes y ritmo de *Campañas → Ajustes*. Si el envío de Campañas está apagado, la lista del día se arma pero no sale.
* **Resultados.** La campaña del día queda en el historial con sus resultados y las **ventas después del envío** (mismo celular, hasta 30 días).
* **Pantalla.** Elegir la plantilla (de Marketing o de Utilidad aprobada) y sus variables. Se proponen el nombre y la **«Última experiencia»** del cliente, con texto de respaldo. También: la hora, cuándo escribirle (al día siguiente, 2 o 3 días después) y la autorización.
  * **«Ver a quién le llegaría hoy»**: cuenta, motivos de exclusión y mensajes ya armados, sin enviar nada.
  * **Guardar** con «Encendida».
  * **«Armar la de hoy ahora»**: no espera la hora y tampoco repite a nadie.
  * Muestra qué pasó el último día (a cuántos les escribió y el enlace a la campaña, o por qué no se armó) y a cuántos clientes les ha escrito en total.
* **Tarea programada.** `GET /api/campaigns?task=auto`, cada 15 minutos (en `vercel.json`, con el `CRON_SECRET` de siempre):
  * El día se **reclama en la base** antes de armar la lista, así dos corridas a la vez nunca arman dos campañas.
  * Si la plantilla ya no existe o Superchat no responde, ese día no se arma; queda dicho en la pantalla y en *Auditoría → Errores de integración*.
  * Si falla al guardar la lista, la campaña a medias se borra.
* **Permisos.** Solo el administrador ve y cambia los ajustes (RLS); el registro de enviados solo lo escribe el servidor; la lista del día la calcula `auto_cross_sell_candidates` (administrador o servidor).
* **Rutas.**
  * `GET /api/admin/auto-cross-sell`
  * `POST /api/admin/auto-cross-sell` (guardar)
  * `POST /api/admin/auto-cross-sell/preview`
  * `POST /api/admin/auto-cross-sell/run`
* **Código.** `api/_lib/autoCrossSell.ts` (motor), `api/_lib/admin/autoCrossSell.ts` y `src/admin/campaigns/AutoCrossSell.tsx`.

SQL: `docs/dashboard/aplicar-venta-cruzada-automatica.sql` (migración `20270119000000_auto_cross_sell.sql`). Solo agrega dos tablas (`auto_cross_sell`, `auto_cross_sell_sent`) y una función (`auto_cross_sell_candidates`). La deja apagada, es idempotente y va en una transacción.

**Aplícalo ANTES de publicar el panel nuevo**: la tarea programada la busca, y sin la tabla responde «migration_pending» sin enviar nada.

Pruebas en Postgres real: `supabase/tests/auto_cross_sell_scenarios.sql` (15 comprobaciones). Del motor: `api/autoCrossSell.test.ts` (11). Del panel: `src/admin/autoCrossSell.test.tsx` (5).

## 8y. Embudo y desempeño por asesor (Resumen → Embudo, solo administrador)

Del potencial a la venta en el **periodo elegido arriba** (la barra de periodo del encabezado). Complementa al Resumen, que ya muestra las ventas por asesor: aquí está el **camino** hasta la venta y por qué se cae.

* **Embudo de potenciales** (los que llegaron en el periodo y cómo van hoy):
  * **Llegaron** → **Contactados** → **Cotizados** → **Vendidos**, con el porcentaje de los que llegaron y del paso anterior.
  * Además, cuántos siguen abiertos, cuántos se perdieron y cuánto tarda un potencial en venderse (mediana).
  * **Contactado** = tiene un seguimiento registrado, una plantilla enviada, el recordatorio automático enviado, una cotización o ya compró.
  * **Cotizado** = tiene una cotización enlazada (*Vender → Cotizar*) o una con su mismo celular desde el día antes de llegar.
* **Por qué se pierden:** al marcar **«Perdido»** en Potenciales, el asesor ahora elige el motivo:
  * precio · fechas o ya no viaja · no respondió · compró con otro · cambió de plan · otro.
  * «Otro» exige decir cuál, y siempre se puede agregar una nota (`mark_prospect_lost`, columna `prospects.lost_reason`).
  * En *Perdidos* sale la columna *Motivo*. Los perdidos de antes salen como «Sin motivo (de antes)».
  * Un potencial ya vendido no se puede marcar perdido.
* **Por asesor:**
  * **Ventas:** la misma regla del Resumen (reservas confirmadas, reprogramadas o realizadas, por fecha de venta).
  * **Cotizaciones** creadas y vendidas, con su **% de cierre**, y lo cotizado frente a lo vendido.
  * **Potenciales ganados** con su venta.
  * **Tiempo de respuesta** a los «Sin pagar» de la web: mediana entre que el cliente dejó sus datos y que el asesor lo marcó *Contactado*.
  * Lo que la web vendió sola va en una nota aparte.
  * Quien no hizo nada en el periodo no aparece.
  * El tiempo de respuesta en WhatsApp **no se mide**: los mensajes de Superchat no se guardan en la base, y es el único dato que no se puede calcular de forma honesta.
* **Cotizaciones del periodo:** creadas (y su valor), enviadas, las que el cliente abrió, vendidas (y su valor), vencidas sin pagar y anuladas.
* **«Sin pagar» de la web:** dejaron sus datos, contactados, pagaron y el tiempo de respuesta del equipo.
* **Venta cruzada automática:** días que salió, mensajes enviados, respondieron, y **ventas y valor después del envío** (mismo celular, hasta 30 días: la regla de Campañas). Incluye el enlace *Configurar*.
* **Una sola consulta:** `crm_funnel(p_from, p_to)`, solo para el administrador, con un periodo de hasta poco más de un año. Ruta: `GET /api/admin/crm-funnel?from=…&to=…`. Código: `src/admin/pages/CrmFunnel.tsx` y `api/_lib/admin/crmFunnel.ts`.

SQL: `docs/dashboard/aplicar-embudo-y-asesores.sql` (migración `20270120000000_crm_funnel.sql`). Solo agrega una columna (`prospects.lost_reason`) y dos funciones; es idempotente y va en una transacción.

**Aplícalo ANTES de publicar el panel nuevo:** la lista de potenciales pide el motivo y el Embudo lee la función.

Pruebas en Postgres real: `supabase/tests/crm_funnel_scenarios.sql` (21 comprobaciones). Del panel: `src/admin/crmFunnel.test.tsx` y la de «Perdido» en `src/admin/prospects.test.tsx`.

## 8z. «Hoy»: seguimiento con dueño (Resumen → Hoy, administrador y asesores)

Para que ningún cliente se enfríe: cada potencial tiene **quién lo atiende**, cada asesor tiene **su lista del día** y se entera **en el momento** en que un cliente abre su cotización.

* **Dueño del potencial** (`prospects.owner_id`): el **primero** del equipo que lo atiende queda a cargo.
  * Atender es: registrar un seguimiento («Escribí»), enviarle una plantilla, programar el recordatorio o cambiar la fecha del recontacto, cotizarle desde el potencial, venderle o cerrarlo.
  * Lo que llega de Superchat nunca asigna dueño, y corregir solo los datos de la ficha tampoco.
  * En la tarjeta se ve «Lo atiendes tú», «Lo atiende Laura» o **«Por tomar»** con el botón **«Tomar»** (`take_prospect`). Si ya es de otro, no se puede tomar.
  * El administrador lo **cambia** de dueño o lo deja por tomar (enlace *Cambiar* en la tarjeta; `assign_prospect`). Queda en Auditoría.
  * En Potenciales, el filtro *De todos · Míos · Por tomar* (y, para el administrador, de cada persona). En *Vendidos* y *Perdidos*, la columna *Lo atendió*.
  * Al aplicar el SQL, los potenciales que ya alguien había atendido quedan con su dueño: quien registró el último contacto; si no, quien le hizo la primera cotización; si no, quien registró la venta.
* **Resumen → Hoy** (`crm_today`): una sola lista, ordenada por urgencia, que se actualiza sola cada minuto:
  1. 🔥 **Abrieron su cotización** en las últimas 24 horas y aún no pagan, con cuándo y cuántas veces, y el botón de WhatsApp con un saludo listo.
  2. **Cotizaciones que vencen hoy o mañana**, con el botón **«Recordarle»**.
  3. **Seguimientos para hoy** (los atrasados primero), con todas las acciones de la tarjeta del potencial.
  4. **Potenciales nuevos por tomar.**
  5. **«Sin pagar» de la web** de los últimos 3 días sin contactar.
  * El asesor ve lo suyo y lo que es de todos (por tomar y «Sin pagar»). El menú le muestra cuántas cosas lo esperan.
  * El administrador ve todo el equipo, con el dueño de cada cosa, o elige a una persona.
* **WhatsApp de cada persona** (`staff.whatsapp`): se escribe en Configuración → Usuarios o, el asesor mismo, en *Hoy* (si no lo tiene, *Hoy* se lo pide).
* **Aviso 🔥 «el cliente abrió tu cotización»:** la tarea de cada 5 minutos (`/api/expire-bookings`, `api/_lib/crmAlerts.ts`) le avisa al asesor que la hizo, con la plantilla de pago pendiente al asesor (no hace falta una nueva). Sin WhatsApp del asesor, va a la lista de avisos de ventas. Uno por visita del cliente; si vuelve a abrirla, otro un día después. Solo de 7 a. m. a 10 p. m. (de noche queda en *Hoy*). `claim_hot_quotes` reclama cada aviso de forma atómica: dos ejecuciones nunca mandan el mismo.
* **Recordatorio de vencimiento al cliente:** en la ficha de la cotización (o en *Hoy*), «Recordarle al cliente un día antes de que venza». Viene apagado. Si se activa y el cliente no ha pagado, el día antes del vencimiento (desde las 9 a. m.) le llega por WhatsApp, **una sola vez**; cambiar la fecha de vencimiento lo vuelve a programar. Nunca a quien pidió no recibir mensajes. Plantilla `cotizacion_por_vencer` (Comunicación → WhatsApp → Plantillas, *Cotización por vencer*); sin ella, la de reactivación de potenciales. Ver `docs/whatsapp-plantillas.md` §3d.
* **Embudo:** por asesor, la columna **«A cargo hoy»** (potenciales abiertos que atiende y cuántos atrasados) y, debajo, cuántos abiertos nadie ha tomado y cuántos seguimientos están atrasados, con el enlace a *Hoy*.
* Rutas: `GET /api/admin/today[?user=…]` y `GET /api/admin/team`. Código: `src/admin/pages/Today.tsx`, `api/_lib/admin/crmToday.ts`, `api/_lib/crmAlerts.ts`.

SQL: `docs/dashboard/aplicar-hoy-y-seguimiento.sql` (migración `20270121000000_crm_today.sql`). Agrega columnas, funciones y disparadores; reemplaza `crm_funnel` y `admin_list_staff` con la misma firma. Es idempotente y va en una transacción.

**Aplícalo ANTES de publicar el panel nuevo:** la lista de potenciales, la ficha de la cotización y *Hoy* leen las columnas nuevas.

Pruebas en Postgres real: `supabase/tests/crm_today_scenarios.sql` (54 comprobaciones). Del panel: `src/admin/crmToday.test.tsx`, la del recordatorio en `src/admin/quotes.test.tsx` y la de «A cargo hoy» en `src/admin/crmFunnel.test.tsx`. Del servidor: `api/crmAlerts.test.ts` y las rutas en `api/customers.test.ts`.

## 8za. Cotizar a quien solo deja su usuario de WhatsApp

Hay clientes que escriben **sin mostrar su número** (Superchat solo ve su usuario de WhatsApp). Ahora también se les cotiza y se les envía la cotización:

* **Cotizar desde Potenciales** (*Vender → Cotizar*): si el potencial no tiene celular, el formulario abre con su **usuario de WhatsApp** y su chat de Superchat (`ch_…`).
* **Cotizar desde cero:** en *Cliente*, «No muestra su número: usar su usuario de WhatsApp». Una cotización necesita el celular **o** el usuario (`contact_required`). Si ese usuario ya está en Potenciales, se toma su chat automáticamente.
* **Enviar:** los 4 mensajes (presentación con el enlace, PDF, pregunta y abono), el PDF de una vendida y la plantilla de reactivación van a su **chat de Superchat** en vez de al celular. La bitácora dice «→ @usuario». Si no hay ningún chat conocido para ese usuario, no se envía nada y el panel lo explica (`no_whatsapp_chat`): se le manda el enlace a mano.
* **Recordatorio de vencimiento** (Paso 5): también va a su chat. El **aviso 🔥 al asesor** muestra «@usuario» (sin el botón de abrir chat, que necesita un número).
* **La ficha** y **«Hoy»** muestran el usuario. Sin celular no hay botón de WhatsApp (se le escribe por Superchat).
* **Confirmar venta:** funciona igual. La reserva queda **sin celular**, y la ventana lo advierte para que el asesor se lo pida y lo agregue.
* No entra al directorio de clientes, que se identifica por celular.

SQL: `docs/dashboard/aplicar-cotizacion-usuario-whatsapp.sql` (migración `20270122000000_quote_wa_username.sql`, después de la del Paso 5). Agrega `quotes.wa_username` y `quotes.wa_handle_id` y reemplaza `save_quote`, `claim_hot_quotes`, `claim_quote_expiry_reminders` y `crm_today` con la misma firma. **Aplícalo antes de publicar.**

Pruebas en Postgres real: `supabase/tests/quote_wa_username_scenarios.sql` (15 comprobaciones). Del servidor: `api/quote-send.test.ts` y `api/crmAlerts.test.ts`. Del panel: `src/admin/quotes.test.tsx`, `src/admin/prospectSale.test.ts` y `src/admin/crmToday.test.tsx`.

## 8zb. Postventa: encuesta después de la experiencia (Resumen → Postventa, solo administrador)

Para saber cómo nos califican, conseguir reseñas en Google y **rescatar** al cliente que se va descontento antes de que lo cuente en otro lado.

* **La encuesta** (plantilla `encuesta_experiencia`, `docs/whatsapp-plantillas.md` §3f): una por cliente y por viaje, con el enlace `/opina/<código>`.
  * Sale el día después de su **última** experiencia (si tiene otra por venir, espera), desde la hora elegida (11 a. m. por defecto) y antes de las 8 p. m. Cubre todas sus experiencias de los últimos 10 días.
  * Nunca a quien pidió no recibir mensajes, a quien quedó «No llegó» en asistencia ni a quien le escribimos en las últimas **36 horas** (Campañas o venta cruzada): así no recibe dos mensajes seguidos.
  * La arma la tarea de cada 5 minutos (`/api/expire-bookings` → `api/_lib/reviews.ts`) con `claim_review_requests`, de forma atómica. Sin la plantilla configurada no se arma ninguna.
* **La página `/opina/<código>`** (`opina.html`, `src/opina/ReviewPage.tsx`, `api/review.ts`): 1 a 5 estrellas y un comentario opcional. Se puede corregir durante 3 días.
  * A **todos** se les ofrece la reseña en Google (la política de Google no deja pedírsela solo a los contentos). El clic queda contado.
  * 4 o 5 estrellas: gracias, la reseña en Google y «¿Te quedan días en Cartagena?» con el enlace a las experiencias.
  * Calificación **baja** (menos de lo elegido; por defecto 1 a 3): «Un asesor te va a escribir hoy» y un botón de WhatsApp. El equipo recibe el aviso **en el momento** (a quien vendió y a la lista de avisos de ventas), una sola vez.
* **Resumen → Postventa:**
  * Encuestas enviadas, respondidas, calificación promedio, cuántos fueron a Google y cuántos están por atender.
  * **Por atender:** las calificaciones bajas sin resolver (de cualquier fecha), con WhatsApp y «Ya lo atendimos» con nota (`resolve_review`).
  * Calificaciones por estrellas, comentarios, y promedio **por experiencia** y **por proveedor** (para hablar con el operador cuando algo baja).
  * **Ajustes:** encenderla (exige la plantilla), el enlace de reseñas de Google (Perfil de Empresa → «Pedir reseñas»), la hora y desde cuántas estrellas es «baja».
* Rutas: `GET /api/admin/reviews?from=…&to=…` y `POST /api/admin/review-settings`; públicas: `GET/POST /api/review?c=<código>`.

SQL: `docs/dashboard/aplicar-postventa.sql` (migración `20270123000000_post_sale_reviews.sql`). Agrega `review_settings`, `reviews` y sus funciones; **la deja apagada**. Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/reviews_scenarios.sql` (35 comprobaciones). Del servidor: `api/reviews.test.ts`. Del panel: `src/admin/postSale.test.tsx`. De la página: `src/opina/ReviewPage.test.tsx`.

## 8zc. Metas y comisiones por asesor (Resumen → Metas)

La meta de venta de cada asesor en el mes, cuánto lleva, a qué ritmo va, su puesto y su comisión, calculada sola.

* **Ventas:** la **misma regla del Resumen**: reservas confirmadas, reprogramadas o realizadas, por fecha de venta, a valor **neto** (total − descuento) y del asesor que la registró (`bookings.advisor_id`). Lo que vendió la web sola no es de nadie ni lleva comisión.
* **Metas** (`advisor_goals`): el administrador pone la de cada asesor en *Editar metas* (vacía = sin meta) o copia las del mes anterior. Se puede dejar lista la del mes siguiente.
* **Avance y ritmo:** % de la meta y «Al ritmo actual» (lo que llevaría al terminar el mes si sigue igual). La barra va en verde si llega a la meta a ese ritmo, amarillo si se queda cerca (85 % o más) y rojo si se queda corto.
* **Comisión:** un porcentaje sobre el neto de cada venta. El general (0 % al aplicar el SQL = sin comisión) y excepciones por producto, por asesor o por asesor y producto; **manda la más específica** (asesor + producto › producto › asesor › el general).
* **Cierre del mes:** cuando el mes termina, *Cerrar comisiones* guarda la foto de las ventas y la comisión de cada asesor (`commission_closings`). Después ya no cambian, aunque se anule una venta o se cambien los porcentajes. Luego se marca **cada pago**. Se puede *Reabrir* mientras no haya nada pagado.
* **El asesor** ve en *Mis metas y comisiones* lo suyo: cuánto lleva contra su meta, cuánto le falta, su puesto («#2 de 3»), el ritmo, su comisión (estimada, cerrada o pagada) y cada venta con su comisión. **Nunca** las cifras de los demás.
* Todo sale de `team_month(p_month, p_user)`. Ruta: `GET /api/admin/team-month?month=AAAA-MM-01[&user=…]`. Guardar, cerrar y pagar: `save_advisor_goals`, `save_commission_rates`, `close_commissions`, `reopen_commissions` y `mark_commission_paid` (solo el administrador). Metas, porcentajes, pagos y reaperturas quedan en Auditoría.

SQL: `docs/dashboard/aplicar-metas-y-comisiones.sql` (migración `20270124000000_advisor_goals_commissions.sql`). Solo agrega tablas y funciones; sin porcentajes, todas las comisiones salen en 0. Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/advisor_commissions_scenarios.sql` (29 comprobaciones). Del panel: `src/admin/goals.test.tsx`. La ruta: `api/customers.test.ts`.

## 8zd. Referidos (Resumen → Referidos)

Cada cliente feliz recomienda a sus amigos con su propio código. El amigo tiene un descuento en su primera compra y quien lo recomendó gana un premio cuando el amigo viaja.

* **El código:** uno por cliente (por celular), con su nombre adelante para que se reconozca (`ANA7KX`). Sale **solo** cuando el cliente califica bien la encuesta de Postventa (la página `/opina` le muestra su código y el botón *Compartir por WhatsApp*, que abre WhatsApp con el mensaje listo: su código y el enlace a nuestro WhatsApp con el código ya escrito). También lo crea el asesor desde la **ficha del cliente** (Reservas → Clientes → *Crear su código*), donde está *Enviarle su código* por WhatsApp y *Copiar mensaje para sus amigos*.
* **Al cotizar o vender:** *¿Viene recomendado? Poner código de referido*. La base revisa que el código exista y esté activo, que no sea del mismo cliente y que el cliente sea **nuevo** (sin compras antes). Dice de quién es y pone el descuento del programa: en cada producto de la cotización o en *Descuento* de la venta. El asesor lo ve y lo puede ajustar.
  * Cotización: el código se guarda con ella (`quotes.referral_code`, `set_quote_referral`). Al pagarse y nacer sus reservas, la compra queda sola como del amigo referido (disparador en `quote_items`, que nunca impide pagar la cotización).
  * Venta registrada: después de guardarla se aplica el código (`apply_booking_referral`). Si no se puede, la venta igual queda guardada y la pantalla dice por qué.
* **El premio** (`referrals`): uno por amigo, con el valor vigente cuando compró. Su estado se calcula siempre de las reservas del amigo: *Aún no viaja* → *Por pagar* (su experiencia ya pasó y no fue «no asistió») → *Pagado*. Si la venta se anula o no asistió, queda *Anulado* solo. Un amigo cuenta una sola vez; si su compra se anuló, puede volver a comprar con un código.
* **Resumen → Referidos** (solo el administrador): amigos que compraron, lo que compraron (neto), por viajar, premios por pagar y pagados. La lista de amigos referidos tiene primero lo que hay que pagar, con *Avisarle* (WhatsApp a quien recomendó: «ganaste tu premio, ¿a qué Nequi te lo enviamos?») y *Marcar pagado* (se puede deshacer). Están los códigos con sus amigos, lo vendido y lo que se les debe, y *Desactivar* para un código que se esté usando mal. En **Ajustes**: encendido (**apagado al aplicar el SQL**), % de descuento del amigo (10 % al aplicar) y premio por amigo ($20.000 al aplicar).
* Funciones: `referral_check`, `set_quote_referral`, `apply_booking_referral`, `customer_referral` y `create_referral_code` (administrador y asesores); `save_referral_settings`, `mark_referral_paid` y `set_referral_code_active` (solo el administrador). Tablero: `GET /api/admin/referrals` (`referrals_board`). La encuesta: `review_by_code` y `review_submit` devuelven `referral` (código, % y premio) con el programa encendido y una calificación buena. Ajustes, pagos y códigos desactivados quedan en Auditoría.

SQL: `docs/dashboard/aplicar-referidos.sql` (migración `20270125000000_referrals.sql`). Agrega tres tablas, una columna en `quotes` y funciones, y reemplaza `review_by_code` y `review_submit` (misma firma). Nace **apagado**. Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/referrals_scenarios.sql` (64 comprobaciones). Del panel: `src/admin/referrals.test.tsx`. Encuesta: `src/opina/ReviewPage.test.tsx`. API: `api/reviews.test.ts` y `api/customers.test.ts`.

## 8ze. Recompra automática (Campañas → Automática → Recompra)

Que el cliente que ya viajó vuelva. **Viene APAGADA.** Una vez encendida, cada día, desde la hora elegida (Colombia), el servidor arma una campaña **«Recompra automática · <día>»** con los clientes que:

* **viajaron hace un año** y se acerca el aniversario de su viaje: su experiencia fue hace un año menos los días elegidos (**45** por defecto, de 15 a 90), a tiempo para planear la misma temporada. Si un día no se armó, se recupera en los 6 días siguientes;
* **no volvieron** después de ese viaje ni tienen algo comprado a futuro (no fue «no asistió» ni anulada);
* **no recibieron** este mensaje en los últimos 300 días (**uno al año**);
* y pasan las reglas de siempre de Campañas: «no contactar», autorización, descanso entre campañas, ya en cola, variables completas, horario, días, topes y ritmo.

La plantilla puede usar, además de los datos del cliente, tres columnas del viaje:
* **Experiencia del viaje** (Parasail…);
* **Mes del viaje** (diciembre);
* **Código de referido**: su código del Paso 8 (§8zd), para que, si no vuelve, nos recomiende. Si no tiene, se le crea al armar la campaña (origen «Recompra» en Resumen → Referidos), solo con Referidos encendido. Con Referidos apagado, quien no tenga código recibe el texto de «Si falta el dato» (o queda fuera) y el panel lo advierte.

Funciona igual que la venta cruzada automática (§8x, parte B), con la que comparte la pantalla (selector *Venta cruzada* | *Recompra*): plantilla, variables, «Cuándo escribirle», autorización, **vista previa de hoy** (sin enviar nada; el código que aún no existe se ve como «(su código)») y **«Armar la de hoy ahora»**. La campaña sale por la cola de siempre y sus resultados y «ventas después del envío» se ven en su detalle.

* Base: `auto_rebuy` (ajustes, una fila), `auto_rebuy_sent` (a quién y cuándo), `auto_rebuy_candidates(p_lead_days)` (quiénes cumplen hoy; solo administrador o servidor) y `auto_rebuy_prepare_codes(p_lead_days)` (crea los códigos; solo el servidor). Cambios de ajustes en Auditoría.
* Servidor: `runAuto('rebuy')` en `api/_lib/autoCrossSell.ts`, dentro de la misma tarea `/api/campaigns?task=auto` (cada 15 min; una no frena a la otra). Panel: `GET/POST /api/admin/auto-rebuy`, `POST /api/admin/auto-rebuy/preview` y `POST /api/admin/auto-rebuy/run`.

SQL: `docs/dashboard/aplicar-recompra-automatica.sql` (migración `20270126000000_auto_rebuy.sql`). Solo agrega (dos tablas y dos funciones) y amplía el origen de los códigos de referido. Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/auto_rebuy_scenarios.sql` (21 comprobaciones). Servidor: `api/autoCrossSell.test.ts`. Panel: `src/admin/autoCrossSell.test.tsx`.

## 8zf. Asistente de ventas con IA (Claude)

En la ficha de cada **potencial** y de cada **cotización abierta**, el botón **«Sugerir respuesta con IA»**. Arma el siguiente mensaje de WhatsApp para ese cliente; **el asesor lo revisa, lo ajusta y lo envía**. Nada sale solo.

* **Qué lee para redactar:**
  * la conversación de WhatsApp del cliente en Superchat: los últimos 40 mensajes, solo del canal de Parasail Cartagena, porque el espacio de Superchat se comparte con otras marcas;
  * sus datos: qué le interesa, cuándo llega y cuántos son, o los productos y el estado de la cotización (enviada, cuántas veces la abrió, abono, vigencia);
  * su historial: compras y cotizaciones anteriores;
  * el catálogo con sus precios;
  * la **guía de ventas** que escribe el administrador.
* **Qué devuelve:**
  * el mensaje, que se puede editar y luego *Copiar* o *Abrir en WhatsApp*;
  * *En qué va* el cliente;
  * qué tan interesado está (alto, medio o bajo);
  * el *Siguiente paso*;
  * qué *ofrecerle*.
* **Lo que quiere lograr el asesor** (opcional): *Responder su pregunta*, *Dar seguimiento*, *Cerrar la venta*, *Ofrecer otra experiencia*, o una indicación propia. *Otra versión* pide otra redacción.
* **Ajustes → Asistente IA** (solo el administrador):
  * encendido (viene **apagado**);
  * **tope de sugerencias por persona al día** (40 al aplicar el SQL; las que fallan no cuentan);
  * la **guía de ventas**: tono, qué incluye cada experiencia, cómo se reserva, políticas y qué ofrecer, hasta 6.000 caracteres;
  * el **gasto del mes**: sugerencias, costo aproximado en dólares y uso por persona.
* **Modelo:** Claude Opus 5.5 (`claude-opus-5-5`), esfuerzo medio, salida estructurada.
  * Tiene el respaldo automático de la API activado (`fallbacks: "default"`): si el modelo declina por sus filtros, la API reintenta sola con el modelo que corresponda.
  * Las instrucciones fijas (guía y catálogo) van en caché para costar menos.
  * Costo aproximado: unos US$0,03 a US$0,10 por sugerencia (US$4 por millón de tokens de entrada y US$20 de salida).
* **La llave:** variable `ANTHROPIC_API_KEY` en Vercel (Production). Se crea en platform.claude.com → API Keys, con créditos y un límite de gasto en Billing. **No va en la base ni en el navegador.** Sin la llave el botón no aparece y Ajustes lo advierte.
* **Privacidad:** lo que la IA lee (la conversación y los datos del cliente) se envía a Anthropic solo para redactar la sugerencia. No se guarda el texto: solo quién pidió, de qué cliente, los tokens y el costo.
* **Base:**
  * tablas: `ai_settings` y `ai_usage`;
  * `ai_status()`: si se muestra el botón;
  * `ai_claim(p_kind, p_ref)`: encendido y tope del día, con candado por persona; deja la sugerencia anotada;
  * `ai_finish(...)`: tokens y costo, solo el servidor;
  * `save_ai_settings` y `ai_usage_summary()`: solo el administrador.
* **Servidor:** `api/_lib/aiAssist.ts`, con las rutas `POST /api/admin/ai-assist`, `GET /api/admin/ai-status` y `GET /api/admin/ai-usage`.

SQL: `docs/dashboard/aplicar-asistente-ia.sql` (migración `20270127000000_ai_assistant.sql`). Solo agrega. Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/ai_assistant_scenarios.sql` (23 comprobaciones). Servidor: `api/aiAssist.test.ts` (con un cliente de Claude falso: las pruebas no gastan). Panel: `src/admin/aiAssist.test.tsx`.

## 8zg. El dueño del potencial viene de Superchat

Superchat ya reparte las conversaciones entre los asesores. El panel lee **a quién está asignada** la conversación de WhatsApp del contacto (en el canal de Parasail Cartagena) y pone a esa persona como **dueña del potencial**. Así «Hoy», Metas y el Embudo muestran a cada uno lo suyo sin tocar «Tomar».

* **Cómo cruza:** por el **correo**, que debe ser el mismo con que la persona entra a Superchat y al panel. Vale para administradores y asesores activos.
* **Cuándo:** al llegar o cambiar el contacto (el aviso de Superchat) y **cada 5 minutos** para los potenciales abiertos. Es el paso 1f de `/api/expire-bookings` y revisa hasta 20 por vuelta, los que hace más tiempo no se revisan.
* **Solo los cambios de Superchat:** si alguien lo reasigna en el panel, se respeta hasta que en Superchat lo asignen a otra persona. `prospects.sc_assignee` guarda el último asignado que se leyó. La primera vez que se lee un potencial, manda Superchat.
* **Cuándo no cambia:**
  * sin asignar en Superchat: no se le quita el dueño;
  * un correo que no es de nadie del equipo, o de alguien inactivo: nada;
  * un potencial cerrado: no cambia de dueño;
  * si Superchat no responde: solo queda revisado y se reintenta en la próxima vuelta.
* El cambio de dueño queda en **Auditoría**, como siempre.
* **Base:** `prospect_owner_from_superchat(p_contact, p_email, p_ok)` y `prospects_owner_due(p_limit)`, solo el servidor. **Servidor:** `api/_lib/prospectOwners.ts`. En Superchat todo es solo lectura.

SQL: `docs/dashboard/aplicar-dueno-desde-superchat.sql` (migración `20270128000000_prospect_owner_superchat.sql`). Solo agrega dos columnas, un índice y dos funciones. Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/prospect_owner_superchat_scenarios.sql` (16 comprobaciones). Servidor: `api/prospectOwners.test.ts` y `api/superchat-webhook.test.ts`.

## 8zh. Panel más rápido: cada página se descarga al abrirla

Antes, al entrar al panel se descargaban **todas** las páginas juntas: ~1,36 MB de JavaScript (375 KB comprimido). Ahora entra solo el marco del panel (menú, encabezado, ingreso) y la página que se abre. Las demás llegan después.

* **Primer ingreso:** ~0,36 MB (119 KB comprimido) más la página abierta, **73 % menos**. Con 4G lento y un celular de gama media, «Potenciales» pasó de abrir en **8,1 s a 4,6 s**.
* **Al navegar sigue siendo instantáneo:** con la primera pantalla ya a la vista, y con el navegador libre, se adelantan **de a una** las demás páginas del rol. Con «ahorro de datos» del celular no se adelanta nada y cada página baja al tocarla.
* **Versión nueva publicada con el panel abierto:** si una página que aún no se había descargado ya no existe en el servidor, sale «Hay una versión nueva del panel (o se fue la señal). Recarga para seguir.» con el botón **Recargar**. El menú no se pierde.
* **Si una pantalla falla al mostrarse:** el menú y el encabezado siguen en pie, con un aviso y el botón **Recargar**. Antes el panel quedaba en blanco. Se reinicia al cambiar de página.
* **Código:** `src/admin/lazyPage.tsx` (`lazyPage`, `preloadPages`, `PageBoundary`). Las páginas y su opción del menú están en `PAGES` (`src/admin/AdminApp.tsx`). Pruebas: `src/admin/lazyPage.test.tsx`.
* Sin SQL ni cambios en la base.

## 8zi. Cometa, el copiloto (Etapa 1: consulta) y la ficha del cliente en Superchat

La auditoría, la arquitectura y el plan por etapas están en [`docs/dashboard/craby.md`](craby.md).

* **Qué es:** un botón **Cometa** en el panel del administrador y de los asesores. Al abrirlo saluda con el resumen del día (sin gastar IA): reservas de hoy y de mañana, pendientes de «Hoy» y alertas que se pueden tocar. Debajo hay accesos rápidos y un chat.
* **Qué consulta, con los permisos de quien pregunta:**
  * reservas con abonos y saldos (por fecha, producto, nombre o solo con saldo);
  * el detalle de una reserva;
  * **cupos en vivo**, con el mismo motor que frena las sobreventas;
  * clientes y su ficha;
  * «Hoy»;
  * ventas, metas y comisión (la semana, el mes; el administrador ve también al equipo);
  * la conversación de WhatsApp.
* **Cómo responde:** breve, con tarjetas que abren la reserva, el cliente o la cotización, y con mensajes para el cliente listos para copiar. Si lo que preguntan es sobre «este cliente», usa lo que está abierto en el panel.
* **En esta etapa no hace cambios:** si le piden crear, cambiar, cancelar o enviar algo, dice dónde hacerlo. Nunca dice que lo hizo.
* **Límites:**
  * tope de preguntas por persona al día (40 por defecto, aparte del de «Sugerir respuesta»);
  * hasta 6 vueltas y 48 s por respuesta.
* **Lo que queda anotado:** cada respuesta, con tokens, costo y las herramientas que usó (no la conversación). En Ajustes → Asistente IA se ve el gasto y «lo que más consulta el equipo».
* **Encendido:** se enciende con el asistente de IA; el copiloto se puede apagar aparte. La conversación vive en la pestaña del navegador y no se guarda.
* **Ficha en Superchat (nota en la conversación):** el panel deja una **nota interna en la conversación de WhatsApp** de cada cliente, en el canal de Parasail Cartagena. Solo la ve el equipo y se lee completa dentro del chat. Tiene una línea por dato (compras, próximo viaje con su saldo, estadía, potencial con su asesor, cotización abierta y código de referido) y el enlace a su ficha en el panel.
  * **Una sola por cliente:** cuando su resumen cambia, se crea la nueva (cerca de los últimos mensajes) y después se borra la anterior. Si la nueva no sale, la anterior se queda.
  * **No toca los datos del contacto.** La primera versión escribía en dos campos del contacto, pero Superchat reemplaza todos los datos del contacto en cada actualización y no acepta reenviar el usuario de WhatsApp. Rechazó todo y no se escribió ni se borró nada; además, el campo se veía muy pequeño.
  * **Cuándo:** cada 5 minutos (paso 1g), de a 8 clientes, y para si Superchat pide calma.
  * **En Ajustes → Asistente IA:**
    1. «Quitar los campos viejos de Superchat» borra **solo** los dos que creó la primera versión (por su id guardado y su nombre exacto).
    2. «Probar con un cliente» escribe su nota y muestra el texto.
    3. «Encender».
* **Base:**
  * `copilot_status`, `copilot_claim`, `copilot_finish` y `save_copilot_settings`. `ai_used_today` ahora cuenta solo sugerencias.
  * `sc_card_text`, `sc_cards_due`, `sc_card_done`, `save_sc_card_settings`, `sc_card_clear_attrs`, `sc_card_summary` y `sc_card_preview` (la versión con nota: migración `20270131000000_superchat_card_notes.sql`, SQL `docs/dashboard/aplicar-ficha-como-nota.sql`).
  * Tablas `sc_card_settings` y `sc_cards` (con la conversación y la nota de cada cliente).
* **Servidor:** `api/_lib/craby.ts` (rutas `craby/ask`, `craby/status`, `craby/briefing`) y `api/_lib/superchatCard.ts` (`sc-card`, `sc-card/remove-old-fields`, `sc-card/test`).
* **Panel:** `src/admin/craby/`.

SQL: `docs/dashboard/aplicar-craby-ficha-superchat.sql` (migración `20270129000000_copilot_superchat_card.sql`). Solo agrega columnas, dos tablas y funciones, y cambia `ai_used_today`. Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/copilot_superchat_card_scenarios.sql` (61 comprobaciones). Servidor: `api/craby.test.ts` (con el ciclo real de herramientas de la librería de Claude) y `api/superchatCard.test.ts`. Panel: `src/admin/craby.test.tsx`.

## 8zj. Cometa, Etapa 2: acciones con confirmación

Cometa ahora también **prepara acciones**. Ninguna se hace hasta que la persona toca el botón de la tarjeta («Confirmar», «Tomar», «Marcar perdido» o «Enviar por WhatsApp»).

* **Qué puede preparar:**
  * registrar un seguimiento («ya le escribí») y agendar el próximo;
  * agendar o mover el seguimiento, con o sin recordatorio automático por WhatsApp;
  * tomar un potencial;
  * reasignarlo (solo el administrador);
  * marcarlo perdido con su motivo;
  * activar o quitar el recordatorio de vencimiento de una cotización;
  * **enviar una cotización por WhatsApp** (el envío de siempre de 4 mensajes, con su avance en la ficha de la cotización);
  * **enviar una plantilla de WhatsApp** a un potencial (con el texto final para revisar).
* **Cómo es seguro:**
  * Cometa valida los datos con los permisos de quien pregunta y deja la acción **pendiente** en la base.
  * Al confirmar, la base la toma **una sola vez**: dos clics o dos pestañas no la repiten.
  * Se ejecuta con las **mismas funciones del panel** y la misma sesión, así que aplican las reglas, los permisos y la Auditoría de siempre.
  * El resultado lo anota el servidor y es lo que ve el asesor: **Cometa nunca dice que algo se hizo**.
  * Una acción sin confirmar **vence a los 15 minutos**. Una igual que sigue pendiente no se duplica, y el tope es de 60 por persona por hora.
* **Lo que Cometa recuerda:** en la siguiente pregunta, Cometa recibe cómo salió cada acción (hecha, cancelada, falló o venció).
* **Qué no hace todavía:** crear, cambiar ni cancelar reservas, pagos ni cupos. Llega en la Etapa 3.
* **Historial:** en Ajustes → Asistente IA → «Acciones de Cometa» está lo preparado, quién, cuándo y cómo salió, con las cuentas del mes.
* **Base:** tabla `craby_actions`; funciones `craby_action_propose`, `craby_action_claim`, `craby_action_cancel`, `craby_action_finish` (solo el servidor) y `craby_actions_recent`.
* **Servidor:** `api/_lib/crabyActions.ts` (rutas `craby/actions/:id/confirm`, `craby/actions/:id/cancel` y `craby/actions`).
* **Panel:** la tarjeta de acción en `src/admin/craby/CrabyPanel.tsx` y el historial en `CrabySettings.tsx`.

SQL: `docs/dashboard/aplicar-craby-acciones.sql` (migración `20270130000000_craby_actions.sql`). Solo agrega una tabla y funciones, y es idempotente.

Pruebas en Postgres real: `supabase/tests/craby_actions_scenarios.sql` (33 comprobaciones). Servidor: `api/crabyActions.test.ts`, con el ciclo real de herramientas. Panel: `src/admin/craby.test.tsx`.

## 8zk. Cometa en Telegram

El **mismo Cometa** desde un bot de Telegram: las mismas instrucciones, herramientas, permisos, topes y acciones con confirmación (`runCraby` en `api/_lib/craby.ts`). Telegram es solo otro canal: no hay un segundo asistente. La guía de configuración en producción y la arquitectura están en [`craby.md`](craby.md#4-craby-en-telegram).

* **Vincular:** cada persona abre Cometa → el ícono del avión de papel («Cometa en Telegram y WhatsApp») → **«Vincular mi Telegram»**, y toca «Abrir Telegram y vincular» (o le manda el código al bot).
  * El código sirve una sola vez y vence en 10 minutos. En la base queda solo su huella.
  * Tras 5 códigos fallidos en una hora, esa cuenta de Telegram queda frenada.
  * El bot reconoce a la persona por su **id de Telegram**, nunca por su @nombre.
  * Solo administradores y asesores activos. Una cuenta de Telegram por persona y viceversa.
* **Qué puede hacer:** lo mismo que en el panel. Escribe en palabras normales o usa los atajos:
  * `/hoy` (sin IA): reservas de hoy y de mañana y pendientes;
  * `/pendientes`, `/reservas`, `/manana`, `/cupos`, `/ventas` y `/seguimientos` (son preguntas a Cometa);
  * `/nuevo` (empieza de cero), `/ayuda` y `/desvincular`.
* **Acciones:** cada acción que Cometa prepara llega en su propio mensaje con **«✅ Confirmar»** y **«✖️ Cancelar»**.
  * Sirve una sola vez, solo para quien la preparó y antes de 15 minutos.
  * Los permisos se revisan otra vez al ejecutar.
  * El mensaje muestra el resultado real que dio el panel.
  * Enviar una cotización manda los 4 mensajes de siempre desde el servidor.
* **Con los permisos de la persona:** cada mensaje se responde con una sesión normal de esa persona. El servidor la abre con un enlace de acceso de un solo uso (sin enviar ningún correo) y la cierra al terminar (solo esa sesión; la del panel sigue abierta). Un asesor ve en Telegram exactamente lo que ve en el panel.
* **Memoria:** las últimas 30 líneas de cada persona, máximo 3 días. Nunca se mezcla entre personas y se borra con `/nuevo`, al desvincular o al revocar.
* **Resúmenes programados (sin IA):** «Buenos días» y «Cierre del día», a la hora de los ajustes (hora de Colombia, hasta 3 horas después).
  * Una sola vez por persona y por día: se aparta antes de mandarlo, así dos revisiones a la vez no lo duplican.
  * Cada quien los apaga en «Mi Telegram».
  * Van en la tarea de cada 5 minutos (paso 1h), de a 4 por revisión.
* **Ajustes → Asistente IA → Cometa en Telegram (administrador):** conectar el bot, encender, horarios, quién está vinculado (con su actividad) y **revocar**. También muestra los resúmenes enviados y fallidos, las acciones desde Telegram y el último error del aviso. Los errores quedan en Auditoría → Errores.
* **Seguridad del aviso:** Telegram llama a `POST /api/admin/telegram/webhook` con su cabecera secreta (sale de la llave del bot). Sin ella responde 401. Cada actualización se procesa una sola vez, y grupos y otros bots se ignoran.
* **Base:** tablas `telegram_settings`, `telegram_links`, `telegram_link_codes`, `telegram_link_failures`, `telegram_updates`, `telegram_messages` y `telegram_notifications`.
  * Funciones `telegram_link_code`, `telegram_link_claim`, `telegram_identity`, `telegram_seen`, `telegram_history`, `telegram_remember`, `telegram_forget`, `telegram_notifications_due`, `telegram_notification_claim`, `telegram_notification_done`, `telegram_my_status`, `telegram_set_my_notifications`, `telegram_unlink`, `save_telegram_settings`, `telegram_set_bot` y `telegram_admin_summary`.
  * `craby_actions.channel`: si la acción vino del panel o de Telegram (se ve en el historial).
* **Servidor:** `api/_lib/telegram/` (`bot.ts`, `session.ts`, `handler.ts`, `summary.ts`, `format.ts` y `admin.ts`). Rutas `telegram`, `telegram/me`, `telegram/connect`, `telegram/code`, `telegram/unlink` y `telegram/webhook`.
* **Panel:** `src/admin/craby/MyTelegram.tsx` y `TelegramSettings.tsx`.

SQL: `docs/dashboard/aplicar-craby-telegram.sql` (migración `20270201000000_craby_telegram.sql`). Solo agrega tablas y funciones (y el canal a las acciones). Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/craby_telegram_scenarios.sql` (63 comprobaciones). Servidor: `api/telegram.test.ts` (31 casos: vinculación de gerente y asesor, no autorizado, consultas, acciones, confirmar y rechazar, vencida, duplicados, resúmenes, aislamiento y permisos), con el ciclo real de herramientas. Panel: `src/admin/craby.test.tsx`.

## 8zl. Cometa en WhatsApp

El **mismo Cometa** por un **número de WhatsApp exclusivo del equipo** con la API oficial de Meta (Cloud API). No es el número de ventas ni pasa por Superchat. Es solo otro canal de `runCraby`, como Telegram. La guía paso a paso (número, app de Meta, llave permanente, variables de Vercel y plantillas) y la arquitectura están en [`craby.md`](craby.md#5-craby-en-whatsapp).

* **Vincular:** Cometa → avión de papel → **«Vincular mi WhatsApp»** → «Abrir WhatsApp y vincular». Se abre el chat con Cometa con `Cometa <código>` ya escrito y solo hay que tocar «Enviar».
  * Mismas reglas que Telegram: el código sirve una vez y vence en 10 minutos, tras 5 fallos en una hora ese WhatsApp queda frenado y una cuenta de WhatsApp es de una sola persona.
  * Cometa reconoce a la persona por su **id de WhatsApp** (su celular verificado por Meta).
  * Alguien revocado puede volver con un código nuevo. Un desconocido no ve ni un dato: se le dice que el número es del equipo y se le da el WhatsApp de ventas.
* **Qué puede hacer:** lo mismo que en el panel, en palabras normales. Palabras clave sin barra (`hoy`, `pendientes`, `mañana`, `ventas`, `seguimientos`, `anuncios`, `nuevo`, `ayuda`, `desvincular`) y todos los atajos de Telegram con barra. `ayuda` trae un menú con 3 botones (Mi día, Pendientes, Mis ventas).
* **Mensajes para el cliente:** cada bloque de mensaje que escribe Cometa llega como un mensaje aparte, listo para reenviarlo o copiarlo a Superchat.
* **Acciones:** cada una llega con los botones **«✅ Confirmar»** y **«✖️ Cancelar»**. Una sola vez, solo su dueño y antes de 15 minutos. WhatsApp no deja quitar los botones, así que un segundo toque solo recibe «ya se había procesado».
* **Resúmenes (sin IA) y la regla de las 24 horas:** si la persona escribió a Cometa en las últimas 24 horas, el resumen sale completo como texto (gratis). Si no, sale con la **plantilla** del administrador (nombre + resumen en una línea + botón «Ver detalle», que trae el resumen completo). Sin plantilla, ese día no sale y queda anotado. Paso 1i de la tarea de cada 5 minutos, de a 4 por revisión.
* **Ajustes → Asistente IA → Cometa en WhatsApp (administrador):** qué variables faltan en Vercel (solo los nombres), conectar (verifica el número, suscribe la app y registra el aviso cuando están los ids opcionales), los «Datos para Meta» para registrar el aviso a mano, encender, horarios, plantillas e idioma, actividad (resúmenes enviados, con plantilla y fallidos; acciones desde WhatsApp), personas vinculadas (número enmascarado) y **revocar**.
* **Seguridad del aviso:** Meta llama a `POST /api/admin/whatsapp/webhook` con la firma `X-Hub-Signature-256` (secreto de la app). Sin firma válida responde 401. Solo se atiende el número de Cometa y cada mensaje se procesa una sola vez. `GET` de la misma dirección responde la verificación de Meta solo con la clave correcta.
* **Base:** tablas `craby_wa_settings`, `craby_wa_links`, `craby_wa_link_codes`, `craby_wa_link_failures`, `craby_wa_inbound`, `craby_wa_messages` y `craby_wa_notifications`.
  * Funciones `craby_wa_link_code`, `craby_wa_link_claim`, `craby_wa_identity`, `craby_wa_seen`, `craby_wa_history`, `craby_wa_remember`, `craby_wa_forget`, `craby_wa_notifications_due`, `craby_wa_notification_claim`, `craby_wa_notification_done`, `craby_wa_my_status`, `craby_wa_set_my_notifications`, `craby_wa_unlink`, `save_craby_wa_settings`, `craby_wa_set_number` y `craby_wa_admin_summary`.
  * `craby_actions.channel` admite `whatsapp` (se ve en el historial de acciones).
* **Servidor:** `api/_lib/whatsapp/` (`cloud.ts`, `handler.ts`, `summary.ts`, `format.ts` y `admin.ts`). Rutas `whatsapp`, `whatsapp/me`, `whatsapp/connect`, `whatsapp/code`, `whatsapp/unlink` y `whatsapp/webhook` (GET y POST).
* **Panel:** `src/admin/craby/MyWhatsapp.tsx` y `WhatsappSettings.tsx`.

SQL: `docs/dashboard/aplicar-craby-whatsapp.sql` (migración `20270203000000_craby_whatsapp.sql`). Solo agrega tablas y funciones (y el canal `whatsapp` a las acciones). Es idempotente y va en una transacción.

Pruebas en Postgres real: `supabase/tests/craby_whatsapp_scenarios.sql` (53 comprobaciones). Servidor: `api/crabyWhatsapp.test.ts` (32 casos: firma y verificación del aviso, vinculación, desconocidos, revocado, consultas, mensajes para el cliente aparte, acciones con botones y doble toque, cotización, duplicados y atrasados, resúmenes con y sin ventana, conectar y formato), con el ciclo real de herramientas. Panel: `src/admin/craby.test.tsx`.

## 8zl. Cometa consulta todo el panel (anuncios incluidos)

Cometa ahora también responde con lo que muestran las demás pantallas del panel, en el panel y en Telegram. Cada herramienta llama a la **misma función** que alimenta esa pantalla, con la sesión de quien pregunta. No hay consultas aparte ni SQL nuevo, y todo es de solo lectura.

* **Solo el administrador** (a un asesor ni se le ofrecen, igual que en el panel):
  * **Anuncios de Meta** (`get_ads_performance`): inversión, impresiones, alcance, clics, CTR, CPM, conversaciones y costo por conversación, por campaña, conjunto o anuncio.
    * Se cruzan con las ventas que el panel atribuye a cada anuncio por su código `MC-AD…`: ventas, ingresos, costo por venta y **ROAS**.
    * Muestra las ventas por origen, la calidad de la atribución y, si se pide, el detalle día por día (máximo 31 días).
    * Si Meta no está conectado o falla, lo dice y muestra igual las ventas atribuidas. Nunca inventa métricas.
    * No calcula ROAS si la cuenta de Meta está en otra moneda.
  * **Leads de anuncios** (`get_ads_leads`): por día, por código y por etapa (fríos, en proceso, calientes, cierre…), y cuántas ventas salieron de ellos.
  * **Resumen del negocio** (`get_business_report`), lo mismo que «Resumen»: reservas, ventas brutas y netas, dinero recibido, saldo por cobrar, pagos por verificar, comisiones, desgloses y alertas.
  * **El mes** (`get_month_overview`): metas frente a la meta y al mes anterior, por asesor y por día; y el cierre del mes (asistencia, dinero, comisiones y lo que falta revisar).
  * **Pagos** (`get_payments`), **proveedores** (`get_providers_balance`), **embudo** (`get_sales_funnel`), **postventa** (`get_reviews`), **referidos** (`get_referrals`), y **campañas de WhatsApp** (`get_whatsapp_campaigns`).
* **Administrador y asesores:**
  * operación de hoy y de los próximos 7 días, con lo que falta por cobrar (`get_operations_summary`);
  * cotizaciones por estado (`list_quotes`);
  * novedades por aprobar (`get_pending_changes`);
  * grupos de clientes (`get_customer_segments`).
* **Atajos:**
  * en el panel, «¿Cómo van los anuncios?» (administrador);
  * en Telegram, `/anuncios` y `/mes`. Para que aparezcan en el menú «/» del bot, toca «Volver a conectar» en Ajustes → Asistente IA → Cometa en Telegram.
* **Código:** `api/_lib/crabyInsights.ts`. Pruebas: `api/crabyInsights.test.ts`.

## 8zm. Accesos: el asesor es vendedor y el proveedor es la operación

Desaparece «asesor / operativo»: el **asesor** es solo **vendedor** y la **operación** la hace el rol **proveedor**. La tabla de §2 tiene el detalle.

* **Asesor (vendedor):** ve y maneja **solo lo suyo**:
  * sus ventas;
  * los potenciales que tiene asignados (Superchat o el administrador);
  * las cotizaciones que creó;
  * sus clientes, y de cada uno solo lo suyo;
  * «Hoy» y «Metas», solo lo suyo.
  * No ve nada del administrador ni de otro asesor, ni los potenciales sin dueño, ni «Sin pagar». Esos los ve y los asigna el administrador.
* **Proveedor (operación):** ve **todas las reservas** con **toda su información**: cliente, celular, hotel, valor, abonos, saldo, quién vendió y la empresa.
  * Marca asistencia, reporta novedades y registra abonos (quedan por verificar).
  * No vende ni ve potenciales, cotizaciones ni clientes.
  * En el menú tiene **Reservas** (la lista completa), **Operación**, **Novedades** y su **Resumen** con «Por cobrar».
* **Candados en la base:** si un asesor intenta tocar un potencial o una cotización que no es suya, la base lo rechaza (`prospect_not_yours` / `quote_not_yours`), aunque llame a la función directamente o desde Cometa o Telegram.
  * Lo que el sistema hace por su cuenta sigue funcionando. Por ejemplo, si un asesor le vende a un celular que tenía un potencial de otra persona, la venta sale y el potencial se cierra solo.
* **Cometa y Telegram:** usan la sesión de cada persona, así que quedan con estas mismas reglas sin tocar nada más.
* **Base:** migración `20270202000000_roles_seller_operations.sql` (SQL para pegar: `docs/dashboard/aplicar-accesos-asesor-proveedor.sql`). Solo cambia reglas (vistas, permisos de lectura, funciones y tres candados) y no toca datos. Es idempotente.
* **Pruebas:** `supabase/tests/roles_seller_operations_scenarios.sql` (43 comprobaciones). También se actualizaron los escenarios que asumían las reglas anteriores.

## 8zn. «Copiar reporte»: la venta para el grupo de WhatsApp

El sistema no le escribe a grupos de WhatsApp. Por eso, después de una venta, un botón **copia el reporte de la reserva sin mostrarlo** y se pega en el grupo del equipo.

* **Dónde está:**
  * en **«Venta registrada»**, al terminar una venta («Copiar reporte para el grupo», en verde);
  * en la ficha de cada reserva (Reservas), para el administrador, el asesor y el proveedor;
  * en una **cotización vendida**: todas sus actividades en un solo mensaje.
* **Qué lleva**, corto y con el formato de WhatsApp (*negrita*); los íconos dicen qué es cada renglón, sin etiquetas de más:
  * el cliente: nombre, celular, documento si se escribió, y el hotel;
  * cada actividad: el servicio con su horario al lado, la fecha en palabras (el año solo si no es el de este año) y las personas (adultos, niños e infantes). Si son varias, van numeradas y cada una con su valor;
  * el pago: **Total**, un renglón **Abono** por cada abono (con el medio y si está **por verificar**; los reembolsos aparte) y el **Saldo** (con ✅ si quedó en cero);
  * quién vendió y por qué canal, las notas y el código corto de la reserva (y el de la cotización, si viene de una).
  * No lleva el operador.
* **Datos:** salen de lo mismo que esa persona ve en el panel (`ops-bookings/:id`), así que respeta los accesos de cada rol. Lo abonado cuenta los abonos aprobados y los que esperan verificación, menos reembolsos.
  * El reporte se arma al abrir la pantalla, para que el toque copie al instante (en el celular, el navegador solo deja copiar dentro del mismo toque).
* **Código:** `src/admin/saleReport.ts` (el texto) y `src/admin/CopyReport.tsx` (el botón). Pruebas: `src/admin/saleReport.test.tsx`.


## 8zo. Cometa hace cambios en todo el panel (Etapa 3) y tareas

Le das la indicación a Cometa en palabras y te deja el cambio listo con un botón: **nada se hace hasta que lo confirmas** (en el panel, en
Telegram o en WhatsApp). Detalle completo: [`craby.md` §6](craby.md).

* **Qué puede cambiar:** cada persona, lo mismo que puede hacer en el panel.
  * **Asesor:** registrar una venta, reportar novedades (cambio de fecha u hora, de producto, corrección de datos, cancelación pedida), marcar
    asistencia, registrar abonos, crear, cambiar, anular o vender cotizaciones, la ficha de un potencial, datos del cliente y tareas.
  * **Administrador:** además, cambiar y cancelar reservas directo, aprobar novedades y pagos, reembolsos, cupos, anuncios,
    metas, comisiones, productos, proveedores, referidos y la guía de ventas.
  * **Fuera de la lista, a propósito:** usuarios, roles y contraseñas; borrar en bloque; cierres contables; llaves e integraciones.
* **Seguro por diseño:** cada cambio se ejecuta con la misma función del panel, sus permisos y su Auditoría; la tarjeta la arma el servidor
  con los datos reales; una acción se confirma una sola vez y vence a los 15 minutos.
* **Tareas:** en **Resumen → Hoy** (✓ para marcarlas hechas; el administrador las ve todas y las asigna), en los resúmenes de Cometa,
  Telegram y WhatsApp, y con `/tareas`. Cometa las crea con «recuérdame…».
* **Requiere** la migración `20270204000000_craby_stage3.sql` (`docs/dashboard/aplicar-craby-etapa3.sql`): **aplicarla antes de publicar**.


## 8zp. Los botones de WhatsApp abren el chat del cliente en Superchat

Para el administrador y los asesores, los botones para escribirle a un cliente abren **su conversación en Superchat** (la bandeja del
equipo), no un chat suelto de WhatsApp. Si el cliente todavía no tiene conversación, Superchat la empieza con su número.

* **Abre la conversación del canal de Parasail Cartagena, no la que escoja Superchat.** El workspace de Superchat es compartido con otras marcas y el
  «Superchat Link» por celular no deja elegir canal ni buzón: abría chats de otras marcas. Ahora el botón le pregunta al servidor
  (`POST /api/admin/chat-open` `{ phone, name }`, administrador y asesores): busca el contacto por celular (solo lectura), toma su
  conversación en el canal de Parasail Cartagena (`SUPERCHAT_CHANNEL_ID`; con varias, la abierta) y devuelve el enlace directo
  `https://app.superchat.de/inbox/cv_…`.
  * La consulta empieza al acercar el dedo o el mouse y se guarda 5 minutos: si ya está lista al tocar, el enlace va directo; si no, se abre
    en cuanto llega. Si el navegador bloquea esa ventana (Safari en el iPhone), aparece «Abrir en Superchat» para tocarlo.
  * **Si el cliente solo tiene chats de otra marca, NO lo abre:** explica que todavía no tiene conversación en el WhatsApp de Parasail Cartagena, deja
    copiar su número y abrir Superchat para empezar una nueva desde el canal de Parasail Cartagena.
  * Sin contacto en Superchat, o si Superchat falla o no está configurado, usa el «Superchat Link» de siempre (el botón nunca queda muerto).
  * Es un POST desde el panel (y no un enlace con redirección como el de Anuncios → Ventas) porque el panel instalado en el iPhone no comparte
    la sesión con Safari; así el celular tampoco queda en la dirección. Código: `chatOpen` en `api/_lib/admin/saleChat.ts`. Pruebas:
    `api/saleChat.test.ts` y `src/admin/chatLink.test.tsx`.
* **El enlace por celular** (respaldo): el «Superchat Link» oficial:
  `https://app.superchat.de/inbox/find/?wa=<número internacional>&firstname=…&lastname=…` (`superchatLink` en `src/admin/format.ts`). El
  nombre solo va si son letras simples (Superchat no acepta espacios ni caracteres especiales) y Superchat solo lo guarda si el contacto no
  tenía nombre.
* **Los botones con mensaje sugerido lo ENVÍAN directo por Superchat** (sin plantilla, en la conversación del cliente): «Avisar el
  cambio», el saludo de una cotización en «Hoy», «Escribir» en «Sin pagar», el mensaje de Postventa y «Sugerir respuesta con IA».
  * Se abre una ventana con el mensaje (se puede corregir) y sale con **«Enviar»**; nada sale sin ese toque.
  * `POST /api/admin/chat-send` `{ kind, id, text }`: el número NO lo manda el panel, sale del registro (reserva, cotización, potencial,
    reserva web sin pagar o calificación) leído con la sesión de quien envía. Se espera a que WhatsApp lo confirme y queda en la bitácora
    de integraciones (con quién lo envió).
  * Regla de WhatsApp: un mensaje libre solo llega si el cliente escribió en las últimas 24 horas. Si no, la ventana lo dice y ofrece
    «Abrir el chat en Superchat» (para enviarle una plantilla).
  * En «Sin pagar», enviarlo la marca como contactada.
* Los demás botones (sin mensaje) abren el chat; el código de referido y el aviso del premio copian el mensaje al abrirlo.
* **Dónde:** Hoy (cotizaciones y «Sin pagar» de la web), Sin pagar, la lista y la ficha de Reservas (y «Avisar el cambio»), Consulta,
  Operación, Postventa, Referidos, el código de referido del cliente, «Sugerir respuesta con IA», un botón nuevo en cada potencial y
  **Anuncios → Resultados → Ventas** (junto a cada cliente y al cambiar el origen de una venta, para revisar por qué anuncio llegó; el celular
  lo agrega `GET /api/admin/ads-sales` desde la reserva, con la sesión de quien mira).
* **Quién sigue con WhatsApp normal** (no usan Superchat): la operación (proveedor), el conductor y los aliados de disponibilidad.
* **Código:** `src/admin/ChatLink.tsx`. Pruebas: `src/admin/chatLink.test.tsx`. Hay que tener la sesión abierta en Superchat.
* **Anuncios → Resultados → Ventas abre la conversación EXACTA del buzón de ventas.** Las ventas pagadas pasan al buzón web
  (`SUPERCHAT_WEB_INBOX_ID`, por defecto `ib_…`), pero el «Superchat Link» por celular no deja elegir buzón (Superchat
  escoge cuál conversación abre, y el workspace es compartido con otras marcas). Por eso el botón verde de cada venta (y el de «Cambiar el
  origen») es un enlace a `GET /api/admin/ads-sale-chat/<reserva>`: con la sesión del administrador lee el celular de la reserva, busca el
  contacto en Superchat (solo lectura), toma la conversación que está en el buzón de ventas (si no hay, la del canal de Parasail Cartagena; nunca spam)
  y redirige directo a `https://app.superchat.de/inbox/cv_…`. Si Superchat no lo encuentra o no responde, redirige al «Superchat Link» de
  siempre, así el botón nunca queda muerto. El celular no viaja en el enlace. Código: `api/_lib/admin/saleChat.ts` y `SaleChatLink`
  (`src/admin/pages/ads/Ventas.tsx`); los enlaces viven en `src/lib/superchatLinks.ts`. Pruebas: `api/saleChat.test.ts`.

## 8zq. El «Origen del Lead» se cambia desde Anuncios → Ventas (y queda en Superchat)

En **Anuncios → Resultados → Ventas**, al tocar el origen de una venta, la ventana «Cambiar el origen» trae arriba el bloque **Origen del Lead
en Superchat**: el atributo de contacto `ca_…` (selección múltiple), con lo que el cliente tiene marcado, un buscador y
todas las opciones que existen hoy en Superchat. «Guardar en Superchat» lo escribe en el contacto y el panel lo toma de inmediato.

* **Cómo:** `GET /api/admin/ads-sale-lead/<reserva>` (opciones, lo marcado y si está frenado) y `POST` con `{ values: [...] }`
  (`api/_lib/admin/leadOrigin.ts`). Solo el administrador; el contacto sale del celular de la reserva (leída con su sesión), no del panel.
  Solo se aceptan opciones que existan en Superchat en ese momento (de 1 a 20).
* **⚠ Superchat no permite cambiar UN campo:** al actualizar un contacto deja solo los campos que se le mandan y exige nombre y género. Por
  eso se lee el contacto, se reenvían **todos sus otros campos tal cual** con el origen nuevo (sin teléfonos/correos/usuario de WhatsApp,
  que no se tocan) y se **relee para comprobar** que no se perdió nada. Primero se manda el texto de las opciones; si Superchat no lo toma,
  los ids de las opciones.
  * Si Superchat responde bien pero el origen no quedó: se le devuelve el que tenía y el panel lo dice.
  * Si Superchat **borró otro dato** del contacto: se intenta devolverlo como estaba (campos, teléfonos y correos) y la función **se frena
    para todos** (fila `lead_origin_paused` en `superchat_sync_state`; la ventana lo avisa). Para reactivarla, después de revisar el
    contacto: `delete from superchat_sync_state where key = 'lead_origin_paused';`
  * Un contacto con datos que no se pueden reenviar tal cual (sin género, campo sin id) no se toca: hay que cambiarlo en Superchat.
* **En el panel:** la fila del cliente en `superchat_leads` toma el origen nuevo con las reglas de la sincronización (`originOf`), aunque baje
  de un anuncio a «Web» u «Otro» (es una corrección a mano). Si la venta está en «Automático», cuenta para ese anuncio; si tiene el origen
  puesto a mano, el aviso pide elegir «Automático» abajo. Si el cliente aún no estaba sincronizado, lo toma en la próxima sincronización.
* **Bitácora:** cada cambio (y cada fallo) queda en Auditoría → integraciones, con el antes, el después y quién lo hizo.
* Sin migraciones. Pruebas: `api/leadOrigin.test.ts` y `src/admin/announcementsKpis.test.tsx`.

## 8zr. Las ventas sin anuncio muestran su origen real (Web 2, Instagram…)

Una venta que no viene de un anuncio ya no sale solo como «Otros» o «Sin anuncio»: si el cliente tiene su «Origen del Lead» anotado en
Superchat (Web 2, Instagram, Linktree, Referido…), la venta muestra y cuenta **ese origen**.

* **Anuncios → Ventas:** la columna Origen dice el anuncio; «Web» si se vendió en la web; si no, el origen anotado del cliente; y solo si no hay,
  «Otros» (marcada así) o «Sin anuncio». Una venta marcada «Otros» con origen anotado muestra el origen y conserva la etiqueta «a mano».
* **Anuncios → Atribución:** una fila por origen anotado («Web 2 (origen anotado en Superchat)») con sus ventas y su dinero. Esas ventas salen de
  «Otros», de «Sin anuncio identificado» y de las «atribuibles» (como «otros», son un origen conocido que no es un anuncio), así que la cobertura
  de anuncios no baja por ellas. Las ventas con anuncio (automático o puesto a mano) y las de la web no cambian. Cometa también lo menciona.
* **De dónde sale:** `superchat_leads.origin_label` guarda el «Origen del Lead» tal cual (las opciones marcadas, separadas por coma; máx. 120).
  Lo llena la sincronización (al guardar un cliente y en el repaso horario; nunca se borra uno ya guardado) y el panel al cambiarlo desde
  Ventas. Los clientes que ya existían se llenan solos en el repaso: primero los celulares de las ventas de los últimos 60 días (cada hora), y los
  que escribieron en los últimos 45 días. Con dos clientes del mismo celular manda el que escribió antes de la venta.
* **Requiere** la migración `20270207000001_lead_origin_label.sql` (`docs/dashboard/aplicar-origen-del-lead.sql`). Si el código se publica antes,
  nada se rompe: el panel sigue mostrando «Otros» / «Sin anuncio» como antes y la sincronización no guarda el origen tal cual.
* Pruebas: `supabase/tests/lead_origin_scenarios.sql`, `api/leads-sync.test.ts` y `src/admin/announcementsKpis.test.tsx`.


## 8zs. Cobrar, vender y ver el mes más rápido en el celular (administrador y asesor)

Tres cambios en el panel, con la marca de siempre (Archivo expandido, marino, sol y arena). No cambian la base ni las reglas: solo la pantalla.

* **Registrar pago** (`ManualPaymentModal`, en `src/admin/Actions.tsx`; se abre desde el Resumen, Operación, la ficha y Pagos):
  * El valor se ve **en grande y con puntos** mientras se escribe (`208.000`), así se nota un cero de más o de menos.
  * Con saldo conocido salen el saldo pendiente y dos montos de un toque: **Todo el saldo** y **La mitad · $X**.
  * El **medio** se elige con botones (Efectivo, Transferencia, Nequi, Datáfono, Otro) y ya no con una lista.
  * Si el valor supera el saldo, lo avisa («No puede ser más que el saldo») y no deja registrar. Es la misma regla de la base
    (`amount_exceeds_balance`), pero se ve antes de enviar. Sin saldo conocido (0) no se limita en la pantalla y la base decide.
  * El botón dice cuánto se registra: **«Registrar $ 208.000»**. Es la última revisión, sin otra pantalla.
  * Lo demás no cambia: quién recibió el dinero, «Más datos» del asesor y «Ya lo verifiqué» del administrador.
* **Nueva venta → Registrar venta:**
  * Encima del botón aparece **«Revisa antes de guardar»**, una tarjeta crema con el cliente, el producto, las personas, la fecha, la hora, la
    recogida y Valor / Abonó / Por cobrar. En el celular, lo de arriba del formulario ya no se ve al llegar al botón.
  * El botón dice el valor: **«Guardar venta · $ 260.000»**.
  * La tarjeta sale cuando hay producto, fecha y valor. Usa la misma línea de resumen que «Venta registrada» (`saleLine`).
* **La cifra del mes arriba de Pendientes** (`src/admin/home/MonthHero.tsx`): un bloque azul marino con las ondas del manual. Sale del mismo
  `team-month` de Metas, y el avance y su color (a tiempo, cerca o corto) se calculan con las mismas reglas, que ahora viven en
  `src/admin/goals.ts`.
  * **Asesor:** «Tu mes»: lo vendido en grande, la barra contra su meta («68 % de tu meta · te faltan $X»), la comisión estimada y
    «Al ritmo que vas». Si el mes ya terminó, en lugar del ritmo salen sus ventas.
  * **Administrador:** «El equipo»: lo vendido por el equipo contra la suma de las metas, más dos cifras que llevan a su pantalla.
    **Pagos por verificar** muestra cuántos y cuánto suman (trae hasta 100; si hay más, no muestra una suma a medias). **Novedades por
    aprobar** muestra cuántas hay. Se pintan en arena cuando hay algo pendiente.
  * Para los dos, los botones **Nueva venta** y **Cotizar**. «Actualizar» recarga todo. Si el mes no carga, lo dice y Pendientes sigue igual.
* Pruebas: `src/admin/opsHome.test.tsx` (registrar pago), `src/admin/manualSaleInfants.test.tsx` y `src/admin/admin.test.tsx` (revisar antes de
  guardar), y `src/admin/crmToday.test.tsx` (la cifra del mes, de asesor y de administrador).


## 8zq. Venta rápida sin abono (paga al guía): sus propios mensajes

Una venta sin abono ya no recibe la confirmación de venta pagada («Pagaste hoy $0…»). Tiene sus propias plantillas, una por momento.
Textos, variables y botones: [`docs/whatsapp-plantillas.md` §3g](../whatsapp-plantillas.md).

| Cuándo | Al cliente | Al equipo |
|---|---|---|
| Se registra la venta con abono $0 (Nueva venta, o una cotización convertida sin abono) | `reserva_pago_en_sitio`: reserva agendada, paga con el guía, «Confirmo mi asistencia» | `aviso_pago_pendiente`: «Venta rápida sin abono · paga al guía · … · Valor $X» |
| El día anterior, de 6 p. m. a 9 p. m., si sigue sin ningún pago | `recordatorio_reserva_manana` (uno por cliente) | — |
| Un pago aprobado deja el saldo en $0 (p. ej. «Cobré el saldo» del guía, aprobado en Pagos): **la venta queda cerrada** | `pago_recibido` | `alerta_venta_pagada`: «Venta cerrada · Cobrado por el guía $X · … · Total $Y» |

* **Configurarlas:** crear las tres en Superchat (Utilidad, español) y escribir su ID en **Comunicación → WhatsApp → Plantillas**,
  grupo «Venta rápida sin abono». Mientras una esté vacía, ese mensaje no sale; el aviso al equipo sí.
* **Una sola vez por reserva:** la base lo marca (`bookings.payment_received_notified_at`, `bookings.day_before_reminded_at`). El
  «pago recibido» vale para cualquier reserva que se termine de pagar con un pago registrado, y solo si es de hace 3 días en adelante.
* **Código:**
  * `buildManualSaleMessages` (`api/_lib/whatsapp-notify.ts`);
  * `api/_lib/onsiteSales.ts`: el cierre al aprobar un pago (desde `callRpc` → `verify_payment`) y el recordatorio en la tarea de cada 5 min.
* **Base:** `supabase/migrations/20270205000000_onsite_sales.sql` (`docs/dashboard/aplicar-venta-sin-abono.sql`, **aplicarla antes de
  publicar**). Pruebas: `supabase/tests/onsite_sales_scenarios.sql` y `api/onsiteSales.test.ts`.

## 8e. Nueva venta (WhatsApp / llamada)

Pestaña **Nueva venta** (administrador y asesor): formulario corto para ventas que no vienen de la web. Canal (WhatsApp o llamada),
nombre, apellido, celular, fecha, actividad (lista de la web + «Otra»), adultos, niños e infantes (ver 8k y 8n), documento opcional (ver 8m), hotel de recogida (opcional), valor total y abono. Una sola función de la base
(`create_manual_sale`) crea la reserva confirmada (`source = 'manual'`) y su abono en el ledger; no crea cobro de Bold ni envía mensajes.

- El abono del **administrador** se aprueba de una vez; el del **asesor** queda «por verificar» hasta que el administrador lo apruebe (Pagos).
- Los planes y hoteles escritos antes se sugieren solos la próxima vez. Un plan que no es de la web cuenta como «Otros planes (venta manual)». No se venden hoteles ni noches: el hotel del formulario es solo el lugar de recogida del cliente.
- Se respalda en Google Sheets: al registrarla se escribe su fila (producto, hora, valor con descuento, lo cobrado y el saldo) y se actualiza al aprobar pagos, editar, cancelar o reprogramar. Las ventas anteriores se envían con «Pagos → Enviar ventas por WhatsApp a la hoja». No hace falta volver a publicar el Apps Script.
- Aplicar en Supabase: `docs/dashboard/aplicar-ventas-manuales.sql` (idempotente).


## 8f. Google (SEO)

- Nombre público: **Parasail Cartagena** (título, nombre del sitio, datos estructurados, correos y vista previa).
- El panel no publica páginas para buscadores: lo indexable es la web de marca (raíz del repositorio), que cierra las rutas del panel en su `robots.txt`.
- Pendiente del dueño: verificar el dominio en Google Search Console (propiedad «Dominio», registro TXT en el DNS), enviar `https://parasailcartagena.com/sitemap.xml` y crear el Perfil de Negocio de Google (Maps) con fotos, horario y enlace de reserva.

## 8zm. Cometa te manda el reporte de cada venta

Al registrarse una venta, Cometa le manda por Telegram el **mismo reporte del botón «Copiar reporte para el grupo»**, listo para pegar en el grupo del proveedor, sin entrar al panel.

* **Cuándo:** al registrarse la venta: «Nueva venta», cotización convertida en venta, cotización pagada por enlace y venta web pagada (aviso de Bold, conciliación o confirmación manual). **Una sola vez por compra**: una venta de varias actividades (o una cotización) llega en un solo reporte, aunque lleguen varios avisos (`craby_sale_report_claim`).
* **A quién:** a quien vendió (asesor de la reserva) y a todos los administradores, cada uno una vez. Las ventas web (sin asesor) solo a los administradores. Solo a quien tiene Cometa vinculado.
* **Cómo llega:** en Telegram, el aviso «🧾 Venta nueva · Ana» y el reporte en un recuadro que se copia con un toque (con los `*` del formato de WhatsApp). Por WhatsApp de Cometa, solo si la persona le escribió en las últimas 24 horas: el aviso y el reporte como mensaje aparte para reenviar.
* **Con los permisos de cada quien:** el reporte se arma con la sesión de cada persona, como «Copiar reporte» en el panel.
* **A pedido:** «mándame el reporte de la venta de Ana» o `/reporte Ana Ruiz` (herramienta `get_sale_report`).
* **Apagarlo:** cada quien desmarca «Reporte de cada venta» en «Mi Telegram» o «Mi WhatsApp» (`telegram_set_my_sales`, `craby_wa_set_my_sales`).
* **Si no sale:** queda en Auditoría → Errores (fuente `craby`). La venta nunca se frena por esto.
* **Código:** `api/_lib/crabySaleReport.ts` (usa `src/admin/saleReport.ts`, el mismo del botón). Se llama desde `callRpc` (`create_manual_sale`, `convert_quote`), `quote-payments.ts`, `bold-webhook.ts` y `paid-effects.ts`.

SQL: `docs/dashboard/aplicar-craby-reporte-venta.sql` (migración `20270208000001_craby_sale_report.sql`). Solo agrega una tabla, dos columnas y funciones. Requiere los SQL de Cometa en Telegram y en WhatsApp.

Pruebas en Postgres real: `supabase/tests/craby_sale_report_scenarios.sql` (15 comprobaciones). Servidor: `api/crabySaleReport.test.ts` (7 casos).


## 8zt. Revisar y liquidar por actividad (Proveedores → Liquidaciones → «Revisar y liquidar»)

Para cerrar con un proveedor una sola actividad de un mes, revisando antes los pagos de cada reserva. Ejemplo: **Marine Parasail · Parasail ·
noviembre · solo las que asistieron**. Antes, «Nueva liquidación» juntaba todo lo por liquidar del proveedor en el rango (también el Parasail,
que también es de Marine Parasail, y las reservas sin asistencia marcada o que no asistieron).

* **Elegir:** actividad (al elegirla se pone su proveedor), proveedor, mes (u «Otro rango de fechas…») y «Solo las que asistieron»
  (marcado por defecto). Dirección: `#/admin/proveedores/liquidar` (una recarga no la cierra).
* **Arriba:** cuántas reservas entran, el valor neto del proveedor, lo que ya cobró él (o el dueño en el parasail) y el neto a pagarle (o lo que
  nos debe); la barra «Revisadas X de N», los pagos por verificar y las reservas con saldo del cliente.
* **Quedan por fuera, y por qué:** sin asistencia marcada, no asistió, incidencia, sin valor neto, todavía no es el día, ya liquidadas y las
  de otras actividades del mismo proveedor. Las que se arreglan marcando la asistencia o el valor neto salen con nombre y «Abrir ficha».
* **Una por una:** la primera por revisar está abierta. Cada reserva muestra lo que pagó el cliente, su saldo, el valor neto del proveedor y
  lo que ya cobró, y **cada pago**: monto, medio, quién lo recibió (Parasail Cartagena, el proveedor o el dueño), fecha, referencia y quién lo registró.
  * **Aprobar** un pago por verificar ahí mismo (con la pregunta del «pago recibido» si deja la reserva pagada).
  * **Quién recibió:** cambiarlo en cada pago manual (con motivo, queda en Auditoría). Hay que hacerlo antes de crear la liquidación: después
    la base no deja cambiarlo.
  * **Abrir conversación:** el chat del cliente en Superchat. **Abrir ficha:** registrar o corregir pagos, marcar asistencia, etc.
  * **Copiar para el grupo:** el cierre de la reserva para pegar en el grupo de WhatsApp (las fotos de los comprobantes se adjuntan a
    mano): como «Copiar reporte», más la asistencia, quién recibió cada pago y el cruce con el proveedor (valor neto, ya cobrado y lo que se
    le paga). Dice «CIERRE DE RESERVA» y, una vez en una liquidación, «RESERVA LIQUIDADA» (y «✅ pagado» si ya se le pagó). También está en
    cada reserva de una liquidación («Copiar»).
  * **Revisada · siguiente** (con nota opcional): queda guardado quién y cuándo, y se abre la siguiente. «Por revisar» / «Todas» para
    volver a ver las revisadas; «Quitar revisada» la desmarca. La marca no toca la reserva ni sus pagos.
* **Crear liquidación:** con las mismas reservas de la revisión; avisa si faltan por revisar o hay pagos por verificar. Queda en borrador
  con los filtros guardados (en la lista: «Parasail · solo las que asistieron») y se abre para marcarla pagada.
* **Sin el SQL aplicado**, la pantalla lo avisa y deja crear la liquidación como antes (todo lo del proveedor en el rango).
* **Código:** `src/admin/settlements/SettlementReview.tsx`, `closingReport.ts` (el texto) y `CopyClosing.tsx` (el botón).

SQL: `docs/dashboard/aplicar-revisar-y-liquidar.sql` (migración `20270302000000_settlement_review.sql`). Agrega dos columnas a
`provider_settlements` (`experience_id`, `only_attended`), la tabla `booking_payment_reviews` y las funciones `settlement_review` (solo
lectura) y `set_payment_review`; `create_settlement` admite los dos filtros (opcionales: sin ellos hace lo mismo que antes). Solo el
administrador. Requiere `aplicar-trasladar-dinero-proveedor.sql`. Idempotente y en una transacción.

Pruebas en Postgres real: `supabase/tests/settlement_review_scenarios.sql` (27 comprobaciones). Panel: `src/admin/settlementReview.test.tsx` (9 casos).

## 8zu. Liquidar una reserva sola, «Ya la revisé» y el mensaje detallado para el grupo

En «Revisar y liquidar» (sección 8zt). Regla de Jaider: **si el cliente le pagó a Parasail Cartagena, Parasail Cartagena le transfiere al proveedor el valor
neto de esa reserva enseguida y lo avisa en el grupo**; no hace falta esperar a juntar todas las del mes.

* **Liquidar esta reserva** (en cada reserva abierta): dice quién le debe a quién por esa reserva (valor neto del proveedor − lo que ya
  cobró él o el dueño). Se elige si **ya se hizo el pago** (medio y referencia: queda pagada) o **todavía no** (queda en borrador: se marca
  pagada después en Liquidaciones, o se anula). No deja si hay un pago por verificar (primero se aprueba o se rechaza). Al terminar, el botón
  **Copiar para el grupo** con la reserva ya liquidada. La reserva sale de la lista «por liquidar» y queda marcada «Revisada».
* **Ya la revisé** (en la lista, sin abrir la reserva): la marca revisada; la que está abierta sigue abierta.
* **Ya liquidadas (N):** las reservas de esas fechas que ya están en una liquidación (solas o con otras), con «Pagada» / «En borrador», cuánto
  se le pagó al proveedor (o nos pagó), la fecha y la referencia, y «Copiar para el grupo».
* **El mensaje para el grupo** ahora explica la reserva completa: cliente, actividad, día, personas y asistencia; **cada pago** numerado con
  fecha, valor, medio, **quién lo recibió** y referencia; el saldo del cliente (también lo traído o pasado a otra actividad); las **cuentas
  con el proveedor**: valor neto (por persona si aplica), lo que ya cobró él, el dueño o le llegó por traslado, y en una línea **quién le paga
  a quién**; si ya se pagó, **cuándo, con qué y la referencia** (y, si fue en una liquidación de varias reservas, el total). Títulos:
  «CIERRE DE RESERVA» (sin liquidar), «RESERVA EN LIQUIDACIÓN» (borrador) y «RESERVA LIQUIDADA ✅» (pagada).
* **Código:** `src/admin/settlements/SettleOne.tsx` (liquidar una), `SettlementReview.tsx`, `closingReport.ts` y `CopyClosing.tsx` (lee
  también la liquidación de la reserva).

SQL: `docs/dashboard/aplicar-liquidar-una-reserva.sql` (migración `20270303000000_settle_one_booking.sql`). Agrega `settle_booking(reserva,
pagada, medio, referencia, nota)` (crea la liquidación de esa sola reserva con las mismas reglas que `create_settlement` y, si se indica,
la paga en el mismo paso con `pay_settlement`: todo o nada) y `settlement_review` devuelve además `settled_rows`. Solo el administrador.
Requiere `aplicar-revisar-y-liquidar.sql`. Idempotente y en una transacción.

Pruebas en Postgres real: `supabase/tests/settle_one_booking_scenarios.sql` (26 comprobaciones). Panel: `src/admin/settlementReview.test.tsx`
(16 casos, con el texto del mensaje).

## 8zv. «Solo debo lo que yo recibo»: el saldo del cliente lo cobra el proveedor

Regla de Jaider: **Parasail Cartagena solo le debe al proveedor lo que Parasail Cartagena recibió menos su parte.** Lo que cobró el proveedor (o el dueño) ya se
descontaba del valor neto; ahora también **el saldo que el cliente no le pagó a Parasail Cartagena**: se da por cobrado por el proveedor (el cliente lo
paga allá). Si Parasail Cartagena recibió menos que su parte, el proveedor le debe la diferencia.

Ejemplo: parasail de $560.000 (2 personas), valor neto de Marine Parasail $400.000, parte de Parasail Cartagena $160.000. El cliente le pagó $200.000 a Mr.
Crab y el resto no está registrado → Parasail Cartagena le debe a Marine Parasail **$40.000** ($200.000 − $160.000), no $400.000. Si le pagó $100.000,
Marine Parasail le debe a Parasail Cartagena $60.000.

* **Cuándo cuenta:** la actividad ya pasó, el cliente no faltó (si no asistió, nadie le cobró el resto) y la reserva no está cancelada. Los
  pagos por verificar cuentan como pagados (ya dicen quién los recibió).
* **Dónde se ve:** en «Revisar y liquidar» (la tarjeta «Ya cobrado» lo incluye y lo dice; en cada reserva, «Saldo del cliente · lo cobra
  Marine Parasail» y «Ya descontado el saldo del cliente»), en «Liquidar esta reserva» (línea «Saldo del cliente, lo cobra Marine Parasail» y un aviso:
  si después el cliente te paga a ti, ese dinero se lo debes al proveedor), en «Crear liquidación con todas», en el mensaje para el grupo
  (`*Saldo del cliente: $360.000* · lo cobra Marine Parasail` y en las cuentas `Saldo del cliente, lo cobra Marine Parasail: −$360.000`), en la ficha
  de la reserva («Pago al proveedor») y en Proveedores («Le debemos hoy»).
* **Liquidaciones ya pagadas no cambian.** Una en borrador se recalcula al marcarla pagada (como siempre).
* **Código:** `closingReport.ts` (`clientUnpaidCop`, la misma regla de la base para el mensaje y la ficha), `SettleOne.tsx`,
  `SettlementReview.tsx`, `pages/BookingDetail.tsx`, `pages/Providers.tsx`.

SQL: `docs/dashboard/aplicar-saldo-cliente-proveedor.sql` (migración `20270304000000_unpaid_balance_to_provider.sql`). Agrega
`client_unpaid_cop(reserva)` y lo descuenta en `create_settlement`, `pay_settlement`, `settle_booking`, `settlement_review` (por reserva
`client_unpaid_cop`, en totales `unpaid_cop`) y `provider_summary`; en `provider_settlements` queda dentro de `collected_cop`. Requiere
`aplicar-liquidar-una-reserva.sql`. Idempotente y en una transacción. Comprobación después de aplicarlo:

```sql
select to_regprocedure('public.client_unpaid_cop(uuid)') is not null as saldo_cliente_listo;
```

Pruebas en Postgres real: `supabase/tests/unpaid_balance_provider_scenarios.sql` (17 comprobaciones, con el ejemplo de los $40.000).
Panel: `src/admin/settlementReview.test.tsx` (19 casos).

## 8zw. «Corregir pago»: el valor, el medio (efectivo → transferencia) y la referencia

Pedido de Jaider: corregir los pagos que quedaron registrados en efectivo y fueron por transferencia, y el valor de un pago mal registrado
(p. ej. $128.000 que no era). Hasta ahora un pago aprobado no se podía editar.

* **Dónde:** en cada pago de «Revisar y liquidar» (botón **Corregir**), en la ficha de la reserva (sección Pagos, **Corregir pago (valor o
  medio)**) y en Finanzas → Pagos (**Corregir pago**; además hay un filtro **Medio** para ver, p. ej., solo los de efectivo).
* **El medio** (efectivo · transferencia · Nequi · datáfono · otro) y la **referencia**: en pagos manuales y reembolsos. No cambia ninguna
  cuenta (también en una reserva ya liquidada). Nota opcional; si no se escribe, en Auditoría queda «Medio de pago: Efectivo → Transferencia».
* **El valor:** solo en pagos manuales, **con motivo**, y no si la reserva ya está en una liquidación con el proveedor (primero se anula la
  liquidación). Cambia lo pagado y el saldo de la reserva (y lo que se le debe al proveedor si no está liquidada). En Auditoría queda el
  valor de antes y el de ahora.
* **Quién recibió** el pago no cambia aquí (tiene su propio botón).
* **No se puede:** en pagos en línea (Bold / Wompi), en pagos rechazados ni en un mes cerrado (como cualquier corrección: «Corrección
  extraordinaria» en Cierres de caja). Solo el administrador.
* **Código:** `src/admin/PaymentCorrection.tsx`, usado en `SettlementReview.tsx`, `pages/BookingDetail.tsx` y `pages/Payments.tsx`.

SQL: `docs/dashboard/aplicar-corregir-pago.sql` (migración `20270305000000_payment_correction.sql`). Agrega
`correct_payment(pago, medio, valor, referencia, motivo)` y ajusta `payments_guard`: un pago aprobado sigue sin poder cambiar su estado,
reserva, tipo, fecha ni transacción; el valor, el medio y la referencia solo por esa función. Idempotente y en una transacción. Comprobación:

```sql
select to_regprocedure('public.correct_payment(uuid,text,integer,text,text)') is not null as corregir_pago_listo;
```

Pruebas en Postgres real: `supabase/tests/payment_correction_scenarios.sql` (28 comprobaciones). Panel:
`src/admin/paymentCorrection.test.tsx` y `src/admin/settlementReview.test.tsx`.
