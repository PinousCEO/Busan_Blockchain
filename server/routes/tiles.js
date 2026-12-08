// 지도 타일 프록시 + 디스크 캐시 (한 번 받은 타일은 로컬에서 제공)
//  - 벡터 타일: OpenFreeMap (OpenMapTiles 스키마, © OpenStreetMap contributors)
//  - 지형 DEM: Mapzen Terrarium (AWS Open Data)
//  - 글리프: OpenFreeMap fonts
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { kvGet, kvSet } from '../db.js';

const dir = path.join(config.cacheDir, 'tiles');
let vectorTemplate = kvGet('tiles.vectorTemplate', null);
let templateAt = 0;

async function getTemplate() {
  if (vectorTemplate && Date.now() - templateAt < 6 * 3600e3) return vectorTemplate;
  try {
    const j = await fetch('https://tiles.openfreemap.org/planet', { signal: AbortSignal.timeout(15000) }).then((r) => r.json());
    if (j.tiles?.[0]) { vectorTemplate = j.tiles[0]; kvSet('tiles.vectorTemplate', vectorTemplate); }
  } catch { /* 캐시된 템플릿 사용 */ }
  templateAt = Date.now();
  return vectorTemplate;
}

async function cached(res, file, type, fetcher) {
  if (fs.existsSync(file)) {
    const buf = fs.readFileSync(file);
    if (!buf.length) return res.status(204).end();
    res.set({ 'content-type': type, 'cache-control': 'public, max-age=604800' });
    if (type.includes('protobuf') && buf[0] === 0x1f && buf[1] === 0x8b) res.set('content-encoding', 'gzip');
    return res.end(buf);
  }
  try {
    const r = await fetcher();
    if (r.status === 404 || r.status === 204) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, ''); return res.status(204).end(); }
    if (!r.ok) return res.status(502).end();
    const buf = Buffer.from(await r.arrayBuffer());
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
    res.set({ 'content-type': type, 'cache-control': 'public, max-age=604800' });
    if (type.includes('protobuf') && buf[0] === 0x1f && buf[1] === 0x8b) res.set('content-encoding', 'gzip');
    res.end(buf);
  } catch { res.status(504).end(); }
}

// 실제로 존재하는 타일 좌표만 받는다(임의 좌표로 빈 캐시 파일이 쌓이지 않게)
const validTile = ({ z, x, y }) => /^\d{1,2}$/.test(z) && /^\d{1,7}$/.test(x) && /^\d{1,7}$/.test(y) && +z <= 22 && +x < 2 ** +z && +y < 2 ** +z;

export default function (app) {
  app.get('/tiles/v/:z/:x/:y.pbf', async (req, res) => {
    const { z, x, y } = req.params;
    if (!validTile(req.params)) return res.status(400).end();
    await cached(res, path.join(dir, 'v', z, x, y + '.pbf'), 'application/x-protobuf', async () => {
      const t = await getTemplate();
      if (!t) throw new Error('no template');
      return fetch(t.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal: AbortSignal.timeout(20000) });
    });
  });
  app.get('/tiles/dem/:z/:x/:y.png', async (req, res) => {
    const { z, x, y } = req.params;
    if (!validTile(req.params)) return res.status(400).end();
    await cached(res, path.join(dir, 'dem', z, x, y + '.png'), 'image/png',
      () => fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, { signal: AbortSignal.timeout(20000) }));
  });
  app.get('/tiles/fonts/:stack/:range.pbf', async (req, res) => {
    const stack = req.params.stack.split(',')[0].replace(/[^A-Za-z0-9 ]/g, '');
    const range = req.params.range.replace(/[^0-9-]/g, '');
    if (!/^Noto Sans (Regular|Bold|Italic)$/.test(stack) || !/^\d{1,5}-\d{1,5}$/.test(range)) return res.status(400).end();
    await cached(res, path.join(dir, 'fonts', stack, range + '.pbf'), 'application/x-protobuf',
      () => fetch(`https://tiles.openfreemap.org/fonts/${encodeURIComponent(stack)}/${range}.pbf`, { signal: AbortSignal.timeout(20000) }));
  });
  app.get('/tiles/attribution', (req, res) => res.json({
    vector: 'OpenFreeMap © OpenMapTiles · 자료 © OpenStreetMap contributors', dem: 'Mapzen Terrarium (AWS Open Data) — SRTM, GMTED 등',
    template: vectorTemplate, range: '부산 전역: 지형·해안·도로·건물 윤곽(OSM). 건물 높이는 OSM에 층수가 기록된 건물만 실제 값이고 나머지는 기본 높이.' }));
}
