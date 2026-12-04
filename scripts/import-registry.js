// 소상공인시장진흥공단 상가(상권)정보 부산 CSV → SQLite 적재
// 원본: https://www.data.go.kr/data/15083033/fileData.do (파일데이터, 키 불필요)
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse';
import { config } from '../server/config.js';
import { db, q, now } from '../server/db.js';

const DATASET_PAGE = 'https://www.data.go.kr/data/15083033/fileData.do';
const DETAIL_PK = 'uddi:86f46f63-829a-46c1-abdd-d8e66846b6da';

async function download() {
  const meta = await fetch('https://www.data.go.kr/tcs/dss/selectFileDataDownload.do', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Mozilla/5.0' },
    body: `publicDataDetailPk=${DETAIL_PK}&publicDataPk=15083033&atchFileId=&fileDetailSn=1&publicDataTyCode=PR0051`,
  }).then((r) => r.json());
  if (!meta.status) throw new Error('공공데이터포털 파일 정보를 가져오지 못했습니다');
  const url = `https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=${meta.atchFileId}&fileDetailSn=${meta.fileDetailSn}&dataNm=sbiz`;
  console.log('다운로드:', meta.dataSetFileDetailInfo.dataNm);
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
  const zip = path.join(config.rawDir, 'sbiz_latest.zip');
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  console.log('압축 파일 저장:', zip, '→ 부산 CSV를 data/raw 에 풀어주세요 (unzip "*부산*")');
  return meta.dataSetFileDetailInfo.dataNm;
}

const csv = fs.readdirSync(config.rawDir).find((f) => f.includes('부산') && f.endsWith('.csv'));
if (!csv) {
  await download();
  console.error('부산 CSV가 없습니다. data/raw/sbiz_latest.zip 에서 부산 CSV를 풀어 다시 실행하세요.');
  process.exit(1);
}
const m = csv.match(/_(\d{6})\.csv$/);
const baseDate = m ? `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-30` : '';
const file = path.join(config.rawDir, csv);
const fetchedAt = fs.statSync(path.join(config.rawDir, fs.readdirSync(config.rawDir).find((f) => f.endsWith('.zip')) || csv)).mtime.toISOString();

db.exec('DELETE FROM stores');
const ins = db.prepare(`INSERT OR REPLACE INTO stores VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
let n = 0;
db.exec('BEGIN');
const parser = fs.createReadStream(file).pipe(parse({ columns: true, bom: true, relax_quotes: true, relax_column_count: true }));
for await (const r of parser) {
  const lng = Number(r['경도']), lat = Number(r['위도']);
  if (!lng || !lat) continue;
  ins.run(
    r['상가업소번호'], r['상호명'], r['지점명'],
    r['상권업종대분류코드'], r['상권업종대분류명'], r['상권업종중분류코드'], r['상권업종중분류명'],
    r['상권업종소분류코드'], r['상권업종소분류명'], r['표준산업분류명'],
    r['시군구명'], r['행정동명'], r['법정동명'], r['지번주소'], r['도로명주소'],
    r['건물관리번호'], r['건물명'], r['층정보'], r['호정보'], lng, lat,
  );
  if (++n % 20000 === 0) { db.exec('COMMIT; BEGIN'); process.stdout.write(`\r${n}`); }
}
db.exec('COMMIT');
q.run(`INSERT OR REPLACE INTO datasets VALUES (?,?,?,?,?,?,?,?,?)`,
  'sbiz_stores', '소상공인시장진흥공단_상가(상권)정보', '소상공인시장진흥공단 (공공데이터포털)', DATASET_PAGE,
  '공공데이터포털 이용허락범위 제한 없음', baseDate, fetchedAt, n,
  '영업시간·메뉴·임대료·공실·매출 정보 없음. 좌표는 주소 단위(같은 건물 점포는 한 점에 겹침).');
console.log(`\n적재 완료: ${n}행, 기준일 ${baseDate}, 수집 ${fetchedAt}`);
console.log(q.all('SELECT cat_l_name, count(*) c FROM stores GROUP BY 1 ORDER BY c DESC'));
