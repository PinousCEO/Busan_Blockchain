// 지도 위 중앙 무대: 슬라이드 · 3D 매장 · 영상 · 사진 · 재계산 결과
import { lazy, Suspense, useEffect, useRef } from 'react';
import { useStore, set } from '../store.js';
import { Icon } from '../ui.jsx';
import Slide, { CalcCard } from './Slides.jsx';
import { dockedStage } from './player.js';
const SpaceStage = lazy(()=>import('../space/SpaceStage.jsx'));

function Photos() {
  const l = useStore((s) => s.venture?.listing);
  const photos = [...(l?.photos || []), ...(l?.areaPhotos || [])];
  if (!photos.length) return <div className="stage-empty">확보한 사진이 없습니다.</div>;
  return <div className="stage-photos">{photos.slice(0, 6).map((p, i) => <figure key={i} style={{ '--i': i }}><img src={p.url} alt={p.title || ''} /><figcaption>{p.kind === 'area' ? '주변 사진' : '현장 사진'} · {p.source}{p.license ? ` · ${p.license}` : ''}{p.takenAt ? ` · ${p.takenAt}` : ''}</figcaption></figure>)}</div>;
}

// 영상 무대: 공통 안내 영상은 자체 음성으로 한 번 재생하고 발표를 멈추면 함께 멈춘다. 트윈 영상은 소리 없이 반복한다.
function VideoStage({ stage }) {
  const playing = useStore((s) => s.player.playing); const open = useStore((s) => s.player.open); const muted = useStore((s) => s.player.muted); const beatKey = useStore((s) => s.player.beatKey);
  const ref = useRef(null);
  useEffect(() => { const v = ref.current; if (!v || !stage.audio) return; if (playing || !open) v.play().catch(() => {}); else v.pause(); }, [playing, open, stage.audio, beatKey]);
  return <div className="stage-video"><video ref={ref} key={stage.audio ? beatKey : stage.src} src={stage.src} autoPlay muted={!stage.audio || muted || !!window.__render} loop={!stage.audio} playsInline /><span className="mono cap">{stage.audio ? '모든 사업에 공통인 안내 영상(저장본)' : '디지털 트윈에서 렌더한 영상'}</span></div>;
}

// 저장 영상에서는 스크롤할 수 없으므로 자료 전체를 자막 위의 공간에 맞춘다.
function fitRecordedCard(stage) {
  const card = stage?.querySelector('.slide, .stage-video, .stage-photos');
  if (!card) return;
  const fit = () => {
    if (card.offsetHeight) card.style.scale = String(Math.min(1, stage.clientHeight / card.offsetHeight));
  };
  const observer = new ResizeObserver(fit);
  observer.observe(stage);
  observer.observe(card);
  fit();
  return () => observer.disconnect();
}

export default function Stage() {
  const stage = useStore((s) => s.stage);
  const playerOpen = useStore((s) => s.player.open);
  if (!stage) return null;
  const docked = dockedStage(stage, playerOpen);
  return (
    <div ref={window.__render || docked ? fitRecordedCard : undefined} className={'stage st-' + stage.type + (docked ? ' docked' : '')} key={(docked ? 'd' : '') + (stage.type === 'space' ? 'space' : stage.type + (stage.slide?.title || stage.id || ''))}>
      <button className="stage-close icon-btn" onClick={() => set({ stage: null })} title="닫기"><Icon n="close" /></button>
      {stage.type === 'slide' && <Slide slide={stage.slide} />}
      {stage.type === 'space' && <Suspense fallback={<div className="stage-empty" role="status">공간 자료 여는 중…</div>}><SpaceStage stage={stage} /></Suspense>}
      {stage.type === 'photos' && <Photos />}
      {stage.type === 'calc' && <div className="slide"><header className="slide-head"><span className="mono cap">RECALC</span><h4>조건을 바꿔 다시 계산한 결과</h4></header><CalcCard calc={stage.calc} /></div>}
      {stage.type === 'video' && <VideoStage stage={stage} />}
    </div>
  );
}
