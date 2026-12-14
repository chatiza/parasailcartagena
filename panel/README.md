# Parasail Cartagena · Panel de reservas

Panel comercial y operativo de **Parasail Cartagena** (Cartagena de Indias): ventas por WhatsApp, cotizaciones con pago en línea,
potenciales de Superchat, operación del día, liquidación con el proveedor, anuncios de Meta y el asistente **Cometa**.

- **Único producto:** Parasail. **Proveedor (operador):** Marine Parasail.
- Es una réplica del panel de Mr. Crab: se quitó todo lo de San Andrés (productos, hoteles, textos), las visitas al club (rol
  Recepción), la carta, la landing y la web de reservas públicas. La web de marca vive en la raíz de este repositorio (Next.js) y **sirve también este panel**: un solo proyecto de Vercel
  (ver «Un solo proyecto en Vercel»).
- **Nada se inventa:** precio, duración, cupo por salida, punto de encuentro, valor neto del proveedor, Instagram y datos legales están
  PENDIENTES. El panel funciona sin ellos y los omite hasta que se configuren.

React 19 · TypeScript · Tailwind 4 · Vite · funciones de API (`api/`, servidas por la web en Next) · Supabase (Postgres con RLS) · Superchat (WhatsApp) · Bold / Wompi.

## Comandos
```bash
npm ci            # dependencias (Node 22 o superior)
npm run dev       # panel en http://localhost:5173/admin
npm test          # pruebas (vitest)
npm run typecheck # tipos del panel y de la API
npm run build     # tipos + build de producción (dist/)
```
Pruebas de la base (Postgres local con permiso para crear bases):
```bash
PGHOST=/tmp PGPORT=5432 PGUSER=postgres supabase/tests/run.sh
```

## Páginas
| Dirección | Qué es |
|---|---|
| `/admin` | Panel (administrador, asesor, proveedor, control de disponibilidad y conductor; cada rol ve solo lo suyo) |
| `/cot/<código>` · `/cotizacion/<código>` | Cotización para el cliente, con su PDF y el botón de pago |
| `/r/<token>` | Reporte a la medida para un aliado |
| `/opina/<código>` · `/reseña` | Encuesta de postventa y enlace a la reseña de Google |

`/` es la web de marca; el panel entra por `/admin`. Todas estas rutas están cerradas a buscadores (`src/app/robots.ts` de la web).

## Puesta en marcha
1. **Supabase:** crear un proyecto nuevo y aplicar **todas** las migraciones de `supabase/migrations/` en orden
   (`supabase link --project-ref <ref>` y `supabase db push`). Luego pegar `supabase/verificacion.sql` en el SQL Editor:
   las 8 filas deben decir **OK**.
2. **Vercel:** no hay proyecto aparte. El proyecto **parasailcartagena** (el de la web, dominio `parasailcartagena.com`) construye la web
   y el panel juntos: el panel queda en `https://parasailcartagena.com/admin`.
3. **Variables de entorno** en ese proyecto: las de `.env.example` (Supabase, `SITE_URL=https://parasailcartagena.com`, `CRON_SECRET`,
   Superchat, pasarelas de pago…). Las `VITE_*` se leen al construir: después de cambiarlas hay que volver a desplegar.
   Los IDs de Superchat de Parasail se ponen ahí, nunca en el código: `GET /api/whatsapp-check?list=1` (con `CRON_SECRET`)
   lista los canales y las plantillas y sugiere cada variable. Las 14 plantillas de Parasail (prefijo `parasail_`, porque el Superchat es
   compartido con otras marcas) ya están creadas y sus IDs puestos: ver [`docs/whatsapp-plantillas.md`](docs/whatsapp-plantillas.md).
4. **Primer administrador:** crear el usuario en Supabase → Authentication y darle el rol en `staff`
   (ver `docs/dashboard/README.md` §1).
5. **Producto:** en *Proveedores → Productos* poner la tarifa real de Parasail y la duración, y activarlo (los
   horarios ya vienen cargados). En
   *Proveedores* completar el contacto de Marine Parasail y su valor neto por persona.

## Un solo proyecto en Vercel
La web (Next.js, raíz del repositorio) publica el panel; este directorio sigue siendo una app Vite con sus propias dependencias y pruebas.

| Pieza | Cómo entra a la web |
|---|---|
| Funciones `api/<nombre>.ts` | `src/app/api/<nombre>/route.ts` de la web las reexporta tal cual, con `maxDuration` 60 s, a través de `src/lib/panel-route.ts` |
| Rutas cortas (`/admin`, `/cot/…`, `/pagar/…`, `/c/…`, `/fotos/…`, `/reseña`, `/api/admin/…`) | Se definen **solo** en `panel/vercel.json` (`rewrites`); `next.config.ts` las lee de ahí. En Next, una API reescrita ve la URL original: `panel-route.ts` le vuelve a poner los parámetros (`?phone=`, `?t=`, `?route=`…) |
| Cabeceras de seguridad (CSP estricta, HSTS…) | También de `panel/vercel.json`, aplicadas solo a las rutas del panel, nunca a la web |
| Tareas programadas | Vercel solo lee el `vercel.json` de la raíz: sus `crons` deben ser los mismos de `panel/vercel.json` (el build se detiene si no) |
| Páginas y archivos (`dist/`) | `scripts/panel-build.mjs` construye el panel (tipos + Vite) y copia `dist/` a `public/` de la web, sin pisar archivos de la web y sin versionarlos (`.gitignore`) |

