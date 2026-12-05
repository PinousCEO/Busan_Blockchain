// 매장 공간 3D 구성: 2D 도면(방 다각형) → 벽을 세운 3D 구조, 인테리어 가안 → 마감·집기 배치
import * as THREE from 'three';
import { shopFixtures } from './shop-fixtures.js';
import { architectureMaterials, ceilingForRoom, serviceDoor, wallTrim } from './architecture.js';
import { plantAnchor } from './surfaces.js';

const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0.02, ...o });
const box = (w, h, d, m) => { const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); g.castShadow = true; g.receiveShadow = true; return g; };

/** 도면이 없으면 면적으로 직사각형 공간을 만든다(전면 폭 : 깊이 = 1 : 1.6) */
export function planFor(listing, areaM2) {
  if (listing?.floorplan?.rooms?.length) return { ...listing.floorplan, assumed: false };
  const a = areaM2 || listing?.areaM2?.value || 33;
  const w = Math.round(Math.sqrt(a / 1.6) * 10) / 10;
  const d = Math.round((a / w) * 10) / 10;
  return { kind: 'polygon', unit: 'm', assumed: true, source: '면적 가정', verified: false, ceilingHeight: 2.8, areaM2: a,
    rooms: [{ name: '매장', polygon: [[0, 0], [w, 0], [w, d], [0, d]], areaM2: a }],
    openings: [{ type: 'entrance', a: [w * 0.5 - 0.55, 0], b: [w * 0.5 + 0.55, 0] }, { type: 'window', a: [0.35, 0], b: [w * 0.5 - 0.95, 0] }, { type: 'window', a: [w * 0.5 + 0.95, 0], b: [w - 0.35, 0] }] };
}

export function bounds(plan) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of plan.rooms) for (const [x, y] of r.polygon) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1, w: x1 - x0, d: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

// 벽 한 변을 개구부(문·창)로 나눈 조각 목록
function wallPieces(a, b, openings, H) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
  const on = [];
  for (const o of openings) {
    const t = (p) => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
    const dist = (p) => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux);
    if (dist(o.a) > 0.08 || dist(o.b) > 0.08) continue;
    const t0 = Math.max(0, Math.min(t(o.a), t(o.b))), t1 = Math.min(len, Math.max(t(o.a), t(o.b)));
    if (t1 - t0 > 0.2) on.push({ t0, t1, type: o.type });
  }
  on.sort((x, y) => x.t0 - y.t0);
  const pieces = [];
  let cur = 0;
  for (const o of on) {
    if (o.t0 > cur) pieces.push({ t0: cur, t1: o.t0, y0: 0, y1: H });
    const top = o.type === 'window' ? 2.2 : 2.25, sill = o.type === 'window' ? 0.85 : 0;
    if (sill > 0) pieces.push({ t0: o.t0, t1: o.t1, y0: 0, y1: sill });
    if (H > top) pieces.push({ t0: o.t0, t1: o.t1, y0: top, y1: H });
    pieces.push({ t0: o.t0, t1: o.t1, y0: sill, y1: top, glass: o.type === 'window', open: o.type !== 'window', opening: o.type });
    cur = o.t1;
  }
  if (cur < len) pieces.push({ t0: cur, t1: len, y0: 0, y1: H });
  return { len, ux, uy, pieces };
}

