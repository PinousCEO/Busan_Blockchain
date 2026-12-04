// dev: AI 작업이 모두 끝날 때까지 기다린다 — node scripts/wait-idle.mjs [최대분]
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/app.db', { readOnly: true });
const until = Date.now() + Number(process.argv[2] || 60) * 60000;
let idle = 0;
while (Date.now() < until) {
  const n = db.prepare("SELECT count(*) n FROM ai_tasks WHERE status='running'").get().n;
  idle = n === 0 ? idle + 1 : 0;
  if (idle >= 3) break; // 단계 사이의 짧은 빈틈을 끝으로 보지 않는다
  await new Promise((r) => setTimeout(r, 10000));
}
for (const t of db.prepare("SELECT status, title, substr(coalesce(error, result, ''),1,260) r, started_at FROM ai_tasks WHERE parent_id IS NULL OR kind IN ('review','revise','verify') ORDER BY started_at DESC LIMIT 14").all().reverse()) console.log(t.status.padEnd(8), t.started_at.slice(11, 19), t.title, '|', t.r);
