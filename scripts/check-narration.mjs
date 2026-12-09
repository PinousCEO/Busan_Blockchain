// 나레이션 품질 점검: 합성한 음성을 다시 받아써서 대본과 대조하고, 다르게 읽힌 문장은 다시 합성한다.
//   node --env-file-if-exists=.env scripts/check-narration.mjs [사업 id…]      (id가 없으면 AI가 전체 발표를 쓴 공개 IR 전부)
// 음성 합성은 같은 문장도 매번 조금씩 다르게 읽으므로, 가장 정확하게 읽힌 것을 남긴다.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';
import { listVentures } from '../server/lib/ventures.js';
import { getIr, updateIr } from '../server/lib/ir.js';
import { synthesize, toSpeech } from '../server/lib/tts.js';

const KEY = process.env.OPENAI_API_KEY;
if (!KEY) throw new Error('OPENAI_API_KEY가 필요합니다.');
const THRESHOLD = Number(process.env.NARRATION_MATCH || 0.86), TRIES = 3;
const norm = (s) => toSpeech(s).replace(/[^0-9a-zA-Z가-힣]/g, '').toLowerCase();
function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let last = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) { const keep = prev[j]; prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1)); last = keep; } }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}
async function transcribe(file) {
  for (let attempt = 0; ; attempt++) {
    const form = new FormData();
    form.set('model', 'whisper-1'); form.set('language', 'ko');
    form.set('file', new Blob([fs.readFileSync(file)], { type: 'audio/mpeg' }), 'beat.mp3');
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + KEY }, body: form, signal: AbortSignal.timeout(90000) });
    if (r.ok) return (await r.json()).text;
    if (attempt >= 4 || ![429, 500, 502, 503].includes(r.status)) throw new Error('받아쓰기 ' + r.status);
    await new Promise((s) => setTimeout(s, 2000 * 2 ** attempt));
  }
}
// 숫자는 받아쓰기가 한글("사천 원")로 적기도 해서, 숫자가 많은 문장은 기준을 조금 낮춘다
const pass = (text, score) => score >= (/\d/.test(text) ? THRESHOLD - 0.08 : THRESHOLD);

const ids = process.argv.slice(2).length ? process.argv.slice(2) : listVentures().filter((v) => v.irVersion > 0).map((v) => v.id);
let checked = 0, redone = 0, weak = 0;
for (const id of ids) {
  const ir = getIr(id); const fixes = new Map();
  const beats = ir.scenes.flatMap((s) => s.beats).filter((b) => b.audio?.url && !b.common);
  let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { for (;;) { const b = beats[k++]; if (!b) return;
    const file = path.join(config.audioDir, path.basename(b.audio.url));
    let best = { score: similarity(norm(b.text), norm(await transcribe(file))), audio: b.audio };
    checked++;
    for (let t = 1; t < TRIES && !pass(b.text, best.score); t++) {
      fs.rmSync(file, { force: true }); fs.rmSync(file.replace(/\.mp3$/, '.wav'), { force: true });
      const [a] = await synthesize([b.text]);
      const score = similarity(norm(b.text), norm(await transcribe(a.file)));
      if (score > best.score) { best = { score, audio: { url: a.url, durationMs: a.durationMs }, keep: fs.readFileSync(a.file) }; redone++; }
      else if (best.keep) fs.writeFileSync(file, best.keep);
    }
    if (best.keep) fs.writeFileSync(file, best.keep);
    if (!pass(b.text, best.score)) { weak++; console.log(`  ※ ${id} ${b.id} 일치도 ${best.score.toFixed(2)} — ${b.text.slice(0, 50)}`); }
    if (best.audio !== b.audio) fixes.set(b.id, best.audio);
  } }));
  if (fixes.size) updateIr(id, ir.version, (x) => { for (const b of x.scenes.flatMap((s) => s.beats)) if (fixes.has(b.id)) b.audio = fixes.get(b.id); x.media.narration.totalMs = x.scenes.flatMap((s) => s.beats).reduce((n, b) => n + (b.common?.durationMs || b.audio?.durationMs || 0), 0); x.media.narration.at = new Date().toISOString(); });
  console.log(id, `문장 ${beats.length} · 다시 합성해 바꾼 문장 ${fixes.size}`);
}
console.log(`점검 ${checked}문장 · 재합성 ${redone}회 · 기준 미달로 남은 문장 ${weak}`);
process.exit(0);
