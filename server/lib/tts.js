// 나레이션 음성 합성(MCP7의 구현부)
//  - sapi       : Windows 내장 음성(키 불필요). 이 PC에서 실제 음성 파일을 만든다.
//  - elevenlabs : ELEVENLABS_API_KEY (+ ELEVENLABS_VOICE_ID)
//  - openai     : OPENAI_API_KEY — 사용자가 정한 나레이션 공급자(2026-12-03)
//      · 2027-01-05까지: /v1/audio/speech + gpt-4o-mini-tts(목소리 지시문 지원)
//      · 2027-01-06부터(gpt-4o-mini-tts·tts-1 종료): Realtime API(WebSocket) + gpt-realtime-2.1-mini 로 자동 전환
//        speech 엔드포인트가 모델 종료·미지원으로 거절해도 즉시 Realtime으로 넘어간다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { notConfigured } from '../mcp/registry.js';

const run = promisify(execFile);

function which(bin) {
  try { return execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], { encoding: 'utf8' }).split(/\r?\n/)[0].trim() || null; } catch { return null; }
}
export const ffmpeg = process.env.FFMPEG_PATH || which('ffmpeg');
export const ffprobe = process.env.FFPROBE_PATH || which('ffprobe');

let sapiVoices = null;
function listSapi() {
  if (sapiVoices) return sapiVoices;
  if (process.platform !== 'win32') return (sapiVoices = []);
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | % { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }"], { encoding: 'utf8' });
    sapiVoices = out.split(/\r?\n/).filter(Boolean).map((l) => { const [name, culture] = l.split('|'); return { name, culture }; });
  } catch { sapiVoices = []; }
  return sapiVoices;
}

export function ttsStatus() {
  const want = config.ttsProvider;
  if ((want === 'openai' || !want) && process.env.OPENAI_API_KEY) return { provider: 'openai', voice: process.env.OPENAI_TTS_VOICE || 'marin', model: openaiRoute().model, route: openaiRoute().route, ready: true, verified: false };
  if ((want === 'elevenlabs' || !want) && config.elevenKey) return { provider: 'elevenlabs', voice: config.elevenVoice || 'JBFqnCBsd6RMkjVDRZzb', ready: true, verified: false };
  const ko = listSapi().find((v) => v.name === config.ttsVoice) || listSapi().find((v) => v.culture === 'ko-KR');
  if (ko) return { provider: 'sapi', voice: ko.name, ready: true, verified: true, note: 'Windows 내장 음성(기계음). OPENAI_API_KEY를 넣으면 OpenAI 음성으로 바뀝니다' };
  return { provider: null, ready: false, reason: '음성 합성 연결 없음', action: 'ELEVENLABS_API_KEY 또는 OPENAI_API_KEY를 설정하거나, Windows 한국어 음성(Microsoft Heami)을 설치하세요.' };
}

// 읽기용 문장 정리: 기호·단위를 말로 바꾼다(자막은 원문 그대로)
export function toSpeech(text) {
  return text
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '')
    .replace(/㎡당/g, '제곱미터당').replace(/KB금융/g, '케이비금융').replace(/Gachi/g, '가치').replace(/Solana/g, '솔라나').replace(/Devnet/g, '데브넷').replace(/KRWT/g, '케이알더블유티')
    .replace(/(\d)\s*㎡/g, '$1제곱미터').replace(/(\d)\s*km\b/g, '$1킬로미터').replace(/(\d)\s*m\b/g, '$1미터')
    .replace(/(\d)\s*%/g, '$1퍼센트').replace(/(\d)\s*~\s*(\d)/g, '$1에서 $2').replace(/×/g, ' 곱하기 ').replace(/÷/g, ' 나누기 ')
    .replace(/OSM/g, '오에스엠').replace(/IR/g, '아이알').replace(/AI/g, '에이아이').replace(/[·•]/g, ', ').replace(/[()（）]/g, ', ').replace(/\s+/g, ' ').trim();
}

