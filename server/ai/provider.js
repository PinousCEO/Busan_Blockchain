// AI 공급자: (1) Anthropic API (ANTHROPIC_API_KEY) (2) 로컬 Claude Code CLI(로그인된 계정)
// 두 경로 모두 실제 Claude 모델을 호출한다. 가상 응답 경로는 없다.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';

let cliPath = null;
function findCli() {
  if (cliPath !== null) return cliPath;
  const cands = [
    process.env.CLAUDE_CLI_PATH,
    process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
    path.join(os.homedir(), '.claude', 'local', 'claude.exe'),
    path.join(os.homedir(), '.local', 'bin', 'claude.exe'),
    path.join(os.homedir(), '.local', 'bin', 'claude'),
    '/usr/local/bin/claude',
  ].filter(Boolean);
  cliPath = cands.find((p) => fs.existsSync(p)) || '';
  return cliPath;
}

// 예비 API 키: Claude Code CLI가 사용량 한도 등으로 실패하면 그때부터 API로 전환한다
let fallback = null;
export function shouldFallback(err) { return !!config.anthropicFallbackKey && !config.anthropicKey && /limit|quota|credit|overloaded|capacity|429|사용량|한도/i.test(String(err?.message || err)); }
export function activateFallback(reason) { config.anthropicKey = config.anthropicFallbackKey; client = null; fallback = { at: new Date().toISOString(), reason: String(reason).slice(0, 200) }; console.error('[AI] CLI 사용량 부족 → 예비 API 키로 전환:', fallback.reason); }

export function aiStatus() {
  const want = config.aiProvider;
  if ((want === 'anthropic' || !want) && config.anthropicKey) return { provider: 'anthropic', model: config.aiModel, ready: true, fallback };
  if ((want === 'claude-cli' || !want) && findCli()) return { provider: 'claude-cli', model: config.aiCliModel, ready: true, cli: findCli(), fallbackKey: config.anthropicFallbackKey ? '등록됨(사용량 부족 시 자동 전환)' : null };
  return {
    provider: null, ready: false,
    reason: 'AI 연결 없음',
    action: 'ANTHROPIC_API_KEY 환경변수를 설정하거나, 이 PC에 Claude Code CLI를 설치·로그인하세요(CLAUDE_CLI_PATH로 경로 지정 가능).',
  };
}

export function extractJson(text) {
  if (!text) throw new Error('빈 응답');
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const cand = fence ? fence[1] : text;
  const s = cand.indexOf('{');
  const e = cand.lastIndexOf('}');
  if (s < 0 || e < 0) throw new Error('JSON을 찾지 못했습니다');
  return JSON.parse(cand.slice(s, e + 1));
}

const workDir = path.join(config.cacheDir, 'ai-cwd');
fs.mkdirSync(workDir, { recursive: true });

function runCli({ system, prompt, model, webSearch, effort, timeoutMs, images }) {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--output-format', 'json', '--model', model, '--system-prompt', system,
      '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands'];
    if (effort) args.push('--effort', effort);
    if (images?.length) args.push('--tools', 'Read', '--allowedTools', 'Read', '--add-dir', ...[...new Set(images.map((f) => path.dirname(f)))]);
    else if (webSearch) args.push('--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch', 'WebFetch');
    else args.push('--tools', '');
    const child = spawn(findCli(), args, { cwd: workDir, windowsHide: true, env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`AI 응답 시간 초과(${Math.round(timeoutMs / 1000)}초)`)); }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(out);
        if (j.is_error) return reject(new Error('Claude CLI 오류: ' + String(j.result || j.subtype).slice(0, 300)));
        resolve({ text: j.result || '', model: Object.keys(j.modelUsage || {})[0] || model, usage: j.usage, costUsd: j.total_cost_usd, webSearches: j.usage?.server_tool_use?.web_search_requests || 0 });
      } catch {
        reject(new Error(`Claude CLI 실패(code ${code}): ${(err || out).slice(0, 400)}`));
      }
    });
    const NL = String.fromCharCode(10);
    child.stdin.write(images?.length ? ['먼저 Read 도구로 다음 이미지 파일을 모두 여십시오:', ...images.map((f, i) => `${i + 1}. ${f}`), '', prompt].join(NL) : prompt);
    child.stdin.end();
  });
}

