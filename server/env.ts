import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Where the data is when SDLC_DATA does not say: a folder of before the product's present name is gone on with. The same rule: install.sh. */
export function dataHome(home = homedir()): string {
  const [old, now] = ['metaframe-sdlc', 'metaframe-task-factory'].map(d => join(home, '.local/share', d))
  return existsSync(join(old, 'sdlc.db')) ? old : now
}

/** Who keeps this server for other people. All three or none: without them there are no terms and no privacy page (src/Legal.tsx). */
export type Keeper = { name: string; country: string; email: string }
export function keeperFromEnv(env: NodeJS.ProcessEnv): Keeper | undefined {
  const [name, country, email] = ['NAME', 'COUNTRY', 'EMAIL'].map(k => env[`SDLC_LEGAL_${k}`]?.trim())
  return name && country && email ? { name, country, email } : undefined
}
