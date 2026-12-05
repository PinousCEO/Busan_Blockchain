// MCP6~11: IR 작성 · 나레이션 · 영상 · 디지털 트윈 · 슬라이드(PPT) · 질의응답
import * as z from 'zod/v4';
import { defineServer, notConfigured } from './registry.js';
import { q, now, J, P, uid } from '../db.js';
import * as IR from '../lib/ir.js';
import * as V from '../lib/ventures.js';
import * as L from '../lib/listings.js';
import * as PL from '../lib/planning.js';
import { synthesize, ttsStatus } from '../lib/tts.js';
import { compute, withOverrides, manwon } from '../../shared/model.js';
import { IR_CHAPTERS } from '../../shared/policy.js';
import { archetype } from '../../shared/catalog.js';
import { emit } from '../tasks.js';

const briefCache = new Map();
async function briefFor(ventureId) {
  const v = V.getVentureRaw(ventureId);
  if (!v) throw new Error('사업 없음');
  const key = `${ventureId}:${v.planVersion}:${v.updatedAt}`;
  if (!briefCache.has(key)) { briefCache.clear(); briefCache.set(key, await IR.buildBrief(ventureId)); }
  return briefCache.get(key);
}
export { briefFor };

// ── MCP6 ────────────────────────────────────────────────────────────────────
defineServer({
  name: 'ir-studio', order: 6, title: 'MCP6 IR 작성',
  description: '사업 자료로 공개 투자설명회(IR) 대본을 만든다. 대본의 모든 숫자는 브리프에서 나와야 하며, 문장마다 디지털 트윈 장면(cue)을 붙인다. 저장 시 숫자·장면·구성을 검증한다.',
  tools: [
    { name: 'get_ir_brief', title: 'IR 브리프', description: 'IR 작성에 쓸 자료 묶음을 돌려준다: 후보지, 상권 수치, 사업 대안과 금액, 예산, 인테리어 가안, 모집·의결·절차·환급 조건, 장 목록(chapters), 사용할 수 있는 장면 목록(cues: 지도 강조·3D 매장·슬라이드·영상)과 각 장면에서 화면에 표시되는 숫자.',
      input: { venture_id: z.string() },
      handler: async ({ venture_id }) => { const b = await briefFor(venture_id); return { ...b.brief, _summary: `브리프: 장면 ${b.brief.cues.length}개, 대안 ${b.brief.alternatives.length}개` }; } },
    { name: 'save_ir_script', title: 'IR 대본 저장', description: 'IR 대본을 검증하고 저장한다. scenes 는 8개 장(recommend, reasons, alternatives, counter, space, budget, funding, risks)을 순서대로 포함한다. 각 beat 는 한두 문장(170자 이하, 자연스러운 존댓말)과 cue_id 하나. 숫자는 브리프에 있는 값만 쓸 수 있다. 검증 오류가 있으면 오류 목록을 돌려주므로 고쳐서 다시 저장한다.',
      input: { venture_id: z.string(), title: z.string(),
        scenes: z.array(z.object({ chapter: z.enum(IR_CHAPTERS.map((c) => c.key)), title: z.string().optional(),
          beats: z.array(z.object({ text: z.string().describe('나레이션이자 자막. 한두 문장'), cue_id: z.string().describe('브리프 cues 의 cue_id') })).min(1).max(7) })).length(IR_CHAPTERS.length) },
      handler: async (a, ctx) => {
        const b = await briefFor(a.venture_id);
        const errors = IR.validateScript(a.scenes, b.brief, b.cues);
        if (errors.length) return { saved: false, errors: errors.slice(0, 30), _summary: `검증 오류 ${errors.length}건` };
        const order = IR_CHAPTERS.map((c) => c.key);
        const scenes = a.scenes.slice().sort((x, y) => order.indexOf(x.chapter) - order.indexOf(y.chapter));
        const ir = IR.saveIr(a.venture_id, { title: a.title, scenes, model: ctx.model || null }, b.cues, b.slides, b.view.planVersion);
        return { saved: true, ir_version: ir.version, scenes: ir.scenes.length, beats: ir.scenes.reduce((s, x) => s + x.beats.length, 0), _summary: `IR v${ir.version} 저장` };
      } },
    { name: 'get_ir_script', title: 'IR 대본 조회', description: '저장된 최신 IR 대본(장·문장·장면)을 돌려준다.', input: { venture_id: z.string() },
      handler: async ({ venture_id }) => { const ir = IR.getIr(venture_id); if (!ir) throw new Error('IR 없음');
        return { version: ir.version, plan_version: ir.planVersion, title: ir.title, scenes: ir.scenes.map((s) => ({ chapter: s.chapter, title: s.title, beats: s.beats.map((x) => ({ id: x.id, text: x.text, cue_id: x.cueId })) })), verification: ir.verification, _summary: `IR v${ir.version}` }; } },
    { name: 'revise_beats', title: '문장 수정', description: '검증에서 지적된 문장만 고친다. beat id 와 새 문장(필요하면 새 cue_id)을 준다. 숫자·장면 검증을 다시 한다.',
      input: { venture_id: z.string(), edits: z.array(z.object({ beat_id: z.string(), text: z.string(), cue_id: z.string().optional() })).min(1) },
      handler: async (a) => {
        const b = await briefFor(a.venture_id);
        const cur = IR.getIr(a.venture_id); if (!cur) throw new Error('IR 없음');
        const scenes = cur.scenes.map((s) => ({ ...s, beats: s.beats.filter((x) => !String(x.cueId).startsWith('common_')) })).filter((s) => s.beats.length).map((s) => ({ chapter: s.chapter, beats: s.beats.map((x) => { const e = a.edits.find((y) => y.beat_id === x.id); return { text: e ? e.text : x.text, cue_id: e?.cue_id || x.cueId, _id: x.id }; }) }));
        const errors = IR.validateScript(scenes, b.brief, b.cues);
        if (errors.length) return { saved: false, errors, _summary: `검증 오류 ${errors.length}건` };
        IR.updateIr(a.venture_id, cur.version, (ir) => { for (const s of ir.scenes) for (const x of s.beats) { const e = a.edits.find((y) => y.beat_id === x.id); if (e) { x.text = e.text.trim(); x.audio = null; if (e.cue_id) { x.cueId = e.cue_id; x.cue = b.cues[e.cue_id].cue; x.cueLabel = b.cues[e.cue_id].label; } } } });
        return { saved: true, edited: a.edits.length, _summary: `${a.edits.length}개 문장 수정` };
      } },
  ],
});

