# Reporte diario de Anuncios (PDF por WhatsApp)

Panel → **Configuración → Avisos WhatsApp → Reporte diario** (`#/admin/avisos/reporte`, solo administrador).
Es un aviso por WhatsApp, por eso vive con los demás avisos y no en «Anuncios». La dirección de antes
(`#/admin/anuncios/reporte`) lleva sola a la nueva, y desde «Anuncios» hay un acceso directo («Reporte por WhatsApp»).

La **regla de decisión** (Escalar · Optimizar · Pausar · Esperar) que usa el reporte se cambia donde se usa:
**Anuncios → Atribución → «Cambiar regla»**. En la pantalla del reporte solo se muestra.

## Qué es

Cada mañana, a la hora elegida (hora de Colombia), sale a los números de la lista la plantilla de Superchat
`tn_…` («📊 Reporte Parasail Cartagena | {{1}}») con un PDF adjunto de 3 páginas, del día anterior completo:

1. **Portada**: el titular del día («Parasail Cartagena dice»: por encima del ritmo, pegados al ritmo, toca remar o meta cumplida,
   con lo de ayer y lo que hay que vender al día); **la pista hacia la meta** (el cangrejo va donde va la caja, la raya
   blanca es el ritmo parejo y el banderín es la meta); la caja del mes, lo que falta, a dónde cierra y frente al mes pasado;
   el resultado de ayer (caja, ventas, leads, inversión, ROAS); las **jugadas de hoy** (qué anuncios escalar, optimizar y
   pausar, del que más gastó al que menos); el ROAS del mes con su decisión; el presupuesto diario activo en Meta; y la caja
   de cada día, con el mejor día en coral.
2. **¿Cómo va el mes?**: acumulado frente al mes pasado y al ritmo de la meta; de dónde salen las ventas (caja, ventas, leads,
   % cualificados, ROAS y decisión por origen, con medalla para los tres primeros); ventas por experiencia.
3. **Leads**: leads por día, el embudo (fríos → en proceso → calientes → cierre) con lo que quedó fuera, y la frase del día.

«Caja» = lo vendido (reservas confirmadas, valor neto) por **fecha de venta**, igual que el resto de «Anuncios».

## Diseño (marca Parasail Cartagena)

El PDF usa el lenguaje visual del manual de Parasail Cartagena: banda **azul profundo** (#00456F) con el logo negativo y un
filo turquesa (el horizonte), tarjetas limpias con **sombra suave**, **etiquetas** en mayúsculas espaciadas (marino sobre sol),
**Archivo expandido** en títulos y cifras e **Instrument Sans** en el texto. El símbolo (paracaídas y sol) acompaña los
encabezados y la pista hacia la meta; en las tarjetas claras va solo el paracaídas, a color.

- El **titular** y las **jugadas** se calculan con reglas, sin IA: `reportStory` y `plays` en `api/_lib/ads-report.ts`
  (puros y probados). El tono del titular sale del avance frente al ritmo parejo: cumplida (≥ 100 %), por encima
  (≥ ritmo), pegados (hasta 15 % por debajo) o toca remar.
- Las jugadas cuentan **todos** los anuncios de venta con gasto en el mes (también los que gastaron sin vender, que no
  salen en la tabla de orígenes); los de tráfico (`MC-TR…`) y los que aún «esperan» datos no entran.
- La frase del día rota según el día del mes (lista `PHRASES` en `api/_lib/ads-report-pdf.ts`).

## Cómo funciona

- Datos: función `ads_daily_report_data(día)` (migración `20261216000000_ads_daily_report.sql`), sin nombres ni celulares.
- Meta: gasto día por día por anuncio, presupuesto diario activo (campañas con presupuesto propio + conjuntos de las demás;
  COP sin decimales) y gasto del mes anterior. Si Meta falla, el PDF sale sin esa parte y lo dice.
- El PDF se sube a Superchat (`POST /files`) y la plantilla se envía con ese archivo de encabezado.
- Tarea programada `/api/ads-report` cada hora (minuto 15): envía una sola vez al día.
- Código: `api/_lib/ads-report.ts` (datos, cálculos, titular y jugadas), `api/_lib/ads-report-pdf.ts` (diseño),
  `api/ads-report.ts` (tarea). Pantalla: `src/admin/pages/DailyReport.tsx` (dentro de `SalesAlerts.tsx`).

## Fuentes, logo y dibujos del PDF

`api/_lib/report-assets.ts` es generado, todo en base64: Instrument Sans 400/600/700 latin en WOFF (`@fontsource/instrument-sans`
5.3.1; IBM Plex Mono no va porque `@pdf-lib/fontkit` no la puede leer), Archivo Expanded 800 (el TTF de la web:
`src/app/_fonts/archivo-expanded-800.ttf`) y cuatro PNG reducidos del logo del panel (`public/brand/`, el logo nuevo de
diciembre de 2026): el logo negativo (bandas oscuras), el positivo (pie de página), el símbolo negativo y el paracaídas. Para
cambiarlos, genera de nuevo esas cadenas con los archivos nuevos (PNG con paleta, 320 px de ancho los logos y 220 px el símbolo
y el paracaídas).

`api/_lib/report-art.ts` solo nombra los adornos (`simbolo`, `paracaidas`, `sol`); el lienzo (`report-canvas.ts`) dibuja los
dos primeros como imagen y el medio sol como vector.
