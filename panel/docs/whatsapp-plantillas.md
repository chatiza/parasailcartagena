# Plantillas de WhatsApp (Superchat) — categoría Utilidad

Siete plantillas en español (`es`). Se crean en Superchat (**Plantillas → Nueva plantilla de WhatsApp**) y se envían a aprobación de Meta.
Reglas de Meta que ya cumplen estos textos: categoría **Utilidad** (transaccional, sin lenguaje promocional); el cuerpo **no empieza ni termina con una variable**; las variables van numeradas sin saltos.

El código envía las variables **en el orden de su número**: primero las del cuerpo (`{{1}}…{{n}}`) y, al final, la del botón de enlace dinámico (posición `n+1`).
Para comprobar que lo creado en Superchat coincide con el código: `GET /api/whatsapp-check` (ver README).

## Las de Parasail Cartagena, ya creadas (14 de diciembre de 2026)

El Superchat es **compartido** con las otras marcas (Mr. Crab, hoteles, Volar…) y Meta no repite nombres en la misma cuenta, así que las
de Parasail llevan el prefijo **`parasail_`**. Se crearon por la API en el canal de WhatsApp «Parasail Cartagena» (`mc_NLMBYfqJPAAdWiUc3KCnj`),
con el pie «Parasail Cartagena», y quedaron **enviadas a Meta** (estado `submitted`). El código las usa solas en cuanto Meta las **aprueba**.
Los IDs están en Vercel (Production); lo que se escriba en Comunicación → WhatsApp → Plantillas manda sobre Vercel.

| Plantilla | ID | Categoría | Variable en Vercel | Variables |
|---|---|---|---|---|
| `parasail_reserva_confirmada` | `tn_Z78bTZk8NIVmTJ7CGxiyH` | Utilidad | `SUPERCHAT_TPL_PAID_CUSTOMER` | 6 · botón «Confirmar reserva» |
| `parasail_reserva_pago_en_sitio` | `tn_895vZ4qg8nRSMLbztLW3P` | Utilidad | `SUPERCHAT_TPL_ONSITE_CUSTOMER` | 5 · botón «Confirmo mi asistencia» |
| `parasail_recordatorio_reserva_manana` | `tn_csNxWdCwIirCengOHPObR` | Utilidad | `SUPERCHAT_TPL_DAY_BEFORE` | 4 · «Sí, ahí estaré» / «Necesito cambiar la fecha» |
| `parasail_pago_recibido` | `tn_CzPEvappIbue6eKv3a4BI` | Utilidad | `SUPERCHAT_TPL_PAYMENT_RECEIVED` | 3 |
| `parasail_reserva_cancelada` | `tn_f2gBpVKJHiWtdG8g2Bob6` | Utilidad | `SUPERCHAT_TPL_CANCEL_CUSTOMER` | 2 |
| `parasail_cotizacion_por_vencer` | `tn_it8j7AFYfPQbcDHuW9t1x` | Utilidad | `SUPERCHAT_TPL_QUOTE_EXPIRY` | 3 + enlace `/cot/` |
| `parasail_confirma_tu_reserva` | `tn_XspsAs4gAefDZVvdKVJFm` | Marketing | `SUPERCHAT_TPL_CONFIRM_CUSTOMER` | 3 + enlace `/cot/` · «Hablar con un asesor» |
| `parasail_encuesta_experiencia` | `tn_5VMd86zn2L6XGmQDhSohi` | Utilidad | `SUPERCHAT_TPL_REVIEW_REQUEST` | 2 + enlace `/opina/` |
| `parasail_recordatorio_potencial` | `tn_FO0bnvWdHFC4HPEhILoaW` | Marketing | `SUPERCHAT_TPL_PROSPECT_REMINDER` | 2 |
| `parasail_forma_de_pago` | `tn_FpsuPXX3OfTmUP0lcAM83` | Marketing (Meta la pasó de Utilidad) | `SUPERCHAT_TPL_PAY_CHOICE` | enlace `/pagar/` · «Transferencia» |
| `parasail_alerta_venta_pagada` | `tn_ewTGwQAzIekvXwCmYr2XU` | Utilidad | `SUPERCHAT_TPL_PAID_ADVISOR` | 2 + enlace `/c/` |
| `parasail_aviso_pago_pendiente` | `tn_rEDfoJD1ZifWKREBjhuwy` | Utilidad | `SUPERCHAT_TPL_PENDING_ADVISOR` | 2 + enlace `/c/` |
| `parasail_alerta_reserva_cerrada` | `tn_TvJRjF1tCzArZl6qd0ZAa` | Utilidad | `SUPERCHAT_TPL_CLOSED_ADVISOR` | 2 |
| `parasail_aviso_cambio_operador` | `tn_J0ZOtJK110rhtp1jzDKJI` | Utilidad | `SUPERCHAT_TPL_OPERATOR_CHANGE` | 2 |

Etiqueta del producto: «Parasail» (`la_OlLY9iSIaPfANdHpFeJRL`, carpeta «Parasail Cartagena») en `SUPERCHAT_LABEL_PARASAIL`.

Cambios frente a los textos de abajo, para no afirmar nada que no esté confirmado: el saldo y el pago en sitio se pagan «directamente con
nuestro equipo» (no «con el guía»), el aviso de venta pagada dice «coordinar los detalles» (no «la recogida»), y ninguna lleva aún el enlace
«Política de cancelación» (la web no tiene esa página). Sin imagen de encabezado.