// 긴 벽에 두 방이 맞닿는 도면에서도 공유하는 구간은 한 번만 만든다.
function floorPlanEdges(rooms) {
  const points = rooms.flatMap((room) => room.polygon);
  const edges = new Map();
  const keyFor = (point) => point.map((n) => Math.round(n * 10000)).join(',');
  for (const { polygon } of rooms) {
    const winding = Math.sign(THREE.ShapeUtils.area(polygon.map(([x, y]) => new THREE.Vector2(x, y)))) || 1;
    polygon.forEach((start, i) => {
      const end = polygon[(i + 1) % polygon.length];
      const dx = end[0] - start[0], dy = end[1] - start[1], length = Math.hypot(dx, dy);
      if (length < 0.0001) return;
      const ux = dx / length, uy = dy / length;
      const offsets = new Set([0, length]);
      for (const [x, y] of points) {
        const t = (x - start[0]) * ux + (y - start[1]) * uy;
        if (t > 0.0001 && t < length - 0.0001 && Math.abs((x - start[0]) * uy - (y - start[1]) * ux) < 0.0001) offsets.add(t);
      }
      const cuts = [...offsets].sort((a, b) => a - b);
      const point = (t) => [start[0] + ux * t, start[1] + uy * t];
      for (let k = 1; k < cuts.length; k++) {
        const a = point(cuts[k - 1]), b = point(cuts[k]);
        const key = [keyFor(a), keyFor(b)].sort().join('|');
        if (edges.has(key)) edges.get(key).shared = true;
        else edges.set(key, { a, b, normal: new THREE.Vector3(winding * uy, 0, winding * ux), shared: false });
      }
    });
  }
  return [...edges.values()];
}

/** 도면 x는 3D x, 도면 y는 3D -z에 대응한다. */
export function buildShell(plan, look, surfaces, sampleInterior = false) {
  const g = new THREE.Group();
  const H = plan.ceilingHeight || 2.8;
  const b = bounds(plan);
  const finishes = surfaces && architectureMaterials(look, surfaces, b, H);
  const wallM = finishes?.wall || mat(look.wall);
  const glassM = new THREE.MeshPhysicalMaterial({ color: '#BFDCE6', transparent: true, opacity: 0.28, depthWrite: false, roughness: 0.12 });
  const walls = new THREE.Group(); walls.name = 'walls';
  const floorM = finishes?.floor || mat(look.floor, { roughness: look.floorRough ?? 0.6 });
  for (const room of plan.rooms) {
    const shape = new THREE.Shape(room.polygon.map(([x, y]) => new THREE.Vector2(x - b.cx, y - b.cy)));
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(shape), floorM);
    floor.name = 'floor'; floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    g.add(floor);
    if (finishes) ceilingForRoom(g, room, shape, b, H, finishes, plan.assumed);
  }
  const edges = floorPlanEdges(plan.rooms);
  for (const { a, b: end, normal, shared } of edges) {
    const { ux, uy, pieces } = wallPieces(a, end, plan.openings || [], H);
    for (const p of pieces) {
      if (p.open) continue;
      const h = p.y1 - p.y0, mid = (p.t0 + p.t1) / 2;
      const m = new THREE.Mesh(new THREE.BoxGeometry(p.t1 - p.t0, h, 0.12), p.glass ? glassM : wallM);
      m.position.set(a[0] + ux * mid - b.cx, p.y0 + h / 2, -(a[1] + uy * mid - b.cy));
      m.rotation.y = Math.atan2(uy, ux);
      m.castShadow = !p.glass; m.receiveShadow = true;
      m.userData.cutaway = !shared && normal.x + normal.z > 0.01;
      if (!shared) m.userData.wallNormal = normal;
      walls.add(m);
      if (finishes) wallTrim(g, m, p.t1-p.t0, h, p.glass, p.y0 === 0, finishes);
    }
  }
  g.add(walls);
  if (finishes && sampleInterior && plan.assumed) serviceDoor(g, b, H, finishes);
  // 2D 도면 선(바닥 위)
  const pts = [];
  for (const { a, b: c } of edges) pts.push(new THREE.Vector3(a[0] - b.cx, 0.012, -(a[1] - b.cy)), new THREE.Vector3(c[0] - b.cx, 0.012, -(c[1] - b.cy)));
  const plan2d = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#12171C' }));
  plan2d.name = 'plan2d';
  g.add(plan2d);
  g.userData = { H, b, walls };
  return g;
}

