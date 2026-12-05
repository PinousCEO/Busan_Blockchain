import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import sizeOf from 'image-size';
import { config } from '../config.js';
import { captureSpace } from './render.js';
import { ffmpeg } from './tts.js';

const run = promisify(execFile);

// 원본을 자르지 않고 출력 규격에 맞춘 뒤 편집 결과에서 같은 여백만 걷어 낸다.
export async function editListingPhoto(c, exterior, { capture = captureSpace, request = fetch } = {}) {
  if (!ffmpeg) throw new Error('이미지 변환에 필요한 ffmpeg를 설치하세요.');
  const { venture_id, alternative_id, concept_id } = c.selection;
  if (![venture_id, alternative_id, concept_id].every(id => /^[\p{L}\p{N}_.-]+$/u.test(id) && !id.includes('..')))
    throw new Error('3D 렌더에 사용할 사업과 가안 식별자를 확인하세요.');
  const shot = await capture(venture_id, { altId: alternative_id, conceptId: concept_id, mode: 'concept', preset: exterior ? 'front' : 'iso' });
  const reference = fs.readFileSync(shot.file);
  const ratio = c.local.aspect;
  const sizes = [[1536, 1024], [1024, 1024], [1024, 1536]];
  const distance = ([w, h]) => Math.abs(Math.log((w / h) / ratio));
  const [w, h] = sizes.sort((a, b) => distance(a) - distance(b))[0];
  const iw = Math.min(w, Math.max(2, 2 * Math.round(h * ratio / 2)));
  const ih = Math.min(h, Math.max(2, 2 * Math.round(w / ratio / 2)));
  const x = Math.floor((w - iw) / 2), y = Math.floor((h - ih) / 2);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'busan-room-edit-'));
  const frame = path.join(tmp, 'room.png'), edit = path.join(tmp, 'edit.png');
  const name = randomUUID() + '.webp';
  const ready = path.join(config.uploadDir, name);
  try {
    await run(ffmpeg, ['-loglevel', 'error', '-i', c.local.file, '-vf', 'scale=' + iw + ':' + ih + ',pad=' + [w,h,x,y].join(':') + ':black,setsar=1',
      '-frames:v', '1', frame], { windowsHide: true });
    const form = new FormData();
    form.set('model', process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1.5');
    form.set('size', w + 'x' + h);
    form.set('quality', 'medium');
    form.set('output_format', 'png');
    form.append('image[]', new Blob([fs.readFileSync(frame)], { type: 'image/png' }), 'original.png');
    form.append('image[]', new Blob([reference], { type: 'image/png' }), 'layout.png');
    form.set('prompt', [
      'Edit the FIRST photograph, maintaining its exact camera, framing, perspective, openings and lighting. Keep any black letterboxing intact.',
      'The second image is the selected 3D design reference. Render a believable finished architectural photograph with contact shadows.',
      exterior ? 'Edit only the visible storefront sign and facade according to the front elevation. Preserve the street and adjacent properties.'
        : 'Place the furniture shown in the reference at the same physical locations. Preserve windows, doorways and the aisle. Do not move the camera.',
      'No split screen, captions, watermarks, dimension labels or extra views. Return one edited image.',
      'Selected design: ' + c.concept.name + '. Materials: ' + (c.concept.materials || '') + '. Fixtures: ' + (c.concept.features || []).join(', '),
      'Palette: ' + JSON.stringify(c.concept.palette) + '. Floor plan in metres: ' + JSON.stringify(c.plan.rooms.map(r => r.polygon)),
      c.selection.wall ? 'Photo facing model wall: ' + c.selection.wall : '',
    ].join('\n'));
    const res = await request('https://api.openai.com/v1/images/edits', {
      method: 'POST', headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY }, body: form, signal: AbortSignal.timeout(300000)
    });
    if (!res.ok) throw new Error('예상 이미지 생성 요청이 실패했습니다 (HTTP ' + res.status + ').');
    const data = (await res.json()).data?.[0]?.b64_json;
    if (!data) throw new Error('이미지 편집 결과가 비어 있습니다.');
    const bytes = Buffer.from(data, 'base64');
    const meta = sizeOf(bytes);
    if (meta.width !== w || meta.height !== h) throw new Error('편집된 사진의 구도가 원본 규격과 다릅니다.');
    fs.writeFileSync(edit, bytes);
    await run(ffmpeg, ['-loglevel', 'error', '-i', edit, '-vf', 'crop=' + [iw,ih,x,y].join(':'),
      '-frames:v', '1', '-c:v', 'libwebp', '-quality', '88', ready], { windowsHide: true });
    return '/media/uploads/' + name;
  } catch (error) {
    fs.rmSync(ready, { force: true });
    throw error;
  } finally {
    fs.rmSync(frame, { force: true }); fs.rmSync(edit, { force: true }); fs.rmdirSync(tmp);
  }
}
