// 사업계획의 입지·고객·배치를 발표용 한국어로 정리하고 장면별 OpenAI 음성을 저장한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { listVentures, ventureView } from '../server/lib/ventures.js';
import { planPresentation, planMedia } from '../server/lib/plan-ir.js';
import { synthesize, ttsStatus } from '../server/lib/tts.js';
import { config } from '../server/config.js';

const voice = ttsStatus();
if (voice.provider !== 'openai') throw Error('공개 발표 음성은 OpenAI 공급자를 설정한 뒤 생성하세요.');
fs.mkdirSync(planMedia, { recursive: true });
const indexPath = fileURLToPath(new URL('index.json', planMedia));
const previous = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath)) : {};
const index = {};
const pending = new Map();

async function retry(fn) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (attempt >= 4 || !/429|5\d\d|timeout|timed out|fetch failed|socket/i.test(e.message)) throw e;
      await sleep(2000 * 2 ** attempt);
    }
  }
}
// 발표 문장은 server/lib/plan-ir.js 의 문장 틀(확인한 결과만 말한다)을 그대로 읽는다. 다른 AI로 다듬지 않는다(다듬는 과정에서 숫자와 말투가 바뀌었다).
function audioFor(text) {
  if (!pending.has(text)) pending.set(text, retry(() => synthesize([text])).then(([audio]) => {
    if (!(audio.durationMs > 0)) throw Error('음성 길이 확인 실패');
    const name = path.basename(audio.file);
    fs.copyFileSync(audio.file, new URL(name, planMedia));
    return { url:'/media/plan-ir/' + name, durationMs:audio.durationMs };
  }));
  return pending.get(text);
}
async function prepare(item) {
  const v = ventureView(item.id), ir = planPresentation(v);
  const beats = {};
  for (const b of ir.scenes.flatMap(s => s.beats)) beats[b.id] = await audioFor(b.text);
  index[ir.key] = {beats, narration:{provider:voice.provider, voice:voice.voice, model:voice.model,
    totalMs:Object.values(beats).reduce((n,b)=>n+b.durationMs,0)}};
  console.log(v.sigungu, v.id, Object.keys(index).length);
}
const ventures = listVentures().filter(v => !v.irVersion && planPresentation(ventureView(v.id)));
if (!ventures.length) throw Error('준비할 공개 사업계획이 없습니다.');
const queue = ventures.values();
await Promise.all(Array.from({length:4}, async () => { for (const v of queue) await prepare(v); }));
fs.writeFileSync(indexPath + '.tmp', JSON.stringify(index));
fs.renameSync(indexPath + '.tmp', indexPath);
