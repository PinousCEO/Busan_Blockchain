// 공개 Q&A: 자유 질문 → AI가 MCP 도구로 자료 조회·재계산 → 근거와 장면이 붙은 답변 저장
import { runAgent } from './agent.js';
import { HOUSE_RULES } from './rules.js';
import { startTask, finishTask, failTask, emit } from '../tasks.js';
import { briefFor, qaSessions, resolveVisual } from '../mcp/ir-servers.js';
import { synthesize } from '../lib/tts.js';
import { getIr } from '../lib/ir.js';
import { getVentureRaw } from '../lib/ventures.js';
import { q, now, J, P, uid } from '../db.js';

const SYSTEM = `당신은 직접 기획한 부산 공동 창업 사업의 공개 투자설명회에서 방문자의 질문에 답하는 AI 창업 기획자입니다.
${HOUSE_RULES}
[답변 원칙]
- 먼저 ir-qa.get_qa_context 로 사업 자료를 확인합니다. 자료에 답이 있으면 추가 조회 없이 답합니다.
- 마트와 배달 등 대체 수단까지 고려한다. 상호·지번이 같은 등록 행을 여러 지점으로 단정하지 않고, 영업시간·즉석 반찬 취급 여부는 독립 근거가 있을 때만 말한다. 정보가 없다는 점을 추천 근거로 삼지 않는다.
- 경쟁점·점포 분포를 묻는 질문은 busan-commerce 도구로 실제 조회합니다. 조건이 바뀌면 어떻게 되는지 묻는 질문은 ir-qa.recalculate 로 실제 계산합니다. 암산하지 않습니다.
- 답은 ir-qa.submit_answer 로 한 번 제출합니다. 2~5문장, 자연스러운 존댓말. 결론을 먼저 말하고 근거 수치를 붙입니다.
- 답변과 함께 보여줄 화면(visual)을 고릅니다: 경쟁점 질문은 competitors, 업종 분포는 stores, 영업 시간대는 hours, 비용·손익 변화는 calc, 그 밖에는 알맞은 cue.
- 자료가 없어 답할 수 없는 부분은 지어내지 않고 missing_data 에 무엇이 없는지 적습니다. 예: 실제 유동인구, 실제 임대료.
- 사업과 무관한 질문에는 이 사업 자료로 답할 수 없다고 짧게 답합니다. 투자를 권유하거나 수익을 보장하지 않습니다.`;

const row = (r) => r && ({ id: r.id, ventureId: r.venture_id, question: r.question, answer: r.answer, evidence: P(r.evidence, []), scene: P(r.scene), calcs: P(r.calc, {})?.calcs || [], missing: P(r.missing, []),
  planVersion: r.plan_version, irVersion: r.ir_version, sceneIndex: r.scene_index, model: r.model, status: r.status, asker: r.asker, createdAt: r.created_at, answeredAt: r.answered_at, ...P(r.calc, {})?.extra });

export function listQa(ventureId) { return q.all('SELECT * FROM qa WHERE venture_id=? ORDER BY created_at DESC', ventureId).map(row); }
export function getQa(id) { return row(q.get('SELECT * FROM qa WHERE id=?', id)); }

export function submitQuestion(ventureId, { question, sceneIndex = null, asker = '방문자' }) {
  const v = getVentureRaw(ventureId);
  if (!v) throw new Error('사업 없음');
  const text = String(question || '').trim().slice(0, 300);
  if (text.length < 2) { const e = new Error('질문을 입력하세요'); e.status = 400; throw e; }
  const id = uid('qa_');
  q.run(`INSERT INTO qa(id,venture_id,question,status,plan_version,ir_version,scene_index,asker,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
    id, ventureId, text, 'pending', v.planVersion, v.irVersion, sceneIndex, String(asker).slice(0, 24), now());
  emit('qa', { ventureId, qa: getQa(id) });
  answer(id).catch(() => {});
  return getQa(id);
}

async function answer(id) {
  const qa = getQa(id);
  const runId = startTask({ kind: 'qa', title: '공개 질문 답변', purpose: qa.question, ventureId: qa.ventureId, inputs: { qaId: id, question: qa.question } });
  qaSessions.set(id, { calcs: [], answer: null });
  try {
    const ir = getIr(qa.ventureId);
    const where = qa.sceneIndex != null && ir?.scenes[qa.sceneIndex] ? `질문 시점: IR ${ir.scenes[qa.sceneIndex].no}장 "${ir.scenes[qa.sceneIndex].title}" 설명 중.` : '';
    const res = await runAgent({ system: SYSTEM, runId, ventureId: qa.ventureId, qaId: id, mcp: ['ir-qa', 'busan-commerce', 'venture-budget'], effort: 'low', timeoutMs: 300000, purpose: 'qa',
      prompt: `venture_id="${qa.ventureId}" 사업의 공개 IR에서 방문자가 물었습니다.\n${where}\n\n질문: "${qa.question}"\n\n도구로 확인한 뒤 ir-qa.submit_answer 로 답을 제출하십시오.` });
    const s = qaSessions.get(id);
    if (!s.answer) throw new Error('AI가 답변을 제출하지 않았습니다');
    const { cues } = await briefFor(qa.ventureId);
    const scene = resolveVisual(s.answer.visual, cues, s.calcs);
    let audio = null;
    try { const [a] = await synthesize([s.answer.answer]); audio = { url: a.url, durationMs: a.durationMs }; } catch { /* 음성 없이 저장 */ }
    const chapterIdx = s.answer.related_chapter && ir ? ir.scenes.findIndex((x) => x.chapter === s.answer.related_chapter) : -1;
    q.run(`UPDATE qa SET answer=?, evidence=?, scene=?, calc=?, missing=?, model=?, status='answered', answered_at=?, scene_index=coalesce(?, scene_index) WHERE id=?`,
      s.answer.answer, J(s.answer.evidence), J(scene), J({ calcs: s.calcs, extra: { audio, relatedSceneIndex: chapterIdx >= 0 ? chapterIdx : null, ms: res.ms } }), J(s.answer.missing_data || []), res.model, now(), null, id);
    finishTask(runId, { summary: s.answer.answer.slice(0, 200), model: res.model, ms: res.ms, turns: res.turns });
  } catch (e) {
    q.run(`UPDATE qa SET status='failed', answer=?, answered_at=? WHERE id=?`, `답변을 만들지 못했습니다: ${e.message}`, now(), id);
    failTask(runId, e, { blocked: e.code === 'AI_NOT_CONFIGURED', action: e.action });
  } finally {
    qaSessions.delete(id);
    emit('qa', { ventureId: qa.ventureId, qa: getQa(id) });
  }
}

// 서버가 내려가 답을 못 받은 질문은 실패로 표시(답변된 것처럼 보이지 않게)
export function sweepPendingQa() { q.run(`UPDATE qa SET status='failed', answer='서버 재시작으로 답변이 중단되었습니다. 다시 질문해 주세요.', answered_at=? WHERE status='pending'`, now()); }
