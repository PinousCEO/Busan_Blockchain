// 지도 위 중앙 무대: 슬라이드 · 3D 매장 · 영상 · 사진 · 재계산 결과
import { useEffect, useRef, useState } from 'react';
import { useStore, set } from '../store.js';
import { Icon, Tag } from '../ui.jsx';
import Slide, { CalcCard } from './Slides.jsx';
import SpaceTwin, { SpacePreview } from '../space/SpaceTwin.jsx';
import { manwon } from '@shared/model.js';

function SpaceStage({ stage }) {
  const v = useStore((s) => s.venture);
  const [mode, setMode] = useState(null);
  const [preset, setPreset] = useState('iso');
  const [staticView, setStaticView] = useState(false);
  useEffect(() => { setMode(null); setPreset('iso'); }, [stage.altId, stage.mode]);
  useEffect(() => { setMode(null); }, [stage.conceptId]);
  if (!v?.plan) return null;
  const alt = v.plan.alternatives.find((a) => a.id === (stage.altId || v.plan.recommendedId)) || v.plan.alternatives[0];
  const hasPlan = !!v.listing?.floorplan?.rooms?.length;
  const m = hasPlan ? mode || stage.mode || 'concept' : 'concept';
  const concept = alt.concepts.find((c) => c.id === stage.conceptId) || alt.concepts.find((c) => c.id === alt.recommendedConceptId) || alt.concepts[0];
  const preview = '/media/gen/' + encodeURIComponent(v.id) + '/space-' + (m === 'current' ? 'current-cur' : 'concept-' + encodeURIComponent(concept.id)) + '-iso.png';
  return (
    <div className="stage-space">
      <header>
        <h4>{m === 'current' ? '현재 공간 · 3D 구조' : `${concept.name} · 3D 배치`}</h4>
        <div className="seg-ctl">
          {hasPlan && <button className={m === 'current' ? 'on' : ''} onClick={() => setMode('current')}>현재</button>}
          {alt.concepts.map((c) => <button key={c.id} className={m === 'concept' && concept.id === c.id ? 'on' : ''} onClick={() => { setMode('concept'); set({ selectedConceptId: c.id, stage: { ...stage, mode: 'concept', conceptId: c.id } }); }}>{c.name}</button>)}
        </div>
        {!staticView && <div className="seg-ctl sm">{[['iso', '조감'], ['front', '정면'], ['inside', '내부'], ['top', '평면']].map(([k, l]) => <button key={k} className={preset === k ? 'on' : ''} onClick={() => setPreset(k)}>{l}</button>)}</div>}
      </header>
      {staticView
        ? <SpacePreview key={preview} url={preview} listing={v.listing} alt={alt} concept={m === 'concept' ? concept : null} label={m === 'current' ? '현재 공간' : concept.name} />
        : <SpaceTwin listing={v.listing} alt={alt} concept={concept} mode={m} preset={preset} onUnavailable={window.__render ? undefined : setStaticView} />}
      <footer>
        {m === 'concept' ? (
          <><p>{concept.mood}</p><dl><div><dt>인테리어 비용</dt><dd className="num">{manwon(concept.interior)}</dd></div><div><dt>이 가안의 모집 목표</dt><dd className="num">{manwon(concept.target)}</dd></div><div><dt>추천 가안 대비</dt><dd className="num">{concept.deltaTarget === 0 ? '기준' : `${concept.deltaTarget > 0 ? '+' : '−'}${manwon(Math.abs(concept.deltaTarget))}`}</dd></div></dl>
          </>
        ) : (
          <><p>{v.listing.floorplan ? `등록된 2D 도면(${v.listing.floorplan.source})을 벽으로 세운 구조입니다.` : '매장 면적을 기준으로 그린 직사각형 가안입니다.'}</p>
            <Tag tone="warn">현장 상태: {v.listing.status.condition.label}</Tag></>
        )}
      </footer>
    </div>
  );
}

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
  if (!stage) return null;
  return (
    <div ref={window.__render ? fitRecordedCard : undefined} className={'stage st-' + stage.type} key={stage.type === 'space' ? 'space' : stage.type + (stage.slide?.title || stage.id || '')}>
      <button className="stage-close icon-btn" onClick={() => set({ stage: null })} title="닫기"><Icon n="close" /></button>
      {stage.type === 'slide' && <Slide slide={stage.slide} />}
      {stage.type === 'space' && <SpaceStage stage={stage} />}
      {stage.type === 'photos' && <Photos />}
      {stage.type === 'calc' && <div className="slide"><header className="slide-head"><span className="mono cap">RECALC</span><h4>조건을 바꿔 다시 계산한 결과</h4></header><CalcCard calc={stage.calc} /></div>}
      {stage.type === 'video' && <VideoStage stage={stage} />}
    </div>
  );
}
