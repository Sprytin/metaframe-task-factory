import { tr } from './lang.ts'
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { Agent, buildConnector, fetch } from 'undici'

/**
 * What a server for many organizations (SDLC_MAX_RUNS=0) fetches for them: only addresses on the internet, never the
 * host's own networks. The address is judged where the connection is made, so a name that answers a public IP
 * to the check and an inner one to the connection (DNS rebinding) gets nowhere; a name that does not resolve is refused.
 */
const PRIVATE = new BlockList()   // it also judges an IPv4 written as IPv6, ::ffff:127.0.0.1 or ::ffff:7f00:1
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10], ['224.0.0.0', 3]] as const) PRIVATE.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 96], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) PRIVATE.addSubnet(net, bits, 'ipv6')
export const INNER = () => tr('server.outward.this_is_an_address_of')
const inner = (a: string) => { const ip = a.replace(/^\[|\]$/g, ''), v = isIP(ip); return v === 0 || PRIVATE.check(ip, v === 6 ? 'ipv6' : 'ipv4') }

/** The host's addresses, all public, or throws INNER. */
export async function publicAddresses(host: string): Promise<LookupAddress[]> {
  const all = await lookup(host.replace(/^\[|\]$/g, ''), { all: true }).catch(() => [])
  if (!all.length || all.some(a => inner(a.address))) throw new Error(INNER())
  return all
}

/** git's `-c` for an https repository: its host held to the public address found now, no redirect elsewhere. */
export async function pinGit(address: string): Promise<string[]> {
  const u = /^https:\/\//.test(address) ? new URL(address) : undefined
  if (!u) throw new Error(tr('server.outward.an_https_address_of_the'))
  const host = u.hostname.replace(/^\[|\]$/g, ''), ip = (await publicAddresses(host))[0]
  const port = u.port || '443'
  return ['-c', `http.curloptResolve=${host}:${port}:${ip.family === 6 ? `[${ip.address}]` : ip.address}`, '-c', 'http.followRedirects=false']
}

// a name is judged by its own lookup; an address written as such (by the person, or by a redirect) is never looked up, so it is judged before
const connector = buildConnector({
  lookup: ((host: string, opts: { all?: boolean }, done: (e: Error | null, a?: string | LookupAddress[], f?: number) => void) =>
    dnsLookup(host, { ...opts, all: true }, (e, all) => {
      if (e) return done(e)
      if (!all.length || all.some(a => inner(a.address))) return done(new Error(INNER()))
      return opts.all ? done(null, all) : done(null, all[0].address, all[0].family)
    })) as never,
} as never)
const agent = new Agent({
  connect: (opts, done) => isIP(opts.hostname.replace(/^\[|\]$/g, '')) && inner(opts.hostname) ? done(new Error(INNER()), null) : connector(opts, done),
})

/** fetch that reaches only the internet: each connection checks the address it is made to. */
export const outwardFetch = ((url: string | URL, init?: RequestInit) => fetch(url, { ...init, dispatcher: agent } as never)) as unknown as typeof globalThis.fetch
