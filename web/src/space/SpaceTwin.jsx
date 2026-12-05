// 도면과 가안을 같은 좌표계에서 보여 주는 매장 뷰어
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { planFor, bounds, buildShell, buildFacade, conceptFurniture, fixtureBounds, CURRENT_LOOK, conceptLook } from './build.js';

function disposeObjects(root) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    for (const m of [obj.material].flat().filter(Boolean)) {
      materials.add(m);
      if (m.map) textures.add(m.map);
    }
  });
  textures.forEach((t) => t.dispose());
  materials.forEach((m) => m.dispose());
  geometries.forEach((g) => g.dispose());
}

export function SpacePreview({ url, listing, alt, label, concept }) {
  const [missing, setMissing] = useState(false);
  const plan = planFor(listing, alt?.assumptions?.areaM2);
  const b = bounds(plan);
  const area = plan.areaM2 ?? alt?.assumptions?.areaM2;
  return (
    <figure className="space-twin space-preview">
      {missing ? <svg viewBox={[b.x0 - 1, b.y0 - 1, b.w + 2, b.d + 2].join(' ')} role="img" aria-label={plan.assumed ? '면적 기준 예상 평면' : '등록된 평면'}>
        <g transform={`translate(0 ${b.y0 + b.y1}) scale(1 -1)`}>
          {plan.rooms.map((room, i) => <polygon key={i} points={room.polygon.map(p => p.join(',')).join(' ')} />)}
          {concept && fixtureBounds(plan, alt, concept).map(([x0,,z0,x1,,z1], i) =>
            <rect key={i} x={b.cx + x0} y={b.cy - z1} width={x1 - x0} height={z1 - z0}
              fill={concept.palette.counter} stroke={concept.palette.accent} strokeWidth=".035" />)}
        </g>
      </svg> : <img src={url} alt={label + ' 조감도'} onError={() => setMissing(true)} />}
      <figcaption>{missing ? (concept ? label + ' · 집기 배치 평면' : '현재 평면') : '저장된 조감도'} · {plan.assumed ? '면적 기준 가안' : '등록 도면'}{area != null && ' · ' + area + '㎡'}</figcaption>
    </figure>
  );
}

