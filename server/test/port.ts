import { createServer } from 'node:net'
import './reap.ts'   // every test with a server imports this file: what it starts ends with it

/** A free port for a test's server: test files run at once, and a number picked at random now and then met a taken one. */
export const freePort = () => new Promise<number>((ok, no) => {
  const s = createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) })
})