// ── MCP7 ────────────────────────────────────────────────────────────────────
export async function narrateIr(ventureId) {
  const ir = IR.getIr(ventureId); if (!ir) throw new Error('IR 없음');
  const beats = ir.scenes.flatMap((s) => s.beats).filter((b) => !b.common); // 공통 안내 영상은 자체 음성을 쓴다
  const commonMs = ir.scenes.flatMap((s) => s.beats).reduce((t, b) => t + (b.common?.durationMs || 0), 0);
  const audio = await synthesize(beats.map((b) => b.text));
  const st = ttsStatus();
  IR.updateIr(ventureId, ir.version, (x) => { let i = 0; for (const s of x.scenes) for (const b of s.beats) { if (b.common) continue; const a = audio[i++]; b.audio = { url: a.url, durationMs: a.durationMs }; } x.media.narration = { provider: st.provider, voice: st.voice, at: now(), totalMs: commonMs + audio.reduce((t, a) => t + (a.durationMs || 0), 0) }; });
  return { beats: beats.length, totalMs: commonMs + audio.reduce((t, a) => t + (a.durationMs || 0), 0), provider: st.provider, voice: st.voice };
}

defineServer({
  name: 'narration', order: 7, title: 'MCP7 나레이션',
  description: 'IR 대본과 답변을 실제 음성으로 합성한다. 자막과 음성은 같은 문장을 쓴다.',
  requires: () => [{ provider: '고품질 음성', env: ['ELEVENLABS_API_KEY (+ELEVENLABS_VOICE_ID)', '또는 OPENAI_API_KEY'], gives: '자연스러운 한국어 나레이션. 미설정 시 Windows 내장 한국어 음성 사용' }],
  tools: [
    { name: 'voice_status', title: '음성 상태', description: '사용 중인 음성 합성 공급자와 음성 이름.', input: {}, handler: async () => ({ ...ttsStatus(), _summary: ttsStatus().provider || '미연결' }) },
    { name: 'narrate_ir', title: 'IR 음성 합성', description: 'IR 대본의 모든 문장을 음성 파일로 만들고 길이를 기록한다.', input: { venture_id: z.string() },
      handler: async ({ venture_id }) => { const r = await narrateIr(venture_id); return { ...r, _summary: `${r.beats}개 문장, ${Math.round(r.totalMs / 1000)}초 (${r.voice})` }; } },
    { name: 'speak', title: '문장 음성 합성', description: '문장 하나를 음성 파일로 만든다.', input: { text: z.string().max(600) },
      handler: async ({ text }) => { const [a] = await synthesize([text]); return { url: a.url, duration_ms: a.durationMs, _summary: `${Math.round(a.durationMs / 100) / 10}초` }; } },
  ],
});

