import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'

const api = Number(process.env.SDLC_PORT ?? 5182), forwarded = ['/api', '/.well-known', '/r/']
/** It answers, not only listens: systemd holds the port open while the server is away (deploy/sdlc-server.socket). */
const answers = (ms: number) => fetch(`http://127.0.0.1:${api}/api/health`, { signal: AbortSignal.timeout(Math.max(1, ms)) }).then(r => r.ok, () => false)
/** A restart of the API server takes about a second: a request that comes meanwhile waits for it (10 s at most) and is then forwarded once, so nobody sees a 502. */
const waitForApi: Plugin = {
  name: 'wait-for-api',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!forwarded.some(p => req.url?.startsWith(p))) return next()
      const end = Date.now() + 10_000
      while (!await answers(end - Date.now())) {
        if (Date.now() >= end) { res.statusCode = 502; res.end(); return }
        await new Promise(r => setTimeout(r, 200))
      }
      if (!res.closed) next()   // who asked has left meanwhile: nothing to do for them
    })
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), waitForApi],
  // the API runs as its own server (npm run server, :5182); the dev server forwards /api to it, the feed (SSE) and the MCP sign-in's documents too
  server: { port: 5181, host: true, strictPort: true, proxy: Object.fromEntries(forwarded.map(p => [p, { target: `http://127.0.0.1:${api}` }])) },
})
