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
// 발표 중(넓은 화면): 슬라이드를 지도 위쪽에 띄우고, 매물은 그 아래에 보이게 한다(App 의 지도 여백과 짝)
export const dockedStage = (stage, playerOpen) => playerOpen && !!stage && ['slide', 'calc', 'video'].includes(stage.type) && window.innerWidth > 900 && !window.__render;
let dockedNow = false;
// 슬라이드가 위로 붙거나 떨어질 때 지도 여백만 바꿔, 보고 있던 매물을 새 빈 곳 가운데로 옮긴다
function syncDock(moved) {
  const docked = dockedStage(get().stage, P().open);
  if (docked === dockedNow) return;
  dockedNow = docked;
  if (!moved) twinRef.current?.refit?.();
}

export function showCue(cue, ir = get().ir) {
  // 무대를 먼저 바꿔 둔다: 지도 카메라가 이번 장면의 슬라이드 위치를 보고 매물을 그 아래에 맞춘다
  set({ stage: stageFor(cue, ir) });
  const hud = twinRef.current?.applyCue(cue || {}) || null;
  set({ hud });
  syncDock(!!cue?.camera);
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
  if (((p.voice && p.voice !== 'server') || !url) && !p.muted && !window.__render && window.speechSynthesis) {
    const u = new SpeechSynthesisUtterance(text); const v = window.speechSynthesis.getVoices().find((x) => x.voiceURI === p.voice);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'ko-KR';
    u.rate = p.rate || 1; u.onend = () => { timer = setTimeout(done, 350); }; u.onerror = () => { if (my === token) byTimer(); };
    window.speechSynthesis.cancel(); window.speechSynthesis.speak(u); return;
  }
  if (!url || p.muted || !audio) return byTimer();
  audio.src = url; audio.playbackRate = p.rate || 1;
  audio.onended = () => { timer = setTimeout(done, 420); };
  audio.onerror = byTimer;
  // 다음 문장으로 넘어가며 앞 재생이 끊긴 경우(AbortError)는 무시하고, 브라우저가 자동 재생을 막은 경우만 버튼을 띄운다
  audio.play().catch((e) => { if (my === token && e?.name === 'NotAllowedError') patch({ needGesture: true, playing: false }); });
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
  if (get().answerCard) { stopSound(); token++; }
  set({ answerCard: null, tab: keepTab ? get().tab : 'qa', player: { ...P(), open: true, playing: true, scene, beat, ended: false, resume: null, pausedBy: null, needGesture: false, answer: null } });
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
export function closeIr() { stopSound(); token++; twinRef.current?.clearCue(); set({ player: { ...P(), open: false, playing: false, answer: null }, answerCard: null, hud: null, stage: null }); syncDock(false); }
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
// 발표 밖에서 답변을 다시 볼 때: 발표 재생 막대를 열지 않고 작은 답변 창으로 보여 준다
const cardPatch = (patch) => set((s) => ({ answerCard: s.answerCard && { ...s.answerCard, ...patch } }));
function sayAnswer(qa) { speak(qa.audio?.url, qa.answer, () => cardPatch({ playing: false })); }
export function openAnswer(qa) {
  if (P().open) return playAnswer(qa);
  stopSound(); token++;
  set({ answerCard: { qa, playing: true } });
  // 지도 장면(카메라·강조 점포)만 보여 주고, 가운데 슬라이드는 띄우지 않는다(작은 답변 창 하나만 보이게)
  showCue(qa.scene ? { ...qa.scene, overlay: null } : { camera: null }, get().ir);
  sayAnswer(qa);
}
export function toggleAnswer() {
  const c = get().answerCard;
  if (!c) return;
  stopSound(); token++;
  if (c.playing) return cardPatch({ playing: false });
  cardPatch({ playing: true });
  sayAnswer(c.qa);
}
export function closeAnswer() { stopSound(); token++; twinRef.current?.clearCue(); set({ answerCard: null, hud: null, stage: null }); }

export function stopAnswer() { stopSound(); token++; patch({ answer: null }); twinRef.current?.clearCue(); set({ hud: null, stage: null }); }
