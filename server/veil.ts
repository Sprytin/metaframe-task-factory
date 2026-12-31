/**
 * An engine on another machine, its output read through `hiding` before it is on the disk there:
 *   SDLC_HIDE='["value", …]' node veil.ts <engine> <arguments>
 * It lives as long as the engine and ends with its code, so the runtime's program may go and come back meanwhile.
 */
import { spawn } from 'node:child_process'
import { writeSync } from 'node:fs'
import { constants } from 'node:os'
import type { Readable } from 'node:stream'
import { hiding } from './hide.ts'

const [cmd, ...args] = process.argv.slice(2), { SDLC_HIDE, ...env } = process.env, values = JSON.parse(SDLC_HIDE ?? '[]') as string[]
// a stop goes to the whole group: the engine ends by it, and its last words are still written here
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(s, () => {})
const put = (fd: number, text: string) => { for (let b = Buffer.from(text); b.length;) b = b.subarray(writeSync(fd, b)) }
function through(from: Readable, fd: number, read: (line: string) => string[]) {
  let rest = ''
  from.setEncoding('utf8').on('data', (s: string) => {
    if (!s.includes('\n')) { rest += s; return }
    const lines = (rest + s).split('\n'); rest = lines.pop()!
    put(fd, lines.flatMap(read).map(l => l + '\n').join(''))
  })
  return () => { if (rest) put(fd, read(rest).join('\n')); rest = '' }
}
const child = spawn(cmd, args, { env, stdio: ['inherit', 'pipe', 'pipe'] }), hide = hiding(values)
const ends = [through(child.stdout, 1, hide.next), through(child.stderr, 2, l => [hide.text(l)])]
const end = (code: number) => { ends.forEach(f => f()); process.exit(code) }
child.on('error', e => { put(2, `${hide.text(e.message)}\n`); end(127) })
child.on('exit', (code, signal) => {
  const c = code ?? 128 + constants.signals[signal!]
  child.on('close', () => end(c))
  setTimeout(() => end(c), 1000)   // what it left in the background may hold its output open
})
