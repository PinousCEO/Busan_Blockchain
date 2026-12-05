import { useEffect, useId, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  planFor,
  bounds,
  buildShell,
  buildFacade,
  conceptFurniture,
  fixtureBounds,
  CURRENT_LOOK,
  conceptLook
} from './build.js';
import { loadInteriorProps, loadSurfaces } from './surfaces.js';
import { contactMap, groundContact } from './architecture.js';

function disposeObjects(root, shared) {
  const geometries = new Set(),
    materials = new Set(),
    textures = new Set();
  root.traverse((obj) => {
    if (obj.geometry && !shared.has(obj.geometry)) geometries.add(obj.geometry);
    if (obj.isInstancedMesh) obj.dispose();
    for (const m of [obj.material].flat().filter(Boolean)) {
      if (materials.has(m) || shared.has(m)) continue;
      materials.add(m);
      for (const t of Object.values(m)) if (t?.isTexture && !shared.has(t)) textures.add(t);
    }
  });
  textures.forEach((t) => t.dispose());
  materials.forEach((m) => m.dispose());
  geometries.forEach((g) => g.dispose());
}

function sceneFor(plan, alt, concept, surfaces, env, sample) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#E1DED5');
  scene.environment = env;
  scene.environmentIntensity = 0.56;
  const shell = buildShell(plan, concept ? conceptLook(concept) : CURRENT_LOOK, surfaces, sample);
  const { b, H } = shell.userData;
  scene.add(shell);
  scene.add(new THREE.HemisphereLight('#FFF8ED', '#8A8072', 0.52));
  const sun = new THREE.DirectionalLight('#FFF2DE', 1.4);
  sun.position.set(-b.w * 0.44, H + 2.0, b.d * 0.83);
  sun.castShadow = true;
  const extent = Math.max(b.w, b.d) * 0.8 + 1;
  Object.assign(sun.shadow.camera, {
    left: -extent,
    right: extent,
    top: extent,
    bottom: -extent,
    near: 0.1,
    far: Math.max(36, extent * 4)
  });
  sun.shadow.mapSize.set(1536, 1536);
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 3;
  sun.shadow.intensity = 0.46;
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  scene.add(sun);
  for (const z of [-0.25, 0.24]) {
    const light = new THREE.PointLight('#FFF0D8', 10, Math.max(8, b.d * 1.4), 2);
    light.position.set(0, H - 0.16, b.d * z);
    scene.add(light);
  }
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.max(100, b.w * 3), Math.max(100, b.d * 3)),
    new THREE.ShadowMaterial({ opacity: 0.17 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.018;
  ground.receiveShadow = true;
  scene.add(ground);
  let detailTarget = new THREE.Vector3(-b.w * 0.27, 0.82, b.d * 0.21);
  if (concept) {
    const items = conceptFurniture(plan, alt, concept, surfaces).items;
    const shadow = new THREE.MeshBasicMaterial({
      map: contactMap(),
      transparent: true,
      depthWrite: false,
      toneMapped: false
    });
    for (const item of items) {
      scene.add(item);
      groundContact(scene, item, shadow);
    }
    if (items.length) {
      const center = new THREE.Box3().setFromObject(items[0]).getCenter(new THREE.Vector3());
      detailTarget.set(center.x, Math.max(0.72, center.y), center.z);
    }
    const sign = buildFacade(b, H, alt.name.replace(/\(가제\)/g, '').trim(), concept.palette, concept.tierId);
    sign.userData.facade = true;
    scene.add(sign);
  }
  const cutaway = [];
  scene.traverse((o) => {
    if (o.userData.wallNormal || o.userData.interiorOnly || o.userData.facade) cutaway.push(o);
  });
  return { scene, sun, cutaway, detailTarget };
}

function setCutaway(world, camera, preset, b, H) {
  const cut = preset === 'iso' || preset === 'top';
  const inside = preset === 'inside' || preset === 'detail';
  const p = camera.position;
  for (const o of world.cutaway) {
    const data = o.userData;
    let visible;
    if (data.interiorOnly) visible = inside && p.y < H + 0.12;
    else if (data.facade) visible = !cut && !inside;
    else if (cut) visible = data.wallNormal.x * p.x + data.wallNormal.z * p.z < 0.001;
    else if (inside)
      visible =
        data.wallNormal.x * p.x + data.wallNormal.z * p.z <
        (Math.abs(data.wallNormal.x) * b.w) / 2 + (Math.abs(data.wallNormal.z) * b.d) / 2 + 0.05;
    else visible = true;
    if (o.visible !== visible) {
      o.visible = visible;
      world.sun.shadow.needsUpdate = true;
    }
  }
}

function fieldOfView(preset, aspect) {
  if (preset === 'inside') return Math.min(94, Math.max(59, 2 * THREE.MathUtils.radToDeg(Math.atan(0.89 / aspect))));
  return preset === 'detail' ? 48 : 38;
}

function frameCamera(camera, controls, b, H, preset, detailTarget) {
  const target = controls.target;
  controls.minDistance = preset === 'inside' || preset === 'detail' ? 0.18 : 1.1;
  camera.fov = fieldOfView(preset, camera.aspect);
  camera.updateProjectionMatrix();
  target.set(0, H / 2, 0);
  if (preset === 'inside') {
    target.set(0, Math.min(1.29, H * 0.48), -b.d * 0.16);
    camera.position.set(0, Math.min(1.5, H * 0.56), b.d * 0.5 + Math.min(1.4, b.w * 0.28));
  } else if (preset === 'detail') {
    target.copy(detailTarget);
    const direction = new THREE.Vector3(-target.x || 1, 0, -target.z * 0.66 || 1).normalize();
    camera.position.copy(target).addScaledVector(direction, Math.min(2.2, b.w * 0.44));
    camera.position.y = target.y + 0.73;
  } else {
    const dir = (
      preset === 'top'
        ? new THREE.Vector3(0, 1, 0.001)
        : preset === 'front'
          ? new THREE.Vector3(0, 0.045, 1)
          : new THREE.Vector3(1, 0.93, 1)
    ).normalize();
    const right = new THREE.Vector3().crossVectors(camera.up, dir).normalize(),
      up = new THREE.Vector3().crossVectors(dir, right);
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    let distance = 2;
    for (const x of [-b.w / 2, b.w / 2])
      for (const z of [-b.d / 2, b.d / 2])
        for (const y of [0, H + (preset === 'front' ? 0.62 : 0)]) {
          const p = new THREE.Vector3(x, y, z).sub(target);
          distance = Math.max(
            distance,
            p.dot(dir) + (1.09 * Math.max(Math.abs(p.dot(right)) / camera.aspect, Math.abs(p.dot(up)))) / tan
          );
        }
    camera.position.copy(target).addScaledVector(dir, distance);
  }
  controls.update();
}

// Both images use the very same projection. A wipe only clips pixels; paired views each have their own full viewport.
function viewports(view, split, w, h, mode) {
  const full = [0, 0, w, h];
  if (mode !== 'compare' || view === 'before' || view === 'after')
    return [[mode === 'current' || view === 'before' ? 'before' : 'after', full, full]];
  if (view === 'pair') {
    const half = Math.floor((w > h ? w : h) / 2);
    const a = w > h ? [0, 0, half, h] : [0, h - half, w, half];
    const b = w > h ? [half, 0, w - half, h] : [0, 0, w, h - half];
    return [
      ['before', a, a],
      ['after', b, b]
    ];
  }
  const x = Math.round((w * split) / 100);
  return [
    ['before', full, [0, 0, x, h]],
    ['after', full, [x, 0, w - x, h]]
  ].filter((v) => v[2][2] > 0);
}

export default function SpaceTwin({
  listing,
  alt,
  concept,
  mode = 'concept',
  preset = 'iso',
  view = 'after',
  split = 50,
  reset = 0,
  onReady,
  onUnavailable,
  interactive = true
}) {
  const host = useRef(null),
    state = useRef(null),
    props = useRef(null);
  props.current = { view, split, preset, onReady, onUnavailable };
  const area = alt?.assumptions?.areaM2;
  const plan = useMemo(() => planFor(listing, area), [listing, area]);
  const b = useMemo(() => bounds(plan), [plan]);
  useEffect(() => {
    const el = host.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: !interactive });
    } catch (e) {
      if (props.current.onUnavailable) {
        props.current.onUnavailable(true);
        return;
      }
      throw e;
    }
    renderer.setPixelRatio(Math.min(interactive ? 1.6 : 2, window.devicePixelRatio));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.03;
    el.appendChild(renderer.domElement);
    const lost = () => props.current.onUnavailable?.(true);
    renderer.domElement.addEventListener('webglcontextlost', lost);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.045, 300);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enabled = interactive;
    controls.maxDistance = 90;
    controls.maxPolarAngle = Math.PI * 0.53;
    const room = new RoomEnvironment(),
      pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    const surfaces = loadSurfaces();
    const s = {
      surfaces,
      env,
      shared: new Set(Object.values(surfaces.textures)),
      worlds: {},
      w: 1,
      h: 1,
      frame: 0,
      fit: true
    };
    let disposed = false;
    s.propsReady = loadInteriorProps()
      .catch(() => ({}))
      .then((props) => {
        if (disposed) {
          if (props.model) disposeObjects(props.model, new Set());
          props.environment?.dispose();
          return;
        }
        s.assets = props;
        props.model?.traverse((o) => {
          if (o.geometry) s.shared.add(o.geometry);
          if (o.material) s.shared.add(o.material);
        });
      });
    function draw() {
      s.frame = 0;
      if (!s.b || !Object.keys(s.worlds).length) return;
      const { view, split, preset } = props.current;
      const panes = viewports(view, split, s.w, s.h, s.mode);
      camera.aspect = panes[0][1][2] / panes[0][1][3];
      camera.fov = fieldOfView(preset, camera.aspect);
      camera.updateProjectionMatrix();
      if (s.fit) {
        frameCamera(camera, controls, s.b, s.H, preset, s.worlds.after?.detailTarget || s.worlds.before.detailTarget);
        s.fit = false;
      }
      renderer.setScissorTest(true);
      for (const [side, v, c] of panes) {
        const world = s.worlds[side];
        if (!world) continue;
        camera.aspect = v[2] / v[3];
        camera.updateProjectionMatrix();
        setCutaway(world, camera, preset, s.b, s.H);
        renderer.setViewport(...v);
        renderer.setScissor(...c);
        renderer.render(world.scene, camera);
      }
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, s.w, s.h);
      el.dataset.renderedView = view;
    }
    function requestDraw() {
      if (!s.frame) s.frame = requestAnimationFrame(draw);
    }
    s.draw = draw;
    s.requestDraw = requestDraw;
    state.current = s;
    controls.addEventListener('change', requestDraw);
    const resize = () => {
      const w = Math.max(2, el.clientWidth),
        h = Math.max(2, el.clientHeight);
      if (w === s.w && h === s.h) return;
      s.w = w;
      s.h = h;
      renderer.setSize(w, h, false);
      requestDraw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    return () => {
      observer.disconnect();
      controls.removeEventListener('change', requestDraw);
      controls.dispose();
      disposed = true;
      cancelAnimationFrame(s.frame);
      renderer.domElement.removeEventListener('webglcontextlost', lost);
      if (s.assets?.model) disposeObjects(s.assets.model, new Set());
      s.assets?.environment?.dispose();
      env.dispose();
      surfaces.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      state.current = null;
    };
  }, [interactive]);
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    let active = true;
    const sample = plan.assumed && !listing?.photos?.length;
    const create = (c) => sceneFor(plan, alt, c, s.surfaces.textures, s.env.texture, sample);
    const worlds = {};
    if (mode !== 'concept') worlds.before = create(null);
    if (mode !== 'current') worlds.after = create(concept);
    if (!s.b || s.b.w !== b.w || s.b.d !== b.d) s.fit = true;
    s.worlds = worlds;
    s.b = b;
    s.H = plan.ceilingHeight || 2.8;
    s.mode = mode;
    s.requestDraw();
    host.current.setAttribute('aria-busy', 'true');
    Promise.all([s.surfaces.ready, s.propsReady]).then(() => {
      if (!active) return;
      for (const world of Object.values(worlds)) {
        if (s.assets?.environment) world.scene.environment = s.assets.environment;
        const anchors = [];
        world.scene.traverse((o) => {
          if (o.userData.plantHeight) anchors.push(o);
        });
        for (const anchor of anchors)
          if (s.assets?.model) {
            const model = s.assets.model.clone();
            const height = anchor.userData.plantHeight;
            model.scale.multiplyScalar(height);
            model.position.multiplyScalar(height);
            anchor.add(model);
          }
        world.sun.shadow.needsUpdate = true;
      }
      s.requestDraw();
      requestAnimationFrame(() => {
        if (active) {
          host.current.setAttribute('aria-busy', 'false');
          props.current.onReady?.();
        }
      });
    });
    return () => {
      active = false;
      s.worlds = {};
      for (const world of Object.values(worlds)) {
        disposeObjects(world.scene, s.shared);
        world.sun.shadow.dispose();
      }
    };
  }, [plan, b, alt, concept, mode, interactive, listing]);
  useEffect(() => {
    const s = state.current;
    if (s) {
      s.fit = true;
      s.requestDraw();
    }
  }, [preset, reset, interactive]);
  useEffect(() => {
    state.current?.requestDraw();
  }, [view, split]);
  return (
    <div className="space-twin">
      <div className="space-canvas" ref={host} role="img" aria-label="같은 매장의 입체 모형" />
      {mode !== 'compare' && (
        <div className="space-dims mono">
          <span>
            {b.w.toFixed(1)} × {b.d.toFixed(1)} m
          </span>
          <b className={plan.verified ? 'ok' : 'assumed'}>
            {plan.assumed ? '면적 기준 예시' : plan.verified ? '실측 도면' : '등록 도면 · 실측 전'}
          </b>
        </div>
      )}
    </div>
  );
}

