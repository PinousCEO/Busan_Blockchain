// dev: 사진 → 공간 구조 추정 경로 검증용. 위키미디어 공용의 자유 라이선스 실내 사진을 검증용 매물에 붙인다.
// 그 매물의 실제 사진이 아니므로 검증용 매물(provider=test)에만 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';
import { getListing, saveListing } from '../server/lib/listings.js';

const listingId = process.argv[2];
const query = process.argv[3] || 'empty shop interior';
const l = getListing(listingId);
if (!l || l.provider !== 'test') { console.error('검증용 매물(provider=test)만 대상으로 합니다'); process.exit(1); }
const api = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(query + ' filetype:bitmap')}&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=1280`;
const j = await fetch(api, { headers: { 'user-agent': config.userAgent } }).then((r) => r.json());
const pages = Object.values(j.query?.pages || {}).filter((p) => /jpeg/.test(p.imageinfo?.[0]?.mime) && /^(cc0|cc[ -]by|public domain)/i.test(p.imageinfo[0].extmetadata?.LicenseShortName?.value || ''));
const picked = pages.slice(0, 2);
if (!picked.length) { console.error('사진을 찾지 못했습니다'); process.exit(1); }
const photos = [];
for (const p of picked) {
  const ii = p.imageinfo[0];
  const buf = Buffer.from(await fetch(ii.thumburl || ii.url, { headers: { 'user-agent': config.userAgent } }).then((r) => r.arrayBuffer()));
  const name = `testphoto-${p.pageid}.jpg`;
  fs.writeFileSync(path.join(config.uploadDir, name), buf);
  photos.push({ url: `/media/uploads/${name}`, kind: 'interior', source: `검증용 사진(위키미디어 공용: ${p.title.replace(/^File:/, '')}, ${ii.extmetadata.LicenseShortName.value}) — 이 매물의 사진이 아님`, page: ii.descriptionurl, addedAt: new Date().toISOString() });
  console.log('받음:', p.title, ii.extmetadata.LicenseShortName.value, buf.length);
}
l.photos = [...(l.photos || []).filter((x) => !x.url.includes('testphoto-')), ...photos];
l.floorplan = null;
saveListing(l);
console.log('검증용 매물에 사진', photos.length, '장 등록');
process.exit(0);
