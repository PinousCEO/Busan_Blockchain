import { api, post } from './api.js';
import { get, set, toast } from './store.js';
import { twinRef, openAnswer, closeIr } from './ir/player.js';

const mine = new Set(); // 내가 보낸 질문(답이 오면 자동 재생)

export async function bootstrap() {
  const [status, catalog, city, ventures, listings, mcp, tasks] = await Promise.all([
    api('/api/status'), api('/api/catalog'), api('/api/city'), api('/api/ventures'), api('/api/listings?view=map'), api('/api/mcp'), api('/api/tasks?limit=120'),
  ]);
  set({ status, catalog, city, ventures, listings, mcp, tasks });
}

export async function reloadVentures() { set({ ventures: await api('/api/ventures') }); }
export async function reloadListings() { set({ listings: await api('/api/listings?view=map') }); }

export function selectDistrict(name) {
  set({ district: name });
  twinRef.current?.selectDistrict(name);
}

async function loadZone(lat, lng) { return api(`/api/zone?lat=${lat}&lng=${lng}&r=500`); }

export async function loadVenture(id,onPrimaryReady) {
  const venture = await api('/api/ventures/'+id);
  if (get().ventureId !== id) return null;
  set({ venture });
  onPrimaryReady?.();
  await Promise.all([
    api('/api/ventures/'+id+'/ir').then(irMeta => {
      if (get().ventureId === id) set({ ir: irMeta.ir, irMeta });
    }),
    api('/api/ventures/'+id+'/qa').then(qa => { if (get().ventureId === id) set({ qa }); }),
    venture.plan?.alternatives && api('/api/ventures/'+id+'/scenes').catch(()=>null).then(scenes => {
      if (get().ventureId === id) set({ scenes });
    }),
  ]);
  if (get().ventureId !== id) return null;
  return venture;
}

export async function selectVenture(id, { fly = true, tab, alternativeId = null, conceptId = null, spaceComparison = false, photoUrl = null, onPrimaryReady } = {}) {
  if (get().player.open || get().player.answer || get().answerCard) closeIr();
  set({ ventureId: id, listingId: null, venture: null, zone: null, ir: null, irMeta: null, qa: [], scenes: null, hud: null, stage: null, overrides: {}, selectedAltId: alternativeId, selectedConceptId: conceptId, tab: tab || 'overview' });
  const v = await loadVenture(id,onPrimaryReady);
  if (!v) return;
  set({ district: v.sigungu });
  if (spaceComparison && v.plan?.alternatives?.length) set({ stage: { type:'space', mode:'concept', altId:alternativeId, conceptId, photoUrl } });
  const site = { ...v.listing, sigungu: v.sigungu };
  if (fly && !get().player.open) twinRef.current?.flySite(site, { zoom: 16.4 });
  try {
    const zone = await loadZone(v.lat, v.lng);
    if (get().ventureId !== id) return;
    set({ zone });
    twinRef.current?.setZone(zone, site);
  } catch (e) { toast('구역 자료를 불러오지 못했습니다: ' + e.message, 'error'); }
}

export async function selectListing(id) {
  if (get().player.open || get().player.answer || get().answerCard) closeIr();
  // 먼저 선택을 바꾸고, 응답이 왔을 때 여전히 같은 후보지를 보고 있을 때만 반영한다(빠르게 다른 곳을 누른 경우)
  set({ listingId: id, listing: null, ventureId: null, venture: null, ir: null, qa: [], zone: null, hud: null, stage: null });
  let l;
  try { l = await api(`/api/listings/${id}`); }
  catch (e) { if (get().listingId === id) { set({ listingId: null }); toast('후보 공간을 불러오지 못했습니다: ' + e.message, 'error'); } return; }
  if (get().listingId !== id) return;
  set({ listing: l, district: l.sigungu });
  twinRef.current?.flySite(l, { zoom: 16.4 });
  try { const zone = await loadZone(l.lat, l.lng); if (get().listingId === id) { set({ zone }); twinRef.current?.setZone(zone, l); } } catch { /* ignore */ }
}

