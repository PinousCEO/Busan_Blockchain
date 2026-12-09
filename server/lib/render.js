// 디지털 트윈 렌더(MCP8·9의 구현부): 헤드리스 Chrome으로 실제 화면을 캡처·녹화한다
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import puppeteer from 'puppeteer-core';
import { config } from '../config.js';
import { kvGet, kvSet, now } from '../db.js';
import { ffmpeg, ffprobe } from './tts.js';
import { getIr, updateIr } from './ir.js';
import { COMMON, commonHash, commonInfo, commonScript } from './common.js';
import { notConfigured } from '../mcp/registry.js';

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const genDir = (v) => { const d = path.join(config.dataDir, 'gen', v); fs.mkdirSync(d, { recursive: true }); return d; };

function chromePath() {
  const c = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find((p) => fs.existsSync(p));
  if (!c) throw notConfigured('렌더용 브라우저가 없습니다', 'Chrome 또는 Edge를 설치하거나 CHROME_PATH를 지정하세요');
  return c;
}
const needFfmpeg = () => { if (!ffmpeg) throw notConfigured('ffmpeg가 없습니다', 'ffmpeg를 설치하거나 FFMPEG_PATH를 지정하세요'); };

let queue = Promise.resolve();
// 렌더는 한 번에 하나씩(GPU·CPU 경합 방지)
function serial(fn) { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; }

async function withPage(w, h, fn) {
  const browser = await puppeteer.launch({ executablePath: chromePath(), headless: 'new', protocolTimeout: 0,
    args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio', `--window-size=${w},${h}`, '--hide-scrollbars'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    return await fn(page);
  } finally { await browser.close(); }
}

const base = () => `http://127.0.0.1:${config.port}`;
const ready = (page, ms = 90000) => page.waitForFunction('window.__ready === true', { timeout: ms });

export function captureCue(ventureId, cueId) {
  return serial(() => withPage(1600, 900, async (page) => {
    await page.goto(`${base()}/?render=cue&venture=${ventureId}&cue=${encodeURIComponent(cueId)}`);
    await ready(page);
    const file = path.join(genDir(ventureId), `cue-${cueId}.png`);
    await page.screenshot({ path: file });
    return { url: `/media/gen/${ventureId}/cue-${cueId}.png`, file, at: now() };
  }));
}

export function captureSpace(ventureId, { altId = '', conceptId = '', mode = 'concept', preset = 'iso' } = {}) {
  return serial(() => withPage(1280, 800, async (page) => {
    const query = new URLSearchParams({ render: 'space', venture: ventureId, alt: altId, concept: conceptId, mode, preset });
    await page.goto(base() + '/?' + query);
    await ready(page);
    if (!await page.evaluate(() => !window.__renderError && !!document.querySelector('.space-render .space-canvas canvas')?.width)) throw new Error('선택한 3D 배치를 렌더하지 못했습니다.');
    const name = `space-${mode}-${conceptId || 'cur'}-${preset}.png`;
    const file = path.join(genDir(ventureId), name);
    await page.screenshot({ path: file });
    return { url: `/media/gen/${ventureId}/${name}`, file, at: now() };
  }));
}

async function durationMs(file) {
  try { const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]); return Math.round(parseFloat(stdout) * 1000); } catch { return null; }
}

const CLIPS = {
  site_orbit: { title: '후보지와 주변 거리', paths: (v) => [`/?render=orbit&venture=${v}`] },
  concept_walk: { title: '추천 매장의 배치와 정면', paths: (v) => ['iso', 'front'].map((preset) => `/?render=space&venture=${v}&mode=concept&preset=${preset}`) },
};

