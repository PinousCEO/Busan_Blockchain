import { q, now, tx } from '../db.js';
import { emit } from '../tasks.js';
import { ventureView } from './ventures.js';
import { INTEREST_CHOICES, INTEREST_REASONS, interestPlanKey } from '../../shared/investment-interest.js';

const error = (status, message) => Object.assign(new Error(message), { status });

function currentPlan(id, expected) {
  const venture = ventureView(id, { light: true });
  const terms = venture && interestPlanKey(venture);
  if (!terms || venture.status === 'researching') throw error(404, '공개된 사업안이 없습니다.');
  if (expected !== terms) throw error(409, '사업안이 변경되었습니다. 사업을 다시 열어 현재 조건을 확인해 주세요.');
  // 의향 접수 중(shelved)·IR 공개 사업은 의향을 받고, 모집 중 사업은 마감 전까지 받는다
  const accepting = ['ir_open', 'shelved'].includes(venture.status) || (venture.status === 'funding' &&
    (!venture.funding?.deadline || Date.parse(venture.funding.deadline) > Date.now()));
  return { terms, accepting };
}

function summary(id, { terms, accepting }, memberId) {
  const counts = { interested: 0, conditional: 0, declined: 0 }, reasons = {};
  const rows = q.all(`SELECT choice, reason, COUNT(*) AS n FROM investment_interest
    WHERE venture_id=? AND plan_terms=? GROUP BY choice, reason`, id, terms);
  let total = 0;
  for (const { choice, reason, n } of rows) {
    counts[choice] += n;
    if (reason) reasons[reason] = (reasons[reason] || 0) + n;
    total += n;
  }
  const mine = memberId && q.get('SELECT choice, reason FROM investment_interest WHERE venture_id=? AND plan_terms=? AND member_id=?', id, terms, memberId);
  return { accepting, total, counts, reasons, mine: mine || null };
}

export function readInterest(id, terms, memberId) {
  return summary(id, currentPlan(id, terms), memberId);
}

export function changeInterest(id, terms, memberId, answer) {
  const result = tx(() => {
    const plan = currentPlan(id, terms);
    if (answer === null) {
      q.run('DELETE FROM investment_interest WHERE venture_id=? AND plan_terms=? AND member_id=?', id, terms, memberId);
    } else {
      if (!plan.accepting) throw error(409, '이 사업안의 의향 조사가 마감되었습니다.');
      const { choice, reason = null } = answer;
      if (typeof choice !== 'string' || !Object.hasOwn(INTEREST_CHOICES, choice) ||
          (reason !== null && (typeof reason !== 'string' || !Object.hasOwn(INTEREST_REASONS, reason))))
        throw error(400, '투자 의향과 판단 기준을 다시 선택해 주세요.');
      q.run(`INSERT INTO investment_interest (venture_id, plan_terms, member_id, choice, reason, updated_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(venture_id, plan_terms, member_id) DO UPDATE SET choice=excluded.choice, reason=excluded.reason, updated_at=excluded.updated_at`,
      id, terms, memberId, choice, reason, now());
    }
    return summary(id, plan, memberId);
  });
  emit('interest', { ventureId: id });
  return result;
}