export function goHome() {
  if (get().player.open || get().player.answer || get().answerCard) closeIr();
  set({ ventureId: null, venture: null, listingId: null, listing: null, zone: null, ir: null, qa: [], hud: null, stage: null, district: null, storeCard: null, leftTab: 'regions', acct: null });
  const t = twinRef.current; t?.setZone(null, null); t?.selectDistrict(null); t?.flyHome();
}

export function clearSelection() {
  if (get().player.open || get().player.answer || get().answerCard) closeIr();
  set({ ventureId: null, venture: null, listingId: null, listing: null, zone: null, ir: null, qa: [], hud: null, stage: null });
  twinRef.current?.setZone(null, null);
}

export async function askQuestion(question, sceneIndex = null) {
  const id = get().ventureId;
  try {
    const qa = await post(`/api/ventures/${id}/qa`, { question, sceneIndex, acknowledgePublic: true, asker: get().me?.nickname || '방문자' });
    mine.add(qa.id);
    set((s) => ({ qa: [qa, ...s.qa.filter((x) => x.id !== qa.id)], tab: s.player.open ? s.tab : 'qa', askingId: qa.id }));
    return qa;
  } catch (e) { toast(e.message + (e.action ? ` — ${e.action}` : ''), 'error'); throw e; }
}

export async function requestIr() {
  const id = get().ventureId;
  try { await post(`/api/ventures/${id}/ir`, {}); set((s) => ({ irMeta: { ...s.irMeta, producing: true } })); toast('AI가 IR을 작성하기 시작했습니다'); } catch (e) { toast(e.message, 'error'); }
}
export async function requestPlan(sigungu) {
  try { await post('/api/ai/plan', { sigungu }); toast(`AI가 ${sigungu || '부산'}에서 새 사업 후보를 조사하기 시작했습니다. 진행 상황은 화면 위쪽에 표시됩니다`); } catch (e) { toast(e.message + (e.action ? ` — ${e.action}` : ''), 'error'); }
}

// 서버 이벤트 반영
let ventureTimer = null;
export function onServerEvent(ev) {
  if (ev.type === 'notify' && get().me) set((s) => ({ noticeTick: (s.noticeTick || 0) + 1 }));
  if (['funding', 'gov', 'work', 'ops', 'notify', 'interest'].includes(ev.type) && (!ev.ventureId || ev.ventureId === get().ventureId)) set((s) => ({ ev: { ...(s.ev || {}), [ev.type]: ((s.ev || {})[ev.type] || 0) + 1 } }));
  if (ev.type === 'task') {
    // 공개 목록에 없는 사업(검증용)의 업무는 그 사업을 보고 있을 때만 표시
    if (ev.task.venture_id && ev.task.venture_id !== get().ventureId && !get().ventures.some((v) => v.id === ev.task.venture_id)) return;
    set((s) => { const i = s.tasks.findIndex((t) => t.id === ev.task.id); const tasks = i >= 0 ? s.tasks.map((t, j) => (j === i ? ev.task : t)) : [ev.task, ...s.tasks].slice(0, 400); return { tasks, lastTool: ev.task.kind === 'tool' ? ev.task : s.lastTool }; });
  } else if (ev.type === 'venture') {
    clearTimeout(ventureTimer);
    ventureTimer = setTimeout(async () => { await reloadVentures(); reloadListings(); if (ev.ventureId && ev.ventureId === get().ventureId) loadVenture(ev.ventureId); }, 300);
  } else if (ev.type === 'qa' && ev.ventureId === get().ventureId) {
    set((s) => ({ qa: [ev.qa, ...s.qa.filter((x) => x.id !== ev.qa.id)].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), askingId: s.askingId === ev.qa.id && ev.qa.status !== 'pending' ? null : s.askingId }));
    if (mine.has(ev.qa.id) && ev.qa.status === 'answered') { mine.delete(ev.qa.id); openAnswer(ev.qa); }
    if (mine.has(ev.qa.id) && ev.qa.status === 'failed') { mine.delete(ev.qa.id); toast(ev.qa.answer, 'error'); }
  }
}
