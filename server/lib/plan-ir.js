// 사업계획 발표(공개 사업계획만 있는 투자 기회용) — 사업계획의 확인 자료로 발표 장면을 만든다.
// 말하기 원칙(server/ai/rules.js IR_VOICE): 조회해서 확인한 결과만 말하고, 확인하지 못한 항목이나 앞으로 할 조사는 말하지 않는다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { buildSlides } from './ir.js';
import { manwon, profitLabel } from '../../shared/model.js';
import { marketFactsFor } from '../../shared/market-facts.js';
import { IR_FORBIDDEN } from '../ai/rules.js';

export const planMedia = new URL('../examples/plan-ir/', import.meta.url);
const indexFile = new URL('index.json', planMedia);
const media = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : {};
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const clean = name => String(name || '').replace(/\([^)]*\)/g, '').trim();

// 사업안을 왜 이 자리에 제안하는지: 기획 AI가 적은 입지 근거(whyHere)에서 자료로 확인한 문장만 쓴다.
// 단서(다만·그러나…)와 판정 메모, 확인하지 못했다는 문장은 발표에 넣지 않는다(AI 리스크 분석에 따로 공개된다).
const CAVEAT = /^(다만|그러나|반면|하지만|단,|그런데)/;
const MEMO = /(적자|성립|약함|보류|미통과|바꿨|낮췄|다시 잡|차별점이 없|근거가 없|불명|유일한 차별점|대안에서 뺐|이미 많|충분하다고|고객이 아니|가설|추정|가정|있을 수|생길 수|뜻일 뿐|일 뿐|알려 주지|새로 조사|남은 유형|보입니다|판단합니다|조건부|재검토|어렵습니다|부족합니다|않습니다|없어 |못합니다|우려|한계|검토했습니다|심사|지적|대안을 뺀|^대신 |저장된 계산|도구 확인|외부 자료상|다면 |등록 구성이|구성을 검토)/;
const DECLARATIVE = /(입니다|습니다|됩니다|있습니다)[.]?$/;
const sayable = s => DECLARATIVE.test(s.trim()) && !MEMO.test(s) && !IR_FORBIDDEN.test(s);
export function siteEvidence(a, all = [a]) {
  const sentences = String(a.whyHere || '').split(/(?<=[.!?])\s+/).filter(Boolean);
  const stop = sentences.findIndex(s => CAVEAT.test(s));
  const kept = (stop < 0 ? sentences : sentences.slice(0, stop)).filter(sayable).slice(0, 2);
  if (kept.length) return kept.join(' ');
  const fact = (a.observedFacts || []).find(f => !/^매물/.test(f) && sayable(f) && !/screen|—/.test(f));
  if (fact) return fact.trim().replace(/([^.!?])$/, '$1.');
  // 말할 수 있는 입지 문장이 없으면 계산으로 확인한 필요 자금을 다른 안과 견줘 말한다
  const targets = all.map(x => x.calc.target).sort((p, q) => p - q);
  const rank = targets.indexOf(a.calc.target);
  const place = all.length < 2 ? '' : rank === 0 ? '으로, 검토한 안 가운데 가장 작습니다' : rank === all.length - 1 ? '으로, 검토한 안 가운데 가장 큽니다' : '으로, 검토한 안 가운데 중간입니다';
  return '예상 필요 자금은 ' + manwon(a.calc.target) + (place || '입니다') + '.';
}

