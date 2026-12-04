// 화면 디자인이 바뀐 뒤 저장 영상을 다시 녹화한다 — node scripts/rerender.mjs <ventureId...>
import { renderCommon, renderIrVideo, renderClip } from '../server/lib/render.js';
for (const id of ['governance', 'process', 'refund']) { const r = await renderCommon(id, { force: true }); console.log('common', id, Math.round(r.durationMs / 1000) + 's'); }
for (const v of process.argv.slice(2)) {
  for (const k of ['site_orbit', 'concept_walk']) { const c = await renderClip(v, k, 8); console.log('clip', v, k, c?.url || ''); }
  const r = await renderIrVideo(v); console.log('ir video', v, JSON.stringify(r).slice(0, 160));
}
process.exit(0);
