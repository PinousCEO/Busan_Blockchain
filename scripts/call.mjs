// 개발용 API 호출: node scripts/call.mjs POST /api/ai/plan '{"sigungu":"남구"}'
const [method = 'GET', path = '/api/status', body] = process.argv.slice(2);
const r = await fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + path, {
  method, headers: { 'content-type': 'application/json', ...(process.env.TOKEN ? { authorization: 'Bearer ' + process.env.TOKEN } : {}) }, body: body || undefined,
});
const t = await r.text();
console.log(r.status, t.length > 6000 ? t.slice(0, 6000) + '…' : t);
