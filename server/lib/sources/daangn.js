// 당근 부동산(realty.daangn.com)의 공개 매물 목록 페이지에서 상가 월세 매물의 게시 조건을 읽는다.
//  - robots.txt 가 일반 수집기에 허용한 경로(/map/)만, 구·군당 한 페이지(20건)를, 하루 한 번만 읽는다.
//  - 읽는 값: 동, 지도 위치, 전용면적, 층, 보증금, 월세, 사진 장수, 게시 상태. 중개사 이름·연락처·본문은 읽지 않는다.
//  - 사진은 가져오지 않고 원문 링크만 남긴다.
//  - 이용약관상 자동 수집 허용 여부는 확인하지 못했다. 그래서 기본값은 꺼짐이고(DAANGN_REALTY=on 일 때만 동작), 상용 서비스 전에는 제휴가 필요하다.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { robotsAllows } from './robots.js';

const ORIGIN = 'https://realty.daangn.com';
const cacheDir = path.join(config.cacheDir, 'daangn');
const DAY = 24 * 3600 * 1000;
let lastFetch = 0;

export const daangnEnabled = () => /^(on|1|true)$/i.test(config.daangnRealty || '');
export const listUrl = (sigungu) => `${ORIGIN}/map/${encodeURIComponent('부산광역시')}/${encodeURIComponent(sigungu)}/${encodeURIComponent('상가')}/${encodeURIComponent('월세')}`;
export const articleUrl = (id) => `${ORIGIN}/articles/${id}`;

/** 목록 페이지 HTML → 매물 배열. 페이지에 직렬화돼 있는 값에서 필요한 항목만 정규식으로 꺼낸다(스크립트를 실행하지 않는다). */
export function parseList(html) {
  const out = [];
  const dongOf = new Map([...html.matchAll(/\{originalId:"(\d+)",salesType:"(\w+)",tradeType:"(\w+)",tradePrice:(\d+|null),monthlyPay:(\d+|null),area:(?:"([\d.]+)"|null),supplyArea:(?:"[\d.]+"|null),regionName3:"([^"]*)"\}/g)].map((m) => [m[1], { salesType: m[2], tradeType: m[3], dong: m[7] }]));
  for (const m of html.matchAll(/__id:"([A-Za-z0-9]+)",__typename:"Article",originalId:"(\d+)",area:(?:"([\d.]+)"|null)/g)) {
    const [, rid, id, area] = m;
    if (out.some((x) => x.id === id)) continue;
    const seg = html.slice(m.index, m.index + 4000).split('__typename:"Article"').slice(0, 2).join('');
    const pick = (re) => seg.match(re)?.[1] ?? null;
    const esc = rid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const trade = html.match(new RegExp(`"client:${esc}:trades:0":\\$R\\[\\d+\\]=\\{[^{}]*?__typename:"(\\w+)",type:"(\\w+)"[^{}]*?deposit:(\\d+),monthlyPay:(\\d+)`));
    const coord = html.match(new RegExp(`"client:${esc}:publicCoordinate":\\$R\\[\\d+\\]=\\{[^{}]*?lat:"([\\d.]+)",lon:"([\\d.]+)"`));
    const imgs = seg.match(/images:\$R\[\d+\]=\{__refs:\$R\[\d+\]=\[([^\]]*)\]/)?.[1];
    const meta = dongOf.get(id);
    if (!trade || !coord || !meta) continue;
    const floor = pick(/[,{]floor:"(-?[\d.]+)"/), top = pick(/topFloor:"(\d+)"/);
    out.push({
      id, dong: meta.dong, salesType: meta.salesType, tradeType: trade[2],
      areaM2: area ? Math.round(Number(area) * 100) / 100 : null,
      floor: floor != null ? Math.round(Number(floor)) : null, topFloor: top ? Number(top) : null,
      deposit: Number(trade[3]) * 10000, monthlyRent: Number(trade[4]) * 10000,
      lat: Number(coord[1]), lng: Number(coord[2]),
      hideAddress: /isHideAddress:!0/.test(seg), buildingName: pick(/buildingName:"([^"]*)"/), status: pick(/status:"(\w+)"/),
      photoCount: imgs ? imgs.split(',').filter(Boolean).length : 0, url: articleUrl(id),
    });
  }
  const total = html.match(/articleCount:(\d+)/)?.[1];
  return { items: out.filter((x) => x.salesType === 'STORE' && x.tradeType === 'MONTH' && x.status === 'ON_GOING'), total: total ? Number(total) : null };
}

/** 구·군 한 곳의 상가 월세 매물 첫 페이지(20건). 하루 안에 다시 부르면 저장해 둔 결과를 쓴다. */
export async function fetchDistrict(sigungu, { force = false } = {}) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = path.join(cacheDir, `${sigungu}.json`);
  if (!force && fs.existsSync(file)) { const c = JSON.parse(fs.readFileSync(file, 'utf8')); if (Date.now() - Date.parse(c.fetchedAt) < DAY) return { ...c, cached: true }; }
  const url = listUrl(sigungu);
  const rb = await robotsAllows(url);
  if (!rb.allowed) throw new Error(`당근 부동산 robots.txt 가 이 경로를 허용하지 않습니다(${rb.basis}). 읽지 않습니다.`);
  const wait = 3000 - (Date.now() - lastFetch); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); // 요청 사이 3초
  lastFetch = Date.now();
  const r = await fetch(url, { headers: { 'user-agent': config.userAgent, accept: 'text/html', 'accept-language': 'ko' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`당근 부동산 응답 오류 ${r.status}`);
  const parsed = parseList(await r.text());
  if (!parsed.items.length) throw new Error('당근 부동산 페이지에서 매물을 읽지 못했습니다(페이지 구조가 바뀌었을 수 있음)');
  const res = { sigungu, url, fetchedAt: new Date().toISOString(), robots: rb.basis, total: parsed.total, items: parsed.items };
  fs.writeFileSync(file, JSON.stringify(res));
  return res;
}