// ── MCP8 ────────────────────────────────────────────────────────────────────
defineServer({
  name: 'ir-video', order: 8, title: 'MCP8 IR 영상',
  description: '디지털 트윈 화면과 나레이션을 합쳐 영상 파일을 만든다. 설명 중에 끼워 넣을 짧은 영상(후보지 선회, 매장 가안 둘러보기)과 IR 전체 영상을 렌더한다.',
  tools: [
    { name: 'render_clip', title: '짧은 영상 렌더', description: 'kind: site_orbit(후보지 고정 전경) | concept_walk(추천 가안의 조감과 정면). 렌더한 영상은 IR 장면 목록(cues)에 video_* 로 추가된다.',
      input: { venture_id: z.string(), kind: z.enum(['site_orbit', 'concept_walk']), seconds: z.number().min(4).max(20).default(8) },
      handler: async (a) => { const R = await import('../lib/render.js'); const c = await R.renderClip(a.venture_id, a.kind, a.seconds); briefCache.clear(); return { ...c, _summary: `${c.title} ${c.seconds}초` }; } },
    { name: 'ensure_common_clips', title: '공통 안내 영상 준비', description: '모든 사업에 같은 내용(자금 보관과 의결 원칙, 진행 절차, 중단과 환급 원칙)을 한 번만 영상으로 만들어 저장한다. 이미 있으면 다시 만들지 않는다.', input: {},
      handler: async () => { const R = await import('../lib/render.js'); const r = await R.ensureCommon(); return { clips: r.map((c) => ({ id: c.id, title: c.title, seconds: Math.round(c.durationMs / 1000), reused: !!c.reused })), _summary: r.map((c) => `${c.title} ${Math.round(c.durationMs / 1000)}초${c.reused ? '(저장본)' : ''}`).join(', ') }; } },
    { name: 'render_ir_video', title: 'IR 전체 영상', description: '저장된 IR을 처음부터 끝까지 재생해 나레이션이 들어간 MP4로 만든다.', input: { venture_id: z.string() },
      handler: async (a) => { const R = await import('../lib/render.js'); const r = await R.renderIrVideo(a.venture_id); return { ...r, _summary: `IR 영상 ${Math.round(r.seconds)}초` }; } },
  ],
});

