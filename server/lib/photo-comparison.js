import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sizeOf from 'image-size';
import { config } from '../config.js';
import { kvGet, kvSet } from '../db.js';
import { ventureView } from './ventures.js';
import { comparisonPhotos, exampleBefore, isFacadePhoto } from '../../shared/space-photos.js';
import { planFor, fixtureBounds } from '../../web/src/space/build.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// 예시를 제작할 때 참조한 도면·집기·마감과 일치하는 가안에만 이 사진을 쓴다.
const examples = new Map([
  ['93b14e313dc136fabf915a31f7aea27334e18e34713648d7236fd8e48f71c2ca', 'banchan-standard'],
  ['5485681affcb3229ec6f5c0236e348959c504792b9aa8bf848033939a106c1b8', 'banchan-essential'],
  ['0caa10bba596ffe4ea76726129523cca0ce64849fc03590cfbea871b81351321', 'banchan-signature'],
]);

export function layoutFingerprint(plan, alt, concept) {
  const fixtures = fixtureBounds(plan, alt, concept);
  const palette = Object.entries(concept.palette).sort(([a], [b]) => a.localeCompare(b));
  return digest(JSON.stringify([alt.typeId, concept.name, concept.tierId, concept.materials, concept.features, palette,
    plan.rooms.map(room => room.polygon), plan.openings, plan.ceilingHeight, fixtures]));
}

export function uploadedImage(url) {
  if (typeof url !== 'string' || !/^\/media\/uploads\/[\w-]+\.[\w]+$/.test(url)) throw fail(400, '업로드한 사진을 선택하세요.');
  const file = path.join(config.uploadDir, path.basename(url));
  if (!fs.existsSync(file)) throw fail(404, '등록한 사진 파일을 찾을 수 없습니다.');
  const bytes = fs.readFileSync(file);
  let meta;
  try { meta = sizeOf(bytes); } catch { /* 아래에서 형식 오류를 안내한다 */ }
  if (!['jpg', 'png', 'webp'].includes(meta?.type) || !meta.width || !meta.height) throw fail(400, 'JPG, PNG, WebP 사진을 선택하세요.');
  const rotated = meta.orientation >= 5;
  return { file, hash: digest(bytes), aspect: rotated ? meta.height / meta.width : meta.width / meta.height };
}

export function comparisonContext({ venture_id, alternative_id, concept_id, photo_url, aspect_ratio, wall }) {
  const v = ventureView(venture_id, { light: true });
  if (!v) throw fail(404, '사업을 찾을 수 없습니다.');
  const alt = v.plan?.alternatives?.find(a => a.id === (alternative_id || v.plan.recommendedId));
  const concept = alt?.concepts?.find(c => c.id === (concept_id || alt.selectedConceptId || alt.recommendedConceptId));
  if (!concept) throw fail(400, '해당 사업의 인테리어 가안을 선택하세요.');
  const plan = planFor(v.listing, alt.assumptions?.areaM2);
  const layout = layoutFingerprint(plan, alt, concept);
  const photos = comparisonPhotos(v.listing);
  const photo = photo_url ? photos.find(p => p.url === photo_url) : photos[0];
  const sample = plan.assumed && !photos.length && examples.get(layout);
  if (photo_url && !photo && !(sample && photo_url === exampleBefore)) throw fail(400, '이 매물에 등록된 사진을 선택하세요.');
  const local = photo?.url.startsWith('/media/uploads/') ? uploadedImage(photo.url) : null;
  const direction = wall || photo?.wall || null;
  const aspect = local?.aspect || (sample ? 1.5 : aspect_ratio || null);
  if (aspect !== null && (!Number.isFinite(aspect) || aspect <= 0 || aspect > 50)) throw fail(400, '사진 비율을 확인하세요.');
  const cacheKey = 'space.photo.' + digest(JSON.stringify([venture_id, v.planVersion, alt.id, concept.id, layout, v.listing?.id,
    photo?.url, photo?.kind, photo?.addedAt || photo?.uploadedAt, local?.hash, direction]));
  const selection = { venture_id, alternative_id: alt.id, concept_id: concept.id, plan_version: v.planVersion,
    plan_source: plan.source, aspect_ratio: aspect, wall: direction };
  return { selection, cacheKey, plan, alt, concept, photo, local, sample };
}

export function photoComparison(args) {
  const c = comparisonContext(args);
  const saved = c.photo && kvGet(c.cacheKey);
  const published = saved?.url && fs.existsSync(path.join(config.uploadDir, path.basename(saved.url))) &&
    (!c.selection.aspect_ratio || Math.abs(saved.aspect / c.selection.aspect_ratio - 1) <= 0.015);
  const after = c.sample ? '/space-examples/' + c.sample + '.webp' : published ? saved.url : null;
  return { ...c.selection, available: !!after, example: !!c.sample, comparison_key: c.cacheKey,
    before_url: c.photo?.url || (c.sample ? exampleBefore : null), after_url: after || null,
    model_preview: c.sample ? { before_url:'/space-examples/current-3d.webp', after_url:'/space-examples/'+c.sample+'-3d.webp' } : null,
    can_generate: !!c.local && process.env.IMAGE_PROVIDER === 'openai' && !!process.env.OPENAI_API_KEY,
    reason: after ? null : c.photo ? '이 사진으로 제작한 가안이 아직 없습니다.' : '이 매물의 현장 사진이 아직 없습니다.' };
}

export function publishComparison(args) {
  const c = comparisonContext(args);
  if (!c.photo || args.comparison_key !== c.cacheKey) throw fail(409, '사진 또는 배치가 바뀌었습니다. 다시 비교할 사진을 선택하세요.');
  const image = uploadedImage(args.after_url);
  if (args.after_url === c.photo.url || image.hash === c.local?.hash) throw fail(400, '인테리어를 적용한 이미지를 선택하세요.');
  const aspect = c.selection.aspect_ratio;
  if (!aspect || Math.abs(image.aspect / aspect - 1) > 0.015) throw fail(400, '원본과 같은 구도와 가로세로 비율의 이미지를 선택하세요.');
  kvSet(c.cacheKey, { url: args.after_url, aspect: image.aspect });
  return photoComparison(args);
}

const inFlight = new Map();
export async function prepareComparison(args) {
  const c = comparisonContext(args);
  if (!c.local || !c.photo) throw fail(400, '현장 원본을 업로드한 뒤 가안을 생성하세요.');
  if (args.comparison_key !== c.cacheKey) throw fail(409, '사진 또는 배치가 바뀌었습니다. 다시 선택하세요.');
  if (process.env.IMAGE_PROVIDER !== 'openai' || !process.env.OPENAI_API_KEY) throw fail(503, '이미지 생성 연결이 설정되지 않았습니다. 제작한 가안 파일을 등록할 수 있습니다.');
  const draftKey = c.cacheKey + '.draft';
  const draft = kvGet(draftKey);
  if (!args.regenerate && draft && fs.existsSync(path.join(config.uploadDir, path.basename(draft.url)))) return draft;
  if (!inFlight.has(c.cacheKey)) {
    const task = import('./photo-edit.js').then(async ({ editListingPhoto }) => {
      const url = await editListingPhoto(c, isFacadePhoto(c.photo));
      const draft = { url, comparison_key: c.cacheKey };
      kvSet(draftKey, draft);
      return draft;
    }).finally(() => inFlight.delete(c.cacheKey));
    inFlight.set(c.cacheKey, task);
  }
  return inFlight.get(c.cacheKey);
}
