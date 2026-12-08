// 목록 썸네일·패널 머리 이미지가 없는 사업에 후보지 장면과 추천 가안 3D 이미지를 렌더한다
//   PORT=8788 node scripts/render-thumbs.mjs   (실행 중인 앱 서버의 화면을 캡처한다)
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';
import { captureCue, captureSpace } from '../server/lib/render.js';

const base = `http://127.0.0.1:${config.port}`;
const ventures = await (await fetch(base + '/api/ventures')).json();
for (const v of ventures) {
  const dir = path.join(config.dataDir, 'gen', v.id);
  const full = await (await fetch(`${base}/api/ventures/${v.id}`)).json();
  const jobs = [];
  if (!fs.existsSync(path.join(dir, 'cue-site.png'))) jobs.push(['cue-site', () => captureCue(v.id, 'site')]);
  const alt = full.plan?.alternatives?.find((a) => a.id === (full.active?.alternativeId || full.plan.recommendedId)) || full.plan?.alternatives?.[0];
  const conceptId = full.active?.conceptId || alt?.recommendedConceptId || alt?.concepts?.[0]?.id;
  if (alt && conceptId && !fs.existsSync(path.join(dir, `space-concept-${conceptId}-iso.png`)))
    jobs.push(['concept ' + conceptId, () => captureSpace(v.id, { altId: alt.id, conceptId })]);
  for (const [name, job] of jobs) {
    try { const r = await job(); console.log('rendered', v.id, name, r.url); }
    catch (e) { console.log('failed', v.id, name, e.message.slice(0, 120)); }
  }
}
process.exit(0);