// OpenAI 경로 선택: 날짜·환경변수·이전 실패에 따라 speech(구) / realtime(신)
const SPEECH_SHUTDOWN = Date.parse('2027-01-06T00:00:00Z');
let speechRefused = false;
export function openaiRoute() {
  const forced = process.env.OPENAI_TTS_ROUTE; // 'speech' | 'realtime'
  const route = forced || (speechRefused || Date.now() >= SPEECH_SHUTDOWN ? 'realtime' : 'speech');
  return route === 'realtime'
    ? { route, model: process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime-2.1-mini' }
    : { route, model: process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts' };
}
const NARRATOR = process.env.OPENAI_TTS_INSTRUCTIONS || '투자설명회에서 발표하는 전문 진행자의 목소리다. 차분하고 자신 있는 어조로 또렷하게 발음하고, 문장 끝은 내려서 분명하게 맺는다. 숫자·금액·거리·비율은 조금 천천히, 한 덩어리로 정확하게 읽는다. 쉼표와 문장 사이에서 짧게 쉬고, 중요한 숫자 앞에서 반 박자 쉰다. 들뜨거나 광고처럼 읽지 않는다. 원문을 한 글자도 바꾸거나 빼지 않고 그대로 읽는다.';

async function openaiSpeech(text, voice, out) {
  const { model } = openaiRoute();
  const r = await fetch('https://api.openai.com/v1/audio/speech', { method: 'POST', headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, voice, input: text, instructions: NARRATOR, response_format: 'mp3' }), signal: AbortSignal.timeout(90000) });
  if (!r.ok) {
    const body = (await r.text()).slice(0, 300);
    if ((r.status === 404 || r.status === 400) && /model|deprecat|not supported|does not exist|shut/i.test(body)) { speechRefused = true; const e = new Error('speech 모델 거절: ' + body); e.retryRealtime = true; throw e; }
    throw new Error(`OpenAI 음성 합성 오류 ${r.status}: ${body}`);
  }
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
}

// Realtime API: 문장을 그대로 읽게 하고 PCM16(24kHz) 조각을 모아 mp3로 만든다
function openaiRealtime(text, voice, out) {
  const model = process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime-2.1-mini';
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, ['realtime', `openai-insecure-api-key.${process.env.OPENAI_API_KEY}`]);
    const chunks = []; let done = false;
    const fail = (e) => { if (done) return; done = true; try { ws.close(); } catch {} reject(e instanceof Error ? e : new Error(String(e))); };
    const timer = setTimeout(() => fail(new Error('Realtime 음성 합성 시간 초과')), 120000);
    ws.onerror = (e) => fail(new Error('Realtime 연결 오류: ' + (e?.message || 'unknown')));
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'session.update', session: { type: 'realtime', output_modalities: ['audio'],
        instructions: `${NARRATOR} 사용자가 보낸 문장을 한 글자도 바꾸거나 덧붙이지 말고 그대로 소리 내어 읽기만 한다. 질문으로 받아들이거나 대답하지 않는다.`,
        audio: { output: { voice, format: { type: 'audio/pcm', rate: 24000 } } } } }));
      ws.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `다음 문장을 그대로 읽으십시오:\n${text}` }] } }));
      ws.send(JSON.stringify({ type: 'response.create' }));
    };
    ws.onmessage = async (m) => {
      let ev; try { ev = JSON.parse(typeof m.data === 'string' ? m.data : Buffer.from(m.data).toString()); } catch { return; }
      if (ev.type === 'response.output_audio.delta' || ev.type === 'response.audio.delta') chunks.push(Buffer.from(ev.delta, 'base64'));
      else if (ev.type === 'error') fail(new Error('Realtime 오류: ' + JSON.stringify(ev.error).slice(0, 300)));
      else if (ev.type === 'response.done') {
        clearTimeout(timer); done = true; try { ws.close(); } catch {}
        const status = ev.response?.status;
        if (status && status !== 'completed') return reject(new Error('Realtime 응답 상태: ' + status));
        if (!chunks.length) return reject(new Error('Realtime 응답에 음성이 없습니다'));
        try {
          const pcm = out.replace(/\.mp3$/, '.pcm'); fs.writeFileSync(pcm, Buffer.concat(chunks));
          if (!ffmpeg) throw new Error('ffmpeg가 없어 mp3로 바꾸지 못했습니다');
          await run(ffmpeg, ['-y', '-loglevel', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', pcm, '-codec:a', 'libmp3lame', '-b:a', '96k', '-ar', '44100', out]);
          fs.rm(pcm, () => {}); resolve();
        } catch (e) { reject(e); }
      }
    };
  });
}

