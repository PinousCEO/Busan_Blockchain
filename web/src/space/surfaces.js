import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Textures belong to the viewer. Both sides of a comparison use the same set.
export function loadSurfaces() {
  const loader = new THREE.TextureLoader();
  const textures = {};
  const jobs = [];
  for (const [key, name, colour] of [
    ['tile', 'terrazzo', true],
    ['tileNormal', 'terrazzo-normal', false],
    ['wood', 'oak', true],
    ['plaster', 'plaster-normal', false],
    ...['kimchi', 'greens', 'fishcake', 'beans'].map((name) => [name, name, true])
  ]) {
    jobs.push(
      new Promise((resolve) => {
        const t = loader.load(
          '/space-materials/' + name + '.webp',
          () => resolve(),
          undefined,
          () => resolve()
        );
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 4;
        if (key.startsWith('tile')) t.repeat.set(0.45, 0.45);
        textures[key] = t;
      })
    );
  }
  return { textures, ready: Promise.all(jobs), dispose: () => Object.values(textures).forEach((t) => t.dispose()) };
}

export async function loadInteriorProps() {
  const [{ GLTFLoader }, { HDRLoader }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/HDRLoader.js')
  ]);
  const [plant, hdr] = await Promise.allSettled([
    new GLTFLoader().loadAsync('/space-materials/potted-plant.glb'),
    new HDRLoader().loadAsync('/space-materials/shop-light.hdr')
  ]);
  const model = plant.value?.scene,
    environment = hdr.value;
  if (environment) environment.mapping = THREE.EquirectangularReflectionMapping;
  if (model) {
    const bounds = new THREE.Box3().setFromObject(model),
      height = bounds.max.y - bounds.min.y;
    const center = bounds.getCenter(new THREE.Vector3());
    model.scale.multiplyScalar(1 / height);
    model.position.set(-center.x / height, -bounds.min.y / height, -center.z / height);
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
  }
  return { model, environment };
}

export function plantAnchor(height, x, y, z) {
  const group = new THREE.Group();
  group.userData.plantHeight = height;
  group.position.set(x, y, z);
  return group;
}

export const finish = (color, roughness = 0.55, metalness = 0, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

export function part(group, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = !material.transparent;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

export function panel(group, w, h, d, material, x, y, z, radius = 0) {
  const geometry = radius ? new RoundedBoxGeometry(w, h, d, 2, radius) : new THREE.BoxGeometry(w, h, d);
  return part(group, geometry, material, x, y, z);
}

export function tube(group, path, radius, material) {
  return part(
    group,
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(...p))), 20, radius, 8, false),
    material,
    0,
    0,
    0
  );
}

export function dial(group, top, bottom, height, material, x, y, z, sides = 28) {
  return part(group, new THREE.CylinderGeometry(top, bottom, height, sides), material, x, y, z);
}

export function printedMaterial(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.max(96, Math.round((512 * height) / width));
  draw(canvas.getContext('2d'), canvas.width, canvas.height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map, toneMapped: false });
}

export function placard(group, width, height, draw, x, y, z) {
  return part(group, new THREE.PlaneGeometry(width, height), printedMaterial(width, height, draw), x, y, z);
}

// Repeated small parts share geometry, material and a draw call.
export function instances(group, geometry, material, placements) {
  if (!placements.length) return;
  const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
  const pose = new THREE.Object3D();
  placements.forEach(([x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0, color], index) => {
    pose.position.set(x, y, z);
    pose.scale.set(sx, sy, sz);
    pose.rotation.set(rx, ry, rz);
    pose.updateMatrix();
    mesh.setMatrixAt(index, pose.matrix);
    if (color) mesh.setColorAt(index, new THREE.Color(color));
  });
  mesh.castShadow = !material.transparent;
  mesh.receiveShadow = true;
  group.add(mesh);
}

export function noise(seed = 47) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
