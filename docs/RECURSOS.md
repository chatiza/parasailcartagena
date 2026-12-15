# Recursos: fotos y video

El sitio busca cada archivo en la ruta exacta de la tabla. Si existe, lo muestra; si no, muestra una ilustración de marca. **No hay que tocar código**: basta con guardar el archivo con ese nombre y volver a desplegar.

## Especificaciones

- **Fotos**: JPG, lado largo de 2400 px, calidad 80–85, perfil sRGB, menos de 600 KB. Horizontales 3:2 salvo que la ficha diga otra cosa.
- **Video**: MP4 H.264 (y opcional WebM), 1080p, 25 fps, sin audio, en loop limpio, menos de 6 MB para el hero.
- **Dirección**: inmensidad primero, Cartagena siempre reconocible, emoción real, el parasail oficial completo y legible en las fotos clave. Nada de stock ni de playas genéricas.
- **Derechos**: toda persona reconocible debe firmar autorización de uso de imagen.

## Fotos entregadas por la marca

Estas dos ya existen en el material de la marca; solo hay que exportarlas y guardarlas con su nombre:

1. `vuelo-pareja-skyline-v2.jpg`: la pareja volando con Bocagrande y el Centro Histórico al fondo. **Es la foto de la página de espera** y de la vista previa al compartir el link. La v2 (diciembre de 2026) ya trae la vela con el **logo nuevo**; lleva otro nombre para que el optimizador de imágenes de Vercel no siga sirviendo la anterior.
2. `vuelo-pareja-mar.jpg`: la pareja volando sobre mar abierto (vertical).

## Lista completa

| Archivo | Tipo | Dónde se usa | Qué capturar | Luz |
|---|---|---|---|---|
| `public/media/video/hero.mp4` | Video | `heroVideo` | Plano dron lateral, 8–12 s en loop: el parasail oficial sube y se estabiliza con Bocagrande al fondo. | Mañana limpia o última hora de la tarde. Cielo azul con nubes altas. |
| `public/media/fotos/vuelo-pareja-skyline-v2.jpg` | Foto | `hero` | Pareja en vuelo, brazos arriba, parasail oficial completo en cuadro, Bocagrande a la izquierda y Centro Histórico a la derecha. | Sol alto de mañana, cielo azul intenso. |
| `public/media/fotos/vuelo-pareja-mar.jpg` | Foto | `experiencia` | Vuelo en pareja sobre mar abierto, estela de la lancha visible abajo, parasail completo arriba. | Sol de mañana, nubes de algodón. |
| `public/media/fotos/pov-desde-arriba.jpg` | Foto | `perspectiva` | POV desde el arnés: pies al aire, lancha y estela abajo, horizonte de la ciudad. | Mediodía (agua más turquesa). |
| `public/media/fotos/bocagrande-aerea.jpg` | Foto | `bocagrande` | Aérea del frente de playa de Bocagrande, torres y línea de costa. | Tarde dorada, sombras largas. |
| `public/media/fotos/castillogrande-aerea.jpg` | Foto | `castillogrande` | Aérea de la punta de Castillogrande con la bahía interna. | Mañana, agua en calma. |
| `public/media/fotos/el-laguito-aereo.jpg` | Foto | `laguito` | Aérea de El Laguito: laguna, playa y torres. | Mediodía, agua turquesa. |
| `public/media/fotos/bahia-cartagena.jpg` | Foto | `bahia` | Bahía con embarcaciones y ciudad al fondo. | Atardecer. |
| `public/media/fotos/mar-caribe-horizonte.jpg` | Foto | `marCaribe` | Horizonte limpio del Caribe desde altura, sol bajo. | Golden hour. |
| `public/media/fotos/centro-historico.jpg` | Foto | `ciudadAmurallada` | Arquitectura del Centro Histórico (cúpula de la Catedral, murallas). | Tarde dorada. |
| `public/media/fotos/momento-01-llegada.jpg` | Foto | `llegada` | Bienvenida del equipo uniformado a los clientes en el punto de encuentro. | Natural, sin flash. |
| `public/media/fotos/momento-02-preparacion.jpg` | Foto | `preparacion` | Detalle de manos ajustando chaleco y arnés. Confianza y cuidado. | Sombra abierta. |
| `public/media/fotos/momento-03-despegue.jpg` | Foto | `despegue` | El parasail inflándose detrás de la lancha, clientes elevándose. | Contraluz suave. |
| `public/media/fotos/momento-04-vuelo.jpg` | Foto | `vuelo` | Parasail en lo alto, ciudad al fondo, cielo amplio (regla de tercios). | Mañana. |
| `public/media/fotos/momento-05-aterrizaje.jpg` | Foto | `aterrizaje` | Celebración al volver a la lancha: abrazos, chocar manos, risas. | Natural. |
| `public/media/fotos/compartida-parejas.jpg` | Foto | `parejas` | Pareja en vuelo, mirada cómplice. | Golden hour. |
| `public/media/fotos/compartida-amigos.jpg` | Foto | `amigos` | Amigos en la lancha mirando hacia arriba al que vuela. | Mediodía. |
| `public/media/fotos/compartida-familias.jpg` | Foto | `familias` | Familia con chalecos de marca, emoción antes del vuelo. | Mañana. |
| `public/media/fotos/compartida-viajeros.jpg` | Foto | `viajeros` | Viajero solo, plano abierto, escala humana frente a la inmensidad. | Atardecer. |
| `public/media/fotos/galeria-01.jpg` | Foto | `galeria1` | Contrapicado del parasail oficial completo contra el cielo. | Sol detrás de una nube (sin quemar). |
| `public/media/fotos/galeria-02.jpg` | Foto | `galeria2` | Cenital de la lancha y su estela. | Mediodía. |
| `public/media/fotos/galeria-03.jpg` | Foto | `galeria3` | Silueta del parasail y tripulantes a contraluz, sol en el horizonte. | Atardecer. |
| `public/media/fotos/galeria-04.jpg` | Foto | `galeria4` | Detalle textil del parasail: logo, costuras y colores. | Luz dura de mediodía. |
| `public/media/fotos/galeria-05.jpg` | Foto | `galeria5` | Retrato cercano en vuelo (cámara de acción), emoción genuina. | Mañana. |
| `public/media/video/galeria-reel.mp4` | Video | `galeriaVideo` | Reel vertical 15–20 s: preparación → despegue → vuelo → aterrizaje. | Mezcla de horas. |
| `public/media/video/lanzamiento.mp4` | Video | `launchVideo` | Pieza de 30–45 s: ciudad en blanco y negro → el parasail se despliega y la ciudad se llena de color. | Amanecer a atardecer. |

Las fichas completas (lente, notas y encuadre) están en `src/config/media.ts`. Para verlas sobre el sitio mientras se produce, activa `NEXT_PUBLIC_SHOW_MEDIA_BRIEFS=true` en `.env.local`.
