// IR 재생 엔진 — 방문자마다 독립적으로 동작한다(서버와 재생 상태를 공유하지 않는다)
import { get, set } from '../store.js';

export const twinRef = { current: null }; // Director
const audio = typeof Audio !== 'undefined' ? new Audio() : null;
let timer = null;
let token = 0;

const P = () => get().player;
const patch = (p) => set((s) => ({ player: { ...s.player, ...p } }));

function stageFor(cue, ir) {
  const o = cue?.overlay;
  if (!o) return null;
  if (o.type === 'slide') return { type: 'slide', slide: ir?.slides?.[o.id] || get().scenes?.slides?.[o.id] };
  return o; // space | video | photos | calc
}

/** 장면 하나를 화면에 적용(지도 큐 + 중앙 무대) */
export function showCue(cue, ir = get().ir) {
  const hud = twinRef.current?.applyCue(cue || {}) || null;
  set({ hud, stage: stageFor(cue, ir) });
}

function stopSound() { clearTimeout(timer); timer = null; try { window.speechSynthesis?.cancel(); } catch { /* 미지원 */ } if (audio) { audio.onended = null; audio.onerror = null; audio.pause(); } }

function speak(url, text, onDone, durationMs) {
  const my = ++token;
  const p = P();
  const done = () => { if (my === token) onDone(); };
  // 영상 렌더 모드: 소리 없이 실제 음성 길이만큼 정확히 머문다(나중에 음성을 같은 시각에 얹는다)
  if (window.__render && durationMs) { timer = setTimeout(done, durationMs + 420); return; }
  const byTimer = () => { timer = setTimeout(done, Math.max(2200, (text.length * 95) / (p.rate || 1))); };
  // 브라우저 음성(Edge·Chrome의 한국어 음성)을 고른 경우: 같은 문장을 브라우저가 읽는다
  if (p.voice && p.voice !== 'server' && !p.muted && !window.__render && window.speechSynthesis) {
    const u = new SpeechSynthesisUtterance(text); const v = window.speechSynthesis.getVoices().find((x) => x.voiceURI === p.voice);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'ko-KR';
    u.rate = p.rate || 1; u.onend = () => { timer = setTimeout(done, 350); }; u.onerror = () => { if (my === token) byTimer(); };
    window.speechSynthesis.cancel(); window.speechSynthesis.speak(u); return;
  }
  if (!url || p.muted || !audio) return byTimer();
  audio.src = url; audio.playbackRate = p.rate || 1;
  audio.onended = () => { timer = setTimeout(done, 420); };
  audio.onerror = byTimer;
  audio.play().catch(() => { patch({ needGesture: true, playing: false }); });
}

function playBeat() {
  const ir = get().ir; const p = P();
  const scene = ir?.scenes[p.scene]; const beat = scene?.beats[p.beat];
  if (!beat) return finish();
  showCue(beat.cue, ir);
  patch({ beatKey: `${p.scene}-${p.beat}-${Date.now()}`, beatMs: (beat.common?.durationMs || beat.audio?.durationMs || beat.text.length * 95) / (p.rate || 1), answer: null });
  if (window.__beats) window.__beats.push({ id: beat.id, t: Date.now() - window.__irT0 });
  if (!P().playing) return;
  // 공통 안내 영상: 영상 자체의 음성을 쓰고, 영상 길이만큼 머문다
  if (beat.common) { const my = ++token; timer = setTimeout(() => { if (my === token) advance(); }, beat.common.durationMs + 500); return; }
  speak(beat.audio?.url, beat.text, advance, beat.audio?.durationMs);
}

function advance() {
  const ir = get().ir; const p = P();
  if (!p.playing) return;
  const scene = ir.scenes[p.scene];
  if (p.beat + 1 < scene.beats.length) patch({ beat: p.beat + 1 });
  else if (p.scene + 1 < ir.scenes.length) patch({ scene: p.scene + 1, beat: 0 });
  else return finish();
  playBeat();
}

function finish() { stopSound(); patch({ playing: false, ended: true }); if (window.__render) window.__irDone = true; }

export function openIr(scene = 0, beat = 0, { keepTab = false } = {}) {
  if (!get().ir) return;
  set({ tab: keepTab ? get().tab : 'qa', player: { ...P(), open: true, playing: true, scene, beat, ended: false, resume: null, pausedBy: null, needGesture: false, answer: null } });
  playBeat();
}
export function pause(by = 'user') { if (!P().open) return; stopSound(); token++; patch({ playing: false, pausedBy: by }); }
export function play() {
  const p = P();
  if (!p.open) return openIr();
  if (p.ended) return openIr(0, 0);
  patch({ playing: true, pausedBy: null, needGesture: false, answer: null });
  playBeat();
}
export const toggle = () => (P().playing ? pause() : play());
export function go(scene, beat = 0) { stopSound(); token++; const was = P().playing || P().ended; patch({ scene, beat, ended: false, playing: P().open ? true : was, pausedBy: null }); playBeat(); }
export function nextBeat() { const ir = get().ir, p = P(); const sc = ir.scenes[p.scene]; if (p.beat + 1 < sc.beats.length) go(p.scene, p.beat + 1); else if (p.scene + 1 < ir.scenes.length) go(p.scene + 1, 0); }
export function prevBeat() { const ir = get().ir, p = P(); if (p.beat > 0) go(p.scene, p.beat - 1); else if (p.scene > 0) go(p.scene - 1, ir.scenes[p.scene - 1].beats.length - 1); else go(0, 0); }
export const nextScene = () => { const ir = get().ir, p = P(); if (p.scene + 1 < ir.scenes.length) go(p.scene + 1, 0); };
export const prevScene = () => { const p = P(); go(p.beat > 0 ? p.scene : Math.max(0, p.scene - 1), 0); };
export function closeIr() { stopSound(); token++; twinRef.current?.clearCue(); set({ player: { ...P(), open: false, playing: false, answer: null }, hud: null, stage: null }); }
export function setRate(rate) { patch({ rate }); if (audio) audio.playbackRate = rate; }
export function setVoice(voice) { try { localStorage.setItem('bt.voice', voice); } catch { /* 저장 불가 */ } patch({ voice }); if (P().playing) { stopSound(); token++; playBeat(); } }
export function setMuted(muted) { patch({ muted }); if (P().playing) { stopSound(); token++; playBeat(); } }

/** 질문 답변 재생: 발표를 멈추고 답변 장면을 보여준 뒤, 원하면 이어서 듣는다 */
export function playAnswer(qa) {
  const p = P();
  const resume = p.open && !p.answer ? { scene: p.scene, beat: p.beat } : p.resume;
  stopSound(); token++;
  set({ player: { ...p, playing: false, pausedBy: 'question', resume, answer: { id: qa.id, question: qa.question, text: qa.answer }, beatKey: `qa-${qa.id}-${Date.now()}`, beatMs: qa.audio?.durationMs || qa.answer.length * 95 } });
  showCue(qa.scene || { camera: null }, get().ir);
  if (!qa.scene) set({ stage: null });
  speak(qa.audio?.url, qa.answer, () => {});
}
export function resumeIr() {
  const p = P();
  const r = p.resume || { scene: p.scene, beat: p.beat };
  set({ player: { ...p, open: true, answer: null, resume: null, scene: r.scene, beat: r.beat, playing: true, pausedBy: null, ended: false } });
  playBeat();
}
export function stopAnswer() { stopSound(); token++; patch({ answer: null }); twinRef.current?.clearCue(); set({ hud: null, stage: null }); }
