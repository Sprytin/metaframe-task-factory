import { useLiveQuery } from 'dexie-react-hooks'

/**
 * useLiveQuery that starts from the last result it gave for the same query, so a page opened again draws its data in the
 * first frame instead of an empty one, the jump on switching tabs.
 * Keyed by the query's source and its deps; memory only.
 */
const cache = new Map<string, unknown>()
export function useLive<T>(querier: () => Promise<T> | T, deps: unknown[] = []): T | undefined {
  const key = querier.toString() + JSON.stringify(deps)
  return useLiveQuery(async () => { const v = await querier(); cache.set(key, v); return v }, deps, cache.get(key) as T | undefined)
}
