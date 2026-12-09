// 사업계획 발표 영상을 한꺼번에 만든다(시연 서버가 떠 있어야 한다).
//   PORT=8788 SOLANA_CLUSTER=devnet node scripts/render-plan-videos.mjs [몫] [나눌 수]     예: 0 3 / 1 3 / 2 3 을 동시에 실행
import { listVentures } from '../server/lib/ventures.js';
import { kvGet } from '../server/db.js';
import { ventureView } from '../server/lib/ventures.js';
import { planPresentation } from '../server/lib/plan-ir.js';
import { renderPlanVideo } from '../server/lib/render.js';
const [part = '0', of = '1'] = process.argv.slice(2);
const list = listVentures().filter((v) => !v.irVersion).filter((_, i) => i % Number(of) === Number(part));
for (const v of list) {
  const ir = planPresentation(ventureView(v.id));
  if (!ir) continue;
  if (kvGet(`planvideo.${v.id}`)?.key === ir.key) { console.log(v.sigungu, v.id, '이미 있음'); continue; }
  try { const r = await renderPlanVideo(v.id); console.log(v.sigungu, v.id, r.seconds + '초'); } catch (e) { console.log(v.sigungu, v.id, '실패: ' + e.message); }
}
process.exit(0);
