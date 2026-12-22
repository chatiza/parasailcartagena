# Cotizaciones interactivas

**Dónde:** panel → *Nueva venta* → **Cotizar** (asesor y administrador). La lista está en *Reservas → Cotizaciones*.

## Flujo

```
Asesor arma la cotización ──► «Guardar y enviar» (Superchat, 4 mensajes: presentación con el enlace, PDF, pregunta y abono) ──► el cliente la abre (queda «Vista»)
                                                         │
             ┌───────────────────────────────────────────┴──────────────────────────────┐
   Paga en línea (Bold, desde el enlace)                         Paga por transferencia / Nequi / efectivo
             │                                                                          │
   webhook de Bold (referencia cot-<id>)                     el asesor pulsa «El cliente pagó · convertir en venta»
             └────────────────────────► SE CONVIERTE EN VENTA ◄───────────────────────────┘
                     una reserva confirmada por producto (mismo group_id) + el pago en el ledger
                     + confirmación por WhatsApp al cliente, aviso al asesor y fila en la hoja (igual que una venta manual)
```

## Enviar por WhatsApp (un clic, por la API, en 4 mensajes)

- En *Cotizar*, el botón principal es **Guardar y enviar**: guarda la cotización, abre su ficha y el envío por **Superchat** arranca solo; *Guardar* la guarda sin enviarla. En la ficha, **Enviar cotización** hace lo mismo. Es el **único** botón de WhatsApp (no hay enlace que abra el chat para pegar el mensaje a mano). Siguen *Copiar enlace*, *PDF* y *Vista previa*.
- **Sin plantilla** (la conversación con el cliente ya está abierta), salen **4 mensajes, en este orden y uno a la vez**. Textos aprobados (`src/lib/quotes.ts`), sin emojis; no repiten lo que ya dice el PDF (ni saludo, ni nombre, ni precios):
  1. *Ya tengo todo listo para ti. / Aquí tienes el enlace para revisar tu propuesta: / <enlace de la cotización>* — WhatsApp le muestra la **vista previa de marca** del enlace (ver abajo).
  2. El **PDF** como archivo adjunto real, sin texto, llamado `Cotizacion-0007.pdf` (sin «COT»: el nombre ya dice que es una cotización).
  3. *¿Prefieres reservar directamente desde nuestra página web o te ayudo por aquí?*
  4. *Puedes asegurar tu cupo con solo el 20% de abono.* (el 20 % es `DEPOSIT_PERCENT`, el abono que cobra «Reservar» en la web).
- **Etiquetas en Superchat:** en cuanto le llega el PDF (mensaje 2, «Enviar solo el PDF» o la plantilla con PDF), la conversación del cliente recibe **Cotizacion** (`SUPERCHAT_LABEL_QUOTE_SENT`, por defecto `la_…`) y la etiqueta del **tour cotizado** (Parasail `SUPERCHAT_LABEL_CABALGATA`, Parasail `SUPERCHAT_LABEL_PADDLE`, Parasail `SUPERCHAT_LABEL_VELERO`; por defecto las de la carpeta de productos de Parasail Cartagena), sin quitarle las que ya tenga. Un producto sin experiencia (p. ej. transporte) no lleva tour. Si Superchat no deja etiquetar, el envío sigue y queda el aviso en *Errores de integración*. Vacía = sin esa etiqueta.
- **Al comprar** (pago en línea aprobado, venta manual, cotización convertida, «todo en la actividad» confirmado o el pago recibido por el guía): la confirmación al cliente le **quita Cotizacion, Pago pendiente y Potencial** (`SUPERCHAT_LABEL_PENDING_PAYMENT`, `SUPERCHAT_LABEL_PROSPECT`) y le pone **Confirmada** (`SUPERCHAT_LABEL_CONFIRMED`) y la etiqueta del **tour que compró**. Las demás etiquetas (p. ej. otro tour que también se le cotizó) se quedan. Si no se le pudo mandar la confirmación (sin celular ni chat), sus etiquetas no cambian.
- **Cliente que solo tiene usuario de WhatsApp** (escribe sin mostrar su número): la cotización se le envía por su chat de Superchat (`quotes.wa_handle_id`, `ch_…`). Se toma de la cotización, del potencial desde el que se hizo o se busca en Superchat por su usuario (y queda guardado). Si Superchat no lo encuentra (su búsqueda por usuario no siempre responde), la ficha muestra **«Conecta su chat de Superchat»**: el asesor pega el enlace de la conversación (o el id `cv_…`/`ct_…`); solo se acepta un chat del WhatsApp de Parasail Cartagena, y si Superchat tiene su celular también queda en la cotización. Desde ahí salen por ese chat la cotización, el PDF, las plantillas y la confirmación de la compra.
- **Ritmo y orden:** después de cada mensaje el servidor espera a que WhatsApp lo confirme (estado `sent`; hasta 8 s un texto y 20 s el PDF, que tarda más en subir) y el panel deja **3 segundos** antes del siguiente. Así nunca llega un mensaje antes que el anterior y la conversación se siente natural. El envío completo toma unos 15 segundos y sigue aunque el asesor cambie de pantalla en el panel.
- **Progreso en la ficha:** *Enviando presentación… → Enviando PDF… → Enviando pregunta de reserva… → Enviando información del abono… → Envío completado*, con los 4 mensajes marcados (listo, saliendo, pendiente o no salió). «Envío completado» solo aparece cuando salieron los 4.
- **Si un mensaje no sale:** la ficha dice cuál (*No salió el PDF*) y por qué, y el botón pasa a **Completar envío**: retoma ese mismo envío desde el mensaje que faltó, **sin repetir** los que ya salieron. Si se cierra la pestaña a mitad, al abrir la ficha se ve el envío a medias (hasta 12 h) y se completa igual.
- **Sin mensajes repetidos:** Superchat no tiene llave de idempotencia, así que cada envío queda en la base paso por paso (`quote_wa_sends`, escrita solo por el servidor con `quote_wa_step`): un paso que ya salió no se reenvía; uno que Superchat aceptó pero no confirmó se revisa en vez de reenviarse; dos clics, dos pestañas o dos asesores no mandan lo mismo dos veces; un envío nuevo dentro del minuto siguiente a uno completo se rechaza (doble clic).
- **Regla de WhatsApp (ventana de 24 h):** un mensaje sin plantilla solo llega si el cliente escribió en las últimas 24 h. Superchat responde **409 «Plazo de conversación cerrado»** al instante (antes la ficha lo mostraba mal como «Superchat no lo aceptó»), o a veces lo acepta y WhatsApp lo rechaza segundos después (`sending_failed`). En los dos casos la ficha dice *«El cliente no ha escrito en las últimas 24 h. Pídele que te escriba y reintenta.»* Otro 409 (dos mensajes casi a la vez) se reintenta una vez; 429 = Superchat ocupado.
- Queda constancia: solo cuando salen los 4 la cotización queda *Enviada* (`sent_at`, `wa_sent_at`, `wa_sends`); en *Auditoría → Errores de integración* (fuente `whatsapp`) cada envío completo y cada mensaje que no salió (*paso N de 4*, con el motivo). No se envía una cotización vendida, anulada, pagada en línea o vencida (extiende la vigencia primero).
- Un panel abierto desde antes de publicar (sin recargar) sigue funcionando: el servidor manda los 4 seguidos en un solo llamado.

