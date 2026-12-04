// 부산 행정동별 주민등록 인구·세대·1인 세대 받기 (행정안전부 주민등록 인구통계, 키 불필요)
//   node scripts/import-population.mjs [YYYY-MM]
// 결과: data/population/busan-dong.json — 사업 수요 검증(손익분기 이용 횟수 ÷ 세대 수)에 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';

const BASE = 'https://jumin.mois.go.kr';
const UA = config.userAgent;
const dec = new TextDecoder('euc-kr');

async function session() {
  const r = await fetch(`${BASE}/statMonth.do`, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error('주민등록 인구통계 접속 실패 ' + r.status);
  return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
}

async function csv(cookie, endpoint, form) {
  const r = await fetch(`${BASE}/${endpoint}?searchYearMonth=month&xlsStats=3`, {
    method: 'POST', headers: { 'user-agent': UA, cookie, 'content-type': 'application/x-www-form-urlencoded', referer: `${BASE}/statMonth.do` }, body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`${endpoint} 응답 오류 ${r.status}`);
  const text = dec.decode(new Uint8Array(await r.arrayBuffer()));
  return text.split(/\r?\n/).filter(Boolean).map((line) => [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1].trim()));
}

const num = (s) => Number(String(s).replace(/,/g, '')) || 0;
const common = (y, m) => ({ sltOrgType: '1', sltOrgLvl1: '2600000000', sltOrgLvl2: 'A', sltUndefType: '', searchYearStart: y, searchMonthStart: m, searchYearEnd: y, searchMonthEnd: m, sltOrderType: '1', sltOrderValue: 'ASC' });

async function fetchMonth(y, m) {
  const cookie = await session();
  const pop = await csv(cookie, 'downloadCsv.do', { ...common(y, m), gender: 'gender', genderPer: 'genderPer', generation: 'generation', category: 'month' });
  await new Promise((r) => setTimeout(r, 1200));
  const hh = await csv(cookie, 'downloadCsvEtc.do', { ...common(y, m), category: 'households' });
  const parse = (rows) => rows.slice(1).map((r) => { const mm = r[0].match(/^부산광역시\s+(\S+)\s+(\S+?)\s*\((\d{10})\)$/); return mm && { sigungu: mm[1], dong: mm[2], code: mm[3], cols: r.slice(1) }; }).filter(Boolean);
  const p = parse(pop), h = new Map(parse(hh).map((r) => [r.code, r]));
  if (!p.length) return null;
  return p.map((r) => ({ sigungu: r.sigungu, dong: r.dong, code: r.code, population: num(r.cols[0]), households: num(r.cols[1]), onePerson: h.has(r.code) ? num(h.get(r.code).cols[1]) : null }));
}

let [y, m] = (process.argv[2] || '').split('-');
const tries = [];
if (y && m) tries.push([y, m]);
else { const d = new Date(); for (let i = 1; i <= 3; i++) { const t = new Date(d.getFullYear(), d.getMonth() - i, 1); tries.push([String(t.getFullYear()), String(t.getMonth() + 1).padStart(2, '0')]); } }

for (const [yy, mm] of tries) {
  const rows = await fetchMonth(yy, mm);
  if (!rows?.length || !rows.some((r) => r.population > 0)) { console.log(`${yy}-${mm}: 자료 없음, 이전 달을 시도`); continue; }
  const out = { title: '주민등록 인구 및 세대 현황, 세대원수별 세대수 (행정동)', source: '행정안전부 주민등록 인구통계', url: `${BASE}/statMonth.do`, baseMonth: `${yy}-${mm}`, fetchedAt: new Date().toISOString(), rows };
  const dir = path.join(config.dataDir, 'population');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'busan-dong.json'), JSON.stringify(out));
  const pick = (g, d) => rows.find((r) => r.sigungu === g && r.dong.replace(/제(\d)/, '$1') === d);
  console.log(`부산 행정동 ${rows.length}곳 · 기준 ${yy}-${mm}`);
  for (const [g, d] of [['수영구', '민락동'], ['남구', '대연3동']]) { const r = pick(g, d); console.log(' ', g, d, r ? `인구 ${r.population.toLocaleString()} · 세대 ${r.households.toLocaleString()} · 1인 세대 ${r.onePerson?.toLocaleString()}` : '행 없음'); }
  process.exit(0);
}
console.log('받을 수 있는 달이 없습니다');
process.exit(1);
