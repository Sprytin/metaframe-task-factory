// PreToolUse hook of Claude Code and Codex runs: a shell command that starts another agent is refused, since what
// that agent does never reaches the run's audit. The command is read as the shell reads it: words with their quotes,
// `a; b && c | d`, wrappers (env, command, nohup, timeout …), `sh -c "…"`, `eval`, `$(…)` and
// a package runner (`npx @anthropic-ai/claude-code`). A quoted argument is no
// command: `grep "codex exec" README.md` passes, nor is a heredoc no shell on its line reads (`cat > x.py <<'E'`). Not caught: a name made at run time (`c=claude; $c`), a script or
// another language that starts one; the rule in the prompt says no to those.
// In: { tool_input: { command } }, a string, or Codex's argv. Out: permissionDecision "deny", as both engines read it.
import { fileURLToPath } from 'node:url'

const AGENTS = new Set(['claude', 'codex', 'agy', 'gemini', 'opencode'])
/** The same agents as packages, the way `npx`, `npm exec`, `pnpm dlx`, `bunx` start them. */
const PACKAGES = new Set(['@anthropic-ai/claude-code', '@openai/codex', '@google/gemini-cli', 'opencode-ai'])
/** A package runner that is two words: `npm exec`, `pnpm dlx`, `yarn dlx`, `bun x`. */
const RUNNERS = { npm: ['exec', 'x'], pnpm: ['dlx', 'exec'], yarn: ['dlx', 'exec'], bun: ['x'] }
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
/** Who on a line runs its heredoc as commands. */
const READERS = new Set([...SHELLS, 'ssh', 'source', 'eval'])
const WRAPPERS = new Set(['env', 'command', 'builtin', 'exec', 'nohup', 'setsid', 'nice', 'ionice', 'sudo', 'doas', 'xargs', 'npx', 'bunx', 'pnpx',
  'time', 'timeout', 'stdbuf', 'taskset', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{'])
const VALUED = { env: ['-u', '-C', '--unset', '--chdir'], sudo: ['-u', '-g', '-C', '-D'], nice: ['-n'], ionice: ['-c', '-n'], timeout: ['-s', '-k'], xargs: ['-I', '-n', '-P', '-L', '-d'], npx: ['-p', '--package'], npm: ['-p', '--package'] }

/** The end of a `$(…)` or `` `…` `` that starts at i, and what is inside. */
function substitution(s, i) {
  if (s[i] === '`') { let j = i + 1; while (j < s.length && s[j] !== '`') j += s[j] === '\\' ? 2 : 1; return [s.slice(i + 1, j), j + 1] }
  let depth = 1, j = i + 2, quote = ''
  for (; j < s.length && depth; j++) {
    const c = s[j]
    if (quote) { if (c === quote) quote = ''; else if (c === '\\' && quote === '"') j++; continue }
    if (c === "'" || c === '"') quote = c
    else if (c === '\\') j++
    else if (c === '(') depth++
    else if (c === ')') depth--
  }
  return [s.slice(i + 2, j - 1), j]
}

/** The heredoc at i (`<<E`, `<<-'E'`): its last word, whether its text is taken as it stands, and where the line goes on.
 *  A word of several pieces (`<<E"x"`) is not read as one: its text is then read as commands. */
function heredoc(s, i) {
  const m = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|(\\?)([\w.-]+))(?=[\s;&|()<>]|$)/.exec(s.slice(i, i + 200))
  return m && { word: m[2] ?? m[3] ?? m[5], tabs: !!m[1], plain: m[5] === undefined || !!m[4], next: i + m[0].length }
}

/** The simple commands of a shell line as argv lists, substitutions among them, each also as a list of its own. */
function commands(s, out = []) {
  let argv = [], word = null, docs = [], line = out.length   // the heredocs this line opened, and where its commands start in `out`
  let note = -1; const open = []   // where the line's comment starts; what closes the `((`, `${`, `a[` we are in: `<<` and `#` there are neither heredoc nor comment
  const end = () => { if (word !== null) argv.push(word); word = null }
  const cut = () => { end(); if (argv.length) out.push(argv); argv = [] }
  for (let i = 0; i < s.length;) {
    const c = s[i]
    if (c === '#' && word === null && !open.length && (!i || /[\s;&|()]/.test(s[i - 1]))) { note = i; while (i < s.length && s[i] !== '\n') i++; continue }
    if (c === open.at(-1)) open.pop()
    else if (c === '(' && (open.length || s[i + 1] === '(')) open.push(')')
    else if (c === '{' && s[i - 1] === '$') open.push('}')
    else if (c === '[' && /^\w+$/.test(word ?? '') && /^[^\n]*?\]\+?=/.test(s.slice(i))) open.push(']')
    const doc = !open.length && c === '<' && s[i + 1] === '<' && s[i + 2] !== '<' && s[i - 1] !== '<' && heredoc(s, i)
    if (doc) { end(); docs.push(doc); i = doc.next }
    else if (c === '\\') { if (s[i + 1] !== '\n') word = (word ?? '') + (s[i + 1] ?? ''); i += 2 }
    else if (c === "'") { const j = s.indexOf("'", i + 1), k = j < 0 ? s.length : j; word = (word ?? '') + s.slice(i + 1, k); i = k + 1 }
    else if (c === '"') {
      let j = i + 1, v = ''
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\') { v += s[j + 1] ?? ''; j += 2 }
        else if (s[j] === '`' || s[j] === '$' && s[j + 1] === '(') { const [inner, e] = substitution(s, j); commands(inner, out); v += s.slice(j, e); j = e }
        else v += s[j++]
      }
      word = (word ?? '') + v; i = j + 1
    }
    else if (c === '`' || c === '$' && s[i + 1] === '(') { const [inner, e] = substitution(s, i); commands(inner, out); word = (word ?? '') + s.slice(i, e); i = e }
    else if (c === '\n') {
      cut()
      // a shell on the line, or after the text (`cat <<E |`), runs it: it is read on as commands
      const run = /\|&?[ \t]*$/.test(s.slice(0, note < 0 ? i : note)) || out.slice(line).some(a => a.some(w => READERS.has(w.split('/').pop())))
      i++
      for (const d of docs) {
        const m = new RegExp(`^${d.tabs ? '\\t*' : ''}${d.word.replace(/[^\w]/g, '\\$&')}$`, 'm').exec(s.slice(i))
        if (run || !m) break
        const text = s.slice(i, i + m.index)
        // a text with an unquoted last word still runs its `$(…)`
        for (let j = 0; !d.plain && j < text.length;) {
          if (text[j] === '\\') j += 2
          else if (text[j] === '`' || text[j] === '$' && text[j + 1] === '(') { const [inner, e] = substitution(text, j); commands(inner, out); j = e }
          else j++
        }
        i += m.index + m[0].length
      }
      docs = []; line = out.length; note = -1
    }
    else if (';&|()'.includes(c)) { cut(); i++ }
    else if (/\s/.test(c)) { end(); i++ }
    else if ((c === '<' || c === '>') && word !== null && !/^\d*[<>]*$/.test(word)) end()   // `sh<<<b`, `cat>x`
    else { word = (word ?? '') + c; i++ }
  }
  cut()
  return out
}