### Enviar con plantilla (cliente que no ha escrito en 24 h)

Sin plantilla, WhatsApp no deja escribirle a quien no escribió en las últimas 24 h. Para ese caso, la tarjeta *Enviar al cliente* tiene
**«¿No te ha escrito en 24 h? Enviar con plantilla (PDF)»** y, si el envío normal falla por eso, el botón destacado **Enviar con plantilla
(PDF)** (junto a *Reactivar chat*). Con reconfirmación. Sale **un solo mensaje**, la plantilla `cotizacion_pdf`: el PDF de la cotización
como encabezado, su nombre y el plan, y el botón **Ver mi cotización** al enlace (donde paga). Queda *Compartida* y con la etiqueta de
cotización enviada, como el envío normal. Solo con la plantilla aprobada; respeta «no contactar». Texto y botón en
`docs/whatsapp-plantillas.md` (4e). Endpoint `POST /api/admin/quotes/:id/send-template` (`api/_lib/admin/quoteTemplate.ts`); migración
`20270209000000_quote_pdf_template.sql`.

### Enviar solo el PDF (cliente con quien ya se conversa)

Cuando el cliente ya compró y se le cotiza otra cosa (o ya se está hablando con él), no tiene sentido repetirle la presentación, la pregunta de reserva y el abono. Para eso:

- En *Cotizar*: **Guardar y enviar solo el PDF** (debajo de *Guardar*). Guarda, abre la ficha y manda **solo el PDF** como archivo adjunto, sin texto.
- En la ficha: **Enviar solo el PDF**, debajo de *Enviar cotización*.
- El asesor le escribe a mano en Superchat lo que quiera decirle. La ficha confirma *«PDF enviado. Escríbele al cliente lo que quieras decirle.»*
- Queda como **Compartida** (`sent_at`) y la conversación recibe la etiqueta de cotización enviada, igual que el envío completo. No cuenta como envío en 4 mensajes (`wa_sends`).
- Mismas reglas: no se manda si está vencida, anulada o pagada en línea; fuera de la ventana de 24 h lo dice y ofrece *Reactivar chat con plantilla*. Mismo endpoint que el PDF de una vendida (`POST /api/admin/quotes/:id/send-pdf`), sin migraciones.

### Vista previa del enlace (WhatsApp)

Cada pieza cumple una función y no repite a las otras: la **imagen** llama la atención y es la marca; el **título** identifica a Parasail Cartagena; la **descripción** despierta interés por el viaje; el **mensaje 1** entrega el enlace; el **PDF** trae el detalle, precios y condiciones; el **mensaje 3** invita a elegir cómo reservar y el **mensaje 4** recuerda el abono. Una prueba (`src/lib/quotes.test.ts`) impide que vuelvan frases como «tu cotización está lista», «consulta los detalles», «revisa tu cotización» o «reserva en línea», y que una frase se repita entre la vista previa y los mensajes.

