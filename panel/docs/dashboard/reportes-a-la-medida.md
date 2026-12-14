# Reportes a la medida (PDF de ventas por WhatsApp, uno por «receta»)

Panel → **Configuración → Avisos WhatsApp → Reportes a la medida** (`#/admin/avisos/reportes`, solo administrador).

El [reporte diario de Anuncios](./reporte-diario.md) es uno solo y es interno: trae orígenes, ROAS y leads. Estos son los
demás: el administrador arma los que quiera, cada uno con su nombre, sus productos, lo que lleva, cuándo sale y a quién.
El caso de partida: mandarle a el contacto del proveedor (operadora del parasail) **solo lo que Parasail Cartagena le vendió de parasail**, sin decir de dónde
salieron las ventas.

## Qué cuenta un reporte

- **Ventas de Parasail Cartagena** (web y asesores) de los productos elegidos, por **fecha de venta**: la misma regla del resto del
  panel (`ads_sales_base`: reserva confirmada, reprogramada, con reprogramación pedida o finalizada; hora de Colombia).
- Lo que registran los aliados en Disponibilidad son **cupos sin precio**: nunca se suman a las ventas. Solo aparecen, si el
  reporte lo pide, como cupos de una salida (bloque «Ocupación»).
- **Nunca** lleva de dónde salió una venta (anuncios, orígenes, leads) ni datos de los clientes (nombres, celulares, hoteles).
  No es una opción que se pueda encender: la función de la base no los devuelve.

## La receta de cada reporte

| Campo | Qué es |
| --- | --- |
| **Nombre** | Título del PDF y variable `{{2}}` del mensaje. Ej.: «Ventas de Parasail · el dueño». |
| **Productos** | Parasail, «Otros planes» (lo que no es de los tres) o cualquier combinación. Sin elegir = todos. |
| **Qué lleva** | Ayer · El mes (con el mes pasado a la misma fecha) · Día por día · Por producto · Próximas salidas (7 días) · Ocupación de cada salida (cupos de aliados y libres; va dentro de «Próximas salidas»). |
| **Valores** | *Sin valores* (por defecto: ni siquiera salen de la base) · *Precio de venta* (neto de descuentos) · *Valor a pagar* (lo del proveedor, `bookings.commission_cop`). |
| **Cuándo sale** | Días de la semana y hora (hora de Colombia). Informa el día anterior completo. |
| **Plantilla** | ID de la plantilla de Superchat. Vacía = el reporte se puede armar y ver, pero no sale. |
| **Enlace en vivo** | El PDF trae un botón que abre la página privada de cada contacto (ver abajo). |
| **Contactos** | Los números de **ese** reporte. Un número puede estar en varios; pausarlo en uno no lo pausa en otro. |

Con «Valor a pagar», si alguna venta del mes no tiene tarifa de proveedor, «Qué diría hoy» lo avisa (cuenta como $ 0 en el
reporte): la tarifa se carga en **Proveedores**.

En cada tarjeta: **Editar**, **Ver el PDF de ayer**, **Qué diría hoy** (los números del PDF sin abrirlo), **Enviar ahora**
(no cambia el envío automático del día), **Probar** (a un solo contacto, aunque esté pausado) y **Borrar**.

## La plantilla de WhatsApp (una sola para todos)

Se crea una vez en Superchat. El cuerpo no dice qué trae el PDF, así que los reportes se pueden cambiar sin volver a pedir
aprobación. Tampoco invita a responder: es un reporte, no una conversación. El texto también está en la pantalla, con un botón para copiarlo.

- **Nombre:** `reporte_ventas_aliado` · **ID en Superchat:** `tn_…` · **Categoría:** Utilidad · **Idioma:** Español
- **Encabezado:** Documento (PDF) · **Pie:** `Parasail Cartagena · Reporte automático` · **Botones:** ninguno
- **Cuerpo:**

  ```
  ¡Hola {{1}}! 🪂 Ya salió tu reporte «{{2}}», con corte al {{3}}.

  Va en el PDF adjunto. Mensaje automático.
  ```

- **Variables** (las llena el sistema): `{{1}}` nombre del contacto · `{{2}}` nombre del reporte · `{{3}}` fecha
  («dom 8 nov»). Ejemplos para la revisión: «el contacto del proveedor», «Ventas de Parasail · el dueño», «dom 8 nov».
  `{{2}}` es el nombre que se le puso al reporte, no el producto: por eso va entre comillas en el mensaje.

