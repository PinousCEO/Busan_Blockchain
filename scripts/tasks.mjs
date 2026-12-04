// dev helper: compact AI task log
const n = Number(process.argv[2] || 25);
const r = await fetch('http://127.0.0.1:8787/api/tasks?limit=' + n).then((x) => x.json());
for (const t of r.reverse()) console.log(t.status.padEnd(8), (t.started_at || '').slice(11, 19), t.title.slice(0, 40).padEnd(40), '|', String(t.error || t.result?.summary || '').replace(/\s+/g, ' ').slice(0, 110));