Al compartir `/cot/<código>`, WhatsApp muestra la imagen `public/og-parasail-cotizacion-v2.jpg`, el título *Tu vuelo | Parasail Cartagena*, la descripción *Cartagena se vive desde el cielo.* y el dominio *parasailcartagena.com*. Las etiquetas Open Graph y Twitter están en el HTML inicial (`cotizacion.html`; la URL absoluta de la imagen la pone `vite.config.ts` con `VITE_SITE_URL`), así que WhatsApp las lee sin JavaScript. Es la misma para todas las cotizaciones y no lleva datos del cliente. **Sin `og:url` a propósito:** la misma página sirve todas las cotizaciones; una URL fija haría que WhatsApp/Facebook las trataran como una sola. WhatsApp guarda la vista previa de cada enlace: los enlaces nuevos ya salen con la imagen nueva; para cambiarla otra vez, subir el número del archivo (`-v3`).

**Por qué la imagen es cuadrada:** en los mensajes que salen por la API (Superchat), WhatsApp no muestra la vista previa grande sino un **cuadro pequeño a la izquierda**, recortando el centro de la imagen y con poca resolución. Por eso es de 600×600: el logo de Parasail arriba, «Cartagena se vive desde el cielo.» y la foto del vuelo. La v2 (diciembre de 2026) trae el **logo nuevo**. `twitter:card` es `summary` (cuadrada).
- El celular se normaliza como en Campañas (`3001234567` → `+573001234567`). Usa `SUPERCHAT_API_KEY` y `SUPERCHAT_CHANNEL_ID` (ya configuradas).

## Eliminar una cotización

- **Eliminar** en la ficha: el administrador, o el asesor que la creó. Pide motivo (atajos: *El cliente pagó por la web*, *Cotización duplicada*, *Se hizo por error*), que queda en **Auditoría**. La cotización sale de la lista y su enlace deja de abrir.
- No se puede eliminar una **vendida**, una con **pago en línea**, ni una cuyo link de Bold se abrió hace **menos de 35 min** (el cliente podría estar pagando: mejor anularla; si paga, vuelve sola a «Pagó en línea»). Si aun así llegara un pago de una eliminada, queda como error en *Errores de integración* para revisarlo en Bold.
- **El cliente pagó por la web:** la ficha de una cotización abierta revisa (mismo celular, misma actividad y fecha, con la regla de duplicados de *Nueva venta*) si ya hay una **reserva web pagada**; si la hay, avisa *«El cliente ya pagó … por la web (ref. …)»* con el botón **Eliminar cotización**. Para sacarla del seguimiento sin borrarla, **Anular** sigue disponible.

## Visitas del cliente

«Vista por el cliente» y *la abrió N veces* cuentan solo la **primera carga** de la página del cliente. No cuentan: *Ver como cliente* desde el panel (abre `…?vista=equipo`), las recargas automáticas mientras se confirma un pago al volver de Bold, ni el PDF (`/api/quote?…&track=0`).

Tampoco cuenta cuando el enlace se abre **desde la red del equipo que trabajó esa cotización**: al crearla o editarla (`save_quote`) y al enviarla desde el panel (`send`, `send-pdf`, `send-template`), el servidor anota la huella de la red del asesor (SHA-256 con sal de la IP; en IPv6, de sus primeros 64 bits, porque el computador cambia solo la otra mitad). Si después el enlace se abre desde esa red (por ejemplo, el asesor lo toca en su chat de WhatsApp en el mismo computador), no suma visita ni la vuelve «caliente». Es por cotización: la red de un asesor no afecta las cotizaciones de otro. Si el cliente está en la misma red (en la oficina, con el wifi del asesor), sus aperturas tampoco se cuentan. Código: `api/_lib/quoteTeamIp.ts`. Base: `docs/dashboard/aplicar-aperturas-sin-contar-al-equipo.sql` (tabla `quote_team_ips`, solo del servidor); sin aplicarla, todo sigue contando como antes.

## Enlaces (cortos y de marca)

- Cotización en línea: `https://parasailcartagena.com/cot/k7p2qx9m` («cot» de cotizada: sin la palabra completa, más corto; en minúscula, más fácil de leer)
- PDF: `https://parasailcartagena.com/cot/k7p2qx9m.pdf`
- El código se guarda en mayúscula y se lee sin importar mayúsculas o minúsculas: `/cot/K7P2QX9M` abre lo mismo.
- Los enlaces que ya se enviaron siguen abriendo: `/cotizacion/<código>` (8 o 10 caracteres) y `/q/<64 caracteres>`.

El código tiene 8 caracteres al azar (sin 0/O ni 1/I, para dictarlo sin confusión; 32^8 ≈ 1,1 billones de combinaciones, y el servidor frena por IP a quien pruebe muchos). Los códigos de 10 de las cotizaciones anteriores siguen abriendo. El botón PDF del panel usa el mismo enlace: nada dice «api» ni «admin». Los enlaces largos de antes (`/q/<64 caracteres>`) siguen abriendo.