// ── 집기 ────────────────────────────────────────────────────────────────────
function freezer(w, m) { const g = new THREE.Group(); const body = box(w, 0.85, 0.75, mat('#F4F6F7', { roughness: 0.35 })); body.position.y = 0.425; const top = box(w - 0.06, 0.04, 0.69, new THREE.MeshPhysicalMaterial({ color: '#CFE7F2', transparent: true, opacity: 0.55, depthWrite: false, roughness: 0.05 })); top.position.y = 0.87; const band = box(w + 0.012, 0.12, 0.762, m); band.position.y = 0.2; g.add(body, top, band); return g; }
function shelf(w, h, m, d = 0.38) { const g = new THREE.Group(); const back = box(w, h, 0.04, m); back.position.set(0, h / 2, -d / 2); g.add(back); for (let y = 0.25; y < h; y += 0.42) { const s = box(w, 0.035, d, mat('#EFEAE0')); s.position.y = y; g.add(s); const goods = box(w * 0.86, 0.2, d * 0.7, mat(['#D98E5F', '#7FA6A0', '#E5C76B', '#B9B2A6'][Math.round(y * 7) % 4])); goods.position.y = y + 0.12; g.add(goods); } return g; }
function counter(w, m, top = '#EDE7DB') { const g = new THREE.Group(); const b = box(w, 0.92, 0.65, m); b.position.y = 0.46; const t = box(w + 0.06, 0.05, 0.71, mat(top, { roughness: 0.35 })); t.position.y = 0.945; g.add(b, t); return g; }
function table(r, m) { const g = new THREE.Group(); const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.04, 28), mat('#EFE9DD', { roughness: 0.4 })); t.position.y = 0.74; t.castShadow = true; const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.74, 12), m); leg.position.y = 0.37; g.add(t, leg); for (const [x, z] of [[r + 0.28, 0], [-r - 0.28, 0]]) { const s = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.46, 18), m); s.position.set(x, 0.23, z); s.castShadow = true; g.add(s); } return g; }
function machine(w, h, d, body, door = '#2B3238') { const g = new THREE.Group(); const b = box(w, h, d, mat(body, { roughness: 0.35 })); b.position.y = h / 2; g.add(b); const c = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.3, w * 0.3, 0.03, 26), mat(door, { roughness: 0.2, metalness: 0.3 })); c.rotation.x = Math.PI / 2; c.position.set(0, h * 0.55, d / 2 + 0.012); g.add(c); return g; }
function booth(w, d, m) { const g = new THREE.Group(); const b = box(w, 2.1, d, m); b.position.y = 1.05; const curtain = box(w * 0.7, 1.9, 0.03, mat('#2B3238')); curtain.position.set(0, 0.98, d / 2 + 0.02); g.add(b, curtain); return g; }
function desk(m) { const g = new THREE.Group(); const t = box(0.9, 0.04, 0.6, mat('#EFE9DD')); t.position.y = 0.73; const p = box(0.9, 0.5, 0.03, m); p.position.set(0, 1.0, -0.3); const s1 = box(0.03, 0.5, 0.6, m); s1.position.set(-0.45, 1.0, 0); const c = box(0.4, 0.45, 0.4, mat('#3A444C')); c.position.set(0, 0.23, 0.55); g.add(t, p, s1, c); return g; }
function plant() { const g = new THREE.Group(); const p = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.3, 14), mat('#C9B79C')); p.position.y = 0.15; const l = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), mat('#5E8A62')); l.position.y = 0.62; l.scale.y = 1.3; l.castShadow = true; g.add(p, l); return g; }

function deliCase(width, finish) {
  const group = new THREE.Group();
  const steel = mat('#CCD1CE', { metalness: 0.35, roughness: 0.35 });
  const glass = mat('#C8E0DC', { transparent: true, opacity: 0.2, depthWrite: false });
  const body = box(width, 0.56, 0.73, finish);
  body.position.y = 0.33;
  const bed = box(width, 0.05, 0.74, steel);
  bed.position.y = 0.63;
  group.add(body, bed);
  const food = ['#AB5036', '#678455', '#D6AB65', '#806349'];
  for (let i = 0; i < 4; i++) {
    const x = ((i + 0.5) / 4 - 0.5) * width;
    for (const z of [-0.15, 0.15]) {
      const tray = box(width * 0.22, 0.045, 0.26, steel);
      const filling = box(width * 0.19, 0.025, 0.22, mat(food[(i + (z > 0 ? 1 : 0)) % 4]));
      tray.position.set(x, 0.67, z); filling.position.set(x, 0.7, z);
      group.add(tray, filling);
    }
  }
  for (const side of [-1, 1]) {
    const post = box(0.025, 0.42, 0.025, steel);
    post.position.set(side * (width - 0.04) / 2, 0.84, -0.32);
    group.add(post);
  }
  const top = box(width, 0.025, 0.68, glass);
  const front = box(width, 0.36, 0.018, glass);
  const edge = box(width, 0.024, 0.026, steel);
  top.position.y = 1.04; front.position.set(0, 0.85, 0.33); edge.position.set(0, 1.04, 0.33);
  group.add(top, front, edge);
  return group;
}

