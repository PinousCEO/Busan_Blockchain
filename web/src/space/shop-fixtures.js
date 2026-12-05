import * as THREE from 'three';
import { foodTrays } from './display-food.js';
import { commonFixtures } from './common-fixtures.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { finish, panel, part, dial, tube, instances, placard, plantAnchor, printedMaterial } from './surfaces.js';

function batch(group) {
  group.updateMatrixWorld(true);
  const sets = new Map();
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.material.transparent) return;
    if (!sets.has(o.material)) sets.set(o.material, []);
    sets.get(o.material).push(o);
  });
  for (const [material, meshes] of sets) {
    if (meshes.length < 2) continue;
    const pieces = meshes.map((o) => {
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      geo.applyMatrix4(o.matrixWorld);
      return geo;
    });
    const merged = mergeGeometries(pieces);
    pieces.forEach((g) => g.dispose());
    if (!merged) continue;
    for (const o of meshes) {
      o.removeFromParent();
      o.geometry.dispose();
    }
    part(group, merged, material, 0, 0, 0);
  }
  return group;
}

function displayCase(width, m, textures) {
  const g = new THREE.Group();
  panel(g, width - 0.055, 0.125, 0.65, m.accent, 0, 0.083, -0.004, 0.012);
  panel(g, width, 0.437, 0.72, m.steel, 0, 0.347, 0, 0.016);
  panel(g, width - 0.035, 0.286, 0.009, m.frame, 0, 0.394, 0.359, 0.005);
  panel(g, width - 0.044, 0.277, 0.012, m.steel, 0, 0.394, 0.363, 0.006);
  for (const side of [-1, 1]) {
    for (const y of [0.286, 0.5]) {
      const screw = dial(g, 0.0065, 0.0065, 0.003, m.chrome, side * (width / 2 - 0.053), y, 0.371, 12);
      screw.rotation.x = Math.PI / 2;
    }
    panel(g, 0.015, 0.455, 0.72, m.chrome, side * (width / 2 - 0.007), 0.351, 0, 0.005);
  }
  panel(g, width + 0.01, 0.065, 0.746, m.chrome, 0, 0.591, 0, 0.012);
  panel(g, width - 0.04, 0.094, 0.7, m.tray, 0, 0.611, 0, 0.014);
  panel(g, width - 0.065, 0.089, 0.279, m.steel, 0, 0.687, -0.136, 0.009);
  const vents = [];
  for (let i = 0; i < 20; i++) vents.push([(i - 9.5) * width * 0.033, 0.193, 0.362, width * 0.019, 0.046, 0.003]);
  instances(g, new THREE.BoxGeometry(1, 1, 1), m.dark, vents);
  const zBottom = 0.362,
    zTop = 0.27,
    top = 1.085,
    sill = 0.637;
  const glass = panel(
    g,
    width - 0.04,
    Math.hypot(top - sill, zTop - zBottom),
    0.012,
    m.glass,
    0,
    (top + sill) / 2,
    (zBottom + zTop) / 2
  );
  glass.rotation.x = Math.atan2(zTop - zBottom, top - sill);
  for (const sign of [-1, 1]) {
    const x = sign * (width / 2 - 0.018);
    panel(g, 0.029, 0.45, 0.036, m.frame, x, 0.854, -0.314, 0.006);
    const jamb = panel(
      g,
      0.024,
      Math.hypot(top - sill, zTop - zBottom),
      0.019,
      m.chrome,
      x,
      (top + sill) / 2,
      (zBottom + zTop) / 2,
      0.003
    );
    jamb.rotation.x = glass.rotation.x;
    const pts = [
      new THREE.Vector2(-0.312, sill),
      new THREE.Vector2(zBottom, sill),
      new THREE.Vector2(zTop, top),
      new THREE.Vector2(-0.312, top)
    ];
    const side = part(g, new THREE.ShapeGeometry(new THREE.Shape(pts)), m.glass, x, 0, 0);
    side.rotation.y = -Math.PI / 2;
  }
  panel(g, width, 0.015, 0.6, m.glass, 0, top, -0.022);
  panel(g, width, 0.03, 0.035, m.frame, 0, top, 0.271, 0.005);
  panel(g, width - 0.055, 0.012, 0.018, m.lamp, 0, top - 0.017, 0.256);
  panel(g, width, 0.026, 0.037, m.chrome, 0, top, -0.31, 0.004);
  foodTrays(g, width, m, textures);
  return batch(g);
}

