# 02 · Investigación de sector y oportunidades

Investigación de escritorio para orientar la identidad y el sitio. Fecha de consulta: diciembre de 2026. Las fuentes marcadas con (snippet) solo se vieron en resultados de búsqueda; no se abrieron completas.

## A. Patrones del sector (lo que hay que evitar)

- **Titulares genéricos y con exclamaciones**: "Parasailing in paradise", "See Miami like never before", "¿Te imaginas volar sobre el Mar de los Siete Colores?". Cambias el destino y el texto sirve igual.
- **Competencia por cifras**: cada operador dice volar más alto o más tiempo (300 ft, 500 ft, "el más alto"). Algunos publican duraciones contradictorias en la misma página.
- **Venta por precio**: precios tachados, códigos promocionales, "lowest prices".
- **Confianza por volumen**: miles de reseñas, años de antigüedad, sellos. La seguridad casi siempre es una frase vaga, aunque los fallos más frecuentes (según la NTSB, snippet) son concretos: operar con viento y no mantener la línea de remolque.
- **Fotos sin carácter**: galerías de clientes, GoPro y feed de Instagram; las fotos se venden como extra.
- **Reserva**: en EE. UU. y Australia, checkout online. En Caribe y Mediterráneo, revendedores (Expedia, Civitatis, Klook) donde la marca del operador desaparece. Cargos ocultos de muelle.

## B. Qué hace "premium" a las experiencias aéreas de referencia

1. **Venden la foto, no el paseo** (FlyNYON y su "shoe selfie"; camarógrafo dedicado en paracaidismo).
2. **Rituales y recuerdos** (Royal Balloon: brindis, medalla, regalo).
3. **Niveles por privacidad**, no por minutos.
4. **Credenciales concretas**: certificaciones, pólizas, pilotos certificados.
5. **Un lugar propio** para recibir al cliente.
6. **Tono sereno y seguro**: "Feel what it's like to fly".

## C. Panorama en Cartagena

- **Casi no hay parasail con presencia digital.** No aparece parasail remolcado por lancha en Civitatis, GetYourGuide ni Viator para Cartagena; en TripAdvisor hay una ficha atribuida a otro operador de deportes acuáticos (snippet, sin verificar).
- **Prensa**: El Universal (abril de 2025) menciona parasail en Bocagrande por unos COP 250.000 por persona y 10–15 min, sin nombrar operador. *Dato de prensa, no de la operación: no se usa en el sitio.*
- **Sitio antiguo con el mismo nombre**: existe **parasailcartagena.es.tl**, en una plataforma gratuita. Dice ser "pioneros", no publica precios ni seguridad y muestra un contacto. **Confirmar si es un antecedente propio**; si no se controla, puede confundir a quien busque la marca.
- **Competencia aérea mejor presentada**: parapente y paratrike en La Boquilla; helicóptero desde helipuerto flotante (snippets).
- **Contexto de playa**: notas de prensa (Vanguardia, abril de 2026) sobre acoso de vendedores en Bocagrande y cobros que cambian según el turista. Dimar recomienda verificar la licencia comercial vigente del operador; la Res. 0733 de 2025 exige licencia de explotación comercial para recreación y deportes náuticos (snippet).

## D. Oportunidades que el sistema ya aprovecha

| Oportunidad | Cómo se aplicó |
|---|---|
| Ser lo opuesto al "jalador" de playa | Valor "Hospitalidad", voz serena, reserva directa por WhatsApp, bloques de licencia y seguro listos para publicar cuando existan los datos. |
| Precio claro y público | Variables `priceFrom` e `includes` en `site.ts`; las plantillas de promoción esperan el precio confirmado. |
| Vender Cartagena, no "el paraíso" | Regla fotográfica "Cartagena siempre reconocible"; sección "Cartagena desde el cielo"; ilustraciones con skyline de Bocagrande y cúpulas del Centro. |
| Un momento firma | Sol del logo como recurso (Sol Horizonte), atardecer como luz preferida en la dirección de fotografía. |
| Fotos como parte del producto | Fichas de producción por foto (`docs/RECURSOS.md`) y plantilla "Experiencia de cliente" en Instagram. |
| Tono bilingüe, preciso, sin exclamaciones | Guía de voz en `/marca#comunicacion`. |
| Ocupar el espacio digital vacío | Portadas de Google Business, Facebook, YouTube y WhatsApp Business en `/marca/aplicaciones`; SEO local listo. |
| Sistema visual propio | Bandas de Vela, Rosetón, Festón, Sol Horizonte y Arco: todos derivados del logo y del parasail real. |

## E. Fuentes

Abiertas: sunsetwatersportskeywest.com, hawaiianparasail.com, flysobe.com, experiencegoldcoast.com, royalballoon.com, flynyon.com, iflyworld.com, civitatis.com (San Andrés y Cancún), eluniversal.com.co (15/04/2025), parasailcartagena.es.tl, vanguardia.com (21/04/2026), dimar.mil.co.

Solo snippet: skydivedubai.ae, tripadvisor.com (Cartagena), travelocity.com (Fly Cartagena), civitatis.com (helicóptero Cartagena), expedia.com (Cancún), ntsb.gov (SIR1402), Res. Dimar 0733 de 2025.
