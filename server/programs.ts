import { tr } from './lang.ts'
import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir, hostname, platform, release, userInfo } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { HttpError } from './auth.ts'
import { binOf, machine, type EngineId } from './runtime-lib.ts'

/**
 * Claude Code, Codex and Antigravity on this computer under a person's own sign-in. The server asks the programs whether it is there and
 * can open a terminal window where the program itself signs the person in. It sees nothing of the sign-in: no page, no code, no key.
 * Every command here is written down here: a request says which of the three programs, nothing more.
 */
export interface Program { engine: EngineId; state: 'ready' | 'login' | 'absent'; open: boolean /* a terminal window can be opened for the sign-in */; command?: string /* what to type instead */ }

const ENGINES: EngineId[] = ['claude-code', 'codex', 'antigravity']
const LOGIN: Record<EngineId, string[]> = { 'claude-code': ['auth', 'login'], codex: ['login'], antigravity: ['login'] }
/** Where there is no browser beside the program. Claude Code asks for the code by itself. */
const LOGIN_FAR: Record<EngineId, string[]> = { 'claude-code': ['auth', 'login'], codex: ['login', '--device-auth'], antigravity: ['login', '--no-browser'] }
const INSTALL: Record<EngineId, string> = {
  'claude-code': 'curl -fsSL https://claude.ai/install.sh | bash',
  codex: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  antigravity: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
}
/** Programs that open a window with one more program in it, and what goes before that program. */
const WINDOWS: Array<[string, string[]]> = [['x-terminal-emulator', ['-e']], ['gnome-terminal', ['--']], ['ptyxis', ['--']], ['kgx', ['--']], ['konsole', ['-e']], ['xfce4-terminal', ['-x']], ['kitty', []], ['alacritty', ['-e']], ['foot', []], ['xterm', ['-e']]]
const CMD = '/mnt/c/Windows/System32/cmd.exe'
/** One poll of the page is answered by one asking of the programs, however many pages are open. */
const FRESH_MS = 2000

const q = (s: string) => /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`
const runs = (file: string) => { try { accessSync(file, constants.X_OK); return true } catch { return false } }
const found = (cmd: string) => isAbsolute(cmd) ? cmd : (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map(d => join(d, cmd)).find(runs)
const inBox = () => existsSync('/.dockerenv') || existsSync('/run/.containerenv')
/** The folders the person's own sign-in is in, where they are not the usual ones: the window and the server mean the same one. */
const places = () => (['CLAUDE_CONFIG_DIR', 'CODEX_HOME'] as const).flatMap(k => process.env[k] ? [`${k}=${q(process.env[k]!)}`] : [])

export class Programs {
  private dir: string
  private asked?: { at: number; answer: ReturnType<typeof machine> }
  constructor(dataDir: string) { this.dir = join(dataDir, 'here') }

  /** `near`: the page is open on this computer. */
  async look(near: boolean): Promise<Program[]> {
    if (!this.asked || Date.now() - this.asked.at > FRESH_MS) this.asked = { at: Date.now(), answer: machine() }
    const { engines } = await this.asked.answer
    return ENGINES.map(engine => {
      const its = engines.find(e => e.engine === engine)
      if (!its) return { engine, state: 'absent', open: false, command: this.typed(INSTALL[engine], true) }
      if (its.login) return { engine, state: 'ready', open: false }
      const window = this.window('')
      return { engine, state: 'login', open: near && !!window, command: this.typed([...(inBox() && places().length ? ['env'] : []), ...places(), this.spelled(engine), ...(window ? LOGIN : LOGIN_FAR)[engine]].join(' ')) }
    })
  }

  /** The window with the sign-in of one program. */
  async open(engine: EngineId) {
    const file = join(this.dir, `sign-in-${engine}.command`), window = this.window(file), bin = found(binOf(engine))
    if (!window || !bin) throw new HttpError(409, tr('server.programs.no_terminal_here'))
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    // it closes by itself when all is well, and stays to be read when it is not
    writeFileSync(file, ['#!/bin/sh', 'cd', `PATH=${q(process.env.PATH ?? '')}; export PATH`, ...places().map(p => `export ${p}`), `${[q(bin), ...LOGIN[engine]].join(' ')} || { printf '\\n%s ' ${q(tr('server.programs.press_enter'))}; read -r _; }`, ''].join('\n'), { mode: 0o700 })
    const child = spawn(window[0], window.slice(1), { detached: true, stdio: 'ignore', cwd: window[0] === CMD ? dirname(CMD) : homedir() })
    await new Promise<void>((ok, no) => { child.once('spawn', ok); child.once('error', () => no(new HttpError(409, tr('server.programs.no_terminal_here')))) })
    child.unref()
  }

  /** How a window with this script is opened here, if it can be. */
  private window(file: string): string[] | undefined {
    const own = process.env.SDLC_TERMINAL
    if (own) return own === 'off' ? undefined : [own, file]
    if (inBox() || process.env.SSH_CONNECTION) return undefined
    if (platform() === 'darwin') return ['open', '-a', 'Terminal', file]
    if (platform() !== 'linux') return undefined
    if (/microsoft/i.test(release()) && runs(CMD)) {
      // cmd.exe reads its line by rules of its own: only what means nothing to it goes there
      const distro = process.env.WSL_DISTRO_NAME, user = userInfo().username
      if (![this.dir, user, distro ?? ''].every(s => /^[\w./-]*$/.test(s))) return undefined
      return [CMD, '/c', 'start', '', 'wsl.exe', ...(distro ? ['-d', distro] : []), '-u', user, '--exec', file]
    }
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return undefined
    for (const [cmd, before] of WINDOWS) { const at = found(cmd); if (at) return [at, ...before, file] }
    return undefined
  }

  /** The program as a person's own terminal finds it: one that is only the studio's, or in a folder a shell may not know yet, by its path. */
  private spelled(engine: EngineId): string {
    const bin = found(binOf(engine)) ?? binOf(engine), dir = dirname(bin)
    if (isAbsolute(bin) && dir !== join(this.dir, 'engines', 'bin') && dir !== join(homedir(), '.local', 'bin') && !isAbsolute(binOf(engine))) return binOf(engine)
    const short = bin.startsWith(`${homedir()}/`) && !inBox() ? bin.slice(homedir().length + 1) : undefined
    return short ? `~/${q(short)}` : q(bin)
  }
  /** A command for the person's terminal: into the container, when the server is in one. */
  private typed(command: string, shell = false): string {
    if (!inBox()) return command
    const id = /^[0-9a-f]{12}$/.test(hostname()) ? hostname() : '<container>'
    return `docker exec -it ${id} ${shell ? `sh -c '${command}'` : command}`
  }
}
