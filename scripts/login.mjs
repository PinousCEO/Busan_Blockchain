// dev: 로그인해서 토큰 출력 — node scripts/login.mjs <별명> [비밀번호]
const r = await fetch('http://127.0.0.1:8787/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname: process.argv[2], passcode: process.argv[3] || 'test-1234' }) }).then((x) => x.json());
console.log(r.token || JSON.stringify(r));
