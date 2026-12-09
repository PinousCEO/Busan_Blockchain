// IR 제작 파이프라인: 대본 작성(MCP6) → 검증 AI → 수정 → 나레이션(MCP7) → 슬라이드·영상(MCP8·10)
import { runAgent } from './agent.js';
import { ask } from './provider.js';
import { HOUSE_RULES, IR_VOICE } from './rules.js';
import { ensureReviewed, conditionalOpen } from './reviewer.js';
import { ensurePitch } from './pitch.js';
import { startTask, finishTask, failTask, runTask } from '../tasks.js';
import { callTool } from '../mcp/registry.js';
import { briefFor, narrateIr } from '../mcp/ir-servers.js';
import * as IR from '../lib/ir.js';
import { getVentureRaw, setStatus } from '../lib/ventures.js';
import { now } from '../db.js';

const SYSTEM = `당신은 직접 조사하고 기획한 부산의 공동 창업 사업을 공개 투자설명회(IR)에서 발표하는 AI 창업 기획자입니다.
발표는 3D 디지털 트윈 위에서 진행됩니다. 문장마다 화면에 무엇을 보여줄지(cue)를 직접 고릅니다.
${HOUSE_RULES}
[발표 대본 원칙]
- 듣는 사람이 화면을 보며 따라올 수 있게, 한 문장 묶음(beat)은 한 가지만 말합니다. 문장은 짧게 끊습니다.
- 숫자는 브리프에 있는 값을 그대로 씁니다(예: "693곳", "1억 556만원"). 브리프에 없는 숫자는 쓰지 못합니다.
- 화면에 숫자가 표시되는 cue를 고르면, 그 문장에서는 화면의 숫자(numbers_on_screen)와 같은 숫자를 말합니다.
- 상권을 설명할 때는 지도 강조 cue, 돈을 설명할 때는 슬라이드 cue, 매장 모습을 설명할 때는 3D 매장 cue를 씁니다. 같은 cue를 세 번 넘게 연달아 쓰지 않습니다.
- 수익을 과장하거나 자료에 없는 숫자를 만들지 않습니다.
${IR_VOICE}`;

export async function verify(ventureId, runId) {
  const { brief } = await briefFor(ventureId);
  const ir = IR.getIr(ventureId);
  const beats = ir.scenes.flatMap((s) => s.beats.filter((b) => !String(b.cueId).startsWith('common_')).map((b) => ({ id: b.id, chapter: s.chapter, text: b.text, screen: b.cueLabel })));
  return runTask({ kind: 'verify', title: 'IR 검증 AI', purpose: '대본의 각 문장이 확보한 자료로 뒷받침되는지, 사실과 가설이 섞이지 않았는지 다른 AI 호출로 점검한다', parentId: runId, ventureId, inputs: { irVersion: ir.version, beats: beats.length } }, async () => {
    const res = await ask({
      system: `당신은 투자설명회 대본을 검증하는 독립 심사자입니다. 작성자와 다른 입장에서, 아래 [자료]만을 근거로 [대본]의 각 문장을 점검합니다.
점검 항목: (1) 자료에 없는 수치·사실 (2) 가설을 사실처럼 말함 (3) 영업 기록을 유동인구처럼 말하는 등 서로 다른 정보의 혼동 (4) 확인하지 못한 공실·임대 조건을 확정처럼 말함 (5) 수익을 단정하거나 과장 (6) 화면(screen)과 문장이 맞지 않음 (7) alternatives 장이 각 사업을 이 자리에 제안하는 근거를 자료의 숫자로 설명하는가 (8) 상호·지번이 같은 자료를 별도 지점으로 중복 집계하는가 (9) 말하기 원칙 위반: 확인하지 못한 것을 고백하거나("확인하지 못했습니다"), 앞으로 할 조사를 과제로 내밀거나("확인해야 합니다", "확인합니다"), 청중에게 질문을 던지거나, 억지 장점을 붙인 문장.
(2)(4)(9)의 고치는 방법(fix)은 "미확인이라고 밝혀라"가 아니라 "그 문장을 빼고, 자료에서 확인한 사실(verified·marketFacts의 숫자)로 바꿔 말하라"입니다. 어떤 사실로 바꿀지 구체적으로 적습니다.${IR_VOICE}
문제가 없으면 issues 를 빈 배열로 둡니다. 사소한 문체 지적은 하지 않습니다.
JSON만 출력: {"issues":[{"beat_id":"b3","severity":"high|medium","problem":"무엇이 문제인지","fix":"어떻게 고칠지"}],"summary":"전체 평가 한두 문장"}`,
      prompt: `[자료]\n${JSON.stringify({ ...brief, cues: undefined })}\n\n[장면별 화면 표시 숫자 — 이것도 자료다]\n${JSON.stringify(brief.cues.filter((c) => Object.keys(c.numbers_on_screen || {}).length).map((c) => ({ screen: c.shows, numbers: c.numbers_on_screen })))}\n\n[대본]\n${JSON.stringify(beats)}`,
      json: true, effort: 'high',
    });
    const issues = Array.isArray(res.data.issues) ? res.data.issues.filter((i) => beats.some((b) => b.id === i.beat_id)) : [];
    return { result: { summary: res.data.summary, issues, model: res.model, provider: res.provider }, issues, summaryText: res.data.summary, model: res.model };
  });
}