function cabinet(width, m, isSteel = false) {
  const g = new THREE.Group(),
    face = isSteel ? m.steel : m.wood;
  panel(g, width - 0.08, 0.11, 0.58, m.base, 0, 0.062, 0, 0.008);
  panel(g, width, 0.8, 0.63, face, 0, 0.503, 0, 0.012);
  const doors = Math.max(2, Math.round(width / 0.58)),
    pitch = (width - 0.024) / doors;
  for (let i = 0; i < doors; i++) {
    const x = (i - (doors - 1) / 2) * pitch;
    panel(g, pitch - 0.009, 0.748, 0.021, face, x, 0.502, 0.32, 0.007);
    if (isSteel) panel(g, 0.12, 0.014, 0.024, m.chrome, x, 0.814, 0.344, 0.005);
  }
  panel(g, width + 0.052, 0.043, 0.7, isSteel ? m.chrome : m.stone, 0, 0.927, 0.004, 0.014);
  return g;
}

function till(width, m, isSteel) {
  const g = cabinet(width, m, isSteel);
  panel(g, 0.245, 0.021, 0.18, m.dark, -width * 0.13, 0.959, 0, 0.012);
  const arm = panel(g, 0.056, 0.147, 0.054, m.steel, -width * 0.13, 1.03, -0.009, 0.009);
  arm.rotation.x = -0.25;
  const display = new THREE.Group();
  display.position.set(-width * 0.13, 1.165, 0.005);
  display.rotation.x = -0.29;
  g.add(display);
  panel(display, 0.325, 0.227, 0.029, m.frame, 0, 0, 0, 0.012);
  placard(
    display,
    0.298,
    0.197,
    (ctx, w, h) => {
      ctx.fillStyle = '#22312F';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#DCE6DB';
      ctx.font = '600 31px sans-serif';
      ctx.fillText('주문 내역', 24, 45);
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i === 3 ? '#B9CBB7' : '#7A8E83';
        ctx.fillRect(24, 75 + i * 47, w * (i % 2 ? 0.4 : 0.53), 8);
      }
      ctx.fillStyle = '#8DAD96';
      ctx.fillRect(w * 0.72, 65, w * 0.22, h - 98);
    },
    0,
    0,
    0.0152
  );
  const reader = panel(g, 0.103, 0.044, 0.149, m.dark, width * 0.22, 0.977, 0.1, 0.014);
  reader.rotation.x = -0.13;
  panel(g, 0.071, 0.008, 0.054, m.tray, width * 0.22, 1.002, 0.072, 0.004);
  dial(g, 0.039, 0.033, 0.1, m.steel, width * 0.34, 1.001, -0.15);
  for (let i = 0; i < 4; i++) {
    const pen = dial(g, 0.004, 0.004, 0.14, m.frame, width * 0.34 + (i - 1.5) * 0.011, 1.054, -0.15, 8);
    pen.rotation.z = (i - 1.5) * 0.14;
  }
  if (!isSteel) g.add(plantAnchor(0.21, width * 0.38, 0.95, -0.19));
  return batch(g);
}

function bowl(g, x, y, z, r, m) {
  const points = [
    [0.22, 0],
    [0.43, 0.08],
    [0.89, 0.48],
    [1, 0.74],
    [0.96, 0.78],
    [0.89, 0.65],
    [0.4, 0.16],
    [0.23, 0.12]
  ];
  const geo = new THREE.LatheGeometry(
    points.map(([a, b]) => new THREE.Vector2(a * r, b * r)),
    32
  );
  part(g, geo, m, x, y, z);
}
function jar(g, x, y, z, h, r, m, food) {
  dial(g, r, r * 0.93, h * 0.77, food, x, y + h * 0.4, z);
  dial(g, r * 1.02, r * 1.02, h * 0.18, m.chrome, x, y + h * 0.86, z);
  panel(g, r * 1.25, h * 0.31, 0.008, m.paper, x, y + h * 0.4, z + r * 0.91, 0.003);
}