**Aún no creadas:** `pago_pendiente` y `parasail_pago_pendiente_web` (recordatorio del pago web: se crean al conectar Bold o Wompi; la de
Wompi, con su botón en Finanzas → En línea), `recordatorio_pago` (la web todavía no tiene reserva en línea), `cotizacion_pdf` y
`reporte_ventas_aliado` (llevan un PDF de encabezado) y la de datos de transferencia (`SUPERCHAT_TPL_TRANSFER_DATA`: necesita la cuenta
bancaria).

## Para el cliente

> Nombre: en minúsculas y con guion bajo (`reserva_confirmada`), como exige Meta. Categoría: **Utilidad** (o su equivalente "Actualización de reserva" / "Actualización de pago"). Idioma: español.

### 1. `reserva_confirmada` — cuando paga
Variables del cuerpo (6): 1 nombre · 2 experiencia · 3 fecha y horario · 4 personas · 5 pagado hoy · 6 saldo para el día. (Los asteriscos ponen la etiqueta en negrita en WhatsApp.)
```
Hola {{1}}, ¡Gracias por reservar! ✅

*Experiencia:* {{2}}
*Fecha y horario:* {{3}}
*Personas:* {{4}}

Pagaste hoy {{5}} para asegurar tu cupo. El saldo de {{6}} se paga el día de la experiencia, directamente con nuestro equipo.
```
Dos botones, **ninguno con variable** (el código no envía valores para ellos):
1. **Respuesta rápida** `Confirmar reserva` (fija). Al tocarla, si la venta salió de una **cotización** (pagada en línea o convertida en el panel, en los últimos 3 días), el sistema le contesta solo: «¡Listo, <nombre>! Aquí tienes tu reserva 👇» y el **PDF actualizado** de su reserva (lo abonado y el saldo). Una reserva hecha en la web no tiene PDF: la respuesta llega al chat de Superchat y la atiende el equipo.
2. Enlace **estático** `Política de cancelación` → `(enlace de la política de cancelación de parasailcartagena.com, pendiente)`

Esta versión ya no incluye «Recibimos tu pago…» ni «En breve te escribimos por este chat para coordinar la recogida». La coordinación de la recogida la dispara el aviso al asesor («Falta coordinar la recogida…»), y la página de pago confirmado ya dice que se escribirá al correo y al WhatsApp con los detalles.

Esta misma plantilla se envía al cliente cuando el equipo registra una **venta manual** (panel → Nueva venta) con abono: plan, fecha y hora, personas, abono y saldo (descuento incluido), también con el botón «Confirmar reserva». Sin abono no se envía (el texto dice «Pagaste hoy…»), y la conversación no se mueve al buzón web.

**Venta con varios productos (cotización convertida en venta).** Sale **un solo** mensaje al cliente con todos los productos, no uno por producto: `{{2}}` los lista numerados con su hora y personas (`1) Parasail (5:00 a. m., 3 adultos) · 2) Parasail *pareja (6:15 p. m., 2 adultos)`; con días distintos, cada uno lleva también su día), `{{3}}` es la fecha (o las fechas), `{{4}}` las personas si son iguales en todos (si no, «las indicadas en cada experiencia») y `{{5}}`/`{{6}}` el abono y el saldo sumados. Cada asesor recibe también un solo aviso con todos los productos. Antes salía un mensaje por producto al mismo tiempo y Superchat rechazaba todos menos el primero (error 409), así que el cliente se quedaba sin la confirmación de la mayoría.

### 2. `pago_pendiente` — cuando deja el pago sin terminar (a los 10 min, con el link aún vigente)
Variables del cuerpo (4): 1 nombre · 2 experiencia · 3 fecha · 4 monto a pagar. Variable del botón (posición 5): código del link de pago (`LNK_…`).
```
Hola {{1}}, tu reserva de {{2}} para el {{3}} aún no tiene el pago confirmado.

Para asegurar tu cupo, completa el pago de {{4}} antes de que venza el link.

¿Tuviste algún inconveniente? Responde este mensaje y te ayudamos.
```
Botón de enlace **dinámico**: `Completar pago` → `https://checkout.bold.co/payment/{{1}}`

### 2b. `pago_pendiente_web` — el mismo «completa tu pago», para cobros de **Wompi**
El checkout de Wompi no tiene una dirección fija a la que apunte el botón, así que esta versión lleva al cliente a **nuestra web**, que le muestra «Continuar mi pago» con su link vigente. Mismo texto y mismas 4 variables del cuerpo que `pago_pendiente`. Variable del botón (posición 5): **el id de la reserva**.

Botón de enlace **dinámico**: `Completar pago` → `https://parasailcartagena.com/?reserva={{1}}`

**Se crea desde el panel:** Finanzas → En línea → «Crear plantilla en Superchat» (la crea en Superchat con el mismo texto de `pago_pendiente`, la manda a Meta y guarda su ID: se usa sola apenas Meta la apruebe; la pantalla muestra su estado). También se puede crear a mano y poner su ID en `SUPERCHAT_TPL_PENDING_CUSTOMER_SITE`, que manda sobre la del panel. Sin ella, a los clientes que pagan con Wompi no les llega el recordatorio (el asesor sí recibe su aviso). Sirve también para Bold, pero Bold sigue usando `pago_pendiente`.

## Para el asesor

> **Quién los recibe** se administra en el panel → *Avisos WhatsApp* (cada número elige si recibe «venta pagada», «pago pendiente» o ambos; se puede pausar y probar). Ver `docs/dashboard/README.md` §8h.
>
> Cortas y sin palabras repetidas: título, dos líneas de datos, una frase útil y el botón. Cada línea agrupa varios datos en una sola variable porque Meta exige más de 6 palabras fijas por variable.