export async function produceIr(ventureId, { media = true } = {}) {
  const v = getVentureRaw(ventureId);
  if (!v?.plan?.alternatives) throw new Error('사업계획이 없습니다');
  const runId = startTask({ kind: 'ir', title: 'IR 작성 및 공개', purpose: '현재 사업계획으로 IR 대본을 쓰고 검증한 뒤 음성과 자료를 만든다', ventureId, inputs: { planVersion: v.planVersion }, nextAction: '공개 질문 응답 대기' });
  try {
    // 사업 논리 검증을 통과한 계획으로만 IR을 만든다(지금 버전을 검증한 기록이 없으면 먼저 검증한다)
    const review = await ensureReviewed(ventureId, runId);
    const conditional = conditionalOpen(review, getVentureRaw(ventureId).plan);
    if (review.overall !== 'pass' && !conditional) throw new Error(`사업 논리 검증을 통과하지 못해 IR을 만들지 않습니다 — ${review.summary}`);
    // 발표의 뼈대: 추천(결론)과 근거
    await ensurePitch(ventureId, runId);
    const before = v.irVersion || 0;
    const res = await runAgent({ system: SYSTEM, runId, ventureId, mcp: ['ir-studio'], effort: 'high', timeoutMs: 1200000,
      prompt: `venture_id="${ventureId}" 의 IR 대본을 만드십시오.
1) ir-studio.get_ir_brief 로 자료와 장면 목록을 받습니다.
2) 투자설명회 발표문으로 씁니다(합니다체). 조사해서 확인한 결과를 말하고, 확인하지 못한 항목이나 앞으로 할 조사는 말하지 않습니다. 장 제목·자료 등급을 소리 내어 읽지 않습니다. 한 호흡에 한 생각, 한 장에 1~4개 beat. 같은 설명은 한 번만 합니다.
   - recommend: 무엇을 어디에 제안하는지와 매물의 확인된 조건(층·면적·보증금·월세)을 말합니다. slide_pitch로 엽니다.
   - reasons: "주변 자료를 조회한 결과입니다"처럼 시작해 verified의 숫자(세대 수, 시설 수와 거리)와 marketFacts의 공식 통계(기관·연도)로 이 자리를 고른 근거를 말합니다. 행정동 인구를 고객 수로 바꾸지 않습니다.
   - alternatives: "이 자리에 N가지 사업을 제안합니다"로 시작해 추천안을 포함한 각 사업의 이름을 말합니다. 각 안을 왜 이 자리에 제안하는지 브리프의 observedFacts·whyHere에 있는 숫자(같은 업종 등록 수와 거리, 세대 수, 적합 지수 등)로 한두 문장씩 설명합니다. "매력", "장점은", "편합니다"처럼 꾸미는 말이나 손님의 행동을 상상해 묘사하는 문장, 브리프에 없는 통계·추세는 쓰지 않습니다. 마지막 beat에서 어느 안을 중심으로 설명하는지와 그 자료상의 이유를 말합니다. slide_alternatives를 씁니다.
   - counter: "경쟁 점포를 조사했습니다"로 시작해 추천안의 marketEvidence와 등록 자료에서 확인한 점포·거리·상품·가격을 말하고, 이 사업이 무엇이 다른지 한 문장으로 말합니다. 다른 대안의 비교 점포를 섞지 않습니다.
   - space: 선택한 가안의 배치(출입구·진열·주문 수령)와 인테리어 비용을 말하고 고정된 space_ 가안을 보여줍니다.
   - budget: 설립비·운영자금·예비비와 모집 목표, 계획 기준 결제 수의 월 손익과 손익분기점을 계산 결과로 말합니다.
   - funding: 모집액과 회원 1인 1표 등 참여자가 돈을 맡기며 알아야 할 조건을 간결하게 말합니다.
   - risks: "참여자를 보호하는 조건입니다"로 시작해 계약·개업을 하지 않는 구체적인 조건과 전액 환급 요건(미집행·구속력 있는 지급 의무 없음)을 규칙으로 말합니다.
3) ir-studio.save_ir_script 로 저장합니다. 검증 오류가 돌아오면 해당 문장을 고쳐 다시 저장합니다.
${conditional ? `[조건부 공개] 검증 AI는 이 사업을 '보완 필요'로 판단했습니다: ${review.summary}
risks 에서 한 번, 개업 전 시범 판매·사전 예약에서 정한 기준에 못 미치면 개업 자금을 쓰지 않고 환급한다는 조건을 참여자 보호 장치로 말합니다("근거가 없다"는 식으로 말하지 않습니다).
` : ''}마지막 응답은 저장한 IR 버전을 한 문장으로 알려 주십시오.` });
    let ir = IR.getIr(ventureId);
    if (!ir || ir.version <= before) throw new Error('AI가 IR 대본을 저장하지 못했습니다: ' + res.text.slice(0, 300));
    IR.updateIr(ventureId, ir.version, (x) => { x.model = res.model; x.author = { provider: res.provider, model: res.model, ms: res.ms }; });

    // 검증 AI → 지적이 있으면 한 번 고친다
    let report = await verify(ventureId, runId);
    let revised = false;
    if (report.issues.length) {
      await runAgent({ system: SYSTEM, runId, ventureId, mcp: ['ir-studio'], effort: 'medium', timeoutMs: 600000,
        prompt: `venture_id="${ventureId}" 의 IR 대본을 검증 AI가 점검해 아래 문제를 지적했습니다. ir-studio.get_ir_brief 와 get_ir_script 로 자료와 대본을 확인하고, 타당한 지적만 ir-studio.revise_beats 로 고치십시오. 지적이 틀렸다면 고치지 않고 이유를 말합니다.\n\n${JSON.stringify(report.issues)}` });
      revised = true;
      report = await verify(ventureId, runId);
    }
    IR.updateIr(ventureId, ir.version, (x) => { x.verification = { at: now(), summary: report.summaryText, issues: report.issues, revised, model: report.model, passed: !report.issues.some((i) => i.severity === 'high') }; });

    await callTool('narration', 'narrate_ir', { venture_id: ventureId }, { runId, ventureId });
    if (['researching', 'shelved'].includes(getVentureRaw(ventureId).status)) setStatus(ventureId, 'ir_open', conditional ? 'IR 조건부 공개' : 'IR 공개');
    if (media) {
      // 자료 제작은 실패해도 IR 공개를 막지 않는다(작업 기록에 실패로 남는다)
      for (const [srv, tool, args] of [['ir-slides', 'build_deck', { venture_id: ventureId }], ['ir-video', 'render_clip', { venture_id: ventureId, kind: 'site_orbit', seconds: 8 }], ['ir-video', 'render_clip', { venture_id: ventureId, kind: 'concept_walk', seconds: 8 }], ['ir-video', 'render_ir_video', { venture_id: ventureId }]]) {
        try { await callTool(srv, tool, args, { runId, ventureId }); } catch { /* 기록됨 */ }
      }
    }
    ir = IR.getIr(ventureId);
    finishTask(runId, { summary: `IR v${ir.version} 공개 — ${ir.scenes.length}개 장, ${ir.scenes.reduce((s, x) => s + x.beats.length, 0)}개 문장, 검증 ${report.issues.length ? `지적 ${report.issues.length}건 남음` : '통과'}`, irVersion: ir.version, model: res.model }, '공개 질문 응답 대기');
    return ir;
  } catch (e) {
    failTask(runId, e, { blocked: e.code === 'AI_NOT_CONFIGURED' || e.code === 'NOT_CONFIGURED', action: e.action });
    throw e;
  }
}
