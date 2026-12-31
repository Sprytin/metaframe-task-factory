// Writes {argv, cwd, env} of the current process's invocation; secret-like values are replaced by their length.
import { writeFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
const [file, ...argv] = process.argv.slice(2)
const home = homedir()
const scrub = s => String(s).split(home).join('~').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
const secretName = /KEY|TOKEN|SECRET|PASS|AUTH|COOKIE|CRED|PRIVATE|SESSION/i
const env = {}
for (const [k, v] of Object.entries(process.env).sort()) env[k] = secretName.test(k) || /^(sk-|ghp_|xox|eyJ)/.test(v) ? `<redacted len=${v.length}>` : scrub(v).slice(0, 300)
let mcp
try { mcp = readFileSync(argv[argv.indexOf('--mcp-config') + 1], 'utf8').replace(/("Authorization":\s*"Bearer )[^"]+/g, '$1<redacted>') } catch { /* no mcp file */ }
writeFileSync(file, JSON.stringify({ argv: argv.map(scrub), cwd: scrub(process.cwd()), env, mcpConfig: mcp && JSON.parse(mcp) }, null, 1))