let client = null;
async function runApi({ system, prompt, webSearch, effort, schema, images }) {
  client ||= new Anthropic({ apiKey: config.anthropicKey });
  const params = {
    model: config.aiModel,
    max_tokens: 32000,
    thinking: { type: 'adaptive' },
    output_config: { effort: effort || 'medium' },
    system,
    messages: [{ role: 'user', content: images?.length ? [...images.map((f) => ({ type: 'image', source: { type: 'base64', media_type: /.png$/i.test(f) ? 'image/png' : /.webp$/i.test(f) ? 'image/webp' : 'image/jpeg', data: fs.readFileSync(f).toString('base64') } })), { type: 'text', text: prompt }] : prompt }],
  };
  if (schema) params.output_config.format = { type: 'json_schema', schema };
  if (webSearch) params.tools = [{ type: 'web_search_20260209', name: 'web_search', max_uses: 6 }];
  try {
    let msg = await client.messages.stream(params).finalMessage();
    // 서버 도구 실행 중 일시정지된 경우 이어서 진행
    for (let i = 0; i < 4 && msg.stop_reason === 'pause_turn'; i++) {
      params.messages = [...params.messages, { role: 'assistant', content: msg.content }];
      msg = await client.messages.stream(params).finalMessage();
    }
    if (msg.stop_reason === 'refusal') throw new Error('모델이 요청을 거절했습니다');
    if (msg.stop_reason === 'max_tokens') throw new Error('응답이 길이 제한에 걸렸습니다');
    const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    return { text, model: msg.model, usage: msg.usage, webSearches: msg.usage?.server_tool_use?.web_search_requests || 0 };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('ANTHROPIC_API_KEY가 유효하지 않습니다');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Anthropic API 요청 한도 초과 — 잠시 후 다시 시도하세요');
    if (e instanceof Anthropic.APIError) throw new Error(`Anthropic API 오류 ${e.status}: ${e.message}`);
    throw e;
  }
}

/**
 * @param {{system:string, prompt:string, json?:boolean, schema?:object, webSearch?:boolean, effort?:string, purpose?:string, timeoutMs?:number}} o
 */
export async function ask(o) {
  const st = aiStatus();
  if (!st.ready) { const e = new Error(st.reason + ' — ' + st.action); e.code = 'AI_NOT_CONFIGURED'; throw e; }
  const t0 = Date.now();
  let res;
  if (st.provider === 'anthropic') res = await runApi(o);
  else {
    const model = o.purpose === 'qa' && config.aiQaCliModel ? config.aiQaCliModel : config.aiCliModel;
    try { res = await runCli({ ...o, model, timeoutMs: o.timeoutMs || (o.webSearch ? 420000 : 300000) }); }
    catch (e) { if (!shouldFallback(e)) throw e; activateFallback(e.message); res = await runApi(o); st.provider = 'anthropic'; }
  }
  res.provider = st.provider;
  res.ms = Date.now() - t0;
  if (o.json || o.schema) {
    try { res.data = extractJson(res.text); } catch (e) {
      // 한 번 더: JSON만 다시 요청
      const retry = st.provider === 'anthropic'
        ? await runApi({ ...o, prompt: o.prompt + '\n\n반드시 JSON 객체 하나만 출력하라. 설명 문장이나 코드 펜스를 붙이지 마라.' })
        : await runCli({ ...o, model: config.aiCliModel, timeoutMs: 300000, prompt: o.prompt + '\n\n반드시 JSON 객체 하나만 출력하라. 설명 문장이나 코드 펜스를 붙이지 마라.' });
      res.text = retry.text;
      res.data = extractJson(retry.text);
      res.ms = Date.now() - t0;
    }
  }
  return res;
}
