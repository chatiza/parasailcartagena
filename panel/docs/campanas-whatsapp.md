# Campañas de WhatsApp (Comunicación → Campañas)

Envío masivo de **plantillas de Marketing** de WhatsApp con Superchat a una base de clientes cargada en Excel o CSV. Solo lo ve el administrador.

Superchat **no tiene envío masivo por API**: `POST /messages` acepta un solo destinatario. Por eso cada campaña es una **cola** en Supabase que el servidor vacía de a poco, uno a uno, respetando topes, horario y ritmo. Usa la misma conexión de Superchat de los avisos de reservas (`SUPERCHAT_API_KEY` y `SUPERCHAT_CHANNEL_ID`): no hay llaves nuevas.

## Puesta en marcha

1. **Base de datos:** aplica `supabase/migrations/20261230000000_whatsapp_campaigns.sql`. Es la misma copia que `docs/dashboard/aplicar-campanas-de-whatsapp.sql`, para pegarla en el editor SQL de Supabase. Solo agrega tablas y funciones, y es idempotente.
2. **Publicar:** `vercel.json` agrega las tareas programadas: `/api/campaigns?task=send`, cada minuto; `/api/campaigns?task=sync`, cada 10 minutos, y `/api/campaigns?task=auto` (venta cruzada automática), cada 15 minutos. Todas usan el `CRON_SECRET` de siempre.
3. **Plantilla de Marketing:** créala en Superchat con la categoría **Marketing** y un botón de respuesta rápida «No quiero recibir más mensajes». Espera la aprobación de Meta. Las de Utilidad no aparecen como opción en el constructor.
4. **Conectar los avisos:** en *Campañas → Ajustes*, pulsa **«Conectar avisos de Superchat»**. Esto registra en Superchat el webhook `message_failed`, que trae el motivo de cada fallo, y `message_inbound`, para detectar las bajas. Ambos quedan filtrados al canal de Parasail Cartagena. La clave de la URL y el secreto con que Superchat firma cada aviso (HMAC-SHA256, cabecera `x-superchat-signature`) quedan en la tabla `campaign_webhook`, que **solo lee el servidor**.
5. **Cargar contactos:** en *Campañas → Contactos*.
6. **Encender el envío:** en *Campañas → Ajustes*. **Viene apagado.** Con el envío apagado se pueden armar y lanzar campañas, pero quedan en cola.

## Cómo funciona

### 1. Contactos (`campaign_contacts`, `campaign_imports`, `campaign_optouts`)

- **Lectura del archivo.** El archivo se lee en el **navegador** (`src/lib/spreadsheet.ts`), sin librerías:
  - CSV con coma, punto y coma o tabulador, en UTF-8 o en el Windows-1252 de Excel en español.
  - Excel `.xlsx`: se lee la primera hoja. El formato `.xls` viejo no se acepta.
- **Columnas.** Se reconocen por su nombre (`autoMap` en `src/lib/campaigns.ts`) y el usuario puede corregirlas. Las que no son un campo conocido se guardan como **columna extra** y sirven de variable.
- **Normalización:**
  - Celulares a E.164: 10 dígitos que empiezan por 3 se toman como Colombia.
  - Fechas: número de serie de Excel, `20/12/2026`, `2026-12-20` y «20 de diciembre de 2026».
  - Ciudades: se comparan sin tildes ni mayúsculas.
  - Autorización: Sí/No/sin dato.
- **Antes de cargar se cuentan:** números inválidos, repetidos, sin nombre, fechas ilegibles, números +1 y filas con «No».
- **Envío al servidor.** Viaja en lotes de 150 y el servidor valida todo de nuevo. `campaign_import_rows`:
  - **completa** los contactos que ya existen: un dato vacío no borra el anterior y las etiquetas se suman;
  - pasa a «no contactar» a quien venía con «No».
- **«Todos autorizaron».** Al cargar, se puede declarar que todos los contactos del archivo autorizaron. En ese caso es obligatorio decir **dónde** autorizaron, y queda guardado.
- **«No contactar» siempre gana:**
  - Entran quien responde **BAJA**, **STOP**, «no me escriban», «no quiero recibir más mensajes» y frases parecidas. Solo cuentan mensajes cortos que sean exactamente esa frase.
  - También entra quien venía con «No» en un archivo y quien se agregue en el panel.
  - Se revisa al armar la campaña **y otra vez** justo antes de enviar cada mensaje.

### Contactos del directorio de clientes (sin Excel)

Además de los archivos, **el directorio de clientes** (Reservas → Clientes) llena solo los contactos (migración `20270118000000_customer_trips.sql`):

