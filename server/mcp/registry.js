// MCP 서버 레지스트리
// 각 MCP 서버는 { name, title, description, tools[] } 로 정의하고
//  - HTTP(Streamable, stateless):  POST /mcp/<name>      ← 앱 내부 AI 에이전트와 외부 MCP 클라이언트가 사용
//  - stdio:                         node server/mcp/stdio.js <name>
// 두 방식으로 같은 도구를 노출한다.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { startTask, finishTask, failTask } from '../tasks.js';

export const servers = new Map();

export function defineServer(def) { servers.set(def.name, def); return def; }

const brief = (v, n = 600) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > n ? s.slice(0, n) + '…' : s; };

export function notConfigured(message, action) {
  const e = new Error(message);
  e.code = 'NOT_CONFIGURED';
  e.action = action;
  return e;
}

// 도구 한 번 실행(앱 내부에서도 같은 경로로 호출해 기록을 남긴다)
export async function callTool(serverName, toolName, args = {}, ctx = {}) {
  const def = servers.get(serverName);
  const tool = def?.tools.find((t) => t.name === toolName);
  if (!tool) throw new Error(`알 수 없는 도구: ${serverName}.${toolName}`);
  const taskId = ctx.silent ? null : startTask({
    kind: 'tool', title: `${def.title} · ${tool.title || tool.name}`, purpose: tool.purpose || tool.description.split('\n')[0],
    inputs: { server: serverName, tool: toolName, args }, parentId: ctx.runId || null, ventureId: ctx.ventureId || args.venture_id || null, zoneId: ctx.zoneId || null,
  });
  try {
    const out = await tool.handler(args, { ...ctx, taskId });
    if (taskId) finishTask(taskId, { summary: out?._summary || brief(out, 400) });
    if (out && typeof out === 'object') delete out._summary;
    return out;
  } catch (e) {
    if (taskId) failTask(taskId, e, { blocked: e.code === 'NOT_CONFIGURED', action: e.action });
    throw e;
  }
}

export function buildMcpServer(name, ctx = {}) {
  const def = servers.get(name);
  if (!def) return null;
  const server = new McpServer({ name: def.name, version: '0.1.0' }, { instructions: def.description });
  for (const t of def.tools) {
    server.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.input || {} }, async (args) => {
      try {
        const out = await callTool(name, t.name, args, ctx);
        return { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] };
      } catch (e) {
        const msg = e.code === 'NOT_CONFIGURED'
          ? `연결되지 않은 기능입니다: ${e.message}${e.action ? ' | 필요한 조치: ' + e.action : ''}. 이 자료 없이 진행하고, 확보하지 못했다고 명시하라.`
          : `도구 오류: ${e.message}`;
        return { isError: true, content: [{ type: 'text', text: msg }] };
      }
    });
  }
  return server;
}

export function mountMcp(app) {
  app.post('/mcp/:name', async (req, res) => {
    const ctx = { runId: req.query.run || null, ventureId: req.query.venture || null, zoneId: req.query.zone || null, qaId: req.query.qa || null, model: req.query.model || null,
      requireField: async id => (await import('../auth.js')).requireRole(req, id, ['field']) };
    const server = buildMcpServer(req.params.name, ctx);
    if (!server) return res.status(404).json({ jsonrpc: '2.0', error: { code: -32601, message: 'unknown MCP server' }, id: null });
    try {
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => { transport.close(); server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: String(e.message) }, id: null });
    }
  });
  const na = (req, res) => res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
  app.get('/mcp/:name', na);
  app.delete('/mcp/:name', na);
  app.get('/api/mcp', (req, res) => {
    res.json([...servers.values()].map((s) => ({
      name: s.name, title: s.title, description: s.description, order: s.order,
      endpoint: `/mcp/${s.name}`, stdio: `node server/mcp/stdio.js ${s.name}`,
      requires: (typeof s.requires === 'function' ? s.requires() : s.requires) || [],
      tools: s.tools.map((t) => ({ name: t.name, title: t.title, description: t.description })),
    })).sort((a, b) => (a.order || 0) - (b.order || 0)));
  });
}