export function renderClip(ventureId, kind, seconds = 8) {
  const def = CLIPS[kind];
  if (!def) throw new Error('알 수 없는 영상 종류');
  needFfmpeg();
  return serial(() => withPage(1280, 720, async (page) => {
    const dir = genDir(ventureId);
    const work = fs.mkdtempSync(path.join(dir, '.clip-'));
    const paths = def.paths(ventureId);
    const frames = paths.map((_, i) => path.join(work, i + '.png'));
    const name = `${kind}-${Date.now()}.mp4`;
    const output = path.join(work, 'ready.mp4');
    try {
      for (const [i, url] of paths.entries()) {
        await page.goto(base() + url);
        await ready(page);
        await page.screenshot({ path: frames[i] });
      }
      const inputs = frames.flatMap((f) => ['-loop', '1', '-framerate', '24', '-t', String(seconds / frames.length), '-i', f]);
      const merge = frames.length > 1 ? ['-filter_complex', frames.map((_, i) => `[${i}:v]`).join('') + `concat=n=${frames.length}:v=1:a=0[v]`, '-map', '[v]'] : ['-map', '0:v'];
      await run(ffmpeg, ['-y', '-loglevel', 'error', ...inputs, ...merge, '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output]);
      fs.renameSync(output, path.join(dir, name));
      const clip = { id: kind, title: def.title, url: `/media/gen/${ventureId}/${name}`, seconds, at: now(), source: '디지털 트윈 고정 시점' };
      const list = (kvGet(`clips.${ventureId}`, []) || []).filter((c) => c.id !== kind);
      kvSet(`clips.${ventureId}`, [...list, clip]);
      return clip;
    } finally {
      for (const file of [...frames, output]) fs.rmSync(file, { force: true });
      fs.rmdirSync(work);
    }
  }));
}

async function recordTimedFrames(page, totalMs, silentFile) {
  const fps = 20;
  const encoder = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps),
    '-c:v', 'mjpeg', '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
    '-pix_fmt', 'yuv420p', silentFile], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let diagnostic = '';
  encoder.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-1500); });
  encoder.stdin.on('error', () => {}); // write 콜백 또는 종료 코드에서 호출자에게 전달한다.
  const closed = new Promise(resolve => {
    encoder.once('error', error => resolve({ error }));
    encoder.once('close', code => resolve({ code }));
  });
  let frames = 0;
  let previous;
  try {
    await page.evaluate('window.__startIr()');
    for (;;) {
      const image = await page.screenshot({ type: 'jpeg', quality: 88, captureBeyondViewport: false });
      const { ms, done } = await page.evaluate(() => ({ ms: Date.now() - window.__irT0, done: window.__irDone === true }));
      if (!Number.isFinite(ms) || ms > totalMs + 120000) throw new Error('발표 재생 시각을 확인할 수 없습니다.');
      const target = Math.max(1, Math.round(ms * fps / 1000));
      while (frames < target) {
        await new Promise((resolve, reject) => encoder.stdin.write(previous || image, err => err ? reject(err) : resolve()));
        frames++;
      }
      previous = image;
      if (done) break;
      await sleep(Math.max(0, (frames + 1) * 1000 / fps - ms));
    }
    encoder.stdin.end();
    const result = await closed;
    if (result.code !== 0) throw result.error || new Error('영상 인코딩 실패 ' + diagnostic);
    return await page.evaluate('window.__beats');
  } finally {
    if (!encoder.stdin.writableEnded) encoder.stdin.destroy();
    if (encoder.exitCode === null && !encoder.killed) encoder.kill();
    await closed;
  }
}