export function planPresentation(v) {
  if ((!v || (v.status !== 'shelved' && !v.funding?.simulation)) || !v.listing || !v.plan?.alternatives?.length) return null;
  const alternatives = v.plan.alternatives;
  const alt = alternatives.find(a => a.id === v.demand?.alternativeId) || alternatives[0];
  const concept = alt.concepts.find(c => c.id === alt.conceptId);
  const { site, budget, monthly, alternatives: comparison } = buildSlides(v);
  const l = v.listing;
  const participation = '지금 참여 탭에서 테스트 토큰으로 이 사업에 모의 투자를 해 볼 수 있습니다. 지갑으로 서명한 예치 내역은 사업별 금고에 기록됩니다.';
  delete comparison.reason;
  comparison.recommendedId = v.plan.recommendedId;
  comparison.capitalLabel = '예상 필요 자금';
  budget.title = '예상 필요 자금';
  budget.formula = '설립비와 초기 운영자금에 예비비를 더한 금액';
  const stops = (v.plan.stopConditions || []).filter(s => !IR_FORBIDDEN.test(s)).slice(0, 3);
  const slides = { site, budget, monthly, alternatives: comparison,
    checks: { type: 'list', title: '참여자 보호 조건', items: stops.length ? stops : ['매물을 임대할 수 없거나 임대 조건이 계획과 크게 다르면 계약하지 않습니다.'], footer: '자금을 쓰지 않았고 구속력 있는 지급 의무도 없으면 예치금 전액을 돌려줍니다.' } };
  const scenes = [];
  const scene = (chapter, title, slide, texts, overlay = { type: 'slide', id: slide }) => {
    const no = scenes.length + 1;
    scenes.push({ id: 's' + no, chapter, no, title, beats: texts.filter(Boolean).map((text, i) => ({
      id: 'b' + no + '-' + i, text, cueLabel: title, cueId: slide, cue: { camera: { target: 'site' }, overlay },
    })) });
  };
  // 1. 매물 — 게시된 조건을 그대로 말한다
  const floor = l.floor?.value, area = l.areaM2?.value, rent = l.monthlyRent?.value, deposit = l.deposit?.value;
  const place = [v.sigungu, l.adong].filter(Boolean).join(' ') + '의 ' + [floor != null ? (floor < 0 ? '지하 ' + -floor : floor) + '층' : '', area ? area + '㎡' : ''].filter(Boolean).join(' ') + ' 상가입니다.';
  scene('site', '매물과 제안', 'site', [
    place + (rent != null ? ' 매물에 게시된 조건은 보증금 ' + manwon(deposit || 0) + ', 월세 ' + manwon(rent) + '입니다.' : '') + ' AI가 이 자리에 제안하는 대표 사업은 ' + clean(alt.name) + '입니다.',
  ]);
  // 2. 검토한 사업안 — 사업안마다 이 자리에 제안하는 근거를 자료의 숫자로 말한다
  const order = ['첫째는', '둘째는', '셋째는', '넷째는', '다섯째는'];
  const count = ['', '한', '두', '세', '네', '다섯'][alternatives.length] || alternatives.length;
  const marketFact = marketFactsFor(alt.typeId, { sigungu: v.sigungu, adong: l.adong })[0];
  scene('alternatives', 'AI가 검토한 사업', 'alternatives', [
    ...alternatives.map((a, i) => (i ? '' : 'AI가 이 자리에서 검토한 사업은 ' + count + ' 가지입니다. ') + (alternatives.length > 1 ? order[i] + ' ' : '') + clean(a.name) + '입니다. ' + siteEvidence(a, alternatives)),
    marketFact ? marketFact.say + ' 대표 안은 ' + clean(alt.name) + '입니다.' : alternatives.length > 1 ? '세부 비교는 화면의 표와 같습니다. 대표 안은 ' + clean(alt.name) + '입니다.' : null,
  ]);
  if (marketFact) slides.alternatives.sources = [{ title: marketFact.source, url: marketFact.url }];
  // 3. 매장 구성
  if (concept) scene('space', '매장 구성', 'space_' + concept.id, [
    '매장 배치 가안은 ‘' + concept.name + '’입니다. ' + (concept.features?.length ? '주요 구성은 ' + concept.features.slice(0, 2).join(', ') + '입니다. ' : '') + '예상 인테리어 비용은 ' + manwon(concept.interior) + '입니다.',
  ], { type: 'space', mode: 'concept', altId: alt.id, conceptId: concept.id });
  // 4. 자금과 손익
  scene('budget', '필요한 자금', 'budget', [
    clean(alt.name) + ' 기준으로 설립비는 ' + manwon(budget.setup) + ', 초기 운영자금은 ' + manwon(budget.opex) + '입니다. 예비비를 더한 모집 목표는 ' + manwon(budget.target) + '입니다.',
  ]);
  const bep = monthly.bepVisitors;
  scene('monthly', '손익 계획', 'monthly', [
    '하루 ' + monthly.visitors + '건 기준으로 월 ' + profitLabel(monthly.profit) + '입니다.' + (bep == null ? '' : ' 손익분기점은 하루 평균 ' + bep + '건입니다.'),
  ]);
  // 5. 참여자 보호 조건과 참여 방법
  scene('risks', '참여자 보호 조건', 'checks', [
    '참여자를 보호하는 조건입니다. 매물을 임대할 수 없거나 임대 조건이 계획과 크게 다르면 계약하지 않습니다. 자금을 쓰지 않았고 구속력 있는 지급 의무도 없으면 예치금은 전액 환급됩니다.',
    participation,
  ]);
  const title = v.name + ' 투자설명회';
  const key = digest([v.id, v.planVersion, title, slides, scenes]);
  const prepared = media[key];
  for (const beat of scenes.flatMap(s => s.beats)) beat.audio = prepared?.beats[beat.id] || null;
  return { kind: 'plan', ventureId: v.id, version: null, planVersion: v.planVersion, title, slides, scenes, key,
    model: '공개 사업계획', media: { narration: prepared?.narration || null }, deck: fs.existsSync(new URL(key + '.pptx', planMedia)) ? { url: '/media/plan-ir/' + key + '.pptx', slides: scenes.length } : null };
}
