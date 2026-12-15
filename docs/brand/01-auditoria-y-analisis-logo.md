# 01 · Auditoría y análisis del logo oficial

> **Logo anterior.** Este análisis es del logo «Parasail Cartagena». Desde diciembre de 2026 la marca usa un logo nuevo que dice solo «Parasail»; sus archivos están en `public/brand/logo/` con nombres `parasail-*` (ver el README de esa carpeta).

Fuente: hoja oficial entregada por la marca (`public/brand/referencias/logo-hoja-oficial.jpg`). El logo **no se rediseña ni se reinterpreta**: todo el sistema se construye alrededor de él.

## Anatomía

| Parte | Nombre | Qué es | Color |
|---|---|---|---|
| A | Arco del ala | Borde de ataque de la vela: el arco azul que contiene el cielo. | Azul Vela `#015CA2` |
| B | Banda lima | Costado del ala, separado del azul por un filete blanco. | Lima `#9DCE3C` |
| C | Cuerpo del ala | Vela inflada que remata en una curva, como una ola que rompe. En negativo va de aguamarina a turquesa. | Turquesa `#4DB7CD` / Aguamarina `#6FC2A9` |
| D | Cabos | Líneas finas que convergen: la conexión segura entre vela y persona. | Gris Cabo `#B4B4B4` |
| E | Tripulante | Un punto: la escala humana. | Gris Cabo |
| F | Sol | Medio sol que asoma detrás del logotipo: el Caribe y la hora dorada. | Sol `#F7C304` |
| G | Logotipo | "Parasail" en sans negrita itálica, inclinada hacia adelante. | Azul Marino `#2E3257` |
| H | Descriptor | "CARTAGENA" en mayúsculas condensadas, itálicas y muy espaciadas. | Azul Marino |

## Observaciones

- Composición en diagonal: ala arriba a la izquierda, logotipo abajo a la derecha y el sol como bisagra. El conjunto se lee como un despegue.
- Los colores del ala se separan con un **filete blanco**. Ese filete es un rasgo propio que el sistema retoma en las Bandas de Vela.
- El logotipo es itálico y dinámico. Por eso el sistema tipográfico usa una letra recta y expandida (Archivo Expanded) que lo acompaña sin competir.
- El símbolo (ala + cabos + sol) funciona solo en avatar, sticker o bordado pequeño.
- En el parasail real, el logo vive sobre el panel central oscuro con anillo blanco: es la aplicación más icónica de la marca.

## Versiones oficiales (hoja)

| Versión | Fondo en la hoja | Archivo |
|---|---|---|
| Color positivo | Blanco | `parasail-cartagena-positivo.png` |
| Color negativo | Azul Profundo `#00456F` | `parasail-cartagena-negativo.png` |
| Blanco | Negro `#1D1D1B` y Gradiente Brisa | `parasail-cartagena-mono-blanco.png` |
| Negro | Blanco | `parasail-cartagena-mono-negro.png` |
| Gris | Blanco | `parasail-cartagena-mono-gris.png` |
| Símbolo color | Blanco | `parasail-cartagena-simbolo.png` |
| Símbolo negativo | Azul Profundo | `parasail-cartagena-simbolo-negativo.png` |

No se crean versiones nuevas fuera de esta tabla.

## Paleta

Valores muestreados directamente de la hoja (`npm run brand:colors`). Los Pantone son aproximados y deben validarse con el proveedor de impresión.

**Colores del logo**

| Token | Nombre | HEX |
|---|---|---|
| `marino` | Azul Marino Logotipo | `#2E3257` |
| `azul` | Azul Vela | `#015CA2` |
| `turquesa` | Turquesa | `#4DB7CD` |
| `aguamarina` | Aguamarina | `#6FC2A9` |
| `lima` | Lima | `#9DCE3C` |
| `sol` | Sol | `#F7C304` |
| `cabo` | Gris Cabo | `#B4B4B4` |
| `espuma` | Blanco Espuma | `#FFFFFF` |

**Fondos de la hoja oficial**

| Token | Nombre | Valor |
|---|---|---|
| `profundo` | Azul Profundo | `#00456F` |
| `negro` | Negro Oficial | `#1D1D1B` |
| Gradiente Brisa | Degradado | `#EBE916 → #9DCE3C → #51CBC0` |

**Extendida (solo para interfaz y profundidad):** Noche `#00365A`, Abismo `#001F35`, Tinta `#1D1D1B`, Grafito `#8E909C`, más Cielo, Bruma y Arena para fondos claros.

Proporción recomendada en piezas: Azul Profundo 34 %, Blanco 26 %, Marino 12 %, Azul Vela 8 %, Turquesa 8 %, Lima 6 %, Sol 6 %. El amarillo es acento: CTA, sol y detalles.

## Área de seguridad y tamaños mínimos

- Margen libre alrededor del logo: **X = 15 % de la altura del logo** por cada lado.
- Mínimo digital: 140 px de ancho (logo completo), 32 px (símbolo).
- Mínimo impreso: 35 mm (logo completo), 10 mm (símbolo). Bordado: 50 mm.

## Usos incorrectos

No deformar, no rotar, no cambiar colores, no añadir sombras ni contornos, no poner la versión a color sobre fotos con poco contraste, no reacomodar símbolo y logotipo, no usar versiones que no estén en la hoja. Ejemplos visuales en `/marca#incorrectos`.

## Limitación técnica actual

Los PNG se extrajeron de una hoja JPEG de 1600 × 997 px: cada versión mide entre 230 y 380 px en el original y se escaló ×4. Funcionan bien en web, pero **para impresión, rotulación de la lancha, bordado y gran formato hay que usar el archivo vectorial original**.