// tracks의 순서는 공개 대본과 같으며 음성 또는 자체 음성이 있는 안내 영상 파일을 가리킨다.
async function recordPlayback(pageUrl, tracks, totalMs, outMp4) {
  needFfmpeg();
  return withPage(1280, 720, async (page) => {
    await page.goto(pageUrl);
    await ready(page);
    const work = fs.mkdtempSync(path.join(path.dirname(outMp4), '.recording-'));
    const silent = path.join(work, 'frames.mp4'), complete = path.join(work, 'final.mp4');
    try {
      const marks = await recordTimedFrames(page, totalMs, silent);
      if (!tracks.length || marks.length !== tracks.length || tracks.some((track, i) => track.id !== marks[i].id))
        throw new Error('녹화된 문장 순서가 공개 대본과 다릅니다.');
      const inputs = tracks.flatMap(track => ['-i', track.file]);
      const filters = marks.map((m, i) => `[${i + 1}:a]adelay=${Math.max(0, Math.round(m.t))}:all=1[a${i}]`);
      filters.push(marks.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${marks.length}:normalize=0[aout]`);
      await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', silent, ...inputs, '-filter_complex', filters.join(';'),
        '-map', '0:v', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', complete], { maxBuffer: 1 << 26 });
      const measured = await durationMs(complete);
      fs.renameSync(complete, outMp4);
      return { seconds: Math.round((measured || totalMs) / 1000) };
    } finally {
      fs.rmSync(silent, { force: true });
      fs.rmSync(complete, { force: true });
      fs.rmdirSync(work);
    }
  });
}

const audioFile = (url) => path.join(config.audioDir, path.basename(url));

/** IR 전체 영상. 공통 안내 영상이 들어간 문장은 그 영상의 음성을 그대로 쓴다. */
export function renderIrVideo(ventureId) {
  const ir = getIr(ventureId);
  if (!ir) throw new Error('IR 없음');
  const beats = ir.scenes.flatMap((s) => s.beats);
  if (beats.some((b) => !b.audio && !b.common)) throw new Error('나레이션이 아직 없습니다 — narration.narrate_ir 을 먼저 실행하세요');
  const total = beats.reduce((t, b) => t + (b.common ? b.common.durationMs : b.audio.durationMs) + 420, 0);
  const tracks = beats.map((b) => ({ id: b.id, file: b.common ? path.join(config.dataDir, 'gen', 'common', path.basename(b.common.src)) : audioFile(b.audio.url) }));
  return serial(async () => {
    const mp4 = path.join(genDir(ventureId), `ir-v${ir.version}.mp4`);
    const r = await recordPlayback(`${base()}/?render=ir&venture=${ventureId}&version=${ir.version}`, tracks, total, mp4);
    const video = { url: `/media/gen/${ventureId}/ir-v${ir.version}.mp4`, irVersion: ir.version, seconds: r.seconds, at: now() };
    if (getIr(ventureId)?.version === ir.version) kvSet(`irvideo.${ventureId}`, video);
    updateIr(ventureId, ir.version, (x) => { x.media.video = video; });
    return video;
  });
}

/** 공통 안내 영상을 만들어 저장한다(대본·음성이 바뀌지 않았으면 다시 만들지 않는다) */
export function renderCommon(id, { force = false } = {}) {
  if (!COMMON[id]) throw new Error('알 수 없는 공통 영상: ' + id);
  const have = commonInfo(id);
  if (have && !force) return Promise.resolve({ ...have, reused: true });
  return serial(async () => {
    const script = await commonScript(id);
    const beats = script.scenes[0].beats;
    const hash = commonHash(id);
    const name = `${id}-${hash}.mp4`;
    const file = path.join(genDir('common'), name);
    await recordPlayback(`${base()}/?render=common&id=${id}`, beats.map((b) => ({ id: b.id, file: audioFile(b.audio.url) })), beats.reduce((t, b) => t + b.audio.durationMs + 420, 0), file);
    const info = { id, title: COMMON[id].title, url: `/media/gen/common/${name}`, file, durationMs: await durationMs(file), hash, at: now() };
    kvSet('common.' + id, info);
    return info;
  });
}
export async function ensureCommon() { const out = []; for (const id of Object.keys(COMMON)) out.push(await renderCommon(id)); return out; }

/** 사업계획 발표(공개 사업계획만 있는 투자 기회)의 전체 영상. 발표 키가 바뀌면(대본·자료 변경) 다시 만든다. */
export async function renderPlanVideo(ventureId) {
  const { ventureView } = await import('./ventures.js');
  const { planPresentation, planMedia } = await import('./plan-ir.js');
  const { fileURLToPath } = await import('node:url');
  const ir = planPresentation(ventureView(ventureId));
  if (!ir) throw new Error('사업계획 발표 없음');
  const beats = ir.scenes.flatMap((s) => s.beats);
  if (beats.some((b) => !b.audio)) throw new Error('나레이션이 아직 없습니다 — scripts/prepare-plan-audio.mjs 를 먼저 실행하세요');
  const total = beats.reduce((t, b) => t + b.audio.durationMs + 420, 0);
  const tracks = beats.map((b) => ({ id: b.id, file: fileURLToPath(new URL(path.basename(b.audio.url), planMedia)) }));
  return serial(async () => {
    const name = `ir-plan-${ir.key}.mp4`;
    const r = await recordPlayback(`${base()}/?render=ir&venture=${ventureId}`, tracks, total, path.join(genDir(ventureId), name));
    const video = { url: `/media/gen/${ventureId}/${name}`, key: ir.key, seconds: r.seconds, at: now() };
    kvSet(`planvideo.${ventureId}`, video);
    return video;
  });
}