function PlanDrawing({ plan, alt, concept, after }) {
  const b = bounds(plan),
    id = useId();
  const fixtures = useMemo(() => (after && concept ? fixtureBounds(plan, alt, concept) : []), [plan, alt, concept, after]);
  return (
    <svg
      viewBox={[b.x0 - 0.4, b.y0 - 0.4, b.w + 0.8, b.d + 0.8].join(' ')}
      role="img"
      aria-label={after ? '가안 집기 배치 평면' : '기존 공간 평면'}
    >
      <defs>
        <pattern id={id} width=".5" height=".5" patternUnits="userSpaceOnUse">
          <path d="M .5 0 H 0 V .5" fill="none" stroke="#BDB6AA" strokeWidth=".013" />
        </pattern>
      </defs>
      <g transform={`translate(0 ${b.y0 + b.y1}) scale(1 -1)`}>
        {plan.rooms.map((r, i) => (
          <g key={i}>
            <polygon
              points={r.polygon.map((p) => p.join(',')).join(' ')}
              fill="#EDE9DE"
              stroke="#716C61"
              strokeWidth=".075"
            />
            <polygon points={r.polygon.map((p) => p.join(',')).join(' ')} fill={'url(#' + id + ')'} />
          </g>
        ))}
        {fixtures.map(([x0, , z0, x1, , z1], i) => (
          <rect
            key={i}
            x={b.cx + x0}
            y={b.cy - z1}
            width={x1 - x0}
            height={z1 - z0}
            rx=".035"
            fill={concept.palette.counter}
            stroke={concept.palette.accent}
            strokeWidth=".044"
          />
        ))}
      </g>
    </svg>
  );
}