### 3. `aviso_pago_pendiente` (antes `alerta_venta_sin_pago`)
> Meta reclasificó la primera versión como **Marketing** por lenguaje de venta ("enlace de compra…") y se creó sin botón. Este texto es solo informativo; elige la categoría **Utilidad** al crearla. El nombre cambió porque Meta no permite reutilizar el de una plantilla borrada durante 4 semanas.

Variables del cuerpo (2): 1 cliente y WhatsApp · 2 detalle (experiencia, fecha, personas y anticipo). Variable del botón (posición 3): número del cliente, solo dígitos.
```
⏳ Pago pendiente

Cliente: {{1}}
Detalle: {{2}}

Notificación automática generada por el sistema de reservas en línea.
```
Llega, por ejemplo: `Cliente: Ana Pérez · +57 3001234567` / `Detalle: Parasail · vie 30 oct · 2 adultos · Anticipo $78.000`

Botón de enlace **dinámico**: `Abrir chat` → base `https://parasailcartagena.com/c/` (ejemplo `573001234567`).

### 3b. `recordatorio_pago` (al cliente que dejó sus datos y no pagó)
> **En uso:** `recordatorio_pago` (ID `tn_…`, Marketing, encabezado de imagen) en `SUPERCHAT_TPL_LEAD_CUSTOMER`. Cuerpo: «Hola! {{1}}, Vimos que estabas reservando {{2}} en Parasail Cartagena y no alcanzaste a terminar tu reserva.» Botones: respuestas rápidas «Terminar mi reserva» y «Tengo una duda» + enlace fijo «Reservar en la web». La versión de abajo (`recordatorio_reserva`) fue el diseño original.
>
> **Se adapta a la plantilla:** el código lee cuántas variables tiene y envía solo esas, en orden (0 = mensaje genérico, 1 = solo el nombre, 2 = nombre y lo que reservaba).

Diseño original (`recordatorio_reserva`):
Se envía **una sola vez**, `LEAD_REMIND_AFTER_MINUTES` (20) después de que el cliente llegó al resumen sin pulsar «Pagar» (si luego pulsa pagar o paga, no se envía). Al mismo tiempo el asesor recibe el aviso de «pago pendiente» (`aviso_pago_pendiente`) diciendo «Dejó sus datos y no pagó». Sin esta plantilla configurada solo se avisa al asesor. Con 3 botones **fijos** (sin variables, así el código no cambia: sigue enviando solo las 2 variables del cuerpo). Elige la categoría **Utilidad**; si Meta la reclasifica como Marketing, quita cualquier frase de venta o descuento.

Variables (2): 1 primer nombre · 2 lo que estaba reservando (actividad, fecha y personas).
```
Hola {{1}} 🪂 Vimos que estabas reservando {{2}} en Parasail Cartagena y no alcanzaste a terminar tu reserva.

Si tuviste algún problema o quieres cambiar algo, responde este mensaje y un asesor te ayuda.
```
Botones (en este orden; Meta pide agrupar las respuestas rápidas):
1. Respuesta rápida: `Quiero terminar mi reserva`
2. Respuesta rápida: `Tengo una duda`
3. Enlace **estático**: `Reservar en la web` → `https://parasailcartagena.com/#experiencias` (sin variable).

Al tocar una respuesta rápida, el cliente escribe en el chat (queda en el buzón web) y el asesor recibe el mensaje para atenderlo.

Llega, por ejemplo: `Hola Ana 🪂 Vimos que estabas reservando Parasail · vie 30 oct · 2 adultos en Parasail Cartagena…`

### 3c. `reactivacion_viaje_proximo` (al potencial de Superchat el día que el asesor programó)
> **En uso:** `reactivacion_viaje_proximo` (ID `tn_…`, Marketing, encabezado de imagen) en `SUPERCHAT_TPL_PROSPECT_REMINDER`. **No tiene variables**: «🌴 ¡Tu viaje a SAI está cada vez más cerca! ¿Ya tienes tus tours organizados? 😎», pie `www.parasailcartagena.com` y respuestas rápidas «Ver actividades», «Consultar precios» y «Hablar con asesor». Como el recordatorio se adapta a la plantilla (igual que 3b), el código la envía sin variables; el nombre y el plan siguen llegando al asesor en el aviso «Hoy toca recordarle». Si más adelante se crea `recordatorio_potencial` (abajo, con nombre y plan), basta con poner su ID: el código enviará las 2.

Diseño original (`recordatorio_potencial`):
Se envía **una sola vez**, el día que el asesor elige en el panel (Reservas → Potenciales → «Recordar el día», con «Enviarle la plantilla por WhatsApp ese día» marcado), a partir de `PROSPECT_REMIND_HOUR` (9 a. m., hora de Colombia). El asesor recibe en ese momento el aviso «Hoy toca recordarle» (`aviso_pago_pendiente`). Sin esta plantilla configurada, solo se avisa al asesor. Como el cliente solo conversó por chat (no empezó una reserva), el texto **no** habla de «reserva que no terminó». Suele ser de categoría **Marketing**.

Variables (2): 1 primer nombre · 2 su plan («Parasail para el dom 15 nov · 2 personas»). Sin botones con variable.
```
Hola {{1}} 🪂 Te escribimos de Parasail Cartagena para recordarte tu plan: {{2}}.

¿Quieres que te ayudemos a reservar tu cupo? Responde este mensaje y un asesor te atiende.
```
Variable de entorno: `SUPERCHAT_TPL_PROSPECT_REMINDER`.

