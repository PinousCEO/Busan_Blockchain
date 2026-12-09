// 제출 영상 녹화기: 헤드리스 Chrome 화면을 그대로 받아 mp4로 만들고, 문장별 음성을 말한 시각에 얹는다.
//   화면 = 앱(또는 발표 자료)을 담은 틀 + 아래 자막 띠. 커서와 누른 자리도 화면에 그린다.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import puppeteer from 'puppeteer-core';
import { ffmpeg, ffprobe, synthesize, toSpeech } from '../../server/lib/tts.js';

const run = promisify(execFile);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const FPS = 30;

export function chromePath() {
  return [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((p) => fs.existsSync(p));
}
export async function launch(w, h, scale) {
  const browser = await puppeteer.launch({ executablePath: chromePath(), headless: 'new', protocolTimeout: 0,
    args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio', `--window-size=${w},${h}`, '--hide-scrollbars', '--force-color-profile=srgb'] });
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: scale });
  return { browser, page };
}

const norm = (s) => toSpeech(s).replace(/[^0-9a-zA-Z가-힣]/g, '').toLowerCase();
function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let last = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) { const keep = prev[j]; prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1)); last = keep; } }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}
async function transcribe(file) {
  const form = new FormData();
  form.set('model', 'whisper-1'); form.set('language', 'ko');
  form.set('file', new Blob([fs.readFileSync(file)], { type: 'audio/mpeg' }), 'line.mp3');
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY }, body: form, signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw new Error('받아쓰기 ' + r.status);
  return (await r.json()).text;
}

/** 문장 배열을 합성한다(캐시 사용). [{ file, durationMs }]
 *  check: 합성한 음성을 받아써서 대본과 견주고, 다르게 읽힌 문장은 다시 합성해 가장 정확한 것을 남긴다 */
export async function voice(lines, { check = false, threshold = 0.8 } = {}) {
  let out = await synthesize(lines);
  if (check && process.env.OPENAI_API_KEY) {
    for (const [i, text] of lines.entries()) {
      let best = { score: similarity(norm(text), norm(await transcribe(out[i].file))), keep: fs.readFileSync(out[i].file), durationMs: out[i].durationMs };
      for (let t = 1; t < 3 && best.score < threshold; t++) {
        fs.rmSync(out[i].file, { force: true });
        const [again] = await synthesize([text]);
        const score = similarity(norm(text), norm(await transcribe(again.file)));
        if (score > best.score) best = { score, keep: fs.readFileSync(again.file), durationMs: again.durationMs };
      }
      fs.writeFileSync(out[i].file, best.keep); out[i].durationMs = best.durationMs;
      console.log('음성', best.score.toFixed(2), (out[i].durationMs / 1000).toFixed(1) + '초', text.slice(0, 46));
    }
  }
  return out.map((a) => ({ file: a.file, durationMs: a.durationMs }));
}

/** 데모 나레이션: 음성 전용 모델(gpt-audio-1.5)이 원고를 그대로 낭독하게 하고, 더 정확한 받아쓰기(gpt-4o-transcribe)로
 *  글자·숫자를 틀리지 않았는지 확인한다. 틀리게 읽었거나 다른 말을 덧붙이면 다시 만든다. [{ file, durationMs, heard, score }] */
