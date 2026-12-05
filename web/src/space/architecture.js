import * as THREE from 'three';
import { dial, finish, instances, panel, part } from './surfaces.js';

// A soft contact shadow at the join with each wall or underneath an item.
export function contactMap() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 96;
  const ctx = cv.getContext('2d'),
    image = ctx.createImageData(96, 96);
  for (let y = 0; y < 96; y++)
    for (let x = 0; x < 96; x++) {
      const dx = Math.max(0, Math.abs((x - 47.5) / 48) - 0.68),
        dy = Math.max(0, Math.abs((y - 47.5) / 48) - 0.64);
      const i = (y * 96 + x) * 4;
      image.data[i + 3] = Math.round(95 * Math.exp(-(dx * dx + dy * dy) * 45));
    }
  ctx.putImageData(image, 0, 0);
  return new THREE.CanvasTexture(cv);
}

export function groundContact(parent, mesh, material) {
  const b = new THREE.Box3().setFromObject(mesh);
  if (b.isEmpty() || b.min.y > 0.14) return;
  const w = b.max.x - b.min.x,
    d = b.max.z - b.min.z;
  const shadow = part(
    parent,
    new THREE.PlaneGeometry(w + 0.3, d + 0.3),
    material,
    (b.min.x + b.max.x) / 2,
    0.008,
    (b.min.z + b.max.z) / 2
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.castShadow = false;
  shadow.receiveShadow = false;
}

export function wallTrim(parent, wall, span, height, glass, atFloor, m) {
  const trim = new THREE.Group();
  trim.position.copy(wall.position);
  trim.rotation.copy(wall.rotation);
  trim.userData.cutaway = wall.userData.cutaway;
  trim.userData.wallNormal = wall.userData.wallNormal;
  if (atFloor) panel(trim, span, 0.092, 0.138, m.skirting, 0, -height / 2 + 0.046, 0, 0.003);
  if (glass) {
    for (const s of [-1, 1]) {
      panel(trim, 0.026, height, 0.077, m.frame, (s * (span - 0.026)) / 2, 0, 0);
      panel(trim, span, 0.032, 0.085, m.frame, 0, (s * (height - 0.032)) / 2, 0);
    }
    if (span > 1.25) panel(trim, 0.023, height, 0.06, m.frame, 0, 0, 0);
  }
  if (trim.children.length) parent.add(trim);
}

export function ceilingForRoom(parent, room, shape, b, H, m, lights) {
  const cap = new THREE.Group();
  cap.userData.interiorOnly = true;
  const roof = part(cap, new THREE.ShapeGeometry(shape), m.ceiling, 0, H, 0);
  roof.rotation.x = -Math.PI / 2;
  roof.castShadow = false;
  if (lights) {
    const xs = room.polygon.map((p) => p[0]),
      ys = room.polygon.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs),
      d = Math.max(...ys) - Math.min(...ys);
    const x = (Math.max(...xs) + Math.min(...xs)) * 0.5 - b.cx,
      z = b.cy - (Math.max(...ys) + Math.min(...ys)) * 0.5;
    // Only put sample ceiling fittings inside the rectangular assumed shell.
    for (const f of [-0.28, 0.28]) {
      panel(cap, Math.min(2.05, w * 0.48), 0.043, 0.13, m.frame, x, H - 0.04, z + d * f, 0.009);
      panel(cap, Math.min(2, w * 0.47), 0.011, 0.106, m.light, x, H - 0.064, z + d * f, 0.006);
    }
    const size = Math.min(0.74, w * 0.25, d * 0.23);
    panel(cap, size, 0.06, size, m.appliance, x, H - 0.03, z, 0.017);
    panel(cap, size * 0.82, 0.012, size * 0.82, m.dark, x, H - 0.068, z, 0.012);
    panel(cap, size * 0.62, 0.018, size * 0.62, m.appliance, x, H - 0.08, z, 0.008);
    const slats = [];
    for (const s of [-1, 1])
      for (const offset of [0.347, 0.38]) {
        slats.push(
          [x, H - 0.078, z + s * size * offset, size * 0.67, 0.006, 0.009],
          [x + s * size * offset, H - 0.078, z, 0.009, 0.006, size * 0.67]
        );
      }
    instances(cap, new THREE.BoxGeometry(1, 1, 1), m.appliance, slats);
  }
  cap.traverse((o) => {
    o.castShadow = false;
  });
  parent.add(cap);
}