## Qué se puede cotizar (módulo de productos abierto)

- **Productos del catálogo** (*Proveedores → Productos*): toman nombre, precio por persona y horarios. El nombre se puede cambiar para el cliente (en **Personalizar**, junto con la foto y «qué incluye»; plegado porque es opcional).
- **Cualquier otro producto o servicio** («Otro producto o servicio…»): hotel, traslado, paquete, tour de otro destino… con nombre, qué incluye y precio.
- Cada producto, en este orden: **¿Qué día es la actividad?** (los próximos 7 días a un toque, *Otra fecha* para cualquier día, o **Por definir** si el cliente aún no sabe; para venderla sí se necesita) y horario, adultos / niños / infantes (gratis), **precio por persona o precio fijo** y descuento.
- **La fecha no se puede olvidar:** un producto sin fecha y sin *Por definir* no deja guardar; su línea del acordeón dice *Falta la fecha* y el bloque se ve en ámbar.
- Hasta 20 productos por cotización, en el orden que se quiera. En el armador se ve uno abierto a la vez (acordeón): los demás quedan como una línea con su fecha, personas y valor, y se abren al tocarlos.
- **Venderle otra cosa al mismo cliente:** en la ficha, *Otra cotización para este cliente* abre *Cotizar* con sus datos ya puestos.

## Fotos de los productos

- Cada producto del catálogo tiene su foto (*Proveedores → Productos* → **Subir foto** / **Cambiar foto** / quitar). Solo el administrador.
- El navegador la achica (lado mayor 1.200 px) y la convierte a JPG antes de subirla; acepta JPG, PNG o WebP del celular o el computador.
- Se guarda en Supabase Storage (bucket público `product-photos`) y se muestra desde nuestro dominio: `https://parasailcartagena.com/fotos/<archivo>.jpg` (regla en `vercel.json`).
- Parasail arrancan con las fotos de la web (`public/photos/*-700.jpg`).
- Sale en el enlace del cliente y en el PDF como **foto a la izquierda** de cada producto. En el PDF la foto es cuadrada, con las esquinas redondeadas como las tarjetas, y su tamaño se ajusta al espacio: con pocos productos hasta 76 pt de lado (más grande se come la tarjeta y no combina; se probó 112) y con muchos vuelve a la miniatura de siempre (62 pt), para que la cotización quepa en una hoja.
- **Foto propia al cotizar (asesor o administrador):** en *Cotizar*, cada producto tiene «Foto (opcional)». Un producto **libre** (hotel, traslado, paquete) puede llevar la suya; uno del **catálogo** usa la del catálogo o una propia **solo en esa cotización** (p. ej. la habitación exacta), con «Usar la del catálogo» para volver. Se sube como `/fotos/q-….jpg` y no se borra al cambiarla (una cotización ya enviada la sigue mostrando).
- Si una foto no carga, el PDF sale igual sin esa foto.

## Qué incluye y punto de salida (PDF)

Si la cotización (o la reserva) lleva el vuelo (un producto con «Parasail» en el nombre), debajo de los productos sale una tarjeta con lo que incluye el plan, lo que no incluye, el **Muelle de los Pegasos** y un botón *Ver en el mapa*. Los textos están en `src/lib/parasailPlan.ts` y son los mismos de la web (`src/config/site.ts` del sitio): si cambian, se cambian en los dos. En una cotización larga que por esa tarjeta pasaría a otra hoja, sale la versión corta, en pocas líneas.

## Lo que trae el PDF al final

- **Encabezado de marca** (como la página del enlace): el logo oficial (sticker) a la izquierda, la cinta con el código (COT-0042 o N.º 0042), el título, «Parasail Cartagena · fecha» y el cangrejo a la derecha. El pie de cada hoja queda solo con el código y la fecha (el logo ya va arriba).
- **Hoja ordenada:** si sobra espacio, las tarjetas se separan un poco más (hasta 16 pt) y el contacto de la empresa va abajo, al pie de la hoja, como un membrete. Nada queda amontonado arriba con la hoja vacía.
- **Pago seguro:** debajo del botón «Ver y pagar en línea», un candado con «Pago 100 % seguro en línea: tarjeta, PSE o Nequi» (sin nombrar la pasarela: vale para Bold y Wompi).
- **Así confirmas tu reserva** (solo si la cotización está abierta y tiene su enlace): 1. *Paga el abono* (o *Paga el total*, *Paga la reserva* en «Solo comisión», *Confirma tu asistencia* en «Todo en la actividad»), 2. *Recibe tu confirmación* por WhatsApp, 3. *Vive Cartagena*.
- **Quién la emite:** Parasail Cartagena (razón social y NIT solo si se configuran LEGAL_NAME y LEGAL_NIT), con el WhatsApp comercial (+57 300 132 5957), la web y el Instagram (la cuenta de INSTAGRAM_HANDLE). Se cambian en `COMPANY` de `api/_lib/quote-pdf.ts`.
- Los dos van solo si caben en la última hoja: nunca agregan una hoja. Primero el contacto, después los pasos.
- **Descuento:** debajo del precio del producto, una ficha verde **AHORRAS $40.000** (en el PDF y en el enlace del cliente).

