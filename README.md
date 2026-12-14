# Parasail Cartagena

Identidad de marca, brand book digital y sitio oficial de **Parasail Cartagena** (parasailcartagena.com).

> Cartagena se vive desde el cielo.

## Qué hay en este repositorio

| Ruta | Qué es | Indexable |
|---|---|---|
| `/` | **Modo espera:** página de pre-lanzamiento de una pantalla. **Modo completo:** sitio oficial (hero, la experiencia, Cartagena desde el cielo, cómo se vive, galería, por qué elegirnos, experiencias compartidas, testimonios, ubicación y cierre). | Sí |
| `/lanzamiento` | Landing de la campaña de lanzamiento (en modo espera redirige a `/`). | Sí |
| `/marca` | Brand book digital: 16 secciones, de concepto a estilo de comunicación. | No (`noindex` y bloqueada en robots) |
| `/marca/aplicaciones` | Uniformes, camisetas, gorras, toallas, botellas, stickers, embarcación, parasail, chalecos, papelería, publicidad, señalización y portadas de redes. | No |
| `/marca/redes` | Sistema de Instagram: posts, carrusel, stories, reels, destacados, anuncios y campaña de lanzamiento. | No |
| `/admin`, `/cot/…`, `/pagar/…`, `/reseña`, `/api/…` | **Panel de reservas** (`panel/`): ventas, cotizaciones, operación y liquidación con Marine Parasail. Se publica en este mismo proyecto de Vercel; ver `panel/README.md`. | No (bloqueadas en robots) |

## Modo de publicación (espera / completo)

El dominio está en **modo espera**: `/` muestra una sola pantalla de pre-lanzamiento (foto oficial + titular + botón de WhatsApp) y `/lanzamiento` redirige a `/`. La web completa está construida pero no se publica.

Para lanzar la web completa, en `src/config/site.ts` cambia:

```ts
mode: "espera"  →  mode: "completo"
```

Haz commit y push a `main`; Vercel publica solo. El brand book (`/marca`) funciona en ambos modos y no se indexa.

## Arranque rápido

Necesitas Node 22 o superior.

```bash
npm install
```

```bash
npm run panel:install
```

La segunda instala las dependencias del panel de reservas (`panel/`): la web también compila sus funciones de API.

```bash
npm run dev
```

Abre http://localhost:3000. Para validar tipos y compilar como en producción:

```bash
npm run lint && npm run build
```

## Dónde se edita cada cosa

| Quiero cambiar… | Archivo |
|---|---|
| Teléfono, correo, redes, ubicación, datos legales, horarios, precios | `src/config/site.ts` |
| Textos del sitio y de la landing | `src/config/content.ts` |
| Fotos y videos (rutas, textos alternativos, fichas de producción) | `src/config/media.ts` |
| Colores, degradados, combinaciones y tipografías | `src/brand/tokens.ts` y `src/app/globals.css` |
| Concepto, personalidad, valores, voz y análisis del logo | `src/brand/strategy.ts` |
| Mensajes de WhatsApp por botón | `whatsappMessages` en `src/config/site.ts` |

**Regla de datos:** nada se inventa. Todo valor `null` en `site.ts` es un dato pendiente; el bloque que depende de él no se muestra hasta que exista.

## Logo oficial

Las siete versiones están en `public/brand/logo/` y se extrajeron de la hoja oficial (`public/brand/referencias/logo-hoja-oficial.jpg`) con `npm run brand:logo`. Son PNG de resolución media: sirven para web, pero **para impresión hay que reemplazarlos por los originales vectoriales** con el mismo nombre de archivo. Ver `public/brand/logo/README.md`.

## Fotos y video

El sitio detecta solo los archivos de `public/media/`. Mientras una foto no exista, se muestra una ilustración de marca en su lugar (nunca fotografía de stock). La lista exacta de archivos y qué capturar en cada uno está en `docs/RECURSOS.md`.

## Medición

Meta Pixel y GA4 se cargan solo si existen sus variables. Copia `.env.example` a `.env.local` (o configúralas en Vercel):

- `NEXT_PUBLIC_META_PIXEL_ID`
- `NEXT_PUBLIC_GA4_ID`

Cada clic a WhatsApp envía `Contact` (Meta) y `generate_lead` (GA4) con el nombre del botón, y el mensaje lleva una etiqueta `[ref: web/<botón>]` para saber en el chat de qué parte del sitio llegó el cliente.

## Scripts

| Script | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run build` / `npm start` | Compilación y servidor de producción |
| `npm run lint` | Verificación de tipos (TypeScript) |
| `npm run brand:logo` | Vuelve a extraer las versiones del logo desde la hoja oficial |
| `npm run brand:icons` | Regenera el favicon y el ícono de iPhone desde el símbolo |
| `npm run brand:colors` | Muestrea los colores de la hoja oficial (auditoría de paleta) |

## Estructura

```
src/
  app/
    (site)/            sitio público: home y /lanzamiento
    marca/             brand book, aplicaciones y redes
    opengraph-image.tsx, sitemap.ts, robots.ts, manifest.ts, not-found.tsx
  brand/               tokens de diseño y estrategia de marca
  config/              datos comerciales, contenido y registro de medios
  components/
    brand/             logo y elementos gráficos (vela, sol, rosetón, festón…)
    home/ launch/      secciones del sitio y de la landing
    brandbook/         secciones del manual
    mockups/           aplicaciones (textil, objetos, impresos, señalización, portadas)
    social/            plantillas de Instagram
    layout/ ui/ media/ analytics/
  lib/                 medición, SEO y detección de archivos
public/
  brand/logo/          versiones oficiales del logo
  brand/referencias/   hoja oficial del logo
  media/fotos, media/video
docs/                  documentación de marca y operación
scripts/               utilidades de marca (logo, íconos, paleta)
```

## Documentación

- `docs/brand/01-auditoria-y-analisis-logo.md`: análisis del logo oficial y de la paleta.
- `docs/brand/02-investigacion.md`: investigación del sector y oportunidades.
- `docs/COMPONENTES.md`: catálogo de componentes.
- `docs/RECURSOS.md`: lista de fotos y videos por producir.
- `docs/DEPLOY.md`: despliegue en Vercel y dominio.

## Pendientes de la operación

Estos datos no se inventaron; el sitio está listo para recibirlos en `src/config/site.ts`:

- [ ] Usuario oficial de Instagram (y TikTok, Facebook, YouTube si aplican)
- [ ] Punto de encuentro: nombre, dirección, enlace de Google Maps y coordenadas
- [ ] RNT, NIT, licencia Dimar de la embarcación y póliza de seguro
- [ ] Horario, duración del vuelo, edad mínima, límites de peso, personas por vuelo
- [ ] Precio desde y qué incluye; política de clima y reprogramación
- [ ] Qué lugares se ven realmente desde el vuelo (`visibleFromFlight` en `src/config/content.ts`)
- [ ] Reseñas reales con enlace público (`testimonios` en `src/config/content.ts`)
- [ ] Logo en formato vectorial (SVG, AI o PDF)
- [ ] Fotos y videos de `docs/RECURSOS.md`
