# Parasail Cartagena · Panel de reservas

Panel comercial y operativo de **Parasail Cartagena** (Cartagena de Indias): ventas por WhatsApp, cotizaciones con pago en línea,
potenciales de Superchat, operación del día, liquidación con el proveedor, anuncios de Meta y el asistente **Copiloto**.

- **Único producto:** Parasail. **Proveedor (operador):** Marine Parasail.
- Es una réplica del panel de Mr. Crab: se quitó todo lo de San Andrés (productos, hoteles, textos), las visitas al club (rol
  Recepción), la carta, la landing y la web de reservas públicas. La web de marca vive aparte, en la raíz de este repositorio (Next.js).
- **Nada se inventa:** precio, duración, horarios, punto de encuentro, valor neto del proveedor, Instagram y datos legales están
  PENDIENTES. El panel funciona sin ellos y los omite hasta que se configuren.

React 19 · TypeScript · Tailwind 4 · Vite · funciones de Vercel (`api/`) · Supabase (Postgres con RLS) · Superchat (WhatsApp) · Bold / Wompi.

## Comandos
```bash
npm ci            # dependencias (en Vercel corre con Node 26: «engines» de package.json)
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

`/` redirige a `/admin`.

## Puesta en marcha
1. **Supabase:** crear un proyecto nuevo y aplicar **todas** las migraciones de `supabase/migrations/` en orden
   (`supabase link --project-ref <ref>` y `supabase db push`). Luego pegar `supabase/verificacion.sql` en el SQL Editor:
   las 8 filas deben decir **OK**.
2. **Vercel:** proyecto nuevo apuntando a este repositorio con **Root Directory = `panel`** (framework: Vite). Dominio sugerido:
   `reservas.parasailcartagena.com`.
3. **Variables de entorno:** las de `.env.example` (Supabase, `SITE_URL`, `CRON_SECRET`, Superchat, pasarelas de pago…).
   Los IDs de Superchat de Parasail se ponen ahí, nunca en el código: `GET /api/whatsapp-check?list=1` (con `CRON_SECRET`)
   lista los canales y las plantillas y sugiere cada variable.
4. **Primer administrador:** crear el usuario en Supabase → Authentication y darle el rol en `staff`
   (ver `docs/dashboard/README.md` §1).
5. **Producto:** en *Proveedores → Productos* poner la tarifa real de Parasail, la duración y los horarios, y activarlo. En
   *Proveedores* completar el contacto de Marine Parasail y su valor neto por persona.

## Dónde se configura
| Qué | Dónde |
|---|---|
| Datos del negocio (WhatsApp, correo, redes, punto de encuentro, políticas) | `src/config/business.ts` + variables `VITE_*` |
| Producto de la web (tarifa, horarios) | `src/config/experiences.ts` (lo que cobra el panel sale de *Productos*, en la base) |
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
- Copiloto: [`docs/dashboard/craby.md`](docs/dashboard/craby.md) · Reporte diario de anuncios: [`docs/dashboard/reporte-diario.md`](docs/dashboard/reporte-diario.md)

## Pendientes del negocio
| Dato | Dónde se pone |
|---|---|
| Tarifa por persona y duración | *Proveedores → Productos* (y `src/config/experiences.ts` si se cobra desde la web) |
| Horarios de salida | *Productos* y *Disponibilidad* en el panel; en el código, los mismos horarios en cuatro sitios que van juntos: `slots` de `src/config/experiences.ts`, `SLOT_TIME.parasail` de `src/admin/labels.ts`, `WEB_SLOT_TIME` de `src/admin/availability/model.ts` y, en la base, `public.inventory_slot_time` (una migración nueva que diga a qué hora sale cada horario web; sin ella, con dos o más turnos activos una reserva web se rechaza con `turn_required`) |
| Valor neto de Marine Parasail | *Proveedores → Productos* |
| Punto de encuentro (dirección y mapa) | `VITE_MEETING_POINT_QUERY`, `VITE_MAPS_URL` |
| Instagram, razón social y NIT | `VITE_INSTAGRAM_URL`, `INSTAGRAM_HANDLE`, `LEGAL_NAME`, `LEGAL_NIT` |
| Enlace de reseñas de Google | `VITE_GOOGLE_REVIEW_URL` |
| Políticas (privacidad, cancelación, términos) | `VITE_PRIVACY_URL`, `VITE_CANCELLATION_URL`, `VITE_TERMS_URL` |
| Hoteles de Cartagena para las recogidas | se agregan desde el panel (*Hoteles*); no hay carga inicial |
