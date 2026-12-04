// AI 업무 기록 + 실시간 이벤트(SSE)
import { EventEmitter } from 'node:events';
import { q, uid, now, J, P } from './db.js';

export const bus = new EventEmitter();
bus.setMaxListeners(200);

export function emit(type, payload) { bus.emit('event', { type, at: now(), ...payload }); }

const row = (r) => r && ({ ...r, inputs: P(r.inputs), result: P(r.result) });

export function startTask({ kind, title, purpose = '', inputs = null, ventureId = null, zoneId = null, parentId = null, nextAction = '' }) {
  const id = uid('t_');
  q.run(`INSERT INTO ai_tasks(id,venture_id,zone_id,kind,title,purpose,inputs,status,next_action,parent_id,started_at,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, id, ventureId, zoneId, kind, title, purpose, J(inputs), 'running', nextAction, parentId, now(), now());
  emit('task', { task: getTask(id) });
  return id;
}

export function updateTask(id, patch) {
  const cur = q.get('SELECT * FROM ai_tasks WHERE id=?', id);
  if (!cur) return;
  const next = { ...cur, ...patch };
  q.run('UPDATE ai_tasks SET title=?, purpose=?, status=?, result=?, next_action=?, error=?, venture_id=?, zone_id=?, finished_at=? WHERE id=?',
    next.title, next.purpose, next.status, typeof next.result === 'string' ? next.result : J(next.result), next.next_action, next.error ?? null,
    next.venture_id, next.zone_id, next.finished_at ?? null, id);
  emit('task', { task: getTask(id) });
}

export function finishTask(id, result, nextAction) {
  updateTask(id, { status: 'done', result, finished_at: now(), ...(nextAction != null ? { next_action: nextAction } : {}) });
}
// status: failed(실패) | blocked(외부 연결·설정 필요)
export function failTask(id, error, { blocked = false, action = '' } = {}) {
  updateTask(id, { status: blocked ? 'blocked' : 'failed', error: String(error?.message || error), finished_at: now(), ...(action ? { next_action: action } : {}) });
}

export function getTask(id) { return row(q.get('SELECT * FROM ai_tasks WHERE id=?', id)); }

export function listTasks({ ventureId, zoneId, parentId, limit = 200, topOnly = false } = {}) {
  const w = [], a = [];
  if (ventureId) { w.push('venture_id=?'); a.push(ventureId); }
  if (zoneId) { w.push('zone_id=?'); a.push(zoneId); }
  if (parentId) { w.push('parent_id=?'); a.push(parentId); }
  if (topOnly) w.push('parent_id IS NULL');
  const sql = `SELECT * FROM ai_tasks ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY created_at DESC, rowid DESC LIMIT ?`;
  return q.all(sql, ...a, limit).map(row);
}

// 서버가 죽어 "진행 중"으로 남은 작업은 재시작 시 중단으로 표시한다(완료로 보이지 않게).
export function sweepInterrupted() {
  q.run(`UPDATE ai_tasks SET status='failed', error='서버 재시작으로 중단됨', finished_at=? WHERE status='running'`, now());
}

export async function runTask(spec, fn) {
  const id = startTask(spec);
  try {
    const r = await fn(id);
    finishTask(id, r?.result ?? r ?? null, r?.nextAction);
    return r;
  } catch (e) {
    failTask(id, e, { blocked: e.code === 'NOT_CONFIGURED' || e.code === 'AI_NOT_CONFIGURED', action: e.action || '' });
    throw e;
  }
}