// ── MCP9 ────────────────────────────────────────────────────────────────────
const pt = z.tuple([z.number(), z.number()]).describe('[x, y] 미터');
defineServer({
  name: 'digital-twin', order: 9, title: 'MCP9 디지털 트윈',
  description: '부산 3D 트윈의 장면을 만들고, 매물의 2D 도면·사진을 3D 공간 구조로 바꾼다. 도면이나 사진에서 추정한 구조는 실측 전까지 "추정"으로 표시된다.',
  tools: [
    { name: 'list_scenes', title: '장면 목록', description: '이 사업에서 트윈이 보여줄 수 있는 장면(cue)과 각 장면에 표시되는 숫자.', input: { venture_id: z.string() },
      handler: async ({ venture_id }) => { const b = await briefFor(venture_id); return { cues: b.brief.cues, _summary: `장면 ${b.brief.cues.length}개` }; } },
    { name: 'capture_scene', title: '장면 캡처', description: '트윈 장면을 이미지로 캡처한다(슬라이드·PPT·기록용).', input: { venture_id: z.string(), cue_id: z.string() },
      handler: async (a) => { const R = await import('../lib/render.js'); const r = await R.captureCue(a.venture_id, a.cue_id); return { ...r, _summary: `캡처 ${a.cue_id}` }; } },
    { name: 'set_floorplan', title: '2D 도면 등록', description: '방 구조 2D 자료(방별 다각형 꼭짓점, 문·창 위치, 천장 높이)를 매물에 등록한다. 트윈이 이 도면을 벽으로 세워 3D 구조로 보여준다. 좌표 단위는 미터, 원점은 점포 전면 왼쪽 모서리.',
      input: { listing_id: z.string(), rooms: z.array(z.object({ name: z.string(), polygon: z.array(pt).min(3) })).min(1),
        openings: z.array(z.object({ type: z.enum(['door', 'window', 'entrance']), a: pt, b: pt })).default([]), ceiling_height_m: z.number().min(2).max(8).default(2.7),
        source: z.string().describe('자료 출처. 예: 현장 실측, 중개사 제공 도면, 사진 추정, 샘플 도면'), verified: z.boolean().default(false) },
      handler: async (a) => { const fp = normalizeFloorplan(a); const l = L.applyFieldData(a.listing_id, { floorplan: fp, note: `2D 도면 등록(${a.source}) — 총 ${fp.areaM2}㎡` }, 'AI');
        return { listing_id: l.id, area_m2: fp.areaM2, rooms: fp.rooms.map((r) => ({ name: r.name, area_m2: r.areaM2 })), _summary: `도면 ${fp.areaM2}㎡, 방 ${fp.rooms.length}개` }; } },
    { name: 'floorplan_from_image', title: '도면 이미지 → 2D 구조', description: '매물에 올라온 도면 이미지를 AI 비전으로 읽어 방 다각형과 문·창 위치로 바꾸고 등록한다. 이미지에 적힌 치수를 축척으로 쓴다.',
      input: { listing_id: z.string() },
      handler: async (a) => { const S = await import('../lib/space.js'); const r = await S.floorplanFromImage(a.listing_id); return { ...r, _summary: `도면 인식 ${r.area_m2}㎡` }; } },
    { name: 'compare_listing_photo', title: '현장 사진과 3D 가안 비교', description: '선택한 사진·3D 배치·마감에 맞는 원본과 예상 이미지 주소를 조회한다. example은 예시 여부, available은 완성된 비교 쌍의 유무다. comparison_key로 같은 사진과 배치의 편집을 요청할 수 있다.',
      input: { venture_id: z.string(), alternative_id: z.string().optional(), concept_id: z.string().optional(),
        photo_url: z.string().optional(), wall: z.enum(['front', 'back', 'left', 'right']).optional(),
        aspect_ratio: z.number().positive().max(50).optional() },
      handler: async args => (await import('../lib/photo-comparison.js')).photoComparison(args) },
    { name: 'prepare_listing_photo', title: '현장 원본으로 예상 이미지 만들기', description: '현장 담당자 또는 운영자가 등록된 원본 사진과 현재 3D 가안 렌더를 참조해 같은 구도의 예상 이미지를 생성한다. 가안 파일은 담당자가 비교 후 공개한다.',
      input: { venture_id: z.string(), alternative_id: z.string(), concept_id: z.string(), photo_url: z.string(), comparison_key: z.string(), wall: z.enum(['front','back','left','right']).optional(), regenerate: z.boolean().optional() },
      handler: async (args, ctx) => {
        if (!ctx.requireField) throw Object.assign(new Error('현장 담당자로 접속하세요.'), { status: 403 });
        await ctx.requireField(args.venture_id);
        return (await import('../lib/photo-comparison.js')).prepareComparison(args);
      } },
    { name: 'space_from_photos', title: '사진 → 공간 구조', description: '매물 내부 사진을 AI 비전으로 읽어 공간 크기·개구부·마감·상태를 추정하고 3D 공간 자료로 등록한다. 추정값이며 실측으로 교체해야 한다.',
      input: { listing_id: z.string() },
      handler: async (a) => { const S = await import('../lib/space.js'); const r = await S.spaceFromPhotos(a.listing_id); return { ...r, _summary: `사진 ${r.photos}장 분석` }; } },
    { name: 'get_space_model', title: '공간 모델 조회', description: '트윈이 쓰는 매물의 3D 공간 자료(도면·사진 분석 결과·출처·검증 여부).', input: { listing_id: z.string() },
      handler: async ({ listing_id }) => { const l = L.getListing(listing_id); if (!l) throw new Error('매물 없음'); return { floorplan: l.floorplan, space: l.space || null, photos: (l.photos || []).length, _summary: l.floorplan ? `도면(${l.floorplan.source})` : '도면 없음' }; } },
  ],
});

const polyArea = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
export function normalizeFloorplan(a) {
  const rooms = a.rooms.map((r) => ({ name: r.name, polygon: r.polygon.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]), areaM2: Math.round(polyArea(r.polygon) * 10) / 10 }));
  return { kind: 'polygon', unit: 'm', rooms, openings: a.openings || [], ceilingHeight: a.ceiling_height_m ?? a.ceilingHeight ?? 2.7, areaM2: Math.round(rooms.reduce((s, r) => s + r.areaM2, 0) * 10) / 10, source: a.source, verified: !!a.verified };
}