// The fallback keeps the same comparisons when WebGL is unavailable.
export function SpacePreview({ listing, alt, concept, view, split, preview, ventureId, onFormat }) {
  const plan = useMemo(() => planFor(listing, alt?.assumptions?.areaM2), [listing, alt]);
  const [loaded, setLoaded] = useState(null);
  const base = '/media/gen/' + encodeURIComponent(ventureId) + '/space-';
  const before = preview?.before_url || base + 'current-cur-iso.png';
  const after = preview?.after_url || base + 'concept-' + encodeURIComponent(concept.id) + '-iso.png';
  useEffect(() => {
    let active = true;
    function size(src) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve([img.naturalWidth, img.naturalHeight]);
        img.onerror = () => resolve(null);
        img.src = src;
      });
    }
    Promise.all([size(before), size(after)]).then(([a, b]) => {
      if (active) setLoaded({ before, after, a, b });
    });
    return () => {
      active = false;
    };
  }, [before, after]);
  const valid = loaded?.before === before && loaded?.after === after;
  // The signed-off sample owns a matched pair. Legacy single renders can still be opened individually.
  const images =
    valid &&
    (view === 'before'
      ? loaded.a
      : view === 'after'
        ? loaded.b
        : preview && loaded.a && loaded.b && loaded.a[0] * loaded.b[1] === loaded.a[1] * loaded.b[0]);
  useEffect(() => {
    onFormat(!!images);
  }, [!!images, onFormat]);
  return (
    <div className={'studio-pictures ' + view} style={{ '--split': split + '%' }}>
      {view !== 'after' && (
        <div>
          {images ? (
            <img src={before} alt="적용 전 3D 조감도" />
          ) : (
            <PlanDrawing {...{ plan, alt, concept }} after={false} />
          )}
        </div>
      )}
      {view !== 'before' && (
        <div className="proposed">
          {images ? <img src={after} alt="적용 후 3D 조감도" /> : <PlanDrawing {...{ plan, alt, concept }} after />}
        </div>
      )}
    </div>
  );
}