### 3d. `cotizacion_por_vencer` (al cliente, un día antes de que venza su cotización)
Se envía **una sola vez**, si el asesor activó **«Recordarle al cliente un día antes de que venza»** en la cotización (en su ficha o en *Resumen → Hoy*), el cliente no ha pagado y no pidió dejar de recibir mensajes (*Campañas → no contactar*). Sale el día antes del vencimiento (o el mismo día, si se activó tarde) a partir de `PROSPECT_REMIND_HOUR` (9 a. m., hora de Colombia) y hasta las 10 p. m. Si cambia la fecha de vencimiento, se vuelve a programar. **Sin esta plantilla configurada se usa la de reactivación (3c)**, que no lleva el enlace: créala para que el cliente pueda abrir y pagar su cotización con un toque. Elige **Utilidad**: es sobre una cotización que el cliente pidió.

Variables del cuerpo (3): 1 primer nombre · 2 su plan («Parasail para el dom 15 nov · 2 personas», con «y 1 más» si hay varios productos) · 3 cuándo vence («mañana (vie 20 nov)»). Botón de enlace (posición 4): el código de la cotización, en minúsculas. Se adapta: una plantilla con menos variables recibe solo las primeras.
```
Hola {{1}} 👋 Te recordamos que tu cotización de {{2}} vence {{3}}.

Si quieres asegurar tu cupo, puedes verla y pagarla aquí 👇
```
Botón **Visitar sitio web** («Ver cotización»), URL dinámica: `https://parasailcartagena.com/cot/{{1}}`.

Variable de entorno: `SUPERCHAT_TPL_QUOTE_EXPIRY` (o el campo *Cotización por vencer* en Comunicación → WhatsApp → Plantillas).

### 3e. 🔥 «El cliente abrió tu cotización» (al asesor; no es una plantilla nueva)
Usa **`aviso_pago_pendiente` (3)**. Llega al WhatsApp del asesor que hizo la cotización (Configuración → Usuarios, o él mismo en *Resumen → Hoy*). Si no tiene número, va a la lista de avisos de ventas. Uno por visita del cliente y, si vuelve a abrirla, otro un día después; de 7 a. m. a 10 p. m. (hora de Colombia), en menos de 5 minutos. Llega, por ejemplo: `Cliente: Rita Paz · +573112000001` / `Detalle: 🔥 Abrió tu cotización COT-0012 (2.ª vez) · $860.000 · Parasail para el dom 15 nov · 2 personas · vence el mar 24 nov`, con el botón para abrir el chat del cliente.

### 3f. `encuesta_experiencia` (al cliente, cuando terminó sus experiencias · Postventa)
Sale **una sola vez por viaje**, desde la hora elegida en *Resumen → Postventa* (11 a. m. por defecto), el día después de la última experiencia del cliente (si tiene otra por venir, espera). Nunca a quien pidió no recibir mensajes, a quien no llegó ni a quien le escribimos en las últimas 36 h. Elige **Utilidad**: es sobre una compra que ya hizo (si Meta la pasa a Marketing, igual funciona).

Variables del cuerpo (2): 1 primer nombre · 2 sus experiencias («Parasail»). Botón de enlace (posición 3): el código de la encuesta, en minúsculas. Se adapta: una plantilla con menos variables recibe solo las primeras.
```
Hola {{1}} 🪂 ¡Gracias por vivir {{2}} con Parasail Cartagena!

¿Cómo te fue? Califícanos en un toque: tu opinión nos ayuda a mejorar 👇
```
Botón **Visitar sitio web** («Calificar»), URL dinámica: `https://parasailcartagena.com/opina/{{1}}`.

Variable de entorno: `SUPERCHAT_TPL_REVIEW_REQUEST` (o el campo *Encuesta después de la experiencia* en Comunicación → WhatsApp → Plantillas).

**Calificación baja** (al equipo; no es una plantilla nueva): usa **`aviso_pago_pendiente` (3)**. Llega a quien hizo la venta (su WhatsApp de Usuarios) y a la lista de avisos de ventas: `Cliente: Sol Mar · +57…` / `Detalle: ⭐ 2/5 en Parasail · «Salió tarde» · Escríbele hoy`, con el botón para abrir su chat.

### 3g. Venta rápida SIN ABONO (el cliente le paga al guía): tres plantillas propias

Una venta manual (o una cotización convertida) con abono **$0** ya no recibe `reserva_confirmada` («Pagaste hoy $0…»). Recibe estas tres,
en su momento. Las tres son **Utilidad**, en español, y se adaptan: una plantilla con menos variables recibe solo las primeras. Pueden
llevar **imagen en el encabezado** (p. ej. «Nos vemos pronto»): al enviar, el sistema lee la plantilla y manda la imagen que tiene guardada
en Superchat (WhatsApp exige el archivo en cada envío). Igual con los demás recordatorios que se adaptan. Cada ID se
escribe en **Comunicación → WhatsApp → Plantillas** (grupo «Venta rápida sin abono»), o en Vercel. Mientras una esté vacía, ese mensaje
no sale.

**`reserva_pago_en_sitio`**: al registrar la venta sin abono. Variables del cuerpo (5): 1 nombre · 2 experiencia · 3 fecha y horario ·
4 personas · 5 valor a pagar (descuento incluido).
```
Hola {{1}}, ¡tu reserva quedó agendada! 🪂

*Experiencia:* {{2}}
*Fecha y horario:* {{3}}
*Personas:* {{4}}
*Valor a pagar:* {{5}}

El pago se hace el día de la experiencia, directamente con el guía (efectivo o transferencia). Por favor confírmanos tu asistencia con el botón.
```
Botones fijos, **sin variables**: respuesta rápida `Confirmo mi asistencia` y enlace estático `Política de cancelación` →
`(enlace de la política de cancelación de parasailcartagena.com, pendiente)`. Al mismo tiempo, el equipo recibe `aviso_pago_pendiente` con el detalle «Venta rápida
sin abono · paga al guía · … · Valor $X» (en vez de `alerta_venta_pagada`). Vercel: `SUPERCHAT_TPL_ONSITE_CUSTOMER`.

