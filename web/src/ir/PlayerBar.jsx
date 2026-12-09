import { useState } from 'react';
import { useStore, get, set } from '../store.js';
import { Icon } from '../ui.jsx';
import * as player from './player.js';
import { askQuestion } from '../actions.js';

// 자막: 음성 길이에 맞춰 어절이 차례로 나타난다
function Subtitle({ text, ms, k, playing }) {
  const words = text.split(/\s+/);
  const step = Math.max(40, (ms * 0.9) / words.length);
  return <p className={'sub-text' + (playing ? '' : ' still')} key={k}>{words.map((w, i) => <span key={i} style={{ animationDelay: `${Math.round(i * step)}ms` }}>{w} </span>)}</p>;
}

// 음성 선택: 저장된 나레이션(서버 합성) 또는 브라우저의 한국어 음성
function VoiceMenu() {
  const voice = useStore((s) => s.player.voice); const [open, setOpen] = useState(false); const [list, setList] = useState([]);
  const load = () => setList((window.speechSynthesis?.getVoices() || []).filter((v) => /^ko/i.test(v.lang)));
  const toggle = () => { load(); if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = load; setOpen(!open); };
  return (
    <span className="voice-menu">
      <button className="rate mono" title="음성 선택" onClick={toggle}>음성</button>
      {open && <ul className="ch-menu voice" onMouseLeave={() => setOpen(false)}>
        <li><button className={voice === 'server' ? 'cur' : ''} onClick={() => { player.setVoice('server'); setOpen(false); }}>저장된 나레이션(기본)</button></li>
        {list.map((v) => <li key={v.voiceURI}><button className={voice === v.voiceURI ? 'cur' : ''} onClick={() => { player.setVoice(v.voiceURI); setOpen(false); }}>{v.name.replace(/Microsoft |Google /, '')}{v.localService ? '' : ' · 온라인'}</button></li>)}
        {list.length === 0 && <li className="empty">이 브라우저에는 한국어 음성이 없습니다</li>}
      </ul>}
    </span>
  );
}

export default function PlayerBar() {
  const p = useStore((s) => s.player);
  const ir = useStore((s) => s.ir);
  const simulationOpen = useStore(s => s.venture?.funding?.simulation && s.venture.status === 'funding');
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState('');
  const [asking, setAsking] = useState(false);
  if (!p.open || !ir) return null;
  const scene = ir.scenes[p.scene]; const beat = scene?.beats[p.beat];
  if (!scene) return null; // 재생 중 IR이 다시 만들어져 장 수가 줄어든 경우
  const total = ir.scenes.reduce((s, x) => s + x.beats.length, 0);
  const done = ir.scenes.slice(0, p.scene).reduce((s, x) => s + x.beats.length, 0) + p.beat + 1;
  const ask = async (e) => {
    e.preventDefault();
    if (!q.trim()) return;
    player.pause('question');
    setAsking(true);
    try { await askQuestion(q.trim(), p.scene); setQ(''); } finally { setAsking(false); }
  };
  return (
    <div className={'player' + (p.playing ? ' on' : '')}>
      <div className="player-prog">{ir.scenes.map((s, i) => <button key={s.id} className={i < p.scene ? 'done' : i === p.scene ? 'cur' : ''} style={{ flex: s.beats.length }} title={`${s.no}. ${s.title}`} onClick={() => player.go(i, 0)}>{i === p.scene && <i style={{ width: `${((p.beat + 1) / s.beats.length) * 100}%` }} />}</button>)}</div>
      <div className="player-main">
        <div className="player-ch">
          <button className="ch-btn" aria-expanded={menu} onClick={() => setMenu(!menu)}><span className="mono">{String(scene.no).padStart(2, '0')}/{ir.scenes.length}</span><b>{scene.title}</b><Icon n="list" s={14} /></button>
          {menu && <ol className="ch-menu" onMouseLeave={() => setMenu(false)}>{ir.scenes.map((s, i) => <li key={s.id}><button className={i === p.scene ? 'cur' : ''} onClick={() => { player.go(i, 0); setMenu(false); }}><span className="mono">{String(s.no).padStart(2, '0')}</span>{s.title}</button></li>)}</ol>}
        </div>
        <div className="player-sub">
          {p.answer ? (
            <><span className="sub-who mono">질문 답변</span><p className="sub-q">“{p.answer.question}”</p><Subtitle text={p.answer.text} ms={p.beatMs} k={p.beatKey} playing /></>
          ) : (
            <><span className="sub-who mono">AI 발표 · {beat?.cueLabel}</span><Subtitle text={beat?.text || ''} ms={p.beatMs} k={p.beatKey} playing={p.playing} /></>
          )}
          {p.needGesture && <button className="btn accent sm" onClick={player.play}>소리 켜고 재생</button>}
        </div>
        <div className="player-ctl">
          {(p.pausedBy === 'map' || p.pausedBy === 'question' || p.answer) && <button className="btn accent" onClick={player.resumeIr}><Icon n="play" s={13} fill />이어서 듣기</button>}
          <button className="icon-btn" title="이전 장" onClick={player.prevScene}><Icon n="prev" fill /></button>
          <button className="icon-btn" title="이전 문장" onClick={player.prevBeat}><Icon n="back" /></button>
          <button className="icon-btn big" title={p.playing ? '정지' : '재생'} onClick={player.toggle}><Icon n={p.playing ? 'pause' : 'play'} s={20} fill /></button>
          <button className="icon-btn" title="다음 문장" onClick={player.nextBeat}><Icon n="chevron" /></button>
          <button className="icon-btn" title="다음 장" onClick={player.nextScene}><Icon n="next" fill /></button>
          <button className="icon-btn" title={p.muted ? '음성 켜기' : '음성 끄기'} onClick={() => player.setMuted(!p.muted)}><Icon n={p.muted ? 'mute' : 'sound'} /></button>
          <button className="rate mono" title="재생 속도" onClick={() => player.setRate(p.rate === 1 ? 1.25 : p.rate === 1.25 ? 1.5 : 1)}>{p.rate}×</button>
          <VoiceMenu />
          <span className="mono count">{done}/{total}</span>
          <button className="icon-btn close-player" title="발표 닫기" onClick={player.closeIr}><Icon n="close" /></button>
        </div>
      </div>
      <form className="player-ask" onSubmit={ask}>
        <Icon n="ask" s={15} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="발표 중 궁금한 점을 바로 물어보세요 — 질문과 답변은 이 사업의 공개 기록으로 남습니다" maxLength={300} />
        <button className="btn" disabled={asking || !q.trim()}>{asking ? '보내는 중' : '질문'}</button>
        {simulationOpen && p.scene === ir.scenes.length - 1 && <button type="button" className="btn accent" onClick={() => { player.closeIr(); set({ tab: 'invest' }); }}>모의 투자하기</button>}
      </form>
    </div>
  );
}
