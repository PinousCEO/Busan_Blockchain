// 매물 공간 자료 → 3D 구조 (MCP9의 구현부)
//  - 2D 도면 이미지 → AI 비전으로 방 다각형·개구부 인식
//  - 내부 사진 → AI 비전으로 크기·개구부·마감·상태 추정
// 인식·추정 결과는 "실측 전" 자료로 표시되고, 현장 실측이 들어오면 교체된다.
import path from 'node:path';
import fs from 'node:fs';
import { config } from '../config.js';
import { ask } from '../ai/provider.js';
import { getListing, applyFieldData, saveListing } from './listings.js';
import { normalizeFloorplan } from '../mcp/ir-servers.js';

const localFile = (url) => {
  if (!url?.startsWith('/media/uploads/')) return null;
  const f = path.join(config.uploadDir, path.basename(url));
  return fs.existsSync(f) ? f : null;
};

export async function floorplanFromImage(listingId) {
  const l = getListing(listingId);
  if (!l) throw new Error('매물 없음');
  const img = (l.photos || []).find((p) => p.kind === 'floorplan');
  const file = img && localFile(img.url);
  if (!file) throw new Error('도면 이미지가 없습니다 — 현장 담당자가 도면 사진을 올려야 합니다');
  const res = await ask({
    images: [file], json: true, effort: 'high',
    system: '당신은 건축 도면을 읽어 좌표 자료로 옮기는 측량 보조입니다. 이미지에 보이는 것만 옮기고, 읽을 수 없는 치수는 추정했다고 밝힙니다.',
    prompt: `이 이미지는 상가 점포의 2D 평면도입니다. 방(실)의 윤곽과 문·창을 미터 단위 좌표로 옮기십시오.
- 좌표계: 점포 전면(출입구가 있는 변)의 왼쪽 모서리를 원점 [0,0], 전면 방향을 +x, 안쪽(깊이) 방향을 +y 로 둡니다.
- 이미지에 적힌 치수(mm 또는 m)를 축척으로 씁니다. 치수가 없으면 문 폭을 0.9m로 가정하고 scale_basis 에 그렇게 적습니다.
- rooms: 실마다 꼭짓점을 시계 또는 반시계 방향으로 나열합니다. 벽 두께는 무시하고 안쪽 선을 따릅니다.
- openings: 문(door)·출입구(entrance)·창(window)을 벽 선 위의 두 점 a, b 로 적습니다.
JSON만 출력: {"rooms":[{"name":"매장","polygon":[[0,0],[5.2,0],[5.2,7],[0,7]]}],"openings":[{"type":"entrance","a":[2,0],"b":[3.1,0]}],"ceiling_height_m":2.7,"scale_basis":"도면에 적힌 치수","confidence":"high|medium|low","notes":"읽기 어려웠던 부분"}`,
  });
  const d = res.data;
  if (!Array.isArray(d.rooms) || !d.rooms.length) throw new Error('도면에서 방 구조를 읽지 못했습니다');
  const fp = normalizeFloorplan({ rooms: d.rooms, openings: d.openings || [], ceiling_height_m: d.ceiling_height_m || 2.7, source: /샘플/.test(img.source || '') ? 'AI 도면 인식 · 샘플 도면(실측 아님)' : 'AI 도면 인식', verified: false });
  fp.recognition = { scaleBasis: d.scale_basis, confidence: d.confidence, notes: d.notes, model: res.model, image: img.url };
  applyFieldData(listingId, { floorplan: fp, areaM2: l.areaM2?.value ?? undefined, note: `도면 이미지를 AI 비전으로 인식해 2D 구조로 옮김(${fp.areaM2}㎡, 신뢰도 ${d.confidence}) — 실측 전` }, 'AI');
  return { listing_id: listingId, area_m2: fp.areaM2, rooms: fp.rooms.map((r) => ({ name: r.name, area_m2: r.areaM2 })), openings: fp.openings.length, confidence: d.confidence, scale_basis: d.scale_basis, notes: d.notes };
}

