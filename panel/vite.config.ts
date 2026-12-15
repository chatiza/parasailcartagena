/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Vista previa al compartir un enlace por WhatsApp. Al cambiar una imagen, subir el número del archivo (WhatsApp guarda la vista previa).
 * La cotización va CUADRADA (600×600) y sin texto: WhatsApp muestra la vista previa de los mensajes enviados por la API como un cuadro pequeño.
 */
const OG_ADMIN_IMAGE = '/og-parasail-admin-v2.jpg'
const OG_COTIZACION_IMAGE = '/og-parasail-cotizacion-v2.jpg'
const OG_RESENA_IMAGE = '/og-parasail-resena-v2.jpg'

/**
 * El panel de Parasail Cartagena no es la web pública (esa es el sitio Next.js de la raíz del repositorio): ninguna página se indexa.
 * Con VITE_SITE_URL configurada, cada página lleva su imagen social con URL absoluta (WhatsApp no acepta rutas relativas).
 */
function siteUrlMeta(siteUrl: string): Plugin {
  const og = (base: string, image: string, url?: string) =>
    base
      ? [
          { tag: 'meta', attrs: { property: 'og:image', content: `${base}${image}` }, injectTo: 'head' as const },
          { tag: 'meta', attrs: { property: 'og:image:secure_url', content: `${base}${image}` }, injectTo: 'head' as const },
          { tag: 'meta', attrs: { name: 'twitter:image', content: `${base}${image}` }, injectTo: 'head' as const },
          ...(url ? [{ tag: 'meta', attrs: { property: 'og:url', content: `${base}${url}` }, injectTo: 'head' as const }] : []),
        ]
      : []
  return {
    name: 'site-url-meta',
    transformIndexHtml: {
      order: 'pre',
      handler(html: string, ctx: { filename?: string }) {
        const base = siteUrl.replace(/\/+$/, '')
        const file = ctx.filename ?? ''
        // El reporte en vivo (/r/<enlace>) es privado: sin vista previa.
        if (/reporte\.html$/.test(file)) return { html, tags: [] }
        // Cotización (/cot/<código>) y encuesta de postventa (/opina/<código>): sin og:url, la misma página sirve todos los enlaces.
        if (/(cotizacion|opina)\.html$/.test(file)) return { html, tags: og(base, OG_COTIZACION_IMAGE) }
        if (/resena\.html$/.test(file)) return { html, tags: og(base, OG_RESENA_IMAGE, '/rese%C3%B1a') }
        return { html, tags: og(base, OG_ADMIN_IMAGE, '/admin') }
      },
    },
    // El panel no se indexa.
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: 'User-agent: *\nDisallow: /\n' })
    },
  }
}

/** En desarrollo, /admin, /reseña, /r/<enlace>, /cot/<código> y /opina/<código> abren sus páginas (en Vercel lo hace vercel.json). */
function devPages(): Plugin {
  const pages: Record<string, string> = { '/': '/admin.html', '/admin': '/admin.html', '/resena': '/resena.html', '/rese%C3%B1a': '/resena.html' }
  return {
    name: 'dev-pages',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [path, query] = (req.url ?? '').split('?')
        const target = path ? pages[path] ?? (/^\/r\/[^/]+$/.test(path) ? '/reporte.html' : /^\/(q|cot|cotizacion)\/[^/.]+$/.test(path) ? '/cotizacion.html' : /^\/opina\/[^/.]+$/.test(path) ? '/opina.html' : undefined) : undefined
        if (target) req.url = query ? `${target}?${query}` : target
        next()
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react(), tailwindcss(), siteUrlMeta(env.VITE_SITE_URL ?? ''), devPages()],
    build: { rollupOptions: { input: { admin: 'admin.html', resena: 'resena.html', reporte: 'reporte.html', cotizacion: 'cotizacion.html', opina: 'opina.html' } } },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      globals: true,
      css: false,
    },
  }
})
