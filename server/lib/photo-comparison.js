import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import sizeOf from 'image-size';
import { Scene, PerspectiveCamera, Vector3 } from 'three';
import { Projector } from 'three/examples/jsm/renderers/Projector.js';
import { config, ROOT } from '../config.js';
import { ventureView } from './ventures.js';
import { comparisonPhotos, isFacadePhoto, demoPhoto } from '../../shared/space-photos.js';
import { planFor, bounds, conceptFurniture, buildFacade } from '../../web/src/space/build.js';

const invalid = message => Object.assign(new Error(message), { status: 400 });
const walls = { back: [0, 1], front: [0, -1], left: [1, 0], right: [-1, 0] };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const escape = s => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// 사진 속 벽을 향해 가장 넓은 실 안에서 투영한다. 좌표와 집기 메시 모두 3D 뷰와 공유한다.
export function projectFurniture(plan, alt, concept, wall, aspect, exterior = false) {
  const scene = new Scene();
  const { items, room } = conceptFurniture(plan, alt, concept);
  const floor = bounds(plan);
  const x = room.cx - floor.cx, z = floor.cy - room.cy;
  const [dx, dz] = walls[wall];
  const camera = new PerspectiveCamera(62, aspect, 0.05, Math.max(room.w, room.d) * 3 + 10);
  camera.position.set(x + dx * room.w * 0.47, 1.55, z + dz * room.d * 0.47);
  camera.lookAt(x, 1.1, z);
  if (exterior) {
    const distance = Math.max(floor.w / aspect, plan.ceilingHeight + 1) / (2 * Math.tan(Math.PI * 31 / 180));
    camera.position.set(0, 1.55, floor.d / 2 + distance * 1.1);
    camera.far = camera.position.z + floor.d + 10;
    camera.updateProjectionMatrix();
    camera.lookAt(0, plan.ceilingHeight / 2, floor.d / 2);
    scene.add(buildFacade(floor, plan.ceilingHeight, alt.name, concept.palette, concept.tierId));
  } else {
    scene.add(...items);
  }
  scene.add(camera);
  const faces = new Projector().projectScene(scene, camera, true, true).elements;
  const light = new Vector3(-0.4, 0.85, 0.35).normalize();
  const point = vertex => {
    const p = vertex.positionScreen;
    return ((1 + p.x) * 500 * aspect).toFixed(2) + ' ' + ((1 - p.y) * 500).toFixed(2);
  };
  const paths = faces.map(face => {
    const color = face.material.color.clone().multiplyScalar(0.65 + 0.45 * Math.max(0, face.normalModel.dot(light)));
    return '<path fill="#' + color.getHexString() + '" opacity="' + face.material.opacity +
      '" d="M' + point(face.v1) + 'L' + point(face.v2) + 'L' + point(face.v3) + 'Z"/>';
  }).join('');
  return { paths, count: exterior ? 0 : items.length, camera: camera.position.toArray() };
}

function artifact(contents, suffix) {
  const name = digest(contents) + '.' + suffix;
  const dir = path.join(config.dataDir, 'gen', 'photo-comparisons');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) {
    const tmp = file + '.' + randomUUID();
    try {
      fs.writeFileSync(tmp, contents);
      fs.renameSync(tmp, file);
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  return '/media/gen/photo-comparisons/' + name;
}

export function photoComparison({ venture_id, alternative_id, concept_id, photo_url, wall, aspect_ratio }) {
  const v = ventureView(venture_id, { light: true });
  if (!v) throw invalid('사업을 찾을 수 없습니다.');
  const alt = v.plan?.alternatives?.find(a => a.id === (alternative_id || v.plan.recommendedId));
  const concept = alt?.concepts?.find(c => c.id === (concept_id || alt.selectedConceptId || alt.recommendedConceptId));
  if (!concept) throw invalid('해당 사업의 대안과 가안을 선택하세요.');
  const photos = comparisonPhotos(v.listing);
  if (!photos.length && photo_url === demoPhoto.url) photos.push(demoPhoto);
  if (!photos.length) return { available: false, reason: '비교할 매물 현장 사진이 없습니다.' };
  const photo = photo_url ? photos.find(p => p.url === photo_url) : photos[0];
  if (!photo) throw invalid('이 매물에 등록된 현장 사진을 선택하세요.');
  const direction = wall || (Object.hasOwn(walls, photo.wall) ? photo.wall : 'back');
  if (!Object.hasOwn(walls, direction)) throw invalid('촬영 방향을 확인하세요.');
  let source = photo.url, aspect = aspect_ratio ?? 4 / 3;
  if (source.startsWith('/media/uploads/') || photo === demoPhoto) {
    const file = photo === demoPhoto ? path.join(ROOT, 'web/public/space-demo.jpg') : path.join(config.uploadDir, path.basename(source));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw invalid('등록된 원본 사진 파일이 없습니다.');
    const bytes = fs.readFileSync(file);
    const meta = sizeOf(bytes);
    if (!['jpg', 'png', 'webp'].includes(meta.type)) throw invalid('JPG, PNG, WebP 사진을 선택하세요.');
    aspect = meta.orientation >= 5 ? meta.height / meta.width : meta.width / meta.height;
    source = 'data:image/' + (meta.type === 'jpg' ? 'jpeg' : meta.type) + ';base64,' + bytes.toString('base64');
  }
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect > 50) throw invalid('사진 비율을 확인하세요.');
  const plan = planFor(v.listing, alt.assumptions?.areaM2);
  const { paths, count, camera } = projectFurniture(plan, alt, concept, direction, aspect, isFacadePhoto(photo));
  const width = (1000 * aspect).toFixed(2);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' 1000">';
  const overlay = artifact(svg + paths + '</svg>', 'svg');
  // 외부 제휴 사진은 이용자 브라우저가 표시한다. 서버에서 임의 URL을 다운로드하지 않는다.
  const after = source.startsWith('data:')
    ? artifact(svg + '<image width="' + width + '" height="1000" href="' + source + '"/>' + paths + '</svg>', 'svg')
    : artifact('<!doctype html><html lang="ko"><meta charset="utf-8"><title>예상 집기 배치</title>' +
      '<style>body{margin:0}main{position:relative;width:fit-content;margin:auto}img{display:block;max-width:100vw;max-height:100vh}img+img{position:absolute;inset:0;width:100%;height:100%}</style>' +
      '<main><img alt="현장 사진" referrerpolicy="no-referrer" src="' + escape(new URL(source).href) + '"><img alt="예상 집기 배치" src="' + overlay + '"></main></html>', 'html');
  return { available: true, example: photo === demoPhoto, before_url: photo.url, after_url: after, overlay_url: overlay, venture_id,
    alternative_id: alt.id, concept_id: concept.id, plan_version: v.planVersion, wall: direction,
    camera_position: camera, fixture_count: count, plan_source: plan.source, aspect_ratio: aspect };
}

