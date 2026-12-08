// 조건부 공개: 검증 AI가 '보완 필요'로 판정했고 추천안이 있는 보류 사업에 IR을 만들어 공개한다
//   node scripts/open-conditional.mjs [동시 실행 수]
// 앱 서버(8787, data/app.db)를 이 프로세스에서 띄운다(AI가 이 서버의 MCP 도구를 쓴다).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';

const limit = Math.max(1, Number(process.argv[2]) || 3);
const log = (...a) => { const line = `${new Date().toISOString()} ${a.join(' ')}`; console.log(line); fs.appendFileSync(path.join(config.dataDir, 'open-conditional.log'), line + '\n'); };
await import('../server/index.js');
const { q } = await import('../server/db.js');
const { getVentureRaw } = await import('../server/lib/ventures.js');
const { conditionalOpen } = await import('../server/ai/reviewer.js');
const { produceIr } = await import('../server/ai/irwriter.js');
const queue = q.all("SELECT id FROM ventures WHERE status='shelved' AND COALESCE(json_extract(plan,'$.isTest'),0)=0").map((r) => r.id)
  .filter((id) => { const v = getVentureRaw(id); return v.plan?.review?.planVersion === v.planVersion && conditionalOpen(v.plan.review, v.plan); });
log('start', queue.join(','));
const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
  while (queue.length) {
    const id = queue.shift();
    try { const ir = await produceIr(id, {}); log('opened', id, 'ir', ir.version); }
    catch (e) { log('failed', id, String(e.message || e).slice(0, 240)); }
  }
});
await Promise.all(workers);
log('done');
process.exit(0);