- Cada cliente con celular válido entra con su nombre, su **llegada** y **salida** de Cartagena (su viaje más reciente), las etiquetas **«Directorio»** y **«Ya compró»** o **«No ha comprado»**, y las columnas extra **«Última experiencia»** y **«Hotel»**, que sirven como variables de la plantilla.
- Se actualiza solo con cada venta, potencial o cambio de su ficha. Una compra anulada cambia la etiqueta.
- **Entra sin autorización registrada** (`consent = unknown`). Para incluirlo en una campaña hay que elegir «También quien no tiene el dato», y eso solo si consta que acepta mensajes.
- Si el celular ya venía de un Excel, se respeta lo que traía: autorización, ciudad, tipo, estado, notas, sus etiquetas y su nombre.
- En **Reservas → Clientes**, al elegir un grupo, **«Crear campaña de WhatsApp con este grupo»** abre *Nueva campaña* con los filtros puestos (ver `docs/dashboard/README.md` §8x).

### Venta cruzada automática (Campañas → Automática)

Una campaña al día, armada sola: a quien tuvo su actividad ayer (o 2-3 días antes), sigue en Cartagena, no se va hoy y no tiene otra actividad comprada. Una vez por viaje y con las mismas reglas del constructor (`pickAudience`). Sale por esta misma cola. **Viene apagada.** Tarea `/api/campaigns?task=auto` cada 15 minutos. Detalle en `docs/dashboard/README.md` §8x (parte B).

### 2. Constructor (`POST /api/admin/campaigns/preview` y `/campaigns`)

1. **Base y segmento por fecha de viaje:**
   - próximos a llegar (llegan en N días, desde mañana);
   - ya llegaron (están en Cartagena hoy);
   - por salir;
   - antiguos (viaje terminado hace N días o más);
   - llegada entre fechas.
2. **Filtros:** ciudad, tipo, estado, etiquetas y cargas.
3. **Autorización:**
   - por defecto, solo quien autorizó;
   - opcionalmente, también quien no tiene el dato;
   - quien dijo «No» nunca entra.
4. **Plantilla:** solo **Marketing aprobada**. Ver «Categorías» más abajo.
5. **Variables:** cada `{{n}}` se llena con un campo del contacto (primer nombre, ciudad, llegada «19 de diciembre»…), una columna extra o un texto fijo. Si el contacto no tiene el dato, se usa el texto de respaldo; sin respaldo, ese contacto queda fuera, porque WhatsApp rechaza variables vacías. Las variables se proponen solas según su nombre en Superchat.
6. **Vista previa.** Muestra:
   - cuántos cumplen los filtros y cuántos lo recibirán;
   - **quiénes quedan fuera y por qué**: no contactar, sin autorización, +1, ya compraron (actividad desde hoy, misma regla de ventas del panel), recibieron una campaña hace menos de N días, ya están en otra campaña en curso, les falta un dato;
   - 5 mensajes ya armados;
   - el consumo de la cuota y los días estimados.
7. **Prueba:** se envía a un número con los datos del primer contacto.
8. **Envío:**
   - Requiere confirmación explícita de la autorización.
   - El servidor **vuelve a armar la lista** y solo lanza la campaña si el número coincide con el confirmado. Si no coincide, responde 409 «la lista cambió».
   - La lista queda **congelada** en `campaign_recipients`: lo que se cargue después no entra.

### 3. Envío (`api/campaigns.ts` → `api/_lib/campaigns.ts`)

**Cada minuto**, la tarea de envío:

1. **Comprueba** que el interruptor esté encendido, que sea un día y hora permitidos (hora de Colombia) y que queden mensajes en el tope diario y en el mensual.
2. **Toma un lote** con `campaign_claim(n)`. Usa `FOR UPDATE SKIP LOCKED`, así que dos corridas a la vez nunca toman la misma fila. El tamaño del lote es el menor entre los mensajes por minuto y lo que queda de los topes.
3. **Envía uno a uno, repartidos en el minuto.** Antes de cada mensaje revisa que la campaña siga «enviando», de modo que pausar o cancelar vale al instante.

**Qué hace con cada resultado:**