function prep(width, m, isSteel, tier) {
  const g = cabinet(width, m, isSteel);
  const x = width * 0.14;
  panel(g, 0.49, 0.012, 0.35, m.chrome, x, 0.954, -0.04, 0.035);
  panel(g, 0.416, 0.014, 0.282, m.tray, x, 0.96, -0.04, 0.029);
  tube(
    g,
    [
      [x - 0.17, 0.95, -0.218],
      [x - 0.17, 1.13, -0.218],
      [x - 0.15, 1.24, -0.195],
      [x - 0.095, 1.24, -0.11],
      [x - 0.095, 1.18, -0.08]
    ],
    0.011,
    m.chrome
  );
  for (let i = 0; i < 3; i++) bowl(g, -width * 0.39 + i * 0.205, 0.954, -0.014, 0.095 + i * 0.006, m.chrome);
  if (width > 2) {
    dial(g, 0.055, 0.052, 0.128, m.steel, width * 0.38, 1.014, -0.1);
    for (let i = 0; i < 4; i++) {
      const tool = dial(g, 0.009, 0.008, 0.24, m.wood, width * 0.38 + (i - 1.5) * 0.018, 1.105, -0.1, 12);
      tool.rotation.z = (i - 1.5) * 0.12;
    }
  }
  // A suspended hood follows the island; it is visible from every angle.
  if (tier === 'signature') {
    const hood = panel(g, width * 0.5, 0.16, 0.53, m.steel, -width * 0.09, 2.09, -0.01, 0.024);
    for (const s of [-1, 1]) panel(g, 0.026, 0.34, 0.026, m.chrome, hood.position.x + s * width * 0.18, 2.32, -0.01);
    panel(g, width * 0.43, 0.019, 0.32, m.tray, hood.position.x, 1.999, -0.01, 0.006);
    panel(g, width * 0.38, 0.009, 0.012, m.lamp, hood.position.x, 1.986, 0.16);
  }
  return batch(g);
}

function rack(width, height, m, depth = 0.38, retail = false) {
  const g = new THREE.Group(),
    thick = 0.027,
    levels = retail ? 4 : 3;
  for (const s of [-1, 1])
    for (const t of [-1, 1])
      panel(g, 0.03, height, 0.03, m.frame, (s * (width - 0.045)) / 2, height / 2, (t * (depth - 0.045)) / 2, 0.006);
  for (let row = 0; row < levels; row++) {
    const y = 0.12 + (row * (height - 0.18)) / (levels - 1);
    panel(g, width, thick, depth, m.wood, 0, y, 0, 0.008);
    const count = Math.max(2, Math.floor(width / 0.24)),
      pitch = (width - 0.09) / count;
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * pitch;
      if (!retail && row === levels - 1 && i === count - 1) {
        g.add(plantAnchor(0.35, x, y + thick / 2, 0));
        continue;
      }
      if (row === levels - 1 || (retail && row % 2 === 1)) {
        const h = 0.183 + (i % 3) * 0.025,
          bag = retail ? [m.kraft, m.pouch, m.cream][(i + row) % 3] : m.kraft;
        if (retail) {
          const shape = new THREE.Shape();
          shape.moveTo(-pitch * 0.37, 0);
          shape.quadraticCurveTo(-pitch * 0.44, h * 0.18, -pitch * 0.33, h * 0.89);
          shape.lineTo(-pitch * 0.34, h);
          shape.lineTo(pitch * 0.34, h);
          shape.lineTo(pitch * 0.33, h * 0.89);
          shape.quadraticCurveTo(pitch * 0.44, h * 0.18, pitch * 0.37, 0);
          shape.closePath();
          const geo = new THREE.ExtrudeGeometry(shape, {
            depth: 0.077,
            bevelEnabled: true,
            bevelSize: 0.006,
            bevelThickness: 0.007,
            bevelSegments: 2,
            curveSegments: 6
          });
          part(g, geo, bag, x, y + thick / 2, -0.05);
          panel(g, pitch * 0.68, 0.013, 0.088, m.paperEdge, x, y + h - 0.003, -0.009, 0.002);
          part(g, new THREE.PlaneGeometry(pitch * 0.56, h * 0.54), m.labels[(i + row) % 3], x, y + h * 0.49, 0.036);
        } else panel(g, pitch * 0.73, h, 0.105, bag, x, y + thick / 2 + h / 2, -0.018, 0.008);
        if (!retail)
          tube(
            g,
            [
              [x - 0.035, y + h, -0.002],
              [x - 0.031, y + h + 0.061, -0.003],
              [x, y + h + 0.078, -0.003],
              [x + 0.031, y + h + 0.061, -0.003],
              [x + 0.035, y + h, -0.002]
            ],
            0.0035,
            m.paperEdge
          );
        if (!retail) panel(g, 0.053, 0.066, 0.002, m.paper, x, y + h * 0.47, 0.036);
      } else if (row === 0) {
        for (let j = 0; j < 2; j++) {
          panel(g, pitch * 0.8, 0.055, 0.19, m.cream, x, y + 0.045 + j * 0.058, 0, 0.012);
          panel(g, pitch * 0.83, 0.014, 0.196, m.paper, x, y + 0.074 + j * 0.058, 0, 0.006);
        }
      } else {
        jar(g, x, y + 0.016, 0.015, 0.145, 0.057, m, i % 2 ? m.pouch : m.food);
      }
    }
  }
  return batch(g);
}