export default function SpaceTwin({ listing, alt, concept, mode = 'concept', preset = 'iso', onReady, onUnavailable, interactive = true }) {
  const host = useRef(null);
  const st = useRef({});
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const [info, setInfo] = useState(null);

  // 한 번만: 렌더러·카메라·조명
  useEffect(() => {
    const el = host.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch (error) {
      if (!onUnavailable) throw error;
      onUnavailable(true);
      return;
    }
    const contextLost = () => onUnavailable?.(true);
    renderer.domElement.addEventListener('webglcontextlost', contextLost);
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08; controls.maxPolarAngle = Math.PI / 2 - 0.04; controls.minDistance = 3; controls.maxDistance = 60;
    controls.enabled = interactive;
    scene.add(new THREE.HemisphereLight('#FFFFFF', '#B9B2A6', 0.95));
    const sun = new THREE.DirectionalLight('#FFF4E2', 2.1);
    sun.position.set(7, 13, 9); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.025;
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 50 });
    scene.add(sun);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 64), new THREE.ShadowMaterial({ opacity: 0.16 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.01; ground.receiveShadow = true; scene.add(ground);
    const grid = new THREE.GridHelper(40, 40, '#12171C', '#12171C'); grid.material.transparent = true; grid.material.opacity = 0.07; grid.position.y = -0.008; scene.add(grid);
    const root = new THREE.Group(); scene.add(root);
    // 시점·도면·사진이 바뀐 프레임만 그린다. 조작하지 않는 모형은 정지해 있다.
    let frame = 0;
    const draw = () => {
      frame = 0;
      controls.update();
      renderer.render(scene, camera);
    };
    const requestDraw = () => { if (!frame) frame = requestAnimationFrame(draw); };
    controls.addEventListener('change', requestDraw);
    st.current = { renderer, camera, controls, root, requestDraw };
    const resize = () => {
      const w = el.clientWidth || 800, h = el.clientHeight || 500;
      renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
      st.current.fitView?.(); requestDraw();
    };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    return () => {
      renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      ro.disconnect(); controls.removeEventListener('change', requestDraw); controls.dispose();
      cancelAnimationFrame(frame); scene.remove(root); disposeObjects(scene); sun.shadow.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
      st.current = {};
    };
  }, [interactive, onUnavailable]);

  // 공간·가안이 바뀌면 다시 짓는다
  useEffect(() => {
    const s = st.current; if (!s.root) return;
    const area = alt?.assumptions?.areaM2;
    const plan = planFor(listing, area);
    const b = bounds(plan);
    const isConcept = mode === 'concept' && concept;
    const look = isConcept ? conceptLook(concept) : CURRENT_LOOK;
    const shell = buildShell(plan, look);
    s.root.add(shell);
    const H = shell.userData.H;
    let active = true;
    const images = [];
    if (isConcept) {
      // 집기는 가장 넓은 실(매장)에만 놓는다. 뒤쪽의 창고·화장실 같은 작은 실은 비워 둔다.
      for (const item of conceptFurniture(plan, alt, concept).items) s.root.add(item);
      const facade = buildFacade(b, H, alt.name.replace(/\(가제\)/g, '').trim(), concept.palette, concept.tierId);
      s.root.add(facade); s.facade = facade;
      if (concept.tierId !== 'essential') { const warm = new THREE.PointLight(concept.tierId === 'signature' ? '#FFD9A8' : '#FFF1DC', concept.tierId === 'signature' ? 14 : 8, 14, 1.6); warm.position.set(0, H - 0.3, 0); s.root.add(warm); }
    } else if (listing?.photos?.length) {
      // 현장 사진을 벽에 건다(사진이 있는 매물)
      const loader = new THREE.TextureLoader();
      listing.photos.filter((p) => p.kind !== 'floorplan').slice(0, 4).forEach((p, i) => {
        images.push(loader.loadAsync(p.url).then((tex) => {
          if (!active) { tex.dispose(); return; }
          tex.colorSpace = THREE.SRGBColorSpace;
          const wall = p.wall || ['back', 'left', 'right', 'back'][i];
          const ar = tex.image.width / tex.image.height, h = Math.min(1.5, H - 0.9);
          const onBack = wall === 'back', span = onBack ? b.w : b.d;
          const w = Math.min(h * ar, span * 0.42);
          const photo = new THREE.Mesh(new THREE.PlaneGeometry(w, w / ar), new THREE.MeshBasicMaterial({ map: tex }));
          if (onBack) photo.position.set(i === 3 ? b.w * 0.24 : -b.w * 0.24, 1.45, -b.d / 2 + 0.08);
          else { const left = wall === 'left'; photo.position.set((left ? -1 : 1) * (b.w / 2 - 0.08), 1.45, 0); photo.rotation.y = (left ? 1 : -1) * Math.PI / 2; }
          photo.userData.cutaway = wall === 'right'; photo.visible = !s.cutaway || !photo.userData.cutaway;
          shell.add(photo); s.requestDraw();
        }));
      });
    }
    s.shell = shell;
    s.requestDraw();
    let readyFrame = 0;
    Promise.allSettled(images).then(() => {
      if (active) readyFrame = requestAnimationFrame(() => { s.renderer.render(s.root.parent, s.camera); readyRef.current?.(); });
    });
    setInfo({ w: b.w, d: b.d, h: H, area: plan.areaM2, assumed: plan.assumed, source: plan.source, verified: plan.verified, rooms: plan.rooms.length });
    return () => {
      active = false; cancelAnimationFrame(readyFrame);
      disposeObjects(s.root); s.root.clear(); s.shell = null; s.facade = null;
    };
  }, [listing, alt, concept, mode, interactive]);

  useEffect(() => {
    const s = st.current;
    if (!s.shell) return;
    const b = s.shell.userData.b;
    s.cutaway = preset === 'iso' || preset === 'top';
    s.shell.traverse((obj) => { if (obj.userData.cutaway) obj.visible = !s.cutaway; });
    if (s.facade) s.facade.visible = !s.cutaway;
    s.controls.minDistance = preset === 'inside' ? 0.2 : 2;
    const height = s.shell.userData.H;
    s.fitView = () => {
      s.camera.fov = preset === 'inside' ? 65 : 38;
      s.camera.updateProjectionMatrix();
      const target = s.controls.target;
      target.set(0, height / 2, 0);
      if (preset === 'inside') {
        s.camera.position.set(0, 1.55, b.d * 0.47);
      } else {
        const direction = (preset === 'top' ? new THREE.Vector3(0, 1, 0.001) : preset === 'front' ?
          new THREE.Vector3(0, 0.045, 1) : new THREE.Vector3(1, 0.98, 1)).normalize();
        const right = new THREE.Vector3().crossVectors(s.camera.up, direction).normalize();
        const up = new THREE.Vector3().crossVectors(direction, right);
        const tan = Math.tan(THREE.MathUtils.degToRad(s.camera.fov / 2));
        let distance = 2;
        for (const x of [-b.w/2, b.w/2]) for (const z of [-b.d/2, b.d/2]) for (const y of [0, height + (preset === 'front' ? 0.62 : 0)]) {
          const corner = new THREE.Vector3(x, y, z).sub(target);
          const extent = Math.max(Math.abs(corner.dot(right)) / s.camera.aspect, Math.abs(corner.dot(up)));
          distance = Math.max(distance, corner.dot(direction) + 1.13 * extent / tan);
        }
        s.camera.position.copy(target).addScaledVector(direction, distance);
      }
      s.controls.update(); s.requestDraw();
    };
    s.fitView();
    return () => { s.fitView = null; };
  }, [listing, alt, concept, mode, preset, interactive]);

  return (
    <div className="space-twin">
      <div className="space-canvas" ref={host} />
      {info && (
        <div className="space-dims mono">
          <span>폭 {info.w.toFixed(1)}m</span><span>깊이 {info.d.toFixed(1)}m</span><span>천장 {info.h.toFixed(1)}m</span><span>{info.area}㎡</span>
          <b className={info.assumed ? 'assumed' : info.verified ? 'ok' : 'est'}>{info.assumed ? '면적 가정 · 도면 미확보' : info.verified ? `도면(${info.source}) · 실측 확인` : `도면(${info.source}) · 실측 전`}</b>
        </div>
      )}
    </div>
  );
}
