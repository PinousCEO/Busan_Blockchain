// 음성 공급자를 바꾼 뒤(예: OPENAI_API_KEY 등록) 공개 사업의 나레이션과 저장 영상을 모두 새 음성으로 다시 만든다.
//   서버를 재시작한 다음: node scripts/renarrate.mjs
import { ttsStatus } from '../server/lib/tts.js';
import { listVentures } from '../server/lib/ventures.js';
import { getIr } from '../server/lib/ir.js';
import { callTool } from '../server/mcp/registry.js';
import '../server/mcp/planning-servers.js';
import '../server/mcp/ir-servers.js';
import { renderCommon, renderIrVideo, renderClip } from '../server/lib/render.js';
const st = ttsStatus();
console.log('음성:', st.provider, st.voice, st.model || '', st.route || '');
if (st.provider === 'sapi') console.log('※ 아직 Windows 내장 음성입니다. .env 에 OPENAI_API_KEY 를 넣고 서버를 재시작했는지 확인하세요.');
for (const id of ['governance', 'process', 'refund']) { const r = await renderCommon(id, { force: true }); console.log('공통 영상', id, Math.round(r.durationMs / 1000) + '초'); }
for (const v of listVentures().filter((x) => x.status !== 'shelved')) {
  if (!getIr(v.id)) continue;
  const r = await callTool('narration', 'narrate_ir', { venture_id: v.id }, { ventureId: v.id });
  console.log('나레이션', v.name, JSON.stringify(r).slice(0, 120));
  for (const k of ['site_orbit', 'concept_walk']) await renderClip(v.id, k, 8);
  const vid = await renderIrVideo(v.id); console.log('IR 영상', v.name, vid?.seconds ? vid.seconds + '초' : '');
}
process.exit(0);
