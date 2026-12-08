// 아주 작은 전역 상태 저장소
import { useSyncExternalStore } from 'react';

const listeners = new Set();
let state = {
  status: null, catalog: null, city: null,
  ventures: [], listings: [], mcp: [],
  district: null,            // 선택한 구·군
  ventureId: null, venture: null, zone: null,
  listingId: null,           // 사업 없이 고른 후보 공간
  tab: 'overview',
  leftTab: 'regions',
  groupsOn: { restaurant: true, cafe: true, dessert: true, bar: true, convenience: true, retail: false, service: false, other: false },
  layersOn: { stores: true, listings: true, ventures: true, grid: true, buildings: true, districts: true, facilities: false, hours: false },
  hud: null,                 // 지도 위 요약(발표·질문 장면)
  view: null,
  ir: null, irMeta: null, qa: [], scenes: null, listing: null, storeCard: null, askingId: null, lastTool: null,
  player: { open: false, playing: false, scene: 0, beat: 0, resume: null, rate: 1, muted: false, voice: (typeof localStorage !== 'undefined' && localStorage.getItem('bt.voice')) || 'server' },
  stage: null,               // 중앙 무대: { type:'space'|'slide'|'video'|'photos', ... }
  answerCard: null,          // 발표 밖에서 다시 보는 질문 답변: { qa, playing }
  tasks: [], running: {},
  acct: null,                // 오른쪽 위 계정 영역: null | 'login' | 'join' | 'me'
  me: null,                  // 로그인한 회원
  toast: null,
  selectedAltId: null, selectedConceptId: null, overrides: {},
};

export const get = () => state;
export function set(patch) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  listeners.forEach((l) => l());
}
export function useStore(sel = (s) => s) {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => sel(state));
}
export function toast(msg, kind = 'info') {
  set({ toast: { msg, kind, at: Date.now() } });
  setTimeout(() => { if (get().toast && Date.now() - get().toast.at >= 3900) set({ toast: null }); }, 4000);
}
