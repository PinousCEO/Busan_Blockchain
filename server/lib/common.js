// 공통 안내 영상: 모든 사업에 똑같이 적용되는 내용(의결 원칙·진행 절차·중단과 환급)은
// 사업마다 다시 쓰지 않고, 한 번 만들어 저장한 영상을 IR에 끼워 넣는다.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { kvGet } from '../db.js';
import { GOVERNANCE_ITEMS, VOTE_RULE, PROCESS_STEPS } from '../../shared/policy.js';
import { synthesize, ttsStatus } from './tts.js';

export const COMMON = {
  governance: {
    title: '자금 보관과 공동 의결 원칙', chapter: 'funding',
    slide: { type: 'list', title: '자금 보관과 공동 의결 원칙', items: GOVERNANCE_ITEMS, footer: `${VOTE_RULE.basis} · ${VOTE_RULE.text}. 수익과 자본 반환은 경제적 참여 비율로 계산합니다.` },
    lines: [
      '참여자의 돈은 사업별 에스크로에 따로 보관하며, 다른 사업의 돈과 섞이지 않습니다.',
      '부지 확정, 사업 방향, 인테리어, 중요한 예산 변경, 채용 조건, 광고, 추가 모집, 사업의 유지와 종료는 참여자 의결로 정합니다.',
      '경영 의결은 금액과 관계없이 회원 한 사람이 한 표입니다. 수익과 자본 반환은 경제적 참여 비율로 계산합니다.',
    ],
  },
  process: {
    title: '현장 확인과 사업 진행 절차', chapter: 'process',
    slide: { type: 'steps', title: '사업 진행 절차', steps: PROCESS_STEPS },
    lines: [
      '모집이 끝나면 현장 담당자가 공실 여부와 임대 가능 여부, 면적과 임대 조건, 시설 상태를 확인하고 사진을 올립니다.',
      '확인 결과를 보고 참여자가 부지를 확정하면 임대 계약과 공사를 시작합니다. 공사 대금은 공정별 검수를 통과한 만큼만 지급합니다.',
      '급여안과 광고안도 의결을 거쳐 집행하고, 개업할 때 실제 설립비를 확정해 남는 자본을 참여 비율대로 돌려드립니다.',
      '개업 후에는 매일 회계를 갱신하고, 입금이 확인된 분배 가능 현금만 분배합니다.',
    ],
  },
  refund: {
    title: '중단과 환급 원칙', chapter: 'risks',
    slide: { type: 'list', title: '중단과 환급 원칙', items: ['핵심 전제가 틀리면 사업을 중지합니다', '미집행이면 예치금 전액을 반환합니다', '다른 부지로 자동 이동하지 않습니다', '조건이 바뀌면 재동의를 받고, 철회할 수 있습니다'], footer: '모든 사업에 똑같이 적용되는 원칙입니다.' },
    lines: [
      '현장 확인에서 공실이 아니거나 임대가 불가능한 것처럼 핵심 전제가 틀린 것으로 확인되면 사업을 중지합니다.',
      '자금을 쓰지 않았고 구속력 있는 지급 의무도 없으면 예치금 전액을 돌려드립니다.',
      '중지된 사업의 예치금을 다른 부지로 자동으로 옮기지 않습니다.',
      '핵심 조건이 바뀌면 변경 내용을 알리고 재동의를 받으며, 동의하지 않으면 예치금을 철회할 수 있습니다.',
    ],
  },
};

export function commonHash(id) {
  const st = ttsStatus();
  return crypto.createHash('sha1').update(JSON.stringify([COMMON[id].lines, COMMON[id].slide, st.provider, st.voice])).digest('hex').slice(0, 10);
}

// 저장된 영상(대본·음성이 그대로일 때만 유효)
export function commonInfo(id) {
  const c = kvGet('common.' + id, null);
  return c && c.hash === commonHash(id) && fs.existsSync(c.file) ? c : null;
}

// 렌더 화면이 재생할 대본(IR과 같은 형식)
export async function commonScript(id) {
  const def = COMMON[id];
  if (!def) throw new Error('알 수 없는 공통 영상: ' + id);
  const audio = await synthesize(def.lines);
  return {
    ventureId: null, version: 0, title: def.title, slides: { main: def.slide }, common: id,
    scenes: [{ id: 's1', no: 1, chapter: def.chapter, title: def.title,
      beats: def.lines.map((text, i) => ({ id: `b${i + 1}`, text, cueId: 'main', cue: { overlay: { type: 'slide', id: 'main' } }, cueLabel: def.title, audio: { url: audio[i].url, durationMs: audio[i].durationMs } })) }],
  };
}

export const commonList = () => Object.entries(COMMON).map(([id, d]) => ({ id, title: d.title, chapter: d.chapter, stored: commonInfo(id) }));