// ── MCP10 ───────────────────────────────────────────────────────────────────
defineServer({
  name: 'ir-slides', order: 10, title: 'MCP10 슬라이드·PPT',
  description: 'IR에 쓰는 슬라이드 자료를 만들고 PowerPoint 파일로 내보낸다. 슬라이드의 숫자는 사업 예산 계산과 같은 값이다.',
  tools: [
    { name: 'get_slides', title: '슬라이드 자료', description: '현재 사업계획으로 만든 슬라이드 자료(대안 비교, 예산, 월 손익, 인테리어 가안, 모집 조건, 의결 항목, 절차, 위험).', input: { venture_id: z.string() },
      handler: async ({ venture_id }) => { const b = await briefFor(venture_id); return { slides: b.slides, _summary: `슬라이드 ${Object.keys(b.slides).length}장` }; } },
    { name: 'build_deck', title: 'PPT 만들기', description: 'IR 전체를 PowerPoint(.pptx)로 만든다. 트윈 캡처 이미지가 있으면 함께 넣는다.', input: { venture_id: z.string() },
      handler: async ({ venture_id }) => { const D = await import('../lib/deck.js'); const r = await D.buildDeck(venture_id); return { ...r, _summary: `PPT ${r.slides}장` }; } },
  ],
});

// ── MCP11 ───────────────────────────────────────────────────────────────────
const visual = z.object({
  kind: z.enum(['cue', 'competitors', 'stores', 'hours', 'calc', 'none']).describe('답변과 함께 트윈이 보여줄 화면'),
  cue_id: z.string().optional().describe('kind=cue: IR 장면 목록의 cue_id (슬라이드·3D 매장·영상 포함)'),
  subcategories: z.array(z.string()).optional().describe('kind=competitors|stores: 상가정보 소분류명'),
  groups: z.array(z.string()).optional().describe('kind=stores: restaurant|cafe|dessert|bar|convenience|retail|service'),
  trait: z.enum(['grill', 'fry', 'grillfry', 'menu_unknown']).optional(),
  radius_m: z.number().int().max(500).optional(), day: z.number().int().min(0).max(6).optional(), hour: z.number().min(0).max(23.99).optional(),
  calc_id: z.string().optional().describe('kind=calc: recalculate 가 돌려준 calc_id'),
});

export function resolveVisual(vis, cues, calcs) {
  if (!vis || vis.kind === 'none') return null;
  if (vis.kind === 'cue') return cues[vis.cue_id]?.cue || null;
  const r = vis.radius_m || (vis.kind === 'competitors' ? 500 : 300);
  if (vis.kind === 'competitors') return { camera: { target: 'zone', zoom: r > 300 ? 15.2 : 15.8 }, ring: r, show: { type: 'competitors', subs: vis.subcategories || [], radius: r, label: (vis.subcategories || []).join('·') } };
  if (vis.kind === 'stores') { const sel = { radius: r, ...(vis.groups ? { groups: vis.groups } : {}), ...(vis.subcategories ? { subs: vis.subcategories } : {}), ...(vis.trait ? { trait: vis.trait } : {}) };
    return { camera: { target: 'zone' }, ring: r, show: { type: 'stores', sel, label: (vis.subcategories || vis.groups || [vis.trait || '점포']).join('·') } }; }
  if (vis.kind === 'hours') return { camera: { target: 'zone' }, ring: r, show: { type: 'hours', day: vis.day ?? 4, hour: vis.hour ?? 21, radius: r } };
  if (vis.kind === 'calc') { const c = calcs.find((x) => x.id === vis.calc_id) || calcs[calcs.length - 1]; return c ? { overlay: { type: 'calc', calc: c } } : null; }
  return null;
}

export const qaSessions = new Map(); // qaId → { calcs:[], answer:null }