function kitchenWall(width, m, tier) {
  const g = new THREE.Group();
  const w = Math.min(width * 0.58, 2.45);
  const top = 0.89,
    d = 0.51;
  panel(g, w, 0.048, d, m.steel, 0, top, d / 2 + 0.06, 0.009);
  panel(g, w, 0.105, 0.021, m.chrome, 0, top + 0.06, 0.072);
  for (const x of [-1, 1])
    for (const z of [0.12, d])
      panel(g, 0.034, top - 0.035, 0.034, m.steel, (x * (w - 0.08)) / 2, (top - 0.035) / 2, z, 0.005);
  panel(g, w - 0.07, 0.024, d - 0.04, m.steel, 0, 0.205, d / 2 + 0.06, 0.005);
  for (let i = 0; i < 3; i++) bowl(g, w * 0.2 + i * 0.14 - 0.11, top + 0.025, 0.3, 0.074, m.chrome);
  for (const y of [1.24, 1.52]) {
    panel(g, w * 0.9, 0.019, 0.202, m.steel, 0, y, 0.165, 0.004);
    for (const x of [-w * 0.31, w * 0.31]) panel(g, 0.024, 0.09, 0.115, m.frame, x, y - 0.052, 0.13);
    if (y > 1.4)
      for (let i = 0; i < 4; i++) jar(g, w * 0.04 + i * 0.13, y + 0.01, 0.16, 0.126, 0.047, m, i % 2 ? m.pouch : m.food);
    for (let i = 0; i < 2; i++) bowl(g, -w * 0.32 + i * 0.19, y + 0.009, 0.16, 0.088, m.chrome);
  }
  if (tier !== 'essential') g.add(plantAnchor(0.31, -w * 0.38, top + 0.025, 0.27));
  return batch(g);
}

function washer(w, h, d, colour, m) {
  const g = new THREE.Group();
  const enamel = finish(colour, 0.26, 0.12);
  panel(g, w, h - 0.045, d, enamel, 0, h / 2 + 0.015, 0, 0.028);
  panel(g, w - 0.038, 0.062, d - 0.038, m.frame, 0, 0.036, 0, 0.009);
  for (const x of [-1, 1])
    for (const z of [-1, 1]) dial(g, 0.029, 0.033, 0.026, m.dark, x * (w / 2 - 0.055), 0.014, z * (d / 2 - 0.055));
  const levels = h > 1.45 ? 2 : 1,
    span = h / levels;
  for (let j = 0; j < levels; j++) {
    const y = j * span + span * 0.5,
      radius = w * 0.315,
      z = d / 2;
    const circle = (r, len, material, cx, cy, cz) => {
      const o = dial(g, r, r, len, material, cx, cy, cz, 48);
      o.rotation.x = Math.PI / 2;
      return o;
    };
    circle(radius * 1.11, 0.026, m.steel, 0, y, z + 0.013);
    circle(radius, 0.026, m.dark, 0, y, z + 0.031);
    circle(radius * 0.85, 0.012, m.tray, 0, y, z + 0.047);
    part(g, new THREE.TorusGeometry(radius * 0.98, 0.018, 12, 64), m.chrome, 0, y, z + 0.045);
    part(g, new THREE.TorusGeometry(radius * 0.835, 0.014, 12, 64), m.frame, 0, y, z + 0.049);
    const holes = [];
    for (let row = 1; row <= 6; row++)
      for (let i = 0; i < row * 6; i++) {
        const a = ((i + row * 0.3) * Math.PI * 2) / (row * 6);
        holes.push([
          Math.cos(a) * row * radius * 0.111,
          y + Math.sin(a) * row * radius * 0.111,
          z + 0.055,
          0.004,
          0.004,
          0.001
        ]);
      }
    instances(g, new THREE.SphereGeometry(1, 8, 4), m.dark, holes);
    const porthole = part(g, new THREE.SphereGeometry(1, 48, 24), m.window, 0, y, z + 0.056);
    porthole.scale.set(radius * 0.82, radius * 0.82, 0.04);
    tube(
      g,
      [
        [radius * 0.9, y - 0.062, z + 0.058],
        [radius * 1.0, y - 0.046, z + 0.083],
        [radius * 1.02, y + 0.039, z + 0.084],
        [radius * 0.91, y + 0.067, z + 0.058]
      ],
      0.009,
      m.chrome
    );
    const cy = j * span + span * 0.86;
    panel(g, w - 0.04, 0.137, 0.016, m.steel, 0, cy, z + 0.005, 0.008);
    panel(g, 0.184, 0.068, 0.015, enamel, -w * 0.305, cy + 0.006, z + 0.017, 0.006);
    panel(g, 0.108, 0.009, 0.009, m.frame, -w * 0.305, cy - 0.008, z + 0.028, 0.002);
    panel(g, 0.16, 0.072, 0.012, m.dark, w * 0.035, cy, z + 0.019, 0.005);
    part(g, new THREE.PlaneGeometry(0.141, 0.057), m.readout, w * 0.035, cy, z + 0.026);
    circle(0.035, 0.025, m.frame, w * 0.335, cy, z + 0.025);
    circle(0.03, 0.006, m.chrome, w * 0.335, cy, z + 0.041);
    panel(g, 0.005, 0.014, 0.004, m.dark, w * 0.335, cy + 0.016, z + 0.045);
    const vents = [];
    for (let i = 0; i < 14; i++)
      vents.push([w * 0.14 + (i - 6.5) * 0.009, j * span + 0.105, z + 0.002, 0.004, 0.026, 0.004]);
    instances(g, new THREE.BoxGeometry(1, 1, 1), m.frame, vents);
  }
  return batch(g);
}