function checkout(width, finish) {
  const group = counter(width, finish);
  const foot = box(0.16, 0.10, 0.12, mat('#343735'));
  const screen = box(0.32, 0.21, 0.042, mat('#242826'));
  foot.position.y = 1.0; screen.position.y = 1.13; screen.rotation.x = -0.24;
  group.add(foot, screen);
  return group;
}

/** 사업 유형별 집기 배치. 공간 경계(b) 안에서 벽을 따라 놓는다. */
export function furnish(typeId, b, c, tier = 'standard', surfaces) {
  const items = [];
  const detailed = surfaces && shopFixtures(c, tier, surfaces, typeId);
  const worktop = detailed?.counter || counter;
  const shelves = detailed ? (w,h,_finish,d) => detailed.shelf(w,h,d,typeId === 'pet_supplies') : shelf;
  const appliance = detailed?.machine || machine;
  const A = mat(c.accent), C = mat(c.counter), W = b.w, D = b.d;
  const put = (o, x, z, ry = 0) => { o.position.x = x; o.position.z = z; o.rotation.y = ry; items.push(o); };
  // 좌표: x ∈ [-W/2, W/2], z ∈ [-D/2(안쪽) , D/2(전면)]
  const L = -W / 2, Rr = W / 2, back = -D / 2, front = D / 2;
  const chest = detailed?.freezer || freezer;
  const seatDesk = detailed?.desk || desk;
  const cabin = detailed ? (w,d) => detailed.booth(w,d,typeId === 'coin_karaoke') : booth;
  const seating = detailed?.table || table;
  const potted = detailed ? () => plantAnchor(.84,0,0,0) : plant;
  const along = (zFrom, zTo, step, fn) => { for (let z = zFrom; z <= zTo; z += step) fn(z); };
  switch (typeId) {
    case 'unmanned_icecream':
      along(back + 1.0, front - 1.6, 1.25, (z) => { put(chest(1.15, A), L + 0.5, z, Math.PI / 2); put(chest(1.15, A), Rr - 0.5, z, -Math.PI / 2); });
      if (W > 4) along(back + 1.4, front - 2.2, 1.3, (z) => put(chest(1.2, A), 0, z, Math.PI / 2));
      put(worktop(0.7, C), Rr - 0.75, front - 0.7, Math.PI); put(shelves(Math.min(W - 1, 2.4), 1.9, A), 0, back + 0.25);
      break;
    case 'self_laundry':
      along(back + 0.9, front - 1.3, 0.78, (z) => { put(appliance(0.68, 0.95, 0.66, '#F2F4F5'), L + 0.42, z, Math.PI / 2); const d = appliance(0.72, 1.9, 0.7, '#E8ECEE', c.accent); put(d, Rr - 0.44, z, -Math.PI / 2); });
      put(worktop(Math.min(1.8, W - 2.2), C), 0, 0, Math.PI / 2); put(potted(), L + 0.4, front - 0.5);
      break;
    case 'study_cafe':
      for (let x = L + 0.8; x <= Rr - 0.8; x += 1.15) along(back + 0.9, front - 1.8, 1.5, (z) => put(seatDesk(A), x, z));
      put(worktop(1.4, C), Rr - 1, front - 0.6, Math.PI);
      break;
    case 'unmanned_photo':
      along(back + 1.0, front - 1.8, 1.7, (z) => put(cabin(1.3, 1.3, A), L + 0.8, z, Math.PI / 2));
      put(shelves(Math.min(2.2, D - 2), 1.7, C), Rr - 0.25, 0, -Math.PI / 2); put(potted(), Rr - 0.45, front - 0.5);
      break;
    case 'coin_karaoke':
      for (let x = L + 1; x <= Rr - 1; x += 1.9) along(back + 1.0, front - 2, 1.9, (z) => put(cabin(1.6, 1.6, A), x, z));
      put(worktop(1.5, C), 0, front - 0.6, Math.PI);
      break;
    case 'flower':
      along(back + 0.8, front - 1.2, 1.1, (z) => { put(shelves(0.95, 1.5, C, 0.45), L + 0.3, z, Math.PI / 2); });
      for (const [x, z] of [[0, 0.2], [0.9, -0.6], [-0.3, -1.3], [1.2, 0.9]]) if (Math.abs(x) < W / 2 - 0.5 && Math.abs(z) < D / 2 - 0.5) put(potted(), x, z);
      put(worktop(1.4, A), Rr - 0.9, back + 0.6);
      break;
    case 'banchan': {
      const essential = tier === 'essential';
      const width = Math.min(1.15, W * 0.28, D * 0.22);
      for (const depth of [front - D * 0.18, front - D * 0.40]) {
        put((detailed?.deliCase || deliCase)(width, A), L + 0.48, depth, Math.PI / 2);
      }
      put((detailed?.prep || counter)(Math.max(0.55, W - 1.18), C), 0, back + D * 0.28);
      if (!essential) {
        const screen = box(Math.max(0.45, W * 0.45), 0.65, 0.035, detailed?.glass || mat('#BCDADD', { transparent: true, opacity: 0.48, depthWrite: false }));
        screen.position.y = 1.30; put(screen, -W * 0.17, back + D * 0.28 + 0.31);
        put(shelves(Math.min(1.25, D * 0.22), 1.15, C), Rr - 0.26, front - D * 0.26, -Math.PI / 2);
      }
      const trim = mat('#35483B');
      const lettering = mat('#FFFFFF', { map: signTexture('오늘의 반찬', '#35483B', '#FFFFFF') });
      const menu = box(Math.min(1.15, W * 0.35), 0.37, 0.06, [trim, trim, trim, trim, lettering, trim]);
      menu.position.y = 1.64; put(menu, 0, back + 0.09);
      if (detailed && D > 3.6 && W > 2.5) {
        menu.position.y = Math.min(2.16, 1.64 + D*.055);
        put(detailed.kitchenWall(W), -W*.095, back);
      }
      put((detailed?.checkout || checkout)(Math.min(1.35, W * 0.4), C), Rr - W * 0.25, essential ? front - D * 0.25 : 0);
      break;
    }
    case 'pet_supplies':
      along(back + 0.9, front - 1.3, 1.25, (z) => { put(shelves(1.15, 1.8, A), L + 0.25, z, Math.PI / 2); put(shelves(1.15, 1.8, A), Rr - 0.25, z, -Math.PI / 2); });
      if (W > 3.8) put(shelves(Math.min(2.2, D - 3), 1.2, C, 0.6), 0, -0.2, Math.PI / 2);
      put((detailed?.checkout || counter)(1.3, C), Rr - 0.9, front - 0.7, Math.PI);
      break;
    case 'dessert_shop':
      put(worktop(Math.min(W - 1.2, 2.6), C), 0, back + 1.5); put(shelves(Math.min(W - 0.6, 3), 2, A), 0, back + 0.25);
      { const sc = chest(1.6, A); put(sc, L + 1.2, front - 1.2, 0); }
      for (const [x, z] of [[Rr - 0.9, 0.3], [Rr - 0.9, front - 1.1], [L + 0.9, 0.2]]) put(seating(0.32, A), x, z);
      break;
    case 'salad_sandwich':
      put(worktop(Math.min(W - 1.0, 3.2), C), 0, back + 1.4); put(shelves(Math.min(W - 0.6, 3.2), 2, A), 0, back + 0.25);
      { const guard = box(Math.min(W - 1.2, 3), 0.35, 0.02, new THREE.MeshPhysicalMaterial({ color: '#CFE7F2', transparent: true, opacity: 0.4, roughness: 0.05 })); guard.position.y = 1.16; put(guard, 0, back + 1.72); }
      put(chest(1.3, A), L + 0.5, 0.2, Math.PI / 2);
      for (const z of [front - 0.9, front - 2.0]) put(seating(0.3, A), Rr - 0.85, z);
      put(potted(), L + 0.4, front - 0.5);
      break;
    default: // takeout_cafe 등
      put(worktop(Math.min(W - 1.0, 3), C), 0, back + 1.3); put(shelves(Math.min(W - 0.6, 3), 1.9, A), 0, back + 0.25);
      { const esp = detailed ? detailed.espresso() : box(0.7, 0.42, 0.5, mat('#2B3238', { metalness: 0.5, roughness: 0.3 })); esp.position.y = 1.18; put(esp, -0.5, back + 1.3); }
      for (const [x, z] of [[Rr - 0.8, front - 1.0], [L + 0.8, front - 1.0]]) put(seating(0.3, A), x, z);
      put(potted(), Rr - 0.4, back + 0.5);
  }
  return items;
}