defineServer({
  name: 'ir-qa', order: 11, title: 'MCP11 IR 질의응답',
  description: '방문자가 IR 도중 던진 자유 질문에 답하기 위한 도구. 사업 자료를 확인하고, 조건을 바꿔 손익을 다시 계산하고, 근거와 함께 답을 제출한다. 자료가 없으면 무엇이 없는지 답한다.',
  tools: [
    { name: 'get_qa_context', title: '질문 맥락', description: '사업 자료 전체(브리프)와 지금까지의 공개 질문·답변 요약, 답변에 쓸 수 있는 장면 목록을 돌려준다.', input: { venture_id: z.string() },
      handler: async ({ venture_id }) => { const b = await briefFor(venture_id);
        const prev = q.all(`SELECT question, answer FROM qa WHERE venture_id=? AND status='answered' ORDER BY created_at DESC LIMIT 6`, venture_id).map((r) => ({ q: r.question, a: (r.answer || '').slice(0, 160) }));
        return { ...b.brief, previous_qa: prev, _summary: '사업 자료 확인' }; } },
    { name: 'recalculate', title: '조건 변경 재계산', description: '가정값을 바꿔 예산과 손익을 다시 계산한다. 예: 임대료 인상(monthlyRent), 하루 결제 감소(dailyVisitors), 직원 없이 운영(staffCount=0), 객단가(ticket). 바꾸기 전과 후를 함께 돌려준다.',
      input: { venture_id: z.string(), alternative_id: z.string().optional().describe('생략하면 추천안'),
        overrides: z.record(z.string(), z.number()).describe('키: monthlyRent, deposit, dailyVisitors, ticket, cogsRate, staffCount, areaM2, adsMonthly, utilities, openDays'), label: z.string().describe('무엇을 바꿨는지 한 줄. 예: 월 임대료 120만원 → 180만원') },
      handler: async (a, ctx) => {
        const v = V.ventureView(a.venture_id); if (!v) throw new Error('사업 없음');
        const alt = v.plan.alternatives.find((x) => x.id === (a.alternative_id || v.plan.recommendedId)); if (!alt) throw new Error('대안 없음');
        const before = alt.calc; const a2 = withOverrides(alt.assumptions, a.overrides); const after = compute(a2);
        const pick = (c) => ({ setup: c.setup, opex: c.opex, reserve: c.reserve, target: c.target, revenue: c.revenue, fixed: c.fixed, wages: c.wages, profit: c.profit, bepDailyVisitors: c.bepDailyVisitors, paybackMonths: c.paybackMonths });
        const changes = Object.keys(a.overrides).map((k) => ({ field: k, from: k === 'staffCount' ? alt.assumptions.staff.reduce((s, x) => s + x.count, 0) : alt.assumptions[k], to: a.overrides[k] }));
        const calc = { id: uid('calc_'), label: a.label, altId: alt.id, altName: alt.name, changes, before: pick(before), after: pick(after), at: now() };
        const sid = ctx.qaId; if (sid && qaSessions.has(sid)) qaSessions.get(sid).calcs.push(calc);
        const f = (c) => ({ 월매출: manwon(c.revenue), 월고정비: manwon(c.fixed), 월손익: manwon(c.profit), 손익분기하루결제건수: c.bepDailyVisitors, 모집목표: manwon(c.target), 회수기간개월: c.paybackMonths });
        return { calc_id: calc.id, alternative: alt.name, changes, before: f(before), after: f(after), diff: { 월손익변화: manwon(after.profit - before.profit), 손익분기결제건수변화: Math.round((after.bepDailyVisitors - before.bepDailyVisitors) * 10) / 10, 모집목표변화: manwon(after.target - before.target) },
          _summary: `${a.label}: 월손익 ${manwon(before.profit)} → ${manwon(after.profit)}` };
      } },
    { name: 'submit_answer', title: '답변 제출', description: '질문에 대한 최종 답을 제출한다. 한 번만 호출한다. answer 는 합니다체 2~5문장. 확인한 사실과 가설·추정을 구분하고, 자료가 없으면 missing_data 에 무엇이 없는지 적는다.',
      input: { answer: z.string().min(10).max(900), evidence: z.array(z.object({ text: z.string(), source: z.string().describe('자료 이름과 기준 시점. 예: 상가정보 2026-09-30, OSM 2026-12-02, 사업계획 v2 예산 계산') })).max(6),
        missing_data: z.array(z.string()).default([]).describe('답하는 데 부족했던 자료'), visual, related_chapter: z.enum(IR_CHAPTERS.map((c) => c.key)).optional().describe('관련 IR 장') },
      handler: async (a, ctx) => { const s = qaSessions.get(ctx.qaId); if (!s) throw new Error('질문 세션 없음'); s.answer = a; return { accepted: true, _summary: a.answer.slice(0, 80) }; } },
  ],
});