export function shopFixtures(c, tier, textures, typeId) {
  const steel = finish('#B9C0BC', 0.34, 0.76, { envMapIntensity: 0.82 }),
    chrome = finish('#DFE1DB', 0.17, 0.92);
  const m = {
    steel,
    chrome,
    wood: finish(c.counter, 0.48, 0, { map: textures.wood }),
    accent: finish(c.accent, 0.42, 0.19),
    frame: finish('#303631', 0.33, 0.46),
    dark: finish('#262C29', 0.53, 0.18),
    tray: finish('#737972', 0.38, 0.68),
    lamp: finish('#FFF0C6', 0.3, 0, { emissive: '#FFE8B4', emissiveIntensity: 1.4 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#DDEBE6',
      transparent: true,
      opacity: 0.17,
      roughness: 0.075,
      metalness: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false,
      clearcoat: 1,
      envMapIntensity: 1.7
    }),
    base: finish('#514F47'),
    stone: finish('#E6DED1', 0.31, 0.05),
    seed: finish('#F4DBA3'),
    paper: finish('#E8DBBB'),
    cream: finish('#DFDCCB', 0.38),
    kraft: finish('#AD8251', 0.78),
    paperEdge: finish('#775631'),
    pouch: finish('#63745D'),
    food: finish('#AB673D')
  };
  const common = commonFixtures(m);
  if (typeId === 'self_laundry') {
    m.window = new THREE.MeshPhysicalMaterial({
      color: '#778889',
      transparent: true,
      opacity: 0.36,
      roughness: 0.065,
      metalness: 0.24,
      clearcoat: 1,
      envMapIntensity: 1.35,
      depthWrite: false
    });
    m.readout = printedMaterial(1, 0.4, (ctx, w, h) => {
      ctx.fillStyle = '#172325';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#94C9BF';
      ctx.font = '500 94px monospace';
      ctx.fillText('0:42', 20, h * 0.72);
      ctx.font = '32px sans-serif';
      ctx.fillText('표준', w * 0.73, h * 0.58);
    });
  }
  if (typeId === 'pet_supplies')
    m.labels = ['연어', '닭가슴살', '고구마'].map((text, i) =>
      printedMaterial(1, 1, (ctx, w, h) => {
        ctx.fillStyle = ['#EDE6CF', '#EFF0D8', '#F5E0C2'][i];
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = ['#79513D', '#405E50', '#9A6C34'][i];
        ctx.fillRect(0, 0, w, h * 0.12);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '600 96px sans-serif';
        ctx.fillText(text, w / 2, h * 0.45);
        ctx.font = '55px sans-serif';
        ctx.fillText('반려견 간식', w / 2, h * 0.73);
      })
    );
  return {
    ...common,
    deliCase: (w) => displayCase(w, m, textures),
    prep: (w) => prep(w, m, tier === 'essential', tier),
    checkout: (w) => till(w, m, tier === 'essential'),
    counter: (w) => batch(cabinet(w, m)),
    shelf: (w, h, d, retail) => rack(w, h, m, d, retail),
    machine: (w, h, d, colour) => washer(w, h, d, colour, m),
    kitchenWall: (w) => kitchenWall(w, m, tier),
    glass: m.glass
  };
}