// 두 뷰 모두 전체 도면 중심을 기준으로 같은 실에 집기를 배치한다.
export function conceptFurniture(plan, alt, concept, surfaces) {
  const main = plan.rooms.reduce((m, r) => r.areaM2 > m.areaM2 ? r : m);
  const room = bounds({ rooms: [main] });
  const floor = bounds(plan);
  const items = furnish(alt.typeId, room, concept.palette, concept.tierId, surfaces);
  for (const item of items) {
    item.position.x += room.cx - floor.cx;
    item.position.z += floor.cy - room.cy;
  }
  return { items, room };
}

// 집기의 기준 치수와 방향으로 평면과 사진을 연결한다. 마감재와 소품은 배치 키를 바꾸지 않는다.
export function fixtureBounds(plan, alt, concept) {
  return conceptFurniture(plan, alt, concept).items.map(item => {
    const box = new THREE.Box3().setFromObject(item);
    return [...box.min.toArray(), ...box.max.toArray(), item.rotation.y].map(n => Math.round(n * 1000) / 1000);
  });
}

function signTexture(text, bg, fg) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 192;
  const x = cv.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 1024, 192);
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  let size = 96; x.font = `800 ${size}px "Pretendard Variable", Pretendard, sans-serif`;
  while (x.measureText(text).width > 940 && size > 40) { size -= 6; x.font = `800 ${size}px "Pretendard Variable", Pretendard, sans-serif`; }
  x.fillText(text, 512, 100);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** 전면 파사드(간판) */
