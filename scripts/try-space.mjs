// dev: 도면 이미지 → AI 비전 → 2D 구조 등록(트윈이 3D로 세움) 경로를 실제로 실행
//   node scripts/try-space.mjs <매물 id> [floorplan|photos]  (운영자 권한으로 실행한다)
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';

const BASE = 'http://127.0.0.1:' + config.port;
const listing = process.argv[2];
const tool = process.argv[3] || 'floorplan';
const post = (route, body, token) => fetch(BASE + route, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) }, body: JSON.stringify(body || {}) });
const j = await post('/api/auth/join', { nickname: 'sp' + Date.now().toString(36).slice(-6), passcode: 'test-1234' }).then((r) => r.json());
const code = process.env.ADMIN_CODE || fs.readFileSync(path.join(config.keysDir, 'admin-code.txt'), 'utf8').trim();
await post('/api/auth/admin', { code }, j.token);
const t0 = Date.now();
const r = await post(`/api/listings/${listing}/space/${tool}`, {}, j.token);
console.log(r.status, Math.round((Date.now() - t0) / 1000) + 's', JSON.stringify(await r.json(), null, 1));
