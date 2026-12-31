import { tr } from './lang.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { encode } from 'gpt-tokenizer'
import type { McpLaunch } from './engines.ts'
import { passEnv, probeArgs, sandboxReady, type SandboxSpec } from './sandbox.ts'
import { outwardFetch } from './outward.ts'

/**
 * An org's MCP connector, as the UI keeps it (table `connectors`): how to reach it, and what the server last saw on it.
 * Env and header values may name a secret as `secret:NAME`; the server fills them in, the UI never holds them.
 */
export interface Connector {
  id: string; orgId: string; name: string; about?: string
  transport: 'stdio' | 'http'
  command?: string; args?: string[]; url?: string
  env?: Record<string, string>; headers?: Record<string, string>
  builtin?: boolean
  status?: 'new' | 'connecting' | 'connected' | 'error'
  error?: string; checkedAt?: number
  server?: { name?: string; version?: string }
  methods?: Array<{ name: string; about: string; tokens: number; args: string; writes?: boolean; who?: Array<'agent' | 'pm' | 'client'>; whole?: boolean; asks?: boolean }>
  /** Only our own server: what of all its methods stands in the context of every agent at work. */
  agent?: Array<{ name: string; tokens: number }>
  createdAt: number; order?: number; icon?: string
}

const TIMEOUT = 20_000

/**
 * Connects, lists the tools, disconnects: the connector's methods with their token price as the model sees them.
 * A stdio connector is a program a member typed: it runs inside the agents' walls (server/sandbox.ts), with the
 * allowlisted env and `cwd` as its only writable folder, never with the server's own env, home or data.
 */
export async function probe(launch: McpLaunch, cwd: string, walls?: Pick<SandboxSpec, 'dataDir' | 'appDir'>, shared = false): Promise<Pick<Connector, 'server' | 'methods'>> {
  const client = new Client({ name: 'metaframe-task-factory', version: '1.0.0' })
  const env = { ...passEnv(false), ...(launch.type === 'stdio' ? launch.env : {}) }
  const boxed = launch.type === 'stdio' && walls && sandboxReady()
  const transport = launch.type === 'stdio'
    ? new StdioClientTransport(boxed ? { command: 'bwrap', args: [...probeArgs(launch.command, cwd, env, walls!), launch.command, ...launch.args], env, cwd, stderr: 'pipe' }
      : { command: launch.command, args: launch.args, env, cwd, stderr: 'pipe' })
    : new StreamableHTTPClientTransport(new URL(launch.url), { requestInit: { headers: launch.headers ?? {} }, ...shared && { fetch: outwardFetch } })
  let clock: NodeJS.Timeout | undefined
  const timer = new Promise<never>((_, rej) => { clock = setTimeout(() => rej(new Error(tr('server.connectors.no_answer_in_s', { TIMEOUT: TIMEOUT / 1000 }))), TIMEOUT) })
  timer.catch(() => {})   // the race may be over before it fires
  try {
    try {
      await Promise.race([client.connect(transport), timer])
    } catch (e) {
      if (launch.type !== 'http') throw e
      // older servers speak the SSE transport
      await Promise.race([client.connect(new SSEClientTransport(new URL(launch.url), { requestInit: { headers: launch.headers ?? {} }, ...shared && { fetch: outwardFetch } })), timer])
    }
    const info = client.getServerVersion()
    const tools: Array<{ name: string; description?: string; inputSchema?: { properties?: Record<string, unknown>; required?: string[] }; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }> = []
    let cursor: string | undefined
    do {
      const page = await Promise.race([client.listTools(cursor ? { cursor } : {}), timer])
      tools.push(...page.tools as typeof tools); cursor = page.nextCursor
    } while (cursor && tools.length < 1000)
    return {
      server: { name: info?.name, version: info?.version },
      methods: tools.map(t => {
        const props = Object.keys(t.inputSchema?.properties ?? {})
        const req = new Set(t.inputSchema?.required ?? [])
        return {
          name: t.name, about: (t.description ?? '').split('\n')[0].slice(0, 300),
          tokens: encode(JSON.stringify({ name: t.name, description: t.description, input_schema: t.inputSchema })).length,
          args: props.length ? `{ ${props.map(p => req.has(p) ? p : `${p}?`).join(', ')} }` : '{}',
          writes: t.annotations?.readOnlyHint ? false : t.annotations?.destructiveHint ?? /create|update|delete|write|move|send|set|post|comment/i.test(t.name),
        }
      }),
    }
  } finally {
    clearTimeout(clock)
    await client.close().catch(() => {})
  }
}
