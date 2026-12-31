// A small MCP server over stdio: a connector for the tests to start.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
const server = new McpServer({ name: 'probe', version: '1' })
server.registerTool('ping', { description: 'Answers pong', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'pong' }] }))
await server.connect(new StdioServerTransport())
