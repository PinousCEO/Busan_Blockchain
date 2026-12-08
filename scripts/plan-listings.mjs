// 여러 실제 매물을 AI가 동시에 기획한다: 상권 분석 → 사업 대안·예산·인테리어 → 검증 AI 반박 → 통과하면 IR 작성
//   node scripts/plan-listings.mjs <매물 id> [<매물 id> ...]
// 앱 서버(8787, data/app.db)를 이 프로세스에서 띄운다. AI 에이전트가 이 서버의 MCP 도구를 호출하기 때문이다.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';

const ids = process.argv.slice(2);
if (!ids.length) throw new Error('기획할 매물 id를 넣으세요.');
const log = (...a) => { const line = `${new Date().toISOString()} ${a.join(' ')}`; console.log(line); fs.appendFileSync(path.join(config.dataDir, 'plan-listings.log'), line + '\n'); };

await import('../server/index.js');
const { planNewVenture } = await import('../server/ai/planner.js');
const { produceIr } = await import('../server/ai/irwriter.js');
log('start', ids.join(','));
const results = await Promise.allSettled(ids.map(async (listingId) => {
  const r = await planNewVenture({ listingId });
  log('planned', listingId, r.ventureId, r.review?.overall, (r.review?.summary || '').slice(0, 160));
  if (r.review?.overall === 'pass') {
    await produceIr(r.ventureId, {});
    log('ir done', listingId, r.ventureId);
  }
  return r;
}));
for (const [i, r] of results.entries()) log('result', ids[i], r.status, r.status === 'fulfilled' ? r.value.ventureId + ' ' + r.value.review?.overall : String(r.reason?.message || r.reason).slice(0, 300));
process.exit(0);