| Resultado | Qué hace |
|---|---|
| Superchat lo acepta | `sent` y guarda el `message_id`. Marca `last_campaign_at` del contacto |
| Sin respuesta (timeout o red) | `unknown`. **No se reintenta solo**, porque pudo haber salido. El administrador decide con «Reintentar sin confirmar» |
| 429 o 5xx | Vuelve a la cola con espera creciente (2, 4, 8 min), máx. 4 intentos. Un 429 detiene la corrida |
| La plantilla no existe, o 5 fallos seguidos | **Pausa esa campaña** |
| 401/403, `payment_issue`, `account_locked`, `spam_rate_limit_hit` | **Pausa todas** las campañas y deja el error en *Auditoría → Errores de integración* |
| `contact_received_too_many_templates` (tope de marketing por usuario de Meta) | Fallido, sin reintento: Meta pide esperar 24 h y reintentar alarga el bloqueo |
| Superchat responde 200 con `sending_failed` | Fallido. El motivo llega después por el webhook |

**Cierre:** las campañas sin nada pendiente pasan a «Terminada».

### Cómo salen los mensajes (ritmo de cada campaña)

Los mensajes nunca salen todos de una: siempre van **uno a uno**, separados dentro de cada minuto. Además, cada campaña elige su reparto en el paso **«¿Cómo salen los mensajes?»** de Nueva campaña. De entrada viene «Repartidos en 2 h».

| Opción | Qué hace |
|---|---|
| **Repartidos en un tiempo** | 30 min, 1 h, 2 h, 4 h, 8 h, 1 día u otro número de minutos (desde 5). Salen unos total ÷ minutos por minuto |
| **Por tandas** | N mensajes, luego una pausa de M minutos (5, 15, 30, 60 u otro), y otra tanda |
| **Lo más rápido posible** | Todos seguidos, al ritmo máximo de Ajustes |
| **Empezar** | Ahora, o programada con fecha y hora de Colombia (hasta 60 días adelante) |

Siempre mandan también las reglas de Ajustes: interruptor, horario, días, tope diario, tope mensual y máximo por minuto. Si un reparto pide más velocidad que el máximo, manda el máximo. Lo que no alcance en el horario sigue el siguiente día de envío. Cada minuto, el cupo se reparte entre las campañas en curso, la más antigua primero.

En una campaña en curso o en pausa, **«Cambiar ritmo»** cambia el reparto y la hora de inicio de los mensajes que faltan (`POST /api/admin/campaigns/<id>/pace`).

La base guarda el ritmo en `campaigns` (`pace_mode`, `pace_minutes`, `batch_size`, `batch_every`, `start_at`, `batch_left`, `next_batch_at`; migración `20261231000000_campaign_pacing.sql`). El motor toma el lote de cada campaña con `campaign_claim_for`.

### Buzón de campañas («Parasail Cartagena Campañas»)

En **Campañas → Ajustes → Buzón de campañas**, el botón «Crear buzón «Parasail Cartagena Campañas»» busca en Superchat un buzón con ese nombre (sin importar mayúsculas ni tildes). Si existe lo usa; si no, lo crea (`POST /inboxes`). Su ID queda en `campaign_settings.inbox_id` (migración `20270101000000_campaign_inbox.sql`).

- Desde ahí, **cada mensaje de campaña que Superchat acepta mueve su conversación a ese buzón** (`PATCH /conversations/{id}`). Las respuestas de los clientes quedan juntas, aparte de las ventas web, la pauta y el club. Si mover una conversación falla, el mensaje igual salió y el aviso queda en Auditoría → Errores de integración.
- **«Mover aquí las conversaciones ya enviadas»** mueve las conversaciones de los mensajes de campaña de los últimos 30 días, de a 80 por llamada. Ojo: también devuelve al buzón las que el equipo haya pasado a otro.
- **Buzón ya creado en Superchat:** en «¿Ya lo creaste en Superchat? Usar su ID (y una etiqueta)» se pegan el ID del buzón (`ib_…`) y, si se quiere, el de una etiqueta (`la_…`). El servidor verifica en Superchat que ambos existan antes de guardarlos (`campaign_settings.inbox_id` y `label_id`). Con el buzón conectado, «Cambiar IDs» abre el mismo formulario.
- **Etiqueta:** si hay `label_id`, cada conversación de campaña también recibe esa etiqueta. Antes de cambiarla se leen sus etiquetas actuales (`GET /conversations/{id}`) y se envían todas juntas, para no quitar las que ya tenía.
- **«Quitar buzón»** deja de mover y etiquetar conversaciones (borra el buzón y la etiqueta de los ajustes).
- Un buzón nuevo **no tiene miembros**: en Superchat hay que agregar a las personas que atenderán las respuestas.

### Cambiar el ID de la plantilla

