// 렌더 모드(?render=...): 서버의 헤드리스 브라우저가 트윈 화면을 캡처·녹화할 때 쓰는 화면
import { get, set } from './store.js';
import { selectVenture } from './actions.js';
import { api } from './api.js';
import * as player from './ir/player.js';
import SpaceTwin from './space/SpaceTwin.jsx';
import { useStore } from './store.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await sleep(150); } };
const idle = (map) => new Promise((res) => { if (map.loaded() && !map.isMoving()) return res(); map.once('idle', res); setTimeout(res, 12000); });

export const renderMode = new URLSearchParams(location.search).get('render');
if (renderMode) window.__render = renderMode;

export async function runRender() {
  const q = new URLSearchParams(location.search);
  const id = q.get('venture');
  const d = player.twinRef.current;
  if (renderMode === 'common') {
    // 사업과 무관한 공통 안내: 부산 전체를 배경으로 슬라이드와 자막만 재생한다
    const c = await api('/api/common/' + q.get('id'));
    set((s) => ({ ir: c.ir, player: { ...s.player, muted: true } }));
    d.map.jumpTo({ center: [129.062, 35.158], zoom: 10.9, pitch: 50, bearing: -18 });
    await idle(d.map); await sleep(600);
    window.__startIr = () => { window.__irT0 = Date.now(); window.__beats = []; player.openIr(0, 0); };
    window.__ready = true;
    return;
  }
  if (renderMode === 'space') { await selectVenture(id, { fly: false }); await until(() => get().venture); return; } // SpaceRender 가 __ready 를 올린다
  await selectVenture(id, { fly: false });
  await until(() => get().zone && get().venture);
  const site = { ...get().venture.listing, sigungu: get().venture.sigungu };
  if (renderMode === 'cue') {
    d.map.jumpTo({ center: [site.lng, site.lat], zoom: 15.4, pitch: 50, bearing: 10 });
    const cue = get().scenes?.cues?.[q.get('cue')];
    player.showCue(cue ? { ...cue.cue, camera: cue.cue.camera ? { ...cue.cue.camera, orbit: false, duration: 600 } : undefined } : {});
    await sleep(1200); await idle(d.map); await sleep(2600);
  } else if (renderMode === 'orbit') {
    d.map.jumpTo({ center: [site.lng, site.lat], zoom: 16.7, pitch: 60, bearing: -30 });
    await idle(d.map); await sleep(800);
  } else if (renderMode === 'ir') {
    if (q.has('version')) {
      const { ir } = await api('/api/ventures/' + id + '/ir?version=' + encodeURIComponent(q.get('version')));
      if (!ir) throw new Error('녹화할 IR 버전이 없습니다');
      set({ ir });
    }
    d.map.jumpTo({ center: [site.lng, site.lat], zoom: 17.2, pitch: 48, bearing: 18 });
    await idle(d.map); await sleep(600);
    set((s) => ({ player: { ...s.player, muted: true } }));
    window.__startIr = () => { window.__irT0 = Date.now(); window.__beats = []; player.openIr(0, 0); };
  }
  window.__ready = true;
}

export function SpaceRender() {
  const v = useStore((s) => s.venture);
  const q = new URLSearchParams(location.search);
  if (!v?.plan?.alternatives) return null;
  const alt = v.plan.alternatives.find((a) => a.id === (q.get('alt') || v.plan.recommendedId)) || v.plan.alternatives[0];
  const concept = alt.concepts.find((c) => c.id === q.get('concept')) || alt.concepts.find((c) => c.id === alt.recommendedConceptId) || alt.concepts[0];
  return <div className="space-render"><SpaceTwin listing={v.listing} alt={alt} concept={concept} mode={q.get('mode') || 'concept'} preset={q.get('preset') || 'iso'} interactive={false} onReady={() => { window.__ready = true; }} /></div>;
}