## El PDF de la reserva (cuando ya pagó)

Cuando la cotización se vende, el PDF ya no es la cotización: es el **comprobante de la reserva** (`Reserva-0042.pdf`, «Tu reserva», «N.º 0042»).
En vez de «Para / Vigente hasta» lleva un **sello** con el chulo, a nombre de quién está, el número de la reserva y quién lo atiende, y en
vez de «Así confirmas tu reserva», **Lo que sigue** (1. pagar el saldo al guía o «Todo pagado», 2. guardar el comprobante, 3. cambios o dudas por WhatsApp).
Hay dos versiones:

- **Con saldo** (pagó el abono): tarjeta verde clara, «¡Reserva confirmada!», «Saldo pendiente: $X» y en el total ABONADO y saldo.
- **Pagada al 100 %:** tarjeta verde fuerte, «¡Reserva pagada!», «Pagada al 100 %: no tienes saldo pendiente», TOTAL PAGADO con la ficha
  **PAGADO 100 %**. El enlace del cliente también lo dice: «¡Tu reserva está pagada!».

Es el PDF que le llega al cliente al tocar «Confirmar reserva» (`api/_lib/reservationPdf.ts`) y el que manda el asesor desde la ficha. Lo
abonado y el saldo salen en vivo de sus reservas.

## Vigencia y pago

- **Vigencia automática:** en una cotización nueva, 3 días **o hasta el día de la primera actividad si es antes** (no tiene sentido pagarla después del tour). Atajos: *Hoy*, *Mañana*, *En 3 días*, *En 1 semana* y *Día de la actividad*, o cualquier fecha. Al elegir una deja de ser automática. Si vence después de la actividad, avisa con *Que venza ese día*. Después de la vigencia el cliente la ve *vencida* y no puede pagarla en línea.
- **Al editar una cotización vencida** no deja guardar hasta elegir una vigencia nueva (*La vigencia ya pasó*).
- **Para confirmar paga:** todo, o un abono. *Un abono* arranca en el **20 %** (el de la web); 30 / 50 % o el valor que se escriba. Con un porcentaje elegido, el abono **se recalcula solo** al cambiar productos, personas, precios o descuentos, también al editar una guardada (si su abono es justo 20, 30 o 50 % del total); una cifra escrita a mano queda fija. Es lo que cobra el link de Bold.
- **Nota para el cliente** (sale en el PDF y el enlace) y **nota interna** (solo el equipo): botones que se abren al usarlos.

## Antes de enviar

- Lista con lo que falta (no deja guardar), avisos y lo que ya está: **cliente**, **cada producto con su fecha**, **vigencia** y **pago**. Cada punto lleva al campo donde se arregla (abre el producto si está cerrado).
- **Celular:** la barra del total queda fija abajo con el total, el abono, *Vence …* y un botón **Falta …** que lleva a lo pendiente; la lista y los botones van al final.
- **Computador:** el formulario a la izquierda y, fijo a la derecha, el total, la lista y los botones de guardar y enviar.

## Estados

| Estado | Qué significa |
|---|---|
| Abierta | Creada, aún sin abrir por el cliente |
| Vista por el cliente | El cliente abrió el enlace (se cuentan las veces y la última) |
| Vencida | Pasó la vigencia sin venderse |
| **Pagó en línea · por confirmar** | El cliente pagó con Bold pero la venta no se pudo crear sola: ya no había cupo, **la habían anulado** mientras pagaba (vuelve sola de «Anuladas» a esta pestaña, con el motivo a la vista) o **pagó otro valor** (el asesor cambió el abono después de que el cliente abrió el link viejo). El pago **no se pierde**: queda en la cotización y el asesor la convierte con ese mismo pago. No se puede editar, anular ni eliminar. También queda el error en *Auditoría → Errores de integración*. |
| Vendida | Ya es venta: la ficha enlaza cada reserva |
| Anulada | Con motivo; se puede reabrir |

## Abonado y saldo en el PDF y el enlace

Cuando la cotización ya es venta, el PDF y el enlace muestran **Abonado** y **Saldo pendiente** (o «¡Pagado completo!») en vez de «Para confirmar». Se calculan **en vivo** con los pagos de sus reservas: el abono de la conversión (transferencia, Nequi, Bold), los abonos o el saldo que se registren después y los reembolsos. Los pagos «por verificar» también cuentan (el cliente ya pagó). Así, cada vez que se descarga el PDF sale al día.

