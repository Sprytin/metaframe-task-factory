/** Two texts line by line, in reading order: the lines both have, the old ones taken out, the new ones put in their place. */
export type DiffLine = ['same' | 'del' | 'add', string]

export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before ? before.replace(/\n+$/, '').split('\n') : [], b = after ? after.replace(/\n+$/, '').split('\n') : []
  // the longest run of common lines from every pair of places to the ends
  const w = b.length + 1, common = new Uint32Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    common[i * w + j] = a[i] === b[j] ? common[(i + 1) * w + j + 1] + 1 : Math.max(common[(i + 1) * w + j], common[i * w + j + 1])
  const out: DiffLine[] = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push(['same', a[i]]); i++; j++ }
    else if (i < a.length && (j >= b.length || common[(i + 1) * w + j] >= common[i * w + j + 1])) out.push(['del', a[i++]])
    else out.push(['add', b[j++]])
  }
  return out
}
