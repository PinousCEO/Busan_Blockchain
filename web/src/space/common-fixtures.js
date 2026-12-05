import * as THREE from 'three';
import { finish, panel, part, dial, tube, instances } from './surfaces.js';

// Retail appliances and furniture use the same metre-scale dimensions as their layout footprints.
export function commonFixtures(m) {
  function freezer(w) {
    const g = new THREE.Group(),
      d = 0.75;
    panel(g, w - 0.08, 0.09, d - 0.08, m.base, 0, 0.07, 0, 0.015);
    panel(g, w, 0.72, d, m.steel, 0, 0.47, 0, 0.038);
    panel(g, w + 0.009, 0.047, d + 0.014, m.frame, 0, 0.84, 0, 0.022);
    panel(g, w - 0.064, 0.012, d - 0.08, m.tray, 0, 0.87, 0, 0.02);
    const stock = [];
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 3; j++)
        stock.push([
          (i - 2) * w * 0.17,
          0.9,
          (j - 1) * 0.18,
          w * 0.14,
          0.027,
          0.128,
          0,
          ((i % 3) - 1) * 0.06,
          0,
          ['#DED5B9', '#C78769', '#95AD94', '#D2B166'][(i + j) % 4]
        ]);
    instances(g, new THREE.BoxGeometry(1, 1, 1), finish('#FFF', 0.37), stock);
    for (const s of [-1, 1]) {
      panel(g, w * 0.47, 0.014, d - 0.06, m.glass, s * w * 0.242, 0.925, 0, 0.005);
      panel(g, 0.014, 0.022, d - 0.03, m.chrome, s * 0.015, 0.931, 0, 0.004);
      panel(g, 0.08, 0.016, 0.021, m.frame, s * w * 0.09, 0.944, 0.24, 0.005);
    }
    const vents = Array.from({ length: 12 }, (_, i) => [(i - 5.5) * w * 0.029, 0.19, 0.377, w * 0.015, 0.066, 0.003]);
    instances(g, new THREE.BoxGeometry(1, 1, 1), m.dark, vents);
    return g;
  }
  function table(radius) {
    const g = new THREE.Group();
    dial(g, radius, radius, 0.044, m.wood, 0, 0.743, 0, 48);
    dial(g, 0.035, 0.046, 0.684, m.frame, 0, 0.38, 0);
    dial(g, 0.19, 0.2, 0.027, m.frame, 0, 0.037, 0, 40);
    for (const s of [-1, 1]) {
      const x = s * (radius + 0.29);
      dial(g, 0.178, 0.16, 0.049, m.wood, x, 0.458, 0, 40);
      for (const a of [0, 2.095, 4.19]) {
        const dx = Math.cos(a),
          dz = Math.sin(a);
        tube(
          g,
          [
            [x + dx * 0.105, 0.43, dz * 0.105],
            [x + dx * 0.13, 0.23, dz * 0.13],
            [x + dx * 0.15, 0.022, dz * 0.15]
          ],
          0.012,
          m.frame
        );
      }
      const curve = [-0.9, -0.5, 0, 0.5, 0.9].map((a) => [
        x + s * (0.135 + 0.032 * Math.cos(a)),
        0.67 + 0.025 * Math.cos(a),
        Math.sin(a) * 0.18
      ]);
      tube(g, curve, 0.031, m.wood);
      for (const t of [-1, 1])
        tube(
          g,
          [
            [x + s * 0.103, 0.44, t * 0.09],
            [x + s * 0.155, 0.55, t * 0.12],
            [x + s * 0.155, 0.666, t * 0.139]
          ],
          0.009,
          m.frame
        );
    }
    return g;
  }
  function desk() {
    const g = new THREE.Group();
    panel(g, 0.9, 0.034, 0.6, m.wood, 0, 0.735, 0, 0.012);
    for (const s of [-1, 1])
      for (const t of [-1, 1]) panel(g, 0.028, 0.7, 0.028, m.frame, s * 0.415, 0.362, t * 0.26, 0.004);
    panel(g, 0.9, 0.384, 0.027, m.pouch, 0, 0.943, -0.286, 0.014);
    for (const s of [-1, 1]) panel(g, 0.026, 0.31, 0.54, m.pouch, s * 0.436, 0.91, -0.018, 0.012);
    panel(g, 0.398, 0.052, 0.367, m.wood, 0, 0.452, 0.48, 0.02);
    const back = panel(g, 0.396, 0.21, 0.032, m.wood, 0, 0.63, 0.64, 0.022);
    back.rotation.x = 0.13;
    for (const s of [-1, 1])
      for (const z of [0.35, 0.6]) panel(g, 0.025, 0.424, 0.025, m.frame, s * 0.158, 0.216, z, 0.004);
    for (const s of [-1, 1]) panel(g, 0.017, 0.208, 0.017, m.frame, s * 0.146, 0.53, 0.626, 0.003);
    return g;
  }
  function booth(w, d, karaoke) {
    const g = new THREE.Group(),
      h = 2.1;
    panel(g, w, h, 0.07, m.wood, 0, h / 2, -d / 2 + 0.035, 0.012);
    for (const s of [-1, 1]) panel(g, 0.065, h, d, m.wood, (s * (w - 0.065)) / 2, h / 2, 0, 0.012);
    panel(g, w, 0.082, d, m.frame, 0, h - 0.04, 0, 0.012);
    panel(g, w - 0.09, 0.06, d - 0.06, m.base, 0, 0.04, 0, 0.008);
    panel(g, w - 0.08, 0.035, 0.06, m.lamp, 0, h - 0.12, -d * 0.16, 0.008);
    if (karaoke) {
      panel(g, w - 0.15, 0.13, 0.42, m.pouch, 0, 0.43, -d * 0.25, 0.038);
      panel(g, w - 0.15, 0.47, 0.09, m.pouch, 0, 0.68, -d * 0.41, 0.042);
      panel(g, w * 0.52, 0.36, 0.035, m.dark, 0, 1.45, -d * 0.45, 0.012);
      for (let i = 0; i < 7; i++) panel(g, w - 0.15, 0.016, 0.023, m.frame, 0, 1.69 + i * 0.037, -d * 0.457);
    } else {
      const xs = 32,
        ys = 9,
        vertices = [],
        indices = [];
      for (let j = 0; j <= ys; j++)
        for (let i = 0; i <= xs; i++) {
          const u = i / xs,
            v = j / ys;
          vertices.push(
            -w / 2 + 0.065 + u * w * 0.49 * (0.95 + 0.06 * Math.sin(v * 4)),
            0.18 + v * 1.82,
            d * 0.43 + 0.039 * Math.cos(u * 12 * Math.PI) * (1 - 0.25 * v)
          );
          if (i && j) {
            const k = j * (xs + 1) + i;
            indices.push(k - xs - 2, k - xs - 1, k, k - xs - 2, k, k - 1);
          }
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      part(g, geo, finish('#4D504D', 0.91, 0, { side: THREE.DoubleSide }), 0, 0, 0);
      const rail = dial(g, 0.012, 0.012, w * 0.89, m.chrome, 0, 2.01, d * 0.43);
      rail.rotation.z = Math.PI / 2;
      dial(g, 0.16, 0.15, 0.042, m.wood, w * 0.15, 0.48, -d * 0.18);
      dial(g, 0.025, 0.038, 0.45, m.frame, w * 0.15, 0.23, -d * 0.18);
    }
    return g;
  }
  function espresso() {
    const g = new THREE.Group();
    panel(g, 0.62, 0.075, 0.42, m.dark, 0, -0.158, 0, 0.018);
    panel(g, 0.63, 0.31, 0.2, m.steel, 0, -0.012, -0.1, 0.028);
    panel(g, 0.65, 0.105, 0.37, m.steel, 0, 0.156, -0.012, 0.026);
    panel(g, 0.54, 0.017, 0.18, m.chrome, 0, -0.107, 0.102, 0.006);
    for (const x of [-0.143, 0.143]) {
      dial(g, 0.038, 0.031, 0.076, m.chrome, x, 0.064, 0.105);
      tube(
        g,
        [
          [x, 0.04, 0.105],
          [x + 0.036, 0.03, 0.15],
          [x + 0.059, 0.02, 0.196]
        ],
        0.012,
        m.frame
      );
      dial(g, 0.043, 0.032, 0.059, m.paper, x, -0.067, 0.102, 28);
    }
    tube(
      g,
      [
        [0.268, 0.107, 0.064],
        [0.28, 0.052, 0.086],
        [0.267, -0.04, 0.16]
      ],
      0.008,
      m.chrome
    );
    return g;
  }
  return { freezer, table, desk, booth, espresso };
}