**Vendida, el documento ya es la reserva, no una cotización:** el PDF se titula *Tu reserva*, el código sale como **N.º 0013** (sin «COT-»), el botón dice *Ver mi reserva en línea*, la nota legal ya no habla de vigencia, el pie dice *Reserva N.º 0013* y el archivo se llama **`Reserva-0013.pdf`** (al enviarlo y al descargarlo). La página del cliente también muestra *N.º 0013* y su botón de WhatsApp pregunta por «mi reserva N.º 0013». Mientras es cotización, todo sigue igual (`Cotizacion-0013.pdf`, *COT-0013*). Regla única: `quoteRef` y `quotePdfName` en `src/lib/quotes.ts`.

### En la ficha de una cotización vendida

- El recuadro azul dice **Abonado** (lo pagado en sus reservas, en vivo: abonos posteriores incluidos) y el **Saldo** (o *Pagado completo*), en vez de *Paga para confirmar*. No se muestra *Vigente hasta* (ya no aplica).
- Al pie: **Enviar PDF** y **PDF**, a todo el ancho en el celular. *Enviar PDF* es **opcional** (lo decide el asesor): le reenvía al cliente por WhatsApp **solo el PDF actualizado** (con lo abonado y el saldo, `Reserva-0008.pdf`), como archivo adjunto y sin texto; no repite los 4 mensajes ni toca la venta (`POST /api/admin/quotes/:id/send-pdf`). Si la conversación de 24 h está cerrada, lo dice. Queda en *Errores de integración* (fuente `whatsapp`) si sale o no.

## Ningún pago de Bold se pierde

`quote_paid_online` (solo el servidor) decide qué hacer con cada pago aprobado, siempre en una transacción:

| Caso | Qué pasa |
|---|---|
| Abierta, valor del link vigente | Se convierte en venta (lo normal). |
| Mismo pago repetido (Bold reintenta, o el aviso y la consulta a Bold ven el mismo) | Nada: no cuenta doble. |
| **Ya vendida a mano** y llega otro pago (p. ej. se convirtió con abono 0 y el cliente pagó el link que tenía abierto, o pagó por transferencia y además por Bold) | Queda en sus reservas como pago de Bold **«por verificar»**, repartido como en la conversión. El administrador lo **aprueba** si es un abono o lo **rechaza** y reembolsa en Bold si es un pago doble (si ya estaba todo pagado, no deja aprobarlo). Error en *Errores de integración*. |
| **Anulada** mientras el cliente pagaba | Vuelve a abierta como *Pagó en línea · por confirmar*; el cliente ve *«¡Recibimos tu pago!»*. |
| **Otro valor** que el del link vigente | Se guarda como *Pagó en línea · por confirmar* (no se vende sola). |
| Un **segundo** pago distinto sobre una ya pagada sin convertir | No se suma; error para revisarlo en Bold. |
| Cotización **eliminada** | Error para revisarlo en Bold. |

**Conciliación:** si el aviso de Bold no llega, la tarea de cada 5 minutos (`/api/expire-bookings` → `reconcileQuoteLinks` en `api/_lib/quote-payments.ts`) consulta en Bold el link guardado de cada cotización (de 2 min a 2 h de creado, sin pago registrado) y, si está **PAGADO** y cuadra (mismo link, referencia `cot-<id>`, no es de pruebas en producción), lo registra igual que el aviso, con sus confirmaciones.

## Reglas de dinero

- El pago se **reparte** entre las reservas en proporción al valor de cada producto (la suma da exacto).
- Pago registrado por un **asesor** → queda *por verificar* (igual que la venta manual); por el **administrador** → aprobado. Pago en línea → aprobado (Bold).
- La venta queda **a nombre del asesor que cotizó** (comisiones y reportes), con canal WhatsApp o llamada y la nota `COT-0001 · …` en cada reserva.
- Los cupos se validan al convertir (inventario único): si no cabe, no se crea nada.

## Puesta en marcha

1. Aplicar en Supabase, en orden: `20270102000000_quotes.sql` (copia: `docs/dashboard/aplicar-cotizaciones.sql`), `20270103000000_quote_short_links.sql` (copia: `docs/dashboard/aplicar-enlaces-cortos-de-cotizaciones.sql`) `20270104000000_product_photos.sql` (copia: `docs/dashboard/aplicar-fotos-de-productos.sql`; crea el bucket de fotos) `20270106000000_quote_item_photos.sql` (copia: `docs/dashboard/aplicar-fotos-propias-en-cotizaciones.sql`) `20270107000000_quote_paid_balance.sql` (copia: `docs/dashboard/aplicar-abonado-y-saldo-en-cotizaciones.sql`) `20270112000000_quote_safe_payments_send_delete.sql` (copia: `docs/dashboard/aplicar-cotizaciones-envio-whatsapp-y-pagos-seguros.sql`: pagos que no se pierden, eliminar y constancia del envío por WhatsApp), `20270113000000_quote_wa_send_steps.sql` (copia: `docs/dashboard/aplicar-envio-cotizacion-en-4-pasos.sql`: el envío en 4 mensajes paso por paso; **esta va ANTES de publicar el sitio**, el panel nuevo la usa para enviar) y `20270114000000_quote_short_code_8.sql` (copia: `docs/dashboard/aplicar-codigo-de-8-en-cotizaciones.sql`: código de 8 caracteres; **esta va DESPUÉS de publicar el sitio** que acepta códigos de 8, o los enlaces nuevos no abren hasta publicar). Idempotentes, en una transacción; no modifican datos existentes (la segunda solo le pone su código corto a las cotizaciones que ya hay; la última solo reabre las anuladas que ya tuvieran un pago en línea). **Antes de publicar el panel**: el panel nuevo lee el código corto y las columnas del envío por WhatsApp (`wa_sent_at`, `wa_sends`).
2. Variables (ya existen): `SITE_URL` (para el enlace del cliente), `BOLD_API_KEY` / `BOLD_SECRET_KEY` (sin ellas el cliente ve la cotización y el PDF, pero no el botón *Pagar*), `SUPERCHAT_API_KEY` / `SUPERCHAT_CHANNEL_ID` (para enviarla por WhatsApp). El webhook de Bold es el mismo (`/api/bold-webhook`). No hace falta crear ninguna plantilla de WhatsApp.
3. Publicar el panel. Las reglas `/cot/<código>` (página), `/cot/<código>.pdf` (PDF) y las de los enlaces de antes (`/cotizacion/<código>`, `/q/:token`) están en `vercel.json`.