const hashOf = (text, st) => crypto.createHash('sha1').update(st.provider === 'openai' ? `${st.provider}|${st.voice}|${openaiRoute().model}|${NARRATOR}|${text}` : `${st.provider}|${st.voice}|${text}`).digest('hex').slice(0, 20);

async function duration(file) {
  if (ffprobe) {
    try { const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]); return Math.round(parseFloat(stdout) * 1000); } catch { /* fallthrough */ }
  }
  if (file.endsWith('.wav')) { const b = fs.readFileSync(file); const rate = b.readUInt32LE(28); return Math.round(((b.length - 44) / rate) * 1000); }
  return null;
}

async function sapiBatch(jobs, voice) {
  const jobFile = path.join(config.audioDir, `job-${Date.now()}.json`);
  fs.writeFileSync(jobFile, JSON.stringify({ voice, rate: Number(process.env.TTS_RATE || 1), jobs }), 'utf8');
  const ps = path.join(config.cacheDir, 'sapi-batch.ps1');
  fs.writeFileSync(ps, [
    'param([string]$Job)',
    'Add-Type -AssemblyName System.Speech',
    '$j = Get-Content -Raw -Encoding UTF8 $Job | ConvertFrom-Json',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$s.SelectVoice($j.voice)',
    '$s.Rate = [int]$j.rate',
    'foreach ($x in $j.jobs) { $s.SetOutputToWaveFile($x.wav); $s.Speak($x.text); }',
    '$s.SetOutputToNull(); $s.Dispose()',
  ].join('\r\n'), 'ascii');
  try { await run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps, '-Job', jobFile], { timeout: 600000 }); } finally { fs.rm(jobFile, () => {}); }
}

async function toMp3(wav, mp3) {
  if (!ffmpeg) return false;
  await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', '96k', '-ar', '44100', mp3]);
  fs.rm(wav, () => {});
  return true;
}

async function remote(st, text, out) {
  let r;
  if (st.provider === 'elevenlabs') {
    r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${st.voice}?output_format=mp3_44100_128`, { method: 'POST',
      headers: { 'xi-api-key': config.elevenKey, 'content-type': 'application/json' }, body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2' }), signal: AbortSignal.timeout(60000) });
  } else {
    if (openaiRoute().route === 'speech') {
      try { return await openaiSpeech(text, st.voice, out); } catch (e) { if (!e.retryRealtime) throw e; }
    }
    return openaiRealtime(text, st.voice, out);
  }
  if (!r.ok) throw new Error(`${st.provider} 음성 합성 오류 ${r.status}: ${(await r.text()).slice(0, 200)}`);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
}

/** 문장 배열 → [{ url, durationMs, provider, voice }] (캐시 사용) */
export async function synthesize(texts) {
  const st = ttsStatus();
  if (!st.ready) throw notConfigured(st.reason, st.action);
  const items = texts.map((t) => { const spoken = toSpeech(t); const h = hashOf(spoken, st); return { text: t, spoken, h, mp3: path.join(config.audioDir, h + '.mp3'), wav: path.join(config.audioDir, h + '.wav') }; });
  const exists = (it) => (fs.existsSync(it.mp3) ? it.mp3 : fs.existsSync(it.wav) ? it.wav : null);
  const todo = items.filter((it) => !exists(it));
  if (todo.length) {
    if (st.provider === 'sapi') {
      const uniq = [...new Map(todo.map((it) => [it.h, it])).values()];
      await sapiBatch(uniq.map((it) => ({ text: it.spoken, wav: it.wav })), st.voice);
      for (const it of uniq) if (fs.existsSync(it.wav)) await toMp3(it.wav, it.mp3).catch(() => {});
    } else {
      for (const it of todo) if (!exists(it)) await remote(st, it.spoken, it.mp3);
    }
  }
  const out = [];
  for (const it of items) {
    const f = exists(it);
    if (!f) throw new Error('음성 파일 생성 실패');
    out.push({ url: '/media/audio/' + path.basename(f), file: f, durationMs: await duration(f), provider: st.provider, voice: st.voice });
  }
  return out;
}