/** Whether this argv, past its assignments, redirections and wrappers, starts an agent. */
function starts(argv) {
  let i = 0, wrapper = ''
  while (i < argv.length) {
    const w = argv[i]
    if (/^[A-Za-z_]\w*=/.test(w)) { i++; continue }
    if (/^\d*[<>]/.test(w)) { i += /^\d*[<>]+&?$/.test(w) ? 2 : 1; continue }
    if (wrapper && w.startsWith('-')) {
      if (wrapper === 'command' && /^-[vV]+$/.test(w)) return false   // `command -v claude` only says where it is
      if ((wrapper === 'npx' || wrapper === 'npm') && (w === '-c' || w === '--call')) return argv[i + 1] !== undefined && refuses(argv[i + 1])
      if (wrapper === 'env' && (w === '-S' || w === '--split-string')) return argv[i + 1] !== undefined && refuses(argv[i + 1])
      i += VALUED[wrapper]?.includes(w) ? 2 : 1; continue
    }
    if (wrapper && /^\d[\d.]*[smhd]?$/.test(w)) { i++; continue }   // timeout's duration, nice's level
    if (WRAPPERS.has(w)) { wrapper = w; i++; continue }
    if (RUNNERS[w]?.includes(argv[i + 1])) { wrapper = w === 'npm' ? 'npm' : 'npx'; i += 2; continue }
    break
  }
  const head = argv[i]
  if (head === undefined) return false
  const name = head.split('/').pop()
  if (AGENTS.has(name) || PACKAGES.has(head.replace(/(.)@[^/]*$/, '$1'))) return true   // `@openai/codex@0.178`
  // a name a substitution gives: `$(which claude) -p …`
  if (/\$\(|`/.test(head) && [...AGENTS].some(a => new RegExp(`\\b${a}\\b`).test(head))) return true
  if (name === 'eval') return refuses(argv.slice(i + 1).join(' '))
  if (SHELLS.has(name)) {
    const c = argv.findIndex((a, k) => k > i && /^-[a-z]*c[a-z]*$/.test(a))
    return c > 0 && argv[c + 1] !== undefined && refuses(argv[c + 1])
  }
  return false
}

/** Whether a shell command, a line or an argv, starts another agent anywhere in it. */
export const refuses = command => Array.isArray(command) ? starts(command) : commands(String(command)).some(starts)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let raw = ''
  process.stdin.on('data', d => { raw += d }).on('end', () => {
    let input = {}
    try { input = JSON.parse(raw).tool_input ?? {} } catch { return }
    if (!refuses(input.command ?? input.cmd ?? '')) return
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
      permissionDecisionReason: 'Do not start other agents: what they do is not seen in the run. Use your own tools; if you have none, ask.' } }))
  })
}