- **En Nueva campaña:** «¿No aparece? Usa su ID de Superchat» busca una plantilla por su `tn_…`. Sirve si no aparece en la lista o si se acaba de crear.
- **En el detalle de una campaña en curso o en pausa:** **«Cambiar plantilla»** cambia el ID (`POST /api/admin/campaigns/<id>/template`). Los mensajes **pendientes** salen con la nueva y lo ya enviado no cambia. La plantilla nueva debe:
  - ser de Marketing;
  - estar aprobada;
  - tener **el mismo número de comodines**, porque los valores de cada destinatario ya están armados.

  El cambio queda en Auditoría.

### 4. Resultados

- **Estados.** Cada 10 minutos, y con el botón «Actualizar estados», se consulta `GET /analytics/messages?message_ids=…`, de a 100 mensajes. Devuelve entregado, leído, fallido, respondió y clic en botón. El objeto del mensaje de Superchat no trae «entregado»; esta consulta sí. `campaign_apply_statuses` solo avanza el estado y nunca borra una fecha.
- **Webhook.** `message_failed` guarda el motivo de cada fallo.
- **Historial y detalle muestran:**
  - contactos, enviados, entregados, leídos, respondieron y fallidos (por motivo);
  - pendientes;
  - quiénes quedaron fuera al armarla;
  - **ventas después del envío**: reservas del mismo celular hasta 30 días después. Es una señal, no una atribución exacta.
- **Cuota.** Superchat no tiene un endpoint de consumo, así que la cuota del mes la cuenta la base (`campaign_usage`):
  - aceptados hoy y en el mes;
  - entregados en el mes, que es lo que cobra Meta.

## Categorías y políticas (importante)

- **Categorías permitidas.** El constructor acepta plantillas **aprobadas** de **Marketing** o de **Utilidad** (decisión del administrador). Las de Autenticación y las que Meta aún no aprueba nunca salen. Al elegir una de Utilidad, el panel muestra un aviso: Meta solo admite Utilidad para mensajes informativos sobre algo que el cliente ya tiene con la empresa. Si detecta un uso comercial, puede pasarla a Marketing (y cobrarla como tal) o pausarla; si la pausa, el panel también pausa la campaña.
- **Ejemplo: `seguimiento_llegada_san_andres`.** Está en Superchat como «Administración» (Utilidad) y se puede usar en campañas. Úsala para su propósito informativo: confirmar los planes de llegada del cliente. Si sus variables se llaman «Comodín», el constructor las propone igual a partir del texto que tienen antes: «¡Hola, {{1}}» → nombre, «para el {{2}}» → llegada, «desde {{3}}» → ciudad.
- **Límite de Meta por portafolio.** Meta limita cuántas personas distintas se pueden contactar fuera de la ventana de 24 h, por **portafolio de negocio** y en una ventana móvil de 24 h: 250, luego 2.000, 10.000, 100.000 o sin límite. Ese límite se **comparte con las otras marcas** si están en el mismo portafolio. Ajusta el tope diario a ese nivel; lo consultas en WhatsApp Manager.
- **Meta cobra solo lo entregado.** En Colombia, marketing cuesta ≈ US$0,0125 por mensaje, unos US$125 por 10.000. Es un valor aproximado: confírmalo en Superchat → Plan y facturación. Pon allí un tope de presupuesto como red de seguridad.
- **Estrategia recomendada para 10.000 al mes:**
  - 300–450 al día, de lunes a sábado, de 9 a. m. a 7 p. m.;
  - la primera semana, 100–200 al día con los mejores segmentos;
  - máximo una campaña por persona cada 7 días.
- **Consentimiento.** Meta exige autorización previa (opt-in) que nombre a la empresa, y en Colombia rige la Ley 1581 de 2012: autorización previa, expresa y demostrable. Que el asesor legal revise el texto del formulario web y la fuente de cada base antes de usarla.

## Archivos

| Qué | Dónde |
|---|---|
| Base | `supabase/migrations/20261230000000_whatsapp_campaigns.sql` · pruebas `supabase/tests/campaigns_scenarios.sql` |
| Motor (cron, estados, webhook) | `api/campaigns.ts`, `api/_lib/campaigns.ts` |
| API del panel | `api/_lib/admin/campaigns.ts` (rutas en `api/admin.ts`) |
| Cliente de Superchat | `api/_lib/superchat.ts` (`listTemplatesFull`, `messageAnalytics`, `createWebhook` con filtros, `deleteWebhook`) |
| Lógica compartida | `src/lib/campaigns.ts`, `src/lib/spreadsheet.ts` |
| Interfaz | `src/admin/pages/Campaigns.tsx`, `src/admin/campaigns/*` |
| Pruebas | `api/campaigns.test.ts`, `src/lib/campaigns.test.ts`, `src/lib/spreadsheet.test.ts`, `src/admin/campaigns.test.tsx` |