export async function narrate(lines, { voice = process.env.DEMO_VOICE || 'cedar', model = 'gpt-audio-1.5', tries = 10 } = {}) {
  const KEY = process.env.OPENAI_API_KEY; if (!KEY) throw new Error('OPENAI_API_KEY가 필요합니다.');
  const dir = path.resolve('data/audio'); fs.mkdirSync(dir, { recursive: true });
  const spoken = (t) => t.replace(/Gachi/g, '가치').replace(/Solana/g, '솔라나').replace(/Devnet/g, '데브넷').replace(/Explorer/g, '익스플로러');
  const flat = (t) => spoken(t).replace(/300m/gi, '300미터').replace(/쓰리디/g, '3D').replace(/에이아이/g, 'AI').replace(/대모/g, '데모').replace(/솔라나/g, 'solana').replace(/데브넷/g, 'devnet').replace(/익스플로러/g, 'explorer').replace(/[^0-9a-zA-Z가-힣]/g, '').toLowerCase();
  const digits = (t) => (t.replace(/,/g, '').match(/[0-9]+/g) || []).join(' ');
  const hear = async (file) => { const form = new FormData(); form.set('model', 'gpt-4o-transcribe'); form.set('language', 'ko'); form.set('file', new Blob([fs.readFileSync(file)], { type: 'audio/mpeg' }), 'a.mp3');
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + KEY }, body: form, signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error('받아쓰기 ' + r.status); return (await r.json()).text; };
  const READ = '너는 한국어 전문 성우다. 사용자가 보낸 원고를 한 글자도 바꾸거나 덧붙이지 말고 그대로 낭독한다. 인사말이나 대답을 하지 않고 원고만 읽는다. 차분하고 또렷한 다큐멘터리 내레이션 톤으로, 문장 사이는 자연스럽게 쉬고, 숫자와 고유명사는 분명하게 발음한다. 첫 음절부터 또렷하게 소리 내어 시작한다.';
  const out = [];
  for (const text of lines) {
    const id = crypto.createHash('sha1').update([model, voice, READ, text].join('|')).digest('hex').slice(0, 20);
    const file = path.join(dir, 'na-' + id + '.mp3'), meta = file.replace(/mp3$/, 'json');
    let best = fs.existsSync(file) && fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, 'utf8')) : null;
    for (let t = 0; t < tries && !best?.ok; t++) {
      const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }, signal: AbortSignal.timeout(180000),
        body: JSON.stringify({ model, modalities: ['text', 'audio'], audio: { voice, format: 'mp3' }, messages: [{ role: 'system', content: READ }, { role: 'user', content: spoken(text) }] }) });
      const j = await r.json(); const data = j?.choices?.[0]?.message?.audio?.data;
      if (!data) { if (t === tries - 1) throw new Error('음성 생성 실패: ' + JSON.stringify(j).slice(0, 300)); await sleep(1500); continue; }
      const tmp = file + '.tmp'; fs.writeFileSync(tmp, Buffer.from(data, 'base64'));
      const heard = await hear(tmp); const score = similarity(flat(text), flat(heard));
      const ok = score >= 0.985 && flat(heard).slice(0, 4) === flat(text).slice(0, 4) && digits(spoken(text)) === digits(heard);
      if (!best || ok || score > best.score) { fs.renameSync(tmp, file); best = { ok, score, heard }; fs.writeFileSync(meta, JSON.stringify(best)); } else fs.rmSync(tmp, { force: true });
    }
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    out.push({ file, durationMs: Math.round(parseFloat(stdout) * 1000), heard: best.heard, score: best.score, ok: best.ok });
    console.log(best.ok ? '음성 ✓' : '음성 ✗', best.score.toFixed(2), (out.at(-1).durationMs / 1000).toFixed(1) + '초');
    console.log('   원고', text);
    console.log('   들림', best.heard);
  }
  return out;
}

