import assert from 'node:assert/strict'

/**
 * Gives a board its code the way it gets one in life: a finished task about it, made over MCP, so the next ones begin
 * there. `post` is the signed-in person's call to the server.
 */
export async function boardCode(base: string, post: (path: string, body: unknown) => Promise<any>, orgId: string, project: string, cycle: string, repo: string) {
  const { token } = await post('/api/tokens', { orgId, name: 'e2e', scope: 'work' })
  const r = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'task_create', arguments: { title: 'Прошлая задача', project, cycle, step: 'done', repo } } }) })
  const text = await r.text()
  assert.ok(r.ok && /Создана/.test(text), text)
}