**`recordatorio_reserva_manana`**: el día anterior, de 6 p. m. a 9 p. m. (`DAY_BEFORE_REMIND_HOUR`, por defecto 18), solo a las
reservas de mañana que siguen **sin ningún pago** (ni aprobado ni por verificar), vendidas hace más de 2 horas. Uno por cliente aunque
tenga varias. Solo corre con la plantilla **aprobada** por Meta: mientras esté en revisión no marca nada (sale apenas la aprueben). Variables (4): 1 nombre · 2 experiencia(s) · 3 la hora («a las 5:00 p. m.», o «a la hora acordada») · 4 valor a pagar.
```
Hola {{1}}, te esperamos mañana para {{2}}, {{3}}. Recuerda que el pago de {{4}} se hace con el guía ese día. ¿Nos confirmas tu asistencia?
```
Botones de respuesta rápida, **sin variables**: `Sí, ahí estaré` y `Necesito cambiar la fecha`. Vercel: `SUPERCHAT_TPL_DAY_BEFORE`.

**`pago_recibido`**: cuando se concreta. Un pago **aprobado** (en Pagos o en la ficha de la reserva) que deja el saldo en $0, por
ejemplo lo que el cliente le pagó al guía y Operación registró como «Cobré el saldo». Sale una sola vez por reserva y solo para reservas
de hace 3 días en adelante. Vale para cualquier reserva que se termine de pagar así, no solo las sin abono. Variables (3): 1 nombre ·
2 monto del pago · 3 la experiencia con su fecha («Parasail (mar 1 dic)»).
```
Hola {{1}}, recibimos tu pago de {{2}} por {{3}}. ✅

Tu reserva quedó pagada. ¡Gracias por elegir Parasail Cartagena! 🪂
```
Sin botones. Al mismo tiempo el equipo recibe `alerta_reserva_cerrada` (abajo), y la conversación del cliente queda en el buzón web con
la etiqueta «confirmada». Vercel: `SUPERCHAT_TPL_PAYMENT_RECEIVED`.

**Los avisos al equipo llevan TODA la información** (pago pendiente de la web, cliente que dejó sus datos, venta sin abono, venta pagada
y venta cerrada): en *Cliente* el nombre y el celular, y en *Detalle* qué compró, fecha, hora, personas, la plata (total, anticipo,
abono, saldo o valor a pagar) y, si los hay, **hotel, documento, correo, quién vendió y la nota** (recortada). Por ejemplo:
`Venta manual por WhatsApp · Venta rápida sin abono · paga al guía · Parasail · mar 1 dic · 6:30 a. m. · 1 adulto · Valor $130.000 ·
Hotel: Be Happy Hotel · Doc. 1020304050 · Correo: annie@… · Vendió: Laura Salamanca · Nota: …`. El detalle va en una sola línea (la
plantilla no admite saltos de línea en una variable).

### 4. `alerta_venta_pagada`
Variables del cuerpo (2): 1 cliente y WhatsApp · 2 detalle (experiencia, fecha, hora, personas, lo que pagó, lo que resta y recogida). Variable del botón (posición 3): número del cliente, solo dígitos.
```
✅ Venta pagada

Cliente: {{1}}
Detalle: {{2}}

Falta coordinar la recogida y cobrar el resto el día de la actividad.
```
Llega, por ejemplo: `Detalle: Parasail · vie 30 oct · 5:00 a. m. · 2 adultos · Pagó $78.000 · Resta $312.000 · Recogida: Hotel Sol`

También se envía al registrar una **venta manual** en el panel; el detalle empieza por el canal: `Venta manual por llamada · Parasail · vie 30 oct · 5:00 a. m. · 2 adultos · Sin abono · Resta $300.000`.

Botón de enlace **dinámico**: `Abrir chat con el cliente` → base `https://parasailcartagena.com/c/` (ejemplo `573001234567`). *No se puede usar `wa.me` en un botón: la web redirige (`api/chat.ts`).*

### 4b. `alerta_reserva_cerrada` — al equipo, cuando se registra el último pago

Cuando un pago aprobado deja la reserva en $0 (lo normal: el cliente abonó y después le pagó el saldo al guía, al proveedor o a nosotros),
el equipo recibe este aviso de **cierre** en vez de «Venta pagada» (que dice «falta cobrar el resto» y no sirve para un cierre). Mismos
números que «Venta pagada» (*Avisos WhatsApp*). Sale una sola vez por reserva, junto con `pago_recibido` al cliente. Categoría **Utilidad**.

Variables del cuerpo (2): 1 cliente y WhatsApp · 2 detalle del cierre. **Sin botones** (la creada en Superchat, `tn_…`,
no los lleva). El código se adapta: si una versión futura trae el botón `Abrir chat con el cliente` (posición 3, número del cliente solo
dígitos, base `https://parasailcartagena.com/c/`), también se lo manda.
```
🔒 Reserva cerrada

Cliente: {{1}}
Detalle: {{2}}

La reserva quedó pagada completa. Queda anotado a quién se le pagó el saldo.
```
Llega, por ejemplo: `Detalle: Parasail · mar 1 dic · Abonó $52.000 · Saldo $78.000 cobrado por el guía (Caballos Juan) en efectivo ·
Registró: Pedro · Total $130.000`. Si nos lo pagaron a nosotros: `… Saldo $78.000 recibido por Parasail Cartagena en transferencia …`. Sin abono
antes: `Pagó $130.000 cobrado por el guía …`.

