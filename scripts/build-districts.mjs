// 부산 구·군 경계(통계청 2018 행정구역, southkorea-maps) → 단순화 GeoJSON
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';
import { simplify, ringCentroid, ringAreaM2 } from '../server/geo.js';
const SRC = 'https://raw.githubusercontent.com/southkorea/southkorea-maps/master/kostat/2018/json/skorea-municipalities-2018-geo.json';
const raw = await fetch(SRC).then((r) => r.json());
const feats = raw.features.filter((f) => String(f.properties.code).startsWith('21'));
const out = { type: 'FeatureCollection', source: SRC, baseDate: '2018', fetchedAt: new Date().toISOString(), features: [] };
for (const f of feats) {
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const simp = polys.map((p) => p.map((r) => simplify(r, 0.00025))).filter((p) => p[0].length >= 4);
  let best = simp[0][0];
  for (const p of simp) if (ringAreaM2(p[0]) > ringAreaM2(best)) best = p[0];
  const c = ringCentroid(best);
  out.features.push({ type: 'Feature', properties: { code: f.properties.code, name: f.properties.name, center: c },
    geometry: { type: 'MultiPolygon', coordinates: simp.map((p) => p.map((r) => r.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]))) } });
}
fs.writeFileSync(path.join(config.dataDir, 'busan-districts.json'), JSON.stringify(out));
console.log(out.features.map((f) => f.properties.name + ' ' + f.properties.code).join(', '), fs.statSync(path.join(config.dataDir, 'busan-districts.json')).size);