/** 화면 녹화: start() 뒤로 받은 화면을 초당 FPS장으로 고르게 채워 인코더에 넣는다 */
export async function screenRecorder(page, silentFile, { width, height }) {
  const cdp = await page.createCDPSession();
  const encoder = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0', '-an',
    '-vf', `scale=${width}:${height}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', silentFile], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let diagnostic = ''; encoder.stderr.on('data', (c) => { diagnostic = (diagnostic + c).slice(-1500); });
  encoder.stdin.on('error', () => {});
  const closed = new Promise((resolve) => { encoder.once('error', (error) => resolve({ error })); encoder.once('close', (code) => resolve({ code })); });
  let t0 = null, written = 0, last = null, received = 0, chain = Promise.resolve();
  let cut = 0, pausedAt = null; // 잘라낸 시간의 합, 지금 멈춘 시각(멈춰 있지 않으면 null)
  const clock = () => (pausedAt ?? Date.now() / 1000) - cut - t0;
  const put = (buffer, until) => { // until(초)까지 buffer 로 채운다
    const target = Math.round(until * FPS);
    while (written < target) { const ok = encoder.stdin.write(buffer); written++; if (!ok) return new Promise((r) => encoder.stdin.once('drain', r)).then(() => put(buffer, until)); }
    return null;
  };
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (pausedAt != null) return; // 잘라내는 구간의 화면은 버린다
    received++;
    if (t0 == null) t0 = Date.now() / 1000;
    const at = clock();
    const buffer = Buffer.from(data, 'base64'); const prev = last; last = buffer;
    chain = chain.then(() => (prev ? put(prev, at) : null));
    void metadata;
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 93, everyNthFrame: 1 });
  return {
    now: () => (t0 == null ? 0 : clock()),
    started: async () => { for (let i = 0; i < 100 && t0 == null; i++) await sleep(50); if (t0 == null) throw new Error('화면을 받지 못했습니다.'); },
    /** 여기서부터 resume() 까지는 영상에서 잘라낸다(체인 확인·준비 작업처럼 기다리기만 하는 시간) */
    async pause() { if (pausedAt != null) return; const at = clock(); await chain; if (last) await put(last, at); pausedAt = Date.now() / 1000; },
    async resume() {
      if (pausedAt == null) return;
      const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 93 }); // 멈춘 사이 바뀐 화면을 곧바로 이어 붙인다
      last = Buffer.from(shot.data, 'base64');
      cut += Date.now() / 1000 - pausedAt; pausedAt = null;
    },
    async stop() {
      const end = clock();
      await cdp.send('Page.stopScreencast').catch(() => {});
      await chain; if (last) await put(last, end);
      encoder.stdin.end();
      const r = await closed; if (r.code !== 0) throw r.error || new Error('영상 인코딩 실패 ' + diagnostic);
      return { seconds: end, frames: written, received };
    },
  };
}

/** 음성 얹기: marks = [{ file, t(초), gain? }] */
export async function mux(silentFile, marks, outFile, { seconds } = {}) {
  const inputs = marks.flatMap((m) => ['-i', m.file]);
  const filters = marks.map((m, i) => `[${i + 1}:a]aresample=48000,volume=${m.gain ?? 1},adelay=${Math.max(0, Math.round(m.t * 1000))}:all=1[a${i}]`);
  filters.push(marks.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${marks.length}:normalize=0,alimiter=limit=0.95[aout]`);
  await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', silentFile, ...inputs, '-filter_complex', filters.join(';'), '-map', '0:v', '-map', '[aout]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', ...(seconds ? ['-t', String(seconds)] : []), '-movflags', '+faststart', outFile], { maxBuffer: 1 << 26 });
}
/** 음량을 방송 기준(-16 LUFS)에 맞춘다(영상은 그대로 복사) */
mux.loud = async (src, outFile) => {
  await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', src, '-c:v', 'copy', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outFile], { maxBuffer: 1 << 26 });
};
export async function probe(file) {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height,r_frame_rate', '-of', 'json', file]);
  return JSON.parse(stdout);
}
export async function frameAt(file, seconds, out) {
  await run(ffmpeg, ['-y', '-loglevel', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1', out]);
}

const two = (n) => String(Math.floor(n)).padStart(2, '0');
const stamp = (s) => `${two(s / 3600)}:${two((s % 3600) / 60)}:${two(s % 60)},${String(Math.round((s % 1) * 1000)).padStart(3, '0')}`;
/** 자막 파일(.srt): cues = [{ t, d, text }] */
export function srt(cues) {
  return cues.filter((c) => c.text).map((c, i) => `${i + 1}\n${stamp(c.t)} --> ${stamp(c.t + c.d)}\n${c.text}\n`).join('\n');
}

export { ffmpeg, ffprobe, path, fs };