El ID va en **Comunicación → WhatsApp → Plantillas → Aviso de reserva cerrada** (o `SUPERCHAT_TPL_CLOSED_ADVISOR` en Vercel). **Mientras
esté vacío, en revisión o rechazada** (solo se usa cuando Meta la **aprueba**; se puede poner el ID antes y se activa sola) sale el `alerta_venta_pagada` de siempre con el mismo detalle, empezando por «Reserva cerrada ·»: el equipo nunca se queda
sin aviso. Requiere aplicar `supabase/migrations/20270206000000_booking_closed_alert.sql` (copia: `docs/dashboard/aplicar-aviso-reserva-cerrada.sql`)
**antes de publicar**; sin ella la pestaña Plantillas queda solo de lectura y el aviso sale sin el abono previo, el medio, el proveedor ni
quién lo registró.

### 4b2. `aviso_cambio_operador` — a quien deja de operar una reserva (operador alternativo)

Cuando una venta pasa a un **operador alternativo** (p. ej. Marine Parasail no tiene cupos y la hace otro barco), los números de *Avisos WhatsApp*
ligados al operador habitual o a el dueño de la embarcación (Configuración → Notificaciones → «Es de…»: Marine Parasail, contacto → proveedor) reciben este aviso
para que **no programen** esa reserva. No dice quién es el otro operador. Categoría **Utilidad**, sin botones.

Variables del cuerpo (2): 1 cliente y WhatsApp · 2 detalle (plan, fecha, hora, personas y el motivo).
```
🔁 Reserva reasignada

Cliente: {{1}}
Detalle: {{2}}

Esta reserva ya no la opera su equipo: por favor no la programen.
```
Llega, por ejemplo: `Detalle: Parasail · sáb 12 dic · 5:00 a. m. · 2 adultos · Pasó a otro operador: no la programen · Motivo: Operador habitual sin disponibilidad de cupos`

El ID va en **Comunicación → WhatsApp → Plantillas → Aviso de cambio de operador** (o `SUPERCHAT_TPL_OPERATOR_CHANGE`). Solo se usa cuando
Meta la **aprueba**. Mientras tanto no sale nada automático: la ficha de la reserva muestra «Avisarle a …» con el mensaje listo para WhatsApp.
Cuando la reserva **vuelve** a la capacidad habitual, a esos números les llega el `alerta_venta_pagada` de siempre, encabezado por
«Ahora la operan ustedes». Requiere `supabase/migrations/20270224000000_alternative_operator_reports.sql` (copia:
`docs/dashboard/aplicar-operador-alternativo-reportes.sql`).

### 4b3. Cambio de fecha u hora de una reserva (sin plantilla nueva)

Cuando el administrador cambia la **fecha o la hora** de una reserva (o aprueba una novedad de reprogramación), a cada número de
*Avisos WhatsApp* que recibe las ventas de ese producto (proveedor u operador incluidos, con las mismas reglas de producto y de operador
alternativo) le llega el `alerta_venta_pagada` de siempre (o `alerta_venta_sin_pago` si no hay abono) con el detalle encabezado por
`📅 CAMBIO DE FECHA · Antes: sáb 12 dic · 5:00 a. m. · AHORA: dom 13 dic · 5:00 a. m. · Parasail · 2 adultos · Motivo: …`.
Así nadie sigue con la fecha vieja. La cotización de esa venta también queda con la fecha nueva (requiere
`supabase/migrations/20270226000000_quote_items_follow_booking_date.sql`, copia: `docs/dashboard/aplicar-cotizacion-sigue-fecha-reserva.sql`).

### 4c. `reserva_cancelada` — al cliente, al anular una reserva o cotización que no pagó

Cierra la conversación con un cliente que no compró, de forma corporativa. Sale al **anular** desde el panel: *Cancelar reserva* (ficha de
la reserva, administrador) o *Anular* (ficha de la cotización, asesor o administrador). La ventana trae marcada la casilla **«Avisarle a
<nombre> por WhatsApp que su reserva fue cancelada por falta de pago»**: al anular, el mensaje sale en ese momento (se puede desmarcar).
Solo se ofrece si el cliente **no pagó nada** (si pagó, «por falta de pago» no es verdad). Una sola vez por reserva o cotización; si no sale,
la ventana lo dice y deja **Reintentar aviso**. Es plantilla, así que llega aunque el cliente no haya escrito en las últimas 24 h.

Categoría **Utilidad**, **sin botones**. Variables del cuerpo (2): 1 primer nombre · 2 lo que reservó (`Parasail para el sáb 28 nov · 2 personas`).
```
Hola {{1}}, te informamos que tu reserva de {{2}} fue cancelada por falta de pago.

Si más adelante deseas reservar de nuevo, con gusto te ayudamos por este mismo chat. ¡Gracias por tenernos en cuenta! 🪂
```
El ID va en **Comunicación → WhatsApp → Plantillas → Reserva cancelada** (o `SUPERCHAT_TPL_CANCEL_CUSTOMER`). Solo se envía con la
plantilla **aprobada** por Meta: antes, la ventana dice que aún no está aprobada (lo anulado queda anulado). Se adapta a una plantilla con
menos variables. Requiere `supabase/migrations/20270207000000_cancel_notice.sql` (copia: `docs/dashboard/aplicar-aviso-reserva-cancelada.sql`).

### 4d. `confirma_tu_reserva` — recordatorio de confirmación (manual, desde la cotización)

Genera urgencia de forma corporativa a un cliente que no ha pagado su cotización. Se envía **a mano**: botón **Recordar confirmación** en
la tarjeta *Enviar al cliente* de una cotización abierta y sin pagar (asesor o administrador), con reconfirmación. La ficha muestra el
último recordatorio. También se puede enviar desde Superchat llenando las variables a mano. Categoría **Marketing**: respeta la lista
«no contactar» de Campañas. ID `tn_…`.

