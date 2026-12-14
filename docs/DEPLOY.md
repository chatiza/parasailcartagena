# Despliegue

## Vercel

1. En Vercel, **Add New → Project** e importa el repositorio `chatiza/parasailcartagena`. El framework se detecta solo (Next.js); no hace falta cambiar comandos.
2. En **Settings → Environment Variables** agrega, si ya existen:
   - `NEXT_PUBLIC_META_PIXEL_ID`
   - `NEXT_PUBLIC_GA4_ID`
3. Cada push a `main` publica en producción; cada rama genera una vista previa.

## Dominio

1. En el proyecto: **Settings → Domains → Add** `parasailcartagena.com` y también `www.parasailcartagena.com`.
2. Deja `parasailcartagena.com` como principal y `www` redirigiendo a él (la URL canónica del sitio es `https://parasailcartagena.com`, definida en `src/config/site.ts`).
3. Como el dominio ya está en la cuenta de Vercel, los DNS se configuran solos.

## Después de publicar

- [ ] Abrir `https://parasailcartagena.com/robots.txt` y `/sitemap.xml`.
- [ ] Enviar el sitemap en Google Search Console.
- [ ] Probar la imagen de compartir con el depurador de Meta (`/opengraph-image`).
- [ ] Hacer clic en un botón de WhatsApp y confirmar el evento en el Administrador de eventos de Meta y en GA4 (tiempo real).
- [ ] Crear o reclamar la ficha de Google Business con el mismo nombre, teléfono y sitio.

## El brand book

`/marca`, `/marca/aplicaciones` y `/marca/redes` se publican junto con el sitio, pero no se indexan (`noindex` + `Disallow: /marca`). Si se quiere que solo el equipo pueda verlas, activar **Vercel Authentication** o mover el brand book a un proyecto aparte con protección por contraseña.


## Manual de marca protegido (/marca)
El manual de marca no es público. Para verlo en el dominio:
1. Vercel → proyecto parasailcartagena → Settings → Environment Variables.
2. Agregar `MARCA_CLAVE` (entorno Production) con la contraseña que quieras.
3. Redeploy (Deployments → ⋯ → Redeploy).
4. Abrir parasailcartagena.com/marca: el navegador pide usuario (cualquiera) y contraseña.

Sin `MARCA_CLAVE`, /marca responde 404 en producción. En local (`npm run dev`) se ve normal.
