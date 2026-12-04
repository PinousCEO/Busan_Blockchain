// MCP 서버를 stdio로 실행: node server/mcp/stdio.js <서버 이름>
// 예) Claude Desktop·Claude Code 등 외부 MCP 클라이언트에서 직접 붙일 때 사용
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import './planning-servers.js';
import './ir-servers.js';
import { buildMcpServer, servers } from './registry.js';

const name = process.argv[2];
const server = buildMcpServer(name, {});
if (!server) {
  process.stderr.write(`알 수 없는 MCP 서버: ${name}\n사용 가능: ${[...servers.keys()].join(', ')}\n`);
  process.exit(1);
}
await server.connect(new StdioServerTransport());
