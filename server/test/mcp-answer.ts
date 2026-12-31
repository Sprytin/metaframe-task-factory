/** An MCP answer's body: JSON, or the last message of a stream. */
export async function mcpAnswer(r: Response): Promise<Record<string, any>> {
  const s = await r.text()
  return JSON.parse(/event-stream/.test(r.headers.get('content-type') ?? '') ? s.trim().split('\n').findLast(l => l.startsWith('data:'))!.slice(5) : s)
}