export function buildFacade(b, H, text, c, tier) {
  const g = new THREE.Group();
  const lum = (h) => { const n = parseInt(h.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  const fg = lum(c.sign) > 0.6 ? '#12171C' : '#FFFFFF';
  const sign = new THREE.Mesh(new THREE.BoxGeometry(b.w, 0.62, 0.14), [mat(c.sign), mat(c.sign), mat(c.sign), mat(c.sign), new THREE.MeshStandardMaterial({ map: signTexture(text, c.sign, fg), roughness: 0.6, emissive: tier === 'signature' ? new THREE.Color(c.sign) : new THREE.Color(0x000000), emissiveIntensity: tier === 'signature' ? 0.25 : 0 }), mat(c.sign)]);
  sign.position.set(0, H + 0.29, b.d / 2 + 0.07); sign.castShadow = true;
  g.add(sign);
  if (tier !== 'essential') { const awn = box(b.w * 0.5, 0.05, 0.7, mat(c.accent)); awn.position.set(0, 2.32, b.d / 2 + 0.38); g.add(awn); }
  return g;
}

export const CURRENT_LOOK = { wall: '#CFCBC3', floor: '#A9A49B', floorRough: 0.95 };
export const conceptLook = (c) => ({ wall: c.palette.wall, floor: c.palette.floor, floorRough: c.tierId === 'signature' ? 0.3 : 0.55 });
