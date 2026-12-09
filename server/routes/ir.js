import '../mcp/ir-servers.js';
import { getIr, irVersions } from '../lib/ir.js';
import { produceIr } from '../ai/irwriter.js';
import { reviewAndRevise } from '../ai/reviewer.js';
import { listQa, getQa, submitQuestion, sweepPendingQa } from '../ai/qa.js';
import { briefFor } from '../mcp/ir-servers.js';
import { aiStatus } from '../ai/provider.js';
import { ttsStatus } from '../lib/tts.js';
import { planPresentation } from '../lib/plan-ir.js';
import { getVentureRaw, ventureView } from '../lib/ventures.js';
import { kvGet, q } from '../db.js';
import { commonScript, commonList } from '../lib/common.js';
import { callTool } from '../mcp/registry.js';
import { startTask, finishTask, failTask } from '../tasks.js';
import { requireRole, requireAdmin } from '../auth.js';
import { publishComparison } from '../lib/photo-comparison.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const running = new Set();
const QA_IN_FLIGHT = 3, QA_PER_WINDOW = 6, QA_WINDOW_MS = 10 * 60e3;

export default function (app) {
  sweepPendingQa();

  app.post('/api/ventures/:id/photo-comparison', wrap(async (req, res) => {
    const { photo_url, alternative_id, concept_id, wall, aspect_ratio } = req.body || {};
    res.json(await callTool('digital-twin', 'compare_listing_photo',
      { venture_id: req.params.id, alternative_id, concept_id, photo_url, wall, aspect_ratio }, { silent: true }));
  }));
  app.post('/api/ventures/:id/photo-comparison/prepare', wrap(async (req, res) => {
    res.json(await callTool('digital-twin', 'prepare_listing_photo', { ...req.body, venture_id: req.params.id },
      { silent: true, requireField: id => requireRole(req, id, ['field']) }));
  }));
  app.post('/api/ventures/:id/photo-comparison/publish', wrap(async (req, res) => {
    requireRole(req, req.params.id, ['field']);
    res.json(publishComparison({ ...req.body, venture_id: req.params.id }));
  }));

  app.get('/api/ventures/:id/ir', (req, res) => {
    const v = getVentureRaw(req.params.id);
    let ir = getIr(req.params.id, req.query.version ? Number(req.query.version) : null);
    // 검증을 통과하지 못해 보류한 사업, 또는 그 뒤 고친 사업계획과 맞지 않는 예전 IR은 공개하지 않는다
    let withheld = null;
    if (ir && v?.status === 'shelved') withheld = '이 투자 기회의 IR은 준비 중입니다';
    else if (ir && !req.query.version && ['researching', 'ir_open'].includes(v?.status) && ir.planVersion && ir.planVersion < v.planVersion) withheld = '사업계획이 바뀌어 IR을 다시 만들고 있습니다';
    if (withheld) ir = null;
    if (!req.query.version && !ir && (v?.status === 'shelved' || (v?.funding?.simulation && !v.irVersion))) {
      ir = planPresentation(ventureView(v.id));
      if (ir) withheld = null;
    }
    const sameVersion = (asset) => ir && asset?.irVersion === ir.version ? asset : null;
    const deck = ir?.kind === 'plan' ? ir.deck : sameVersion(kvGet(`deck.${req.params.id}.v${ir?.version}`)) || sameVersion(kvGet(`deck.${req.params.id}`));
    const planVideo = ir?.kind === 'plan' ? kvGet(`planvideo.${req.params.id}`) : null;
    const video = ir?.kind === 'plan' ? (planVideo?.key === ir.key ? planVideo : null) : sameVersion(ir?.media?.video) || sameVersion(kvGet(`irvideo.${req.params.id}`));
    const guides = commonList().filter((g) => g.stored?.url).map((g) => ({ id: g.id, title: g.title, url: g.stored.url }));
    res.json({ ir, withheld, guides, versions: irVersions(req.params.id), tts: ttsStatus(), clips: kvGet(`clips.${req.params.id}`, []), deck, video, producing: running.has(req.params.id) });
  });

  // 현재 사업계획 기준의 장면 목록·슬라이드(패널 미리보기, 질문 장면 재생에 사용)
  app.get('/api/ventures/:id/scenes', wrap(async (req, res) => { const b = await briefFor(req.params.id); res.json({ cues: b.cues, slides: b.slides }); }));

  app.get('/api/common', (req, res) => res.json(commonList()));
  app.get('/api/common/:id', wrap(async (req, res) => res.json({ ir: await commonScript(req.params.id) })));

  app.post('/api/ventures/:id/ir', (req, res) => {
    requireAdmin(req);
    const id = req.params.id;
    if (!getVentureRaw(id)) return res.status(404).json({ error: '사업 없음' });
    if (running.has(id)) return res.status(409).json({ error: 'AI가 이미 이 사업의 IR을 만들고 있습니다' });
    const st = aiStatus();
    if (!st.ready) return res.status(503).json({ error: st.reason, action: st.action });
    running.add(id);
    produceIr(id, { media: req.body?.media !== false }).catch(() => {}).finally(() => running.delete(id));
    res.status(202).json({ started: true });
  });

  // 사업 논리 검증(반박 → 기획 AI 수정 → 재검증). 통과하고 IR이 지금 계획과 맞지 않으면 IR까지 다시 만든다.
  app.post('/api/ventures/:id/review', (req, res) => {
    requireAdmin(req);
    const id = req.params.id; const v = getVentureRaw(id);
    if (!v?.plan?.alternatives) return res.status(404).json({ error: '사업계획 없음' });
    if (!['researching', 'ir_open', 'shelved'].includes(v.status)) return res.status(409).json({ error: '모집이 시작된 사업의 계획은 이 경로로 바꾸지 않습니다' });
    const key = id + ':review';
    if (running.has(key) || running.has(id)) return res.status(409).json({ error: '이미 진행 중입니다' });
    const st = aiStatus();
    if (!st.ready) return res.status(503).json({ error: st.reason, action: st.action });
    running.add(key);
    const runId = startTask({ kind: 'plan', title: '사업 논리 검증', purpose: '다른 AI가 고객 논리와 방문 가정을 반박하고, 통과하지 못하면 기획 AI가 고친 뒤 다시 심사한다', ventureId: id, nextAction: '통과 시 IR 작성' });
    (async () => {
      const review = await reviewAndRevise(id, runId);
      finishTask(runId, { summary: `${review.round}차 ${review.overallLabel} — ${review.summary}`, review: review.overall }, review.overall === 'pass' ? 'IR 작성' : '보류');
      const ir = getIr(id); const cur = getVentureRaw(id);
      if (review.overall === 'pass' && req.body?.ir !== false && (!ir || ir.planVersion < cur.planVersion)) { running.add(id); await produceIr(id, {}).catch(() => {}).finally(() => running.delete(id)); }
    })().catch((e) => failTask(runId, e, { blocked: e.code === 'AI_NOT_CONFIGURED', action: e.action })).finally(() => running.delete(key));
    res.status(202).json({ started: true, runId });
  });

  // IR 자료 제작(PPT·영상·캡처) — MCP 도구를 그대로 호출한다
  const MEDIA = { deck: ['ir-slides', 'build_deck', 'IR PPT 제작'], clip_site: ['ir-video', 'render_clip', '후보지 전경 영상 렌더', { kind: 'site_orbit', seconds: 8 }], clip_concept: ['ir-video', 'render_clip', '매장 가안 영상 렌더', { kind: 'concept_walk', seconds: 8 }], video: ['ir-video', 'render_ir_video', 'IR 전체 영상 렌더'], narration: ['narration', 'narrate_ir', 'IR 음성 합성'], common: ['ir-video', 'ensure_common_clips', '공통 안내 영상 준비'] };
  app.post('/api/ventures/:id/media', (req, res) => {
    requireAdmin(req);
    const id = req.params.id; const m = MEDIA[req.body?.kind];
    if (!m) return res.status(400).json({ error: '알 수 없는 자료 종류' });
    const key = id + ':' + req.body.kind;
    if (running.has(key)) return res.status(409).json({ error: '이미 제작 중입니다' });
    running.add(key);
    const runId = startTask({ kind: 'media', title: m[2], purpose: 'IR에 쓸 자료를 디지털 트윈과 사업 자료로 만든다', ventureId: id });
    callTool(m[0], m[1], { venture_id: id, ...(m[3] || {}) }, { runId, ventureId: id }).then((r) => finishTask(runId, { summary: JSON.stringify(r).slice(0, 200) }), (e) => failTask(runId, e, { blocked: e.code === 'NOT_CONFIGURED', action: e.action })).finally(() => running.delete(key));
    res.status(202).json({ started: true, runId });
  });

  // 공개 Q&A — 열람·질문 모두 지갑 연결이 필요 없다. 질문은 공개 기록으로 남는다.
  // 질문마다 AI 호출이 생기므로 동시에 답하는 수와 한 접속에서 보내는 횟수를 제한한다.
  const asked = new Map();
  const allowQuestion = (ip) => {
    const t = Date.now(), recent = (asked.get(ip) || []).filter((x) => t - x < QA_WINDOW_MS);
    if (asked.size > 5000) asked.clear();
    if (recent.length >= QA_PER_WINDOW) return false;
    asked.set(ip, [...recent, t]);
    return true;
  };
  app.get('/api/ventures/:id/qa', (req, res) => res.json(listQa(req.params.id)));
  app.get('/api/qa/:id', (req, res) => { const x = getQa(req.params.id); if (!x) return res.status(404).json({ error: '질문 없음' }); res.json(x); });
  app.post('/api/ventures/:id/qa', (req, res, next) => {
    try {
      const st = aiStatus();
      if (!st.ready) return res.status(503).json({ error: st.reason, action: st.action });
      if (!req.body?.acknowledgePublic) return res.status(400).json({ error: '질문과 답변이 공개 기록으로 남는다는 점에 동의해야 합니다' });
      if (q.get("SELECT count(*) c FROM qa WHERE status='pending'").c >= QA_IN_FLIGHT) return res.status(429).json({ error: 'AI가 다른 질문에 답하고 있습니다. 잠시 후 다시 질문해 주세요.' });
      if (!allowQuestion(req.ip)) return res.status(429).json({ error: '질문을 너무 자주 보냈습니다. 10분 뒤 다시 질문해 주세요.' });
      res.status(202).json(submitQuestion(req.params.id, { question: req.body.question, sceneIndex: req.body.sceneIndex ?? null, asker: req.body.asker || '방문자' }));
    } catch (e) { next(e); }
  });
}