* **Instalación y build en Vercel:** `vercel.json` de la raíz (`npm ci && npm ci --prefix panel`, luego `npm run build`).
* **webpack, no Turbopack:** el código del panel importa sus `.ts` con extensión `.js` (estilo Node); Turbopack no lo resuelve, por eso la
  web usa `next dev --webpack` y `next build --webpack` con un `extensionAlias` en `next.config.ts`.
* **Lo que no aplica dentro de la web:** `redirects` (en la web `/` es la portada) y `functions` (el límite de 60 s va en cada `route.ts`).
* **Nueva función:** `panel/api/<nombre>.ts` + `src/app/api/<nombre>/route.ts` (copia uno existente). **Nueva ruta corta:** en
  `panel/vercel.json` y, si es privada, en `src/app/robots.ts`.
* **Probar todo junto en local** (desde la raíz): `npm ci && npm run panel:install`, luego `npm run build && npm start` →
  `http://localhost:3000/admin`.

## Dónde se configura
| Qué | Dónde |
|---|---|
| Datos del negocio (WhatsApp, correo, redes, punto de encuentro, políticas) | `src/config/business.ts` + variables `VITE_*` |
| Producto de la web (tarifa) | `src/config/experiences.ts` (lo que cobra el panel sale de *Productos*, en la base) |
| Horarios de salida: 9:00 a. m., 11:00 a. m., 2:00 p. m. y 4:00 p. m. | Van juntos en cinco sitios: `slots` de `src/config/experiences.ts`, `SLOT_TIME.parasail` de `src/admin/labels.ts`, `WEB_SLOT_TIME` de `src/admin/availability/model.ts` y, en la base, `public.valid_slot` y `public.inventory_slot_time` (migración `20270312000000_parasail_horarios.sql`). Un cambio de horario lleva una migración nueva con esas dos funciones. Las horas que ofrecen Nueva venta y Cotizar se editan en *Productos*; las salidas y su cupo, en *Cupos* |
| Textos ES/EN | `src/i18n/es.ts`, `src/i18n/en.ts` |
| Marca: colores, tipografías, botones | `src/index.css` (`@theme`) |
| PDF (cotización, liquidación, reportes) | `api/_lib/report-canvas.ts`, `api/_lib/report-assets.ts` |
| Variables de entorno | `.env.example` |

## Marca
Paleta oficial de Parasail Cartagena: marino `#2E3257`, azul `#015CA2`, turquesa `#4DB7CD`, aguamarina `#6FC2A9`, lima `#9DCE3C`,
sol `#F7C304`, más los tonos de apoyo profundo `#00456F`, noche `#00365A`, cielo `#CDE8F4`, bruma `#EEF6F8` y arena `#F5F0E6`.
Tipografías: **Archivo Expanded** (títulos), **Instrument Sans** (texto) e **IBM Plex Mono** (etiquetas; en los PDF se usa
Instrument Sans porque la librería de PDF no lee Plex Mono). Botón de acción principal: sol con texto marino.
Contraste: nunca texto blanco sobre sol, lima o turquesa.

## Documentación
- Panel completo (roles, reglas de cálculo, módulos): [`docs/dashboard/README.md`](docs/dashboard/README.md)
- Plantillas de WhatsApp: [`docs/whatsapp-plantillas.md`](docs/whatsapp-plantillas.md) · Cotizaciones: [`docs/cotizaciones.md`](docs/cotizaciones.md)
- Campañas: [`docs/campanas-whatsapp.md`](docs/campanas-whatsapp.md) · Radar de chats: [`docs/radar-de-chats.md`](docs/radar-de-chats.md)
- Cometa: [`docs/dashboard/craby.md`](docs/dashboard/craby.md) · Reporte diario de anuncios: [`docs/dashboard/reporte-diario.md`](docs/dashboard/reporte-diario.md)

## Pendientes del negocio
| Dato | Dónde se pone |
|---|---|
| Tarifa por persona y duración | *Proveedores → Productos* (y `src/config/experiences.ts` si se cobra desde la web) |
| Cupo por salida (hoy las cuatro salidas no tienen límite) | *Cupos* en el panel |
| Valor neto de Marine Parasail | *Proveedores → Productos* |
| Punto de encuentro (dirección y mapa) | `VITE_MEETING_POINT_QUERY`, `VITE_MAPS_URL` |
| Instagram, razón social y NIT | `VITE_INSTAGRAM_URL`, `INSTAGRAM_HANDLE`, `LEGAL_NAME`, `LEGAL_NIT` |
| Enlace de reseñas de Google | `VITE_GOOGLE_REVIEW_URL` |
| Políticas (privacidad, cancelación, términos) | `VITE_PRIVACY_URL`, `VITE_CANCELLATION_URL`, `VITE_TERMS_URL` |
| Cuenta bancaria para pagos por transferencia | plantilla de datos de transferencia en Superchat → `SUPERCHAT_TPL_TRANSFER_DATA` |
| Hoteles de Cartagena para las recogidas | se agregan desde el panel (*Hoteles*); no hay carga inicial |
