import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { POST as preview } from './api/preview.ts'

/** Serves api/preview.ts on this computer, as Vercel does for the live site, so link previews work locally too. */
function previewApi(): Plugin {
  const handle: Connect.NextHandleFunction = async (req, res) => {
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of req as AsyncIterable<Buffer>) if ((size += c.length) <= 10_000) chunks.push(c)
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
    const out =
      req.method === 'POST'
        ? await preview(new Request('http://localhost/api/preview', { method: 'POST', headers, body: Buffer.concat(chunks) }))
        : new Response(null, { status: 405 })
    res.statusCode = out.status
    out.headers.forEach((v, k) => res.setHeader(k, v))
    res.end(await out.text())
  }
  return {
    name: 'notedown-preview-api',
    configureServer: (server) => void server.middlewares.use('/api/preview', handle),
    configurePreviewServer: (server) => void server.middlewares.use('/api/preview', handle),
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), previewApi()],
  // Two pages: the app, and the public page about it at /about.
  build: { rolldownOptions: { input: { index: 'index.html', about: 'about/index.html' } } },
  // Vercel sets VERCEL while it builds; visits are counted only on copies built there.
  define: { 'import.meta.env.VITE_ON_VERCEL': JSON.stringify(process.env.VERCEL ?? '') },
})