Variables del cuerpo (3): 1 primer nombre · 2 lo que reservó (`Parasail para el sáb 28 nov · 2 personas`) · 3 el abono (`$52.000`).
```
Hola {{1}}, tu reserva de {{2}} aún no está confirmada.

Los cupos se asignan en orden de confirmación. Asegura el tuyo con un abono de {{3}} hoy mismo.
```
Botones: **Confirmar mi reserva** (enlace con variable) y **Hablar con un asesor** (respuesta rápida). Al enviar, el sistema lee en Superchat
la URL base del enlace y manda lo que le falta para llegar a la cotización: base `https://parasailcartagena.com/cot/` → `k7p2qx9m`; base
`https://parasailcartagena.com/` → `cot/k7p2qx9m`. Si la base no lleva a la cotización (otro dominio), **no se envía** y la ficha dice a
dónde apunta el botón para corregirlo. Solo con la plantilla **aprobada**. Requiere `supabase/migrations/20270208000000_confirm_reminder.sql`
(copia: `docs/dashboard/aplicar-recordatorio-confirmacion.sql`) **antes de publicar**.

### 4e. `cotizacion_pdf` — la cotización con plantilla (cliente que no ha escrito en 24 h)

Encabezado **Documento** (el PDF de la cotización: el sistema lo genera y lo adjunta en cada envío). Variables del cuerpo (2): 1 primer
nombre · 2 el plan (`Parasail para el sáb 28 nov · 2 personas`).
```
Hola {{1}}, aquí tienes tu cotización de {{2}}.

En el documento encuentras el detalle, los precios y las condiciones.
```
Botón de enlace **dinámico**: `Ver mi cotización` → base `https://parasailcartagena.com/cot/` (ejemplo de la variable: `k7p2qx9m`). El
sistema lee la base en Superchat y manda lo que le falta para llegar a la cotización; si no lleva a ella, no se envía y la ficha dice a
dónde apunta. Sin botón también funciona (se mandan solo las 2 del cuerpo). ID en **Comunicación → WhatsApp → Plantillas → Cotización
con plantilla (PDF)** (o `SUPERCHAT_TPL_QUOTE_PDF`). Requiere `supabase/migrations/20270209000000_quote_pdf_template.sql` (copia:
`docs/dashboard/aplicar-cotizacion-con-plantilla.sql`) antes de publicar.

## Para aliados y gerencia (reportes a la medida)

### 8. `reporte_ventas_aliado` — el PDF de ventas que se arma en Configuración → Avisos WhatsApp → Reportes a la medida
Categoría **Utilidad**, encabezado **Documento (PDF)**, sin botones. Una sola plantilla sirve para todos los reportes: el cuerpo no dice qué trae el PDF.
```
¡Hola {{1}}! 🪂 Ya salió tu reporte «{{2}}», con corte al {{3}}.

Va en el PDF adjunto. Mensaje automático.
```
Pie: `Parasail Cartagena · Reporte automático`. Variables: `{{1}}` nombre del contacto · `{{2}}` nombre del reporte · `{{3}}` fecha. Ejemplos: `el contacto del proveedor` · `Ventas de Parasail · el dueño` · `dom 8 nov`. `{{2}}` es el nombre que el administrador le puso al reporte (no el producto), por eso va entre comillas.
ID en Superchat: `tn_…`. **No va en Vercel**: cada reporte guarda el suyo en el panel, y un reporte nuevo ya lo trae puesto. Detalle en [`dashboard/reportes-a-la-medida.md`](./dashboard/reportes-a-la-medida.md).

