# Catálogo de componentes

Todos los componentes son de servidor salvo los marcados como cliente (`"use client"`). Los colores salen de los tokens de `src/app/globals.css`; no se escriben HEX sueltos fuera de mockups y del brand book.

## Marca (`src/components/brand`)

| Componente | Uso |
|---|---|
| `Logo` | Logo oficial con la proporción real del archivo. Props: `variant` (`positivo`, `negativo`, `mono-blanco`, `mono-negro`, `mono-gris`, `simbolo`, `simbolo-negativo`), `height`, `priority`. Si el archivo no existe, muestra un marcador de texto. |
| `LogoFluid` | El mismo logo, pero ocupa el ancho de su contenedor. Se usa en mockups y plantillas. |
| `VelaBands` | **Bandas de Vela**: arcos azul, lima y turquesa con filete blanco, tomados del ala del logo. Recurso principal de reconocimiento. |
| `SunHorizon` / `SunDot` | **Sol Horizonte**: el medio sol del logo sobre una línea de horizonte. Acento, nunca fondo. |
| `Roseton` | **Rosetón**: el parasail visto desde abajo. Patrón para textiles, stickers y fondos. |
| `Feston` | **Festón**: el borde ondulado del parasail. Separador entre secciones. |
| `FlightLines` | Cabos que convergen en un punto (el tripulante). |
| `Currents` | Corrientes: líneas de agua y viento para fondos. |
| `VelaWindow` | **Arco**: ventana con forma de vela para enmarcar fotos. |
| `Coordinate` | Etiqueta en mono con coordenadas (10°25′N · 75°32′W) y sol opcional. |
| `AltitudeRule` | Regla de altitud: escala vertical tipo instrumento. |

## Medios (`src/components/media`)

| Componente | Uso |
|---|---|
| `MediaFrame` | Muestra la foto o video real de un slot de `src/config/media.ts`. Si el archivo no existe, dibuja la `Scene` del slot. |
| `Scene` | Ilustración de marca (cielo, mar, skyline de Bocagrande o del Centro, parasail, lancha). Props: `time`, `skyline`, `canopy`, `wake`. |

## Interfaz (`src/components/ui`)

| Componente | Uso |
|---|---|
| `ButtonLink`, `buttonClass` | Botones de marca: `sol` (conversión), `claro`, `marino`, `linea`. |
| `WhatsAppButton`, `WhatsAppLink` (cliente) | Abren WhatsApp con un mensaje según el contexto y registran el lead en Meta y GA4. |
| `SectionHeading` | Etiqueta + titular + texto de entrada de cada sección. |
| `Reveal` (cliente) | Aparición suave al hacer scroll; respeta `prefers-reduced-motion`. |
| `icons.tsx` | Iconografía de línea propia (trazo 1.75, esquinas redondeadas). `iconSet` lista los íconos del brand book. |

## Estructura (`src/components/layout`)

`Header` (con `HeaderShell` en cliente para el estado al hacer scroll y el menú móvil; prop `heroLogo` oculta el logo del header mientras el hero lo muestra), `Footer`, `WhatsAppFloat`.

## Secciones

- **Home** (`src/components/home`): `Hero`, `Experiencia`, `CartagenaCielo`, `ComoSeVive`, `Galeria`, `PorQue`, `Compartidas`, `Testimonios`, `Ubicacion`, `Cierre`, `Marquee`.
- **Lanzamiento** (`src/components/launch`): `LaunchHero`, `Manifiesto`, `Pilares`, `LaunchVideo`, `FotoStrip`, `LaunchCTA`.
- **Brand book** (`src/components/brandbook`): secciones 01–16 repartidas en `StrategySections`, `VisualSections` y `SystemSections`.

## Mockups de aplicaciones (`src/components/mockups`)

Se dibujan en SVG y CSS con unidades de contenedor (`cqw`), así que escalan a cualquier tamaño.

| Archivo | Piezas |
|---|---|
| `Apparel.tsx` | `TeeCrewFront`, `TeeCrewBack`, `PoloFront`, `TeeClaim`, `TeeRoseton`, `VestFront`, `VestBack`, `CapNavy`, `CapSun`, `TowelRoseton`, `TowelStripes` |
| `Objects.tsx` | `Bottle`, `StickerSun`, `StickerRoseton`, `StickerPill`, `StickerCoord`, `StickerLogo`, `BoatSide`, `BoatTop` |
| `Print.tsx` | `CardFront`, `CardBack`, `Poster`, `FlyerBack`, `RollUp`, `BoardingPass` |
| `Signage.tsx` | `Totem`, `DirectionalSign`, `SafetyBoard`, `BeachFlag` |
| `SocialCovers.tsx` | `FacebookCover`, `YouTubeBanner`, `WhatsAppProfile`, `GoogleBusinessCover` |

## Plantillas de Instagram (`src/components/social/Templates.tsx`)

| Tipo | Componentes |
|---|---|
| Posts 4:5 | `PostFoto`, `PostTipo`, `PostPromo`, `PostTestimonio`, `PostCliente`, `PostMomentos` |
| Carrusel | `Carousel` (banda continua entre láminas) |
| Stories 9:16 | `StoryAnuncio`, `StoryPregunta`, `StoryCuentaRegresiva`, `StoryReserva` (con zonas seguras) |
| Reels | `ReelCover` (con guías de recorte 3:4 y 1:1) |
| Destacados | `highlights`, `HighlightCover` |
| Anuncios | `AdCuadrado`, `AdVertical` |
| Lanzamiento | `Teaser` (pasos 1, 2 y 3) |

Los textos entre corchetes (`[Precio]`, `[Nombre del cliente]`) son campos a completar con datos reales; nunca se publican tal cual.
