// robots.txt 확인: 외부 사이트의 공개 페이지를 읽기 전에, 그 사이트가 우리 수집기에 허용한 경로인지 본다.
// 허용되지 않은 경로는 읽지 않는다(오류로 돌려준다).
import { config } from '../../config.js';

const cache = new Map(); // origin → { at, groups }
const TTL = 6 * 3600 * 1000;
export const BOT_TOKEN = 'BusanTwin';

function parse(text) {
  const groups = []; let cur = null, lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === 'allow' || k === 'disallow') && v) cur.rules.push({ allow: k === 'allow', path: v });
  }
  return groups;
}

const toRe = (p) => new RegExp('^' + p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\$$/, '$'));

export async function robotsAllows(url) {
  const u = new URL(url);
  let c = cache.get(u.origin);
  if (!c || Date.now() - c.at > TTL) {
    const r = await fetch(u.origin + '/robots.txt', { headers: { 'user-agent': config.userAgent }, signal: AbortSignal.timeout(20000) });
    c = { at: Date.now(), groups: r.ok ? parse(await r.text()) : [], status: r.status };
    cache.set(u.origin, c);
  }
  const mine = c.groups.find((g) => g.agents.some((a) => a !== '*' && BOT_TOKEN.toLowerCase().includes(a))) || c.groups.find((g) => g.agents.includes('*'));
  if (!mine) return { allowed: true, basis: `robots.txt 규칙 없음(${c.status})` };
  const path = decodeURI(u.pathname) + u.search; const raw = u.pathname + u.search;
  let best = null;
  for (const rule of mine.rules) { const re = toRe(rule.path); if ((re.test(path) || re.test(raw)) && (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow))) best = rule; }
  return { allowed: !best || best.allow, basis: best ? `${best.allow ? 'Allow' : 'Disallow'}: ${best.path}` : '해당 규칙 없음(기본 허용)' };
}