export async function spaceFromPhotos(listingId) {
  const l = getListing(listingId);
  if (!l) throw new Error('매물 없음');
  const photos = (l.photos || []).filter((p) => p.kind !== 'floorplan').map((p) => ({ p, file: localFile(p.url) })).filter((x) => x.file).slice(0, 6);
  if (!photos.length) throw new Error('내부 사진이 없습니다 — 현장 담당자가 사진을 올려야 합니다');
  const res = await ask({
    images: photos.map((x) => x.file), json: true, effort: 'high',
    system: '당신은 현장 사진으로 상가 점포의 공간을 파악하는 실측 보조입니다. 사진에서 보이는 것만 적고, 크기는 문(높이 약 2.1m, 폭 약 0.9m)·천장 텍스·바닥 타일 같은 기준물로 추정한 값임을 밝힙니다.',
    prompt: `이 사진들은 같은 상가 점포의 내부(또는 전면)입니다. 3D 공간 모델을 만들 수 있게 다음을 추정하십시오.
JSON만 출력:
{"width_m":4.5,"depth_m":7.0,"ceiling_m":2.7,"size_basis":"크기를 추정한 기준물",
 "openings":[{"type":"entrance|door|window","wall":"front|back|left|right","offset_m":1.5,"width_m":1.0}],
 "finishes":{"floor":"바닥 마감","wall":"벽 마감","ceiling":"천장 상태"},
 "colors":{"wall":"#RRGGBB","floor":"#RRGGBB"},
 "condition":["확인되는 상태(누수 흔적, 철거 잔재, 설비 등)"],
 "fixtures":["남아 있는 설비·집기"],
 "photo_walls":[{"photo":1,"wall":"front|back|left|right","shows":"무엇이 찍혔는지"}],
 "confidence":"high|medium|low","notes":"사진으로 알 수 없는 것"}`,
  });
  const d = res.data;
  if (!(d.width_m > 1 && d.depth_m > 1)) throw new Error('사진에서 공간 크기를 추정하지 못했습니다');
  const l2 = getListing(listingId);
  l2.space = { source: '사진 추정(AI 비전)', verified: false, widthM: d.width_m, depthM: d.depth_m, ceilingM: d.ceiling_m || 2.7, sizeBasis: d.size_basis, finishes: d.finishes, colors: d.colors, condition: d.condition || [], fixtures: d.fixtures || [], confidence: d.confidence, notes: d.notes, model: res.model, at: new Date().toISOString() };
  l2.photos = l2.photos.map((p) => { const i = photos.findIndex((x) => x.p.url === p.url); const w = (d.photo_walls || []).find((x) => x.photo === i + 1); return w ? { ...p, wall: w.wall, shows: w.shows } : p; });
  saveListing(l2);
  let builtPlan = false;
  if (!l2.floorplan || l2.floorplan.source === '사진 추정(AI 비전)') {
    const W = d.width_m, D = d.depth_m;
    const wallPts = { front: (o, w) => [[o, 0], [o + w, 0]], back: (o, w) => [[o, D], [o + w, D]], left: (o, w) => [[0, o], [0, o + w]], right: (o, w) => [[W, o], [W, o + w]] };
    const fp = normalizeFloorplan({ rooms: [{ name: '매장', polygon: [[0, 0], [W, 0], [W, D], [0, D]] }],
      openings: (d.openings || []).filter((o) => wallPts[o.wall]).map((o) => { const [a, b] = wallPts[o.wall](o.offset_m || 0, o.width_m || 1); return { type: o.type === 'window' ? 'window' : o.type === 'door' ? 'door' : 'entrance', a, b }; }),
      ceiling_height_m: d.ceiling_m || 2.7, source: '사진 추정(AI 비전)', verified: false });
    applyFieldData(listingId, { floorplan: fp, note: `내부 사진 ${photos.length}장을 AI 비전으로 분석해 공간 구조를 추정함(약 ${fp.areaM2}㎡, 신뢰도 ${d.confidence}) — 실측 전` }, 'AI');
    builtPlan = true;
  }
  return { listing_id: listingId, photos: photos.length, width_m: d.width_m, depth_m: d.depth_m, ceiling_m: d.ceiling_m, finishes: d.finishes, condition: d.condition, confidence: d.confidence, floorplan_built: builtPlan, notes: d.notes };
}
