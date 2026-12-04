// dev: 도면 이미지 → AI 비전 → 2D 구조 등록(트윈이 3D로 세움) 경로를 실제로 실행
const BASE = 'http://127.0.0.1:8787';
const listing = process.argv[2];
const tool = process.argv[3] || 'floorplan';
const j = await fetch(BASE + '/api/auth/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname: 'sp' + Date.now().toString(36).slice(-6), passcode: 'test-1234' }) }).then((r) => r.json());
const t0 = Date.now();
const r = await fetch(`${BASE}/api/listings/${listing}/space/${tool}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + j.token }, body: '{}' });
console.log(r.status, Math.round((Date.now() - t0) / 1000) + 's', JSON.stringify(await r.json(), null, 1));
