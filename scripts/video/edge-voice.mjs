// 데모 나레이션: 마이크로소프트 Edge의 한국어 음성(기본 InJoon)으로 원고를 읽혀 mp3로 받는다.
//   Edge ‘소리 내어 읽기’가 쓰는 음성 서비스를 msedge-tts 패키지로 부른다(공식 API가 아니다).
//   패키지는 프로젝트 의존성에 넣지 않는다(설치 스크립트가 npm 설치를 막는다) — 한 번만 따로 받아 둔다:
//     mkdir -p data/cache/edgetts && cd data/cache/edgetts && npm init -y && npm install --ignore-scripts msedge-tts
//   만든 음성은 받아쓰기(gpt-4o-transcribe)로 원고와 대조해, 글자·숫자가 같을 때만 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { ffprobe } from '../../server/lib/tts.js';

const run = promisify(execFile);
const spoken = (t) => t.replace(/Gachi/g, '가치').replace(/Solana/g, '솔라나').replace(/Devnet/g, '데브넷').replace(/Explorer/g, '익스플로러');
const flat = (t) => spoken(t).replace(/300m/gi, '300미터').replace(/쓰리디/g, '3D').replace(/에이아이/g, 'AI').replace(/대모/g, '데모').replace(/솔라나/g, 'solana').replace(/데브넷/g, 'devnet').replace(/익스플로러/g, 'explorer').replace(/[^0-9a-zA-Z가-힣]/g, '').toLowerCase();
const digits = (t) => (t.replace(/,/g, '').match(/[0-9]+/g) || []).join(' ');
function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let last = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) { const keep = prev[j]; prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1)); last = keep; } }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}
async function hear(file) {
  const form = new FormData(); form.set('model', 'gpt-4o-transcribe'); form.set('language', 'ko');
  form.set('file', new Blob([fs.readFileSync(file)], { type: 'audio/mpeg' }), 'a.mp3');
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY }, body: form, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error('받아쓰기 ' + r.status);
  return (await r.json()).text.replace(/\s+/g, ' ').trim();
}

/** [{ file, durationMs, heard, score, ok }] */
export async function narrateEdge(lines, { voice = process.env.DEMO_VOICE || 'ko-KR-InJoonNeural', rate = process.env.DEMO_RATE || '+0%' } = {}) {
  const tool = path.resolve('data/cache/edgetts');
  if (!fs.existsSync(path.join(tool, 'node_modules', 'msedge-tts'))) throw new Error('msedge-tts 가 없습니다 — scripts/video/edge-voice.mjs 맨 위의 설치 방법을 보세요.');
  const { MsEdgeTTS, OUTPUT_FORMAT } = createRequire(path.join(tool, 'x.js'))('msedge-tts');
  const dir = path.resolve('data/audio'); fs.mkdirSync(dir, { recursive: true });
  const tts = new MsEdgeTTS();
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
  const out = [];
  try {
    for (const text of lines) {
      let best = null, file = null;
      for (const r of [...new Set([rate, '+4%', '+0%'])]) { // 지정한 속도에서 글자가 흐리게 들리면 조금 늦춰 다시 읽힌다
      if (best?.ok) break;
      const id = crypto.createHash('sha1').update([voice, r, text].join('|')).digest('hex').slice(0, 20);
      file = path.join(dir, 'ne-' + id + '.mp3'); const meta = file.replace(/mp3$/, 'json');
      best = fs.existsSync(file) && fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, 'utf8')) : null;
      for (let t = 0; t < (best ? 0 : 1); t++) {
        const { audioStream } = tts.toStream(spoken(text), { rate: r });
        const chunks = []; await new Promise((res, rej) => { audioStream.on('data', (c) => chunks.push(c)); audioStream.on('end', res); audioStream.on('close', res); audioStream.on('error', rej); });
        if (!chunks.length) continue;
        fs.writeFileSync(file, Buffer.concat(chunks));
        const heard = await hear(file); const score = similarity(flat(text), flat(heard));
        best = { ok: score >= 0.985 && digits(spoken(text)) === digits(heard), score, heard, rate: r }; fs.writeFileSync(meta, JSON.stringify(best));
      }
      }
      if (!best) throw new Error('음성을 받지 못했습니다: ' + text.slice(0, 30));
      const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
      out.push({ file, durationMs: Math.round(parseFloat(stdout) * 1000), ...best });
      console.log(best.ok ? '음성 ✓' : '음성 ✗', best.score.toFixed(2), (out.at(-1).durationMs / 1000).toFixed(1) + '초');
      console.log('   원고', text);
      console.log('   들림', best.heard);
    }
  } finally { tts.close(); }
  return out;
}