Ya está creada en Superchat y un reporte nuevo trae su ID puesto (o el del último reporte, si ya hay alguno). Mientras Meta no
la apruebe, los reportes se pueden armar y ver, pero WhatsApp no deja enviarla: la tarjeta de cada reporte muestra su estado.

## Enlace en vivo (`/r/<enlace>`)

Con el interruptor encendido, cada contacto recibe **su** PDF con un botón «Ver en vivo»: abre una página privada con los
mismos bloques del reporte, al día, donde puede ver ayer, hoy u otro día (hasta 62 días atrás). Se actualiza sola cada 5 minutos.

- **Sin usuario ni contraseña:** el enlace es la llave. Es el id del contacto + una firma del servidor (HMAC); **no se guarda
  en la base**, así que una copia de la base no sirve para abrir reportes.
- **Deja de abrir** al pausar o quitar el contacto, al apagar el enlace del reporte o al **renovarlo** (botón ↻ del contacto:
  el anterior muere y el nuevo llega en el próximo PDF). A un enlace muerto, inventado o retocado se le responde lo mismo.
- La página no se indexa, no manda la dirección a otros sitios y no carga Pixel ni Analytics. Solo lectura.
- Devuelve exactamente lo que el reporte tiene configurado: sin valores si el reporte no los muestra.
- **Variables de entorno:** usa `SITE_URL` (ya existe) para armar la dirección y `REPORT_LINK_SECRET` para firmar. Si esta
  última no está, se deriva de un secreto que ya existe solo en el servidor; **conviene crearla** (una cadena larga al azar)
  para poder rotarla sin tocar nada más. Cambiarla invalida todos los enlaces (los nuevos llegan en el siguiente PDF).

## Cómo funciona

- **Base** (`supabase/migrations/20261225000000_custom_reports.sql`, copia para pegar en Supabase en
  [`aplicar-reportes-a-la-medida.sql`](./aplicar-reportes-a-la-medida.sql)): tablas `custom_reports` y
  `custom_report_recipients` (RLS: solo el administrador) y la función `custom_report_data(reporte, día)`, que **lee la receta
  de la tabla** (quien llama no puede pedir más de lo configurado). Solo agrega; es idempotente.
- **Envío:** la tarea programada que ya existe (`/api/ads-report`, cada hora al minuto 15) revisa también estos reportes.
  Cada uno sale una vez en sus días, desde su hora. Van primero y nunca frenan al de Anuncios; uno que falla no frena a los
  demás y deja el error a la vista en su tarjeta. No hay una tarea nueva en Vercel.
- **Código:** `src/lib/customReport.ts` (receta, datos y vista: compartido por servidor, panel y página en vivo) ·
  `api/_lib/custom-report.ts` (envío, tarea y enlace) · `api/_lib/custom-report-pdf.ts` (PDF) ·
  `api/_lib/admin/custom-reports.ts` (rutas del panel) · `api/report-view.ts` (enlace en vivo) ·
  `src/admin/pages/CustomReports.tsx` (pantalla) · `src/reporte/ReportPage.tsx` (página en vivo).
- **PDF:** mismo lienzo y marca que el de Anuncios (`api/_lib/report-canvas.ts`). Los bloques se acomodan solos; la tabla de
  salidas se parte entre páginas si no cabe. Un reporte de un producto cabe en una página.

## Puesta en marcha

1. Aplicar la migración (Supabase → SQL Editor → pegar `docs/dashboard/aplicar-reportes-a-la-medida.sql`).
2. Crear el reporte en el panel y revisar «Ver el PDF de ayer» y «Qué diría hoy».
3. Esperar a que Meta apruebe la plantilla (ya está creada y su ID viene puesto en cada reporte nuevo).
4. Agregar los contactos, **Probar** con uno propio y encender.
5. (Opcional) Crear `REPORT_LINK_SECRET` en Vercel y encender el enlace en vivo.

## Pruebas

- Base: `supabase/tests/custom_reports_scenarios.sql` (qué cuenta, valores, salidas, ocupación, sin datos personales, permisos).
- Servidor: `api/custom-report.test.ts` (tarea programada, enlace en vivo, rutas del panel y PDF).
- Interfaz: `src/admin/customReports.test.tsx` y `src/reporte/ReportPage.test.tsx`.
