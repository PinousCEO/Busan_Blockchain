import * as THREE from 'three';
import { finish, instances, noise, panel, part, placard } from './surfaces.js';

// UV regions are inside the food itself, away from the source plates and backgrounds.
const recipes = [
  { name: '배추김치', map: 'kimchi', uv: [0.13, 0.24, 0.55, 0.54], height: 0.074 },
  { name: '시금치나물', map: 'greens', uv: [0.29, 0.32, 0.31, 0.45], height: 0.066 },
  { name: '어묵볶음', map: 'fishcake', uv: [0.32, 0.18, 0.31, 0.51], height: 0.062 },
  { name: '콩자반', map: 'beans', uv: [0.265, 0.3, 0.375, 0.42], height: 0.047 }
];
function rim(w, d) {
  const path = (p, x, z, r) => {
    p.moveTo(-x + r, -z);
    p.lineTo(x - r, -z);
    p.quadraticCurveTo(x, -z, x, -z + r);
    p.lineTo(x, z - r);
    p.quadraticCurveTo(x, z, x - r, z);
    p.lineTo(-x + r, z);
    p.quadraticCurveTo(-x, z, -x, z - r);
    p.lineTo(-x, -z + r);
    p.quadraticCurveTo(-x, -z, -x + r, -z);
    return p;
  };
  const shape = path(new THREE.Shape(), w / 2, d / 2, 0.028);
  shape.holes.push(path(new THREE.Path(), w / 2 - 0.009, d / 2 - 0.009, 0.022));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.004,
    bevelEnabled: true,
    bevelSize: 0.0025,
    bevelThickness: 0.002,
    bevelSegments: 2,
    curveSegments: 5
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}
function mound(w, d, recipe, seed) {
  const rng = noise(seed),
    nx = 30,
    nz = 23,
    pts = [],
    uv = [],
    ids = [];
  const [u, v, s, t] = recipe.uv;
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const a = (i / nx) * 2 - 1,
        b = (j / nz) * 2 - 1;
      const h = Math.pow(Math.max(0, (1 - a * a) * (1 - b * b)), 0.59);
      const edge = 0.95 - Math.abs(a * b) ** 6 * 0.19;
      const r = 0.78 + 0.16 * Math.sin(a * 14 + b * 10) + 0.18 * rng();
      pts.push(a * w * 0.5 * edge, h * r * recipe.height, b * d * 0.5 * edge);
      uv.push(u + (s * i) / nx, v + t * (1 - j / nz));
      if (i && j) {
        const p = j * (nx + 1) + i;
        ids.push(p - nx - 2, p - 1, p, p - nx - 2, p, p - nx - 1);
      }
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(ids);
  geo.computeVertexNormals();
  return geo;
}

export function foodTrays(g, width, m, textures) {
  const rand = noise(2183),
    beans = [],
    seeds = [];
  const cols = width > 1 ? 3 : 2,
    span = (width - 0.105) / cols;
  const dishes = recipes.map((r) => finish('#F1E7D5', 0.43, 0.035, { map: textures[r.map] }));
  for (let col = 0; col < cols; col++)
    for (let row = 0; row < 2; row++) {
      const x = (col - (cols - 1) / 2) * span,
        z = row ? 0.166 : -0.133,
        y = row ? 0.65 : 0.75;
      const kind = (col + row * 2) % 4,
        recipe = recipes[kind],
        width = span - 0.012;
      panel(g, width - 0.012, 0.058, 0.252, m.steel, x, y + 0.003, z, 0.02);
      part(g, rim(width, 0.269), m.chrome, x, y + 0.036, z);
      part(g, mound(width - 0.018, 0.248, recipe, 312 + col + row * 8), dishes[kind], x, y + 0.034, z);
      for (let i = 0; i < (kind === 3 ? 55 : 14); i++) {
        const a = rand() * 1.7 - 0.85,
          b = rand() * 1.65 - 0.825,
          h = recipe.height * Math.pow((1 - a * a) * (1 - b * b), 0.6);
        const px = x + a * width * 0.45,
          pz = z + b * 0.113,
          py = y + 0.036 + h * 0.96;
        if (kind === 3)
          beans.push([
            px,
            py,
            pz,
            0.009,
            0.006,
            0.012,
            rand() * 0.5,
            rand() * 6,
            0,
            ['#271D18', '#372822', '#49352A'][i % 3]
          ]);
        if (i % 2 === 0) seeds.push([px, py + 0.003, pz, 0.0031, 0.0015, 0.0021, 0, rand() * 6, 0]);
      }
      if (row) {
        const label = placard(
          g,
          span * 0.73,
          0.066,
          (ctx, w, h) => {
            ctx.fillStyle = '#FBF5E5';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#34352A';
            ctx.font = '600 ' + Math.floor(h * 0.52) + 'px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(recipe.name, w / 2, h * 0.51);
          },
          x,
          y + 0.014,
          z + 0.147
        );
        label.rotation.x = -0.3;
      }
    }
  if (beans.length) instances(g, new THREE.SphereGeometry(1, 14, 9), finish('#FFFFFF', 0.26), beans);
  instances(g, new THREE.SphereGeometry(1, 8, 5), m.seed, seeds);
}