export function serviceDoor(parent, b, H, m) {
  const width = Math.min(0.84, b.w * 0.2),
    h = Math.min(2.08, H * 0.78),
    x = b.w * 0.31,
    z = -b.d / 2 + 0.066;
  panel(parent, width + 0.057, h + 0.035, 0.04, m.frame, x, h / 2 + 0.013, z);
  panel(parent, width, h, 0.046, m.door, x, h / 2, z + 0.018, 0.004);
  const base = dial(parent, 0.032, 0.032, 0.011, m.steel, x - width * 0.36, 0.98, z + 0.054, 24);
  base.rotation.x = Math.PI / 2;
  panel(parent, 0.1, 0.015, 0.023, m.steel, x - width * 0.32, 0.979, z + 0.074, 0.006);
  for (const side of [-1, 1]) {
    const plate = panel(parent, 0.065, 0.106, 0.01, m.appliance, side * (b.w / 2 - 0.068), 0.39, b.d * 0.12);
    plate.rotation.y = Math.PI / 2;
  }
}

export function architectureMaterials(look, textures, b, H) {
  const wall = finish(look.wall, 0.88, 0, { normalMap: textures.plaster, normalScale: new THREE.Vector2(0.19, 0.19) });
  const floor = finish(look.floor, look.floorRough ?? 0.55, 0.045, {
    map: textures.tile,
    normalMap: textures.tileNormal,
    normalScale: new THREE.Vector2(0.4, 0.4)
  });
  // The captured stone supplies the aggregate. The plan sets the colour and 60 cm tile scale.
  floor.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      vec3 stone=texture2D(map,vMapUv).rgb;
      float grain=clamp(.83+(sqrt(dot(stone,vec3(.2126,.7152,.0722)))-.5)*1.0,.48,1.14);
      vec2 tile=vMapUv/(.45*.60), dist=abs(fract(tile+.5)-.5);
      vec2 joint=1.-smoothstep(vec2(.001),max(vec2(.0025),fwidth(tile)*.8),dist);
      diffuseColor.rgb*=grain*(1.-.29*max(joint.x,joint.y));`
    );
  };
  wall.onBeforeCompile = (shader) => {
    shader.uniforms.roomHalf = { value: new THREE.Vector2(b.w / 2, b.d / 2) };
    shader.uniforms.roomHeight = { value: H };
    shader.vertexShader =
      'varying vec3 wallPoint;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nwallPoint=(modelMatrix*vec4(transformed,1.)).xyz;'
      );
    shader.fragmentShader =
      'varying vec3 wallPoint; uniform vec2 roomHalf; uniform float roomHeight;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      vec2 corner=abs(abs(wallPoint.xz)-roomHalf);
      float edge=min(max(corner.x,corner.y),min(abs(wallPoint.y),abs(roomHeight-wallPoint.y)));
      diffuseColor.rgb*=1.-.25*exp(-edge*4.2);
    `
      );
  };
  return {
    wall,
    floor,
    ceiling: finish('#DED9CB', 0.9, 0, { side: THREE.DoubleSide }),
    skirting: finish('#827B70', 0.62),
    appliance: finish('#E6E2D6'),
    frame: finish('#625F56', 0.4, 0.45),
    steel: finish('#CCCBC4', 0.22, 0.85),
    door: finish('#9A9284', 0.62),
    dark: finish('#454541'),
    light: finish('#FFFAEA', 0.26, 0, { emissive: '#FFF0CF', emissiveIntensity: 1.2 })
  };
}