## Código

- Base: `supabase/migrations/20270102000000_quotes.sql` (y las que la amplían, hasta `20270114000000_quote_short_code_8.sql`; envío por pasos en `20270113000000_quote_wa_send_steps.sql`) · pruebas `supabase/tests/quotes_scenarios.sql`.
- Servidor: `api/quote.ts` (enlace, PDF y link de pago del cliente), `api/_lib/quotes.ts` (pago en línea: `applyQuotePayment`), `api/_lib/quote-payments.ts` (efectos del pago y conciliación con Bold), `api/_lib/quote-pdf.ts`, `api/_lib/admin/quotes.ts` (ficha, PDF y **envío por WhatsApp en 4 pasos** del panel; el panel lo maneja en `src/admin/quotes/send.ts`); envío en `api/_lib/superchat.ts` (`sendText`, `sendMedia`, `messageStatus`); RPC en `api/_lib/admin/handlers.ts`; pago en `api/bold-webhook.ts`.
- Panel: `src/admin/quotes/` (armador, ficha y `send.ts`), `src/admin/pages/Quotes.tsx`, selector en `src/admin/pages/NewSale.tsx`.
- Cliente: `cotizacion.html` → `src/cotizacion/QuotePage.tsx`. Reglas compartidas: `src/lib/quotes.ts`.
- Pruebas: `api/quote.test.ts`, `api/quote-send.test.ts`, `src/admin/quotes.test.tsx`, `src/cotizacion/QuotePage.test.tsx`, `src/lib/quotes.test.ts`.

## Pendiente / ideas siguientes

- Limpiar fotos de cotizaciones que se subieron pero nunca se guardaron (hoy quedan en Storage; ocupan poco).
- Recordatorio automático antes de que venza.

## Formas de pago (abono, solo comisión, todo en la actividad)

El saldo **siempre lo cobra el guía del operador el día de la actividad** (se registra como «lo recibió el proveedor»). Lo que cambia es
cuánto paga el cliente para reservar. Se elige en el cotizador («Vigencia y pago → Forma de pago»):

| Forma | Paga hoy | El resto | Cupos |
|---|---|---|---|
| **Abono** | 10 / 20 / 30 / 50 %, una cifra o todo | al guía | se bloquean al pagar (Bold) o al convertirla |
| **Solo comisión** | precio − neto del operador (de Productos o de «Valor a pagar»); se puede escribir a mano | al guía | igual |
| **Todo en la actividad** | $0 | todo al guía | se bloquean cuando el cliente toca **«Confirmo mi asistencia»** en su enlace |

- Si el abono no cubre la comisión de Parasail Cartagena, el cotizador lo avisa (el guía cobraría plata de Parasail Cartagena). Solo avisa: no frena el envío.
- El 4.º mensaje de WhatsApp, la página y el PDF dicen lo de ESA cotización (`src/lib/payPlans.ts`), por ejemplo:
  «Para reservar solo pagas $150.000. El resto ($450.000) lo pagas al guía el día de la actividad.»
- «Todo en la actividad» confirmada sigue como una venta rápida sin abono: `reserva_pago_en_sitio`, recordatorio el día anterior y
  `pago_recibido` cuando el guía cobra.
- Base: `docs/dashboard/aplicar-formas-de-pago.sql`. Sin aplicarla, todo sigue como «Abono» y «Todo en la actividad» no se deja guardar.

### «Todo en la actividad» con seguridad (fase 2)

- **Límites por producto** (Productos → editar → «Pago Todo en la actividad»): si el producto se reserva sin pagar y el máximo de personas.
  Sin tocarlo: se permite, sin tope.
- **Historial de «No llegó»**: si el celular del cliente tiene una reserva marcada «No llegó» en los últimos 12 meses, el asesor no puede
  dejar «En la actividad» (el cotizador dice por qué y le pide abono). La base lo vuelve a revisar al guardar. El **administrador** ve el
  aviso pero puede dejarlo igual.
