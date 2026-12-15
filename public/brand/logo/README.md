# Logo oficial: Parasail Cartagena

**Logo nuevo (diciembre de 2026):** dice solo «Parasail», sin «Cartagena». La marca lo entregó en dos
imágenes de 1080 px, sobre azul oscuro y sobre blanco (`../referencias/logo-nuevo-2026.jpg`). Todos los
archivos de esta carpeta salen de esas dos imágenes. Se llaman `parasail-*` (antes `parasail-cartagena-*`):
el nombre nuevo también evita que el optimizador de imágenes de Vercel siga sirviendo el logo viejo.

| Archivo | Uso |
|---|---|
| `parasail-positivo.png` | Color sobre fondos claros. Versión principal. |
| `parasail-negativo.png` | Color sobre fondos oscuros (azul). También lo usa la vista previa al compartir el link (`/og/parasail-v2.jpg`). |
| `parasail-mono-blanco.png` | Blanco sobre negro, fotos oscuras o Gradiente Brisa. |
| `parasail-mono-negro.png` | Una tinta negra (`#1D1D1B`): sellos, documentos, grabados. |
| `parasail-mono-gris.png` | Una tinta gris: aplicaciones discretas. |
| `parasail-simbolo.png` | Símbolo sin el nombre (ala, cabos, tripulante y sol entero): avatar, sticker. |
| `parasail-simbolo-negativo.png` | El mismo símbolo, para fondos oscuros. |
| `parasail-paracaidas.png` | Solo el paracaídas (sin letras ni sol), 1600 px. Fuente del favicon y de `src/app/icon.png`. |
| `parasail-app-icon.png` / `.svg` | Ícono de app (1024 px): el isotipo sobre azul noche, sin letras. De aquí sale `src/app/apple-icon.png` y los íconos del panel. |

El símbolo, el paracaídas y el ícono de app están dibujados en vectores a partir del logo nuevo
(nítidos a cualquier tamaño). El logo completo es PNG de 764 px de ancho: sirve para web y pantallas,
**no para impresión**.

Cuando lleguen los originales vectoriales, guárdalos aquí con **el mismo nombre** (puede ser `.svg` en
lugar de `.png`) y el sitio los usará automáticamente. Después ejecuta `npm run brand:icons` para
regenerar el favicon y los íconos.

`npm run brand:logo` recortaba la hoja del logo anterior (`../referencias/logo-hoja-oficial.jpg`) y ya no
corre sin `--hoja-vieja`, para no pisar el logo nuevo.
