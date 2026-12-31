import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { git } from './runtime-lib.ts'

export interface Release { commit: string; at: number /* ms */ }
export const parseRelease = (s: string): Release | null => { const m = /^([0-9a-f]{40}) (\d+)$/.exec(s.trim()); return m && { commit: m[1].slice(0, 7), at: Number(m[2]) * 1000 } }

const root = fileURLToPath(new URL('..', import.meta.url))
/** A release made by `git archive` (deploy/release.sh) carries its commit in release.txt (.gitattributes). */
const built = parseRelease(readFileSync(new URL('./release.txt', import.meta.url), 'utf8'))
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
/** What runs here. A checkout is asked every time: a UI release moves it without a restart. Neither (Docker): the version alone. */
export const release = async (): Promise<{ version: string } & Partial<Release>> => ({ version, ...(built ?? parseRelease(await git(root, ['log', '-1', '--format=%H %ct'], undefined, 5_000).catch(() => ''))) })