## Variables de entorno (Vercel)
| Variable | Qué es |
|---|---|
| `SUPERCHAT_API_KEY` | Llave de la API (Superchat → Configuración → Integraciones). **Secreta.** |
| `SUPERCHAT_CHANNEL_ID` | ID del canal de WhatsApp desde el que se envía |
| `REPORT_LINK_SECRET` | (recomendada) Cadena larga al azar con la que se firma el enlace en vivo de los reportes a la medida. **Secreta.** Sin ella se deriva de otro secreto del servidor; cambiarla invalida todos los enlaces |
| `ADVISOR_WHATSAPP` | Número(s) del asesor en formato internacional (`+57…`), separados por coma. **Solo se usa mientras la lista no se administre en el panel** (menú *Avisos WhatsApp*): desde que el administrador agrega, pausa o quita un número allí, manda la lista del panel y esta variable se ignora (queda como respaldo si la base no responde) |
| `SUPERCHAT_TPL_PAID_CUSTOMER` | ID de `reserva_confirmada` (al cambiar de plantilla basta con cambiar este ID en Vercel y redesplegar, mientras tenga las mismas 6 variables en el mismo orden) |
| `SUPERCHAT_TPL_PENDING_CUSTOMER` | ID de `pago_pendiente` |
| `SUPERCHAT_TPL_PENDING_CUSTOMER_SITE` | ID de `pago_pendiente_web` (cobros de Wompi) |
| `SUPERCHAT_TPL_PAID_ADVISOR` | ID de `alerta_venta_pagada` |
| `SUPERCHAT_TPL_QUOTE_PDF` | (opcional) ID de `cotizacion_pdf`: la cotización con el PDF de encabezado, para el cliente que no ha escrito en 24 h |
| `SUPERCHAT_TPL_CONFIRM_CUSTOMER` | (opcional) ID de `confirma_tu_reserva`: recordatorio de confirmación desde la cotización. Sin él el botón no envía |
| `SUPERCHAT_TPL_CANCEL_CUSTOMER` | (opcional) ID de `reserva_cancelada`: al cliente al anular una reserva o cotización que no pagó. Sin él no se le envía |
| `SUPERCHAT_TPL_CLOSED_ADVISOR` | (opcional) ID de `alerta_reserva_cerrada`: al equipo cuando se registra el último pago (a quién se le pagó el saldo). Sin él sale `alerta_venta_pagada` con el detalle del cierre |
| `SUPERCHAT_TPL_PENDING_ADVISOR` | ID de `alerta_venta_sin_pago` |
| `SUPERCHAT_TPL_LEAD_CUSTOMER` | ID de `recordatorio_pago` (`tn_…`): recordatorio al cliente que dejó sus datos y no pagó. Acepta una plantilla de 0, 1 o 2 variables. Opcional: sin él solo se avisa al asesor |
| `SUPERCHAT_TPL_PROSPECT_REMINDER` | ID de `reactivacion_viaje_proximo` (`tn_…`): recordatorio programado a un potencial de Superchat. Acepta una plantilla de 0, 1 o 2 variables. Sin él solo se avisa al asesor |
| `SUPERCHAT_TPL_QUOTE_EXPIRY` | (opcional) ID de `cotizacion_por_vencer`: recordatorio al cliente un día antes de que venza su cotización (si el asesor lo activó). Acepta de 0 a 4 variables. Sin él se usa la de reactivación (`SUPERCHAT_TPL_PROSPECT_REMINDER`) |
| `SUPERCHAT_TPL_REVIEW_REQUEST` | (opcional) ID de `encuesta_experiencia`: la encuesta de Postventa. Sin él (ni en el panel) la encuesta no se puede encender |
| `SUPERCHAT_TPL_ONSITE_CUSTOMER` | (opcional) ID de `reserva_pago_en_sitio`: al cliente de una venta sin abono. Sin él (ni en el panel) no se le envía nada |
| `SUPERCHAT_TPL_DAY_BEFORE` | (opcional) ID de `recordatorio_reserva_manana`: el día anterior a las reservas sin pago. Sin él no sale |
| `SUPERCHAT_TPL_PAYMENT_RECEIVED` | (opcional) ID de `pago_recibido`: al cliente, cuando un pago aprobado deja su reserva pagada. Sin él solo se avisa al equipo |
| `DAY_BEFORE_REMIND_HOUR` | (opcional) hora de Colombia desde la que sale el recordatorio del día anterior; por defecto 18 (9 a 21; hasta las 9 p. m.) |
| `PROSPECT_REMIND_HOUR` | (opcional) hora de Colombia desde la que sale ese recordatorio el día elegido; por defecto 9 (6 a 20) |
| `LEAD_REMIND_AFTER_MINUTES` | (opcional) minutos sin actividad antes de avisar de quien no pagó; por defecto 20 (10 a 180) |
| `SUPERCHAT_TPL_VISIT_ADVISOR` | ID de `alerta_nueva_visita` |
| `SUPERCHAT_TPL_VISIT_REGISTERED` | ID de `visita_registrada` (mensaje al visitante al registrarse). Además hay que encender su interruptor en Recepción → Avisos WhatsApp |
| `SUPERCHAT_TPL_VISIT_NOSHOW` | ID de `visita_no_llego` (mensaje al visitante cuando Recepción marca «No llegó»). Además hay que encender su interruptor en Recepción → Avisos WhatsApp |
| `VISITS_ALERT_BUTTONS` | (opcional) `on` solo si la plantilla de `SUPERCHAT_TPL_VISIT_ADVISOR` tiene los dos botones; sin ella la alerta envía solo las 2 variables del cuerpo |

> **Las tres plantillas de Recepción también se cambian desde el panel.** En **Recepción → Avisos WhatsApp** cada una tiene su campo «ID de la plantilla en Superchat»: lo que se escriba ahí manda y vale al instante, sin entrar a Vercel ni volver a desplegar. Con el campo vacío se usa la variable de Vercel de la tabla (`SUPERCHAT_TPL_VISIT_ADVISOR`, `SUPERCHAT_TPL_VISIT_REGISTERED`, `SUPERCHAT_TPL_VISIT_NOSHOW`). Debajo del campo se ve cuál ID está en uso, de dónde sale y si Superchat la tiene aprobada. Requiere aplicar `docs/dashboard/aplicar-plantillas-de-recepcion.sql`.
| `VISITS_ALERT_WHATSAPP` | Número(s) que reciben la alerta de nueva visita (el encargado y/o Recepción) (`+57…`), separados por coma. **Solo se usa mientras la lista no se administre en el panel** (Recepción → *Avisos WhatsApp*): desde que el administrador agrega, pausa o quita un número allí, manda la lista del panel y esta variable se ignora (queda como respaldo si la base no responde) |
| `ABANDONED_AFTER_MINUTES` | (opcional) minutos sin pagar antes de avisar; por defecto 10 |

Cuando falta alguna variable, solo se omite ese mensaje (queda un aviso en el registro) y nada más se afecta.

**Envíos que Superchat recibe pero no entrega.** Superchat responde «200» aunque el mensaje ya haya fallado (estado `sending_failed`: plantilla que no existe, WhatsApp que lo rechaza…). Desde noviembre de 2026 eso cuenta como **NO enviado** (`api/_lib/superchat.ts`): la bitácora (Auditoría → Mensajes y Errores de integración) lo dice con el motivo, y lo que se reintenta solo (alertas y mensajes de Recepción) se reintenta. Antes se registraba como «Superchat aceptó el mensaje»: los registros viejos con ese texto pueden esconder un fallo (mirar el `status` de la respuesta).