- **Reconfirmación el día anterior**: `recordatorio_reserva_manana` ya trae los botones «Sí, ahí estaré» y «Necesito cambiar la fecha».
  - «Sí, ahí estaré» (o un «sí» escrito): queda en la reserva (`day_before_reply = yes`) y se le contesta solo.
  - «Necesito cambiar la fecha»: se le contesta y le llega al asesor dueño de la venta (o a los administradores) el aviso
    `aviso_pago_pendiente` con el botón para abrir su chat.
  - Sin respuesta en 90 minutos: aviso al asesor «NO confirmó su asistencia · llámalo o libera el cupo» (una vez; de 7 a. m. a 11 p. m.).
  - Las respuestas llegan por el webhook de Superchat de Campañas (`message_inbound`): debe estar registrado.
- Base: `docs/dashboard/aplicar-reconfirmacion-y-limites.sql` (requiere `aplicar-formas-de-pago.sql`).

## Envío por WhatsApp: propuesta, PDF, valor y forma de pago

«Guardar y enviar» manda, uno tras otro (textos en `src/lib/payPlans.ts` y `src/lib/quotes.ts`):

1. **Propuesta**: «¡Listo! Ya tengo tu propuesta 🪂 · Aquí ves todos los detalles: <enlace>».
2. **PDF**, como archivo, sin texto.
3. **Valor**: cuánto paga hoy y cuánto al guía (montos en negrita). Al cliente nunca se le dice «comisión».
4. **¿Cómo prefieres pagar?**: la plantilla `forma_de_pago` con los botones **Pagar en línea** y **Transferencia** (Configuración →
   WhatsApp → Plantillas → «Cotización: ¿cómo prefieres pagar?» → «Crear la plantilla en Superchat»: la crea con la llave de Vercel,
   la manda a Meta y deja su ID puesto). Sin la plantilla, o mientras Meta no la aprueba, sale «¿Prefieres pagar desde la web o te ayudo
   por aquí?». En «Todo en la actividad» no hay 4.º mensaje.

- **En línea**: botón de enlace a `https://parasailcartagena.com/pagar/{{1}}` ({{1}} = el código de la cotización). Abre el pago en línea
  (Bold o Wompi, la pasarela activa) por el valor exacto; si la cotización ya no se puede pagar, abre su página.
- **Transferencia**: botón de respuesta rápida. El cliente recibe, en orden, uno después de que WhatsApp confirme el anterior:
  - **Con cuentas en Finanzas → Cuentas para recibir** (al menos una prendida): un mensaje con el saludo y los datos de todas las cuentas
    activas, en su orden («*Ahorros Bancolombia:* 554…», «*Llave:* 009…», titular, documento y nota), después la imagen de cada cuenta
    que tenga (el QR) y al final el cierre escrito ahí. El administrador agrega, cambia, prende, apaga y ordena las cuentas, y vale al
    instante. La imagen se guarda en Storage (`/fotos/cuenta-….jpg`) y se sube una vez a Superchat (`superchat_file_id`); si esa subida
    falló o el archivo ya no sirve, se sube de nuevo al mandarla.
  - **Sin ninguna cuenta activa** (o sin aplicar su SQL), como antes:
    1. La plantilla «Cotización: datos para transferir» del panel (hoy «01: Pago Parasail Cartagena», `tn_…`): su
       texto con la cuenta y la llave, y después su imagen «Paga aquí».
    2. La plantilla «02: Pago mensaje» (`tn_…`, fija en el código): «🔒 Realiza tu pago y envíanos el comprobante
       para confirmar tu reserva.» Si Superchat no la entrega, sale ese mismo texto.

    Las dos son plantillas de texto de Superchat (no de Meta): Superchat no deja mandarlas como plantilla, así que salen como mensajes
    normales (la conversación está abierta porque el cliente acaba de tocar el botón), igual que al mandarlas a mano.
  El asesor dueño recibe `aviso_pago_pendiente`: «Eligió pagar por transferencia · COT-0007 · $117.000 · pendiente del comprobante»
  (una vez por cotización). Si no se encuentra una cotización abierta enviada por WhatsApp a ese número, los datos le llegan igual y el
  aviso va a los administradores («no se encontró su cotización enviada por WhatsApp»). Llega por el webhook de Superchat de Campañas
  (`message_inbound`).
- **Cliente con usuario de WhatsApp** (escribe sin mostrar su número): el aviso de Superchat no trae su celular. Se lee su conversación
  en Superchat (solo si es del WhatsApp de Parasail Cartagena), se busca su cotización por el chat de su usuario (`wa_handle_id`, el mismo por el
  que se le envió) y los datos se le mandan a su contacto. En el aviso al asesor va su @usuario; el botón «Abrir chat» no tiene número.
- Base: `docs/dashboard/aplicar-forma-de-pago-whatsapp.sql` y, para las cuentas, `docs/dashboard/aplicar-cuentas-para-recibir.sql`.
