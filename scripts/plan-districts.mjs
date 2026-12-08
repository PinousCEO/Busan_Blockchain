// 구·군마다 AI가 실제 매물을 수집해 사업을 기획한다(상권 분석 → 사업 대안·예산·인테리어 → 검증 AI 반박 → 통과하면 IR)
//   node scripts/plan-districts.mjs [동시 실행 수] [구·군 ...]   (구·군을 안 주면 사업이 없는 구·군 전부)
// 앱 서버(8787, data/app.db)를 이 프로세스에서 띄운다. AI 에이전트가 이 서버의 MCP 도구를 호출하기 때문이다.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';

const [limitArg, ...named] = process.argv.slice(2);
const limit = Math.max(1, Number(limitArg) || 4);
const log = (...a) => { const line = `${new Date().toISOString()} ${a.join(' ')}`; console.log(line); fs.appendFileSync(path.join(config.dataDir, 'plan-districts.log'), line + '\n'); };

await import('../server/index.js');
const { planNewVenture } = await import('../server/ai/planner.js');
const { produceIr } = await import('../server/ai/irwriter.js');
const { listVentures } = await import('../server/lib/ventures.js');
const all = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'busan-districts.json'), 'utf8')).features.map((f) => f.properties.name);
const covered = new Set(listVentures().map((v) => v.sigungu));
const queue = named.length ? named : all.filter((d) => !covered.has(d));
log('start', limit, 'parallel', queue.join(','));

async function one(sigungu) {
  try {
    const r = await planNewVenture({ sigungu });
    log('planned', sigungu, r.ventureId, r.review?.overall, (r.shelved || []).join('+'), (r.review?.summary || '').slice(0, 140));
    if (r.review?.overall === 'pass') { await produceIr(r.ventureId, {}); log('ir done', sigungu, r.ventureId); }
  } catch (e) { log('failed', sigungu, String(e.message || e).slice(0, 240)); }
}
const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => { while (queue.length) await one(queue.shift()); });
await Promise.all(workers);
log('done');
process.exit(0);
