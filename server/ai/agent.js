// MCP 도구를 쓰는 AI 에이전트 실행기
//  - claude-cli: Claude Code CLI가 이 서버의 /mcp/<name> (Streamable HTTP)에 직접 접속해 도구를 호출
//  - anthropic : Messages API 도구 루프. 같은 레지스트리의 도구를 그대로 실행
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as z from 'zod/v4';
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { aiStatus, shouldFallback, activateFallback } from './provider.js';
import { servers, callTool } from '../mcp/registry.js';
import { uid } from '../db.js';
import { agentToken } from './access.js';

const workDir = path.join(config.cacheDir, 'ai-cwd');
fs.mkdirSync(workDir, { recursive: true });

function runCliAgent({ system, prompt, mcp, runId, ventureId, qaId, effort, timeoutMs, model, webSearch }) {
  const st = aiStatus();
  const qs = new URLSearchParams({ ...(runId ? { run: runId } : {}), ...(ventureId ? { venture: ventureId } : {}), ...(qaId ? { qa: qaId } : {}), model: model || config.aiCliModel }).toString();
  const cfg = { mcpServers: Object.fromEntries(mcp.map((n) => [n, { type: 'http', headers:{'x-busan-agent-token':agentToken}, url: `http://127.0.0.1:${config.port}/mcp/${n}${qs ? '?' + qs : ''}` }])) };
  const cfgFile = path.join(workDir, `mcp-${uid()}.json`);
  fs.writeFileSync(cfgFile, JSON.stringify(cfg), { mode:0o600 });
  return new Promise((resolve, reject) => {
    const args = ['-p', '--output-format', 'json', '--model', model || config.aiCliModel, '--system-prompt', system,
      '--no-session-persistence', '--strict-mcp-config', '--mcp-config', cfgFile, '--disable-slash-commands',
      '--tools', webSearch ? 'WebSearch,WebFetch' : '', '--allowedTools', ...mcp.map((n) => `mcp__${n}`), ...(webSearch ? ['WebSearch', 'WebFetch'] : [])];
    if (effort) args.push('--effort', effort);
    const child = spawn(st.cli, args, { cwd: workDir, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`AI 에이전트 시간 초과(${Math.round(timeoutMs / 1000)}초)`)); }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.rm(cfgFile, () => {});
      try {
        const j = JSON.parse(out);
        if (j.is_error) return reject(new Error('Claude CLI 오류: ' + String(j.result || j.subtype).slice(0, 400)));
        resolve({ text: j.result || '', model: Object.keys(j.modelUsage || {})[0] || model, turns: j.num_turns, costUsd: j.total_cost_usd, denials: j.permission_denials || [] });
      } catch { reject(new Error(`Claude CLI 실패(code ${code}): ${(err || out).slice(0, 500)}`)); }
    });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

let client = null;
async function runApiAgent({ system, prompt, mcp, runId, ventureId, qaId, effort, maxTurns = 40, webSearch }) {
  client ||= new Anthropic({ apiKey: config.anthropicKey });
  const tools = [];
  const route = new Map();
  for (const n of mcp) for (const t of servers.get(n).tools) {
    const name = `${n}__${t.name}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    route.set(name, [n, t.name]);
    tools.push({ name, description: t.description, input_schema: z.toJSONSchema(z.object(t.input || {})) });
  }
  if (webSearch) tools.push({ type: 'web_search_20260209', name: 'web_search', max_uses: 6 });
  const messages = [{ role: 'user', content: prompt }];
  let turns = 0, msg;
  for (;;) {
    msg = await client.messages.stream({ model: config.aiModel, max_tokens: 32000, thinking: { type: 'adaptive' }, output_config: { effort: effort || 'medium' }, system, tools, messages }).finalMessage();
    turns++;
    if (msg.stop_reason === 'refusal') throw new Error('모델이 요청을 거절했습니다');
    if (msg.stop_reason === 'max_tokens') throw new Error('응답이 길이 제한에 걸렸습니다');
    if (msg.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: msg.content }); continue; }
    if (msg.stop_reason !== 'tool_use' || turns >= maxTurns) break;
    const uses = msg.content.filter((b) => b.type === 'tool_use');
    const results = await Promise.all(uses.map(async (u) => {
      const r = route.get(u.name);
      try {
        if (!r) throw new Error('unknown tool');
        const def = servers.get(r[0]).tools.find((t) => t.name === r[1]);
        const args = z.object(def.input || {}).parse(u.input); // 입력 검증
        const out = await callTool(r[0], r[1], args, { runId, ventureId, qaId, model: config.aiModel });
        return { type: 'tool_result', tool_use_id: u.id, content: typeof out === 'string' ? out : JSON.stringify(out) };
      } catch (e) {
        return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: (e.code === 'NOT_CONFIGURED' ? '연결되지 않은 기능: ' : '도구 오류: ') + e.message };
      }
    }));
    messages.push({ role: 'assistant', content: msg.content }, { role: 'user', content: results });
  }
  return { text: msg.content.filter((b) => b.type === 'text').map((b) => b.text).join(''), model: msg.model, turns };
}

export async function runAgent(o) {
  const st = aiStatus();
  if (!st.ready) { const e = new Error(st.reason + ' — ' + st.action); e.code = 'AI_NOT_CONFIGURED'; e.action = st.action; throw e; }
  const t0 = Date.now();
  let res, provider = st.provider;
  if (provider === 'anthropic') res = await runApiAgent(o);
  else {
    try { res = await runCliAgent({ ...o, timeoutMs: o.timeoutMs || 900000 }); }
    catch (e) { if (!shouldFallback(e)) throw e; activateFallback(e.message); client = null; provider = 'anthropic'; res = await runApiAgent(o); }
  }
  return { ...res, provider, ms: Date.now() - t0 };
}
