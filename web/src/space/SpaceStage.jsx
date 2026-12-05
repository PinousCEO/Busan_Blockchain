import { useEffect, useRef, useState } from 'react';
import { comparisonPhotos, isFacadePhoto } from '@shared/space-photos.js';
import { manwon } from '@shared/model.js';
import { set, useStore } from '../store.js';
import { Icon } from '../ui.jsx';
import { usePhotoPair } from './use-photo-pair.js';
import SpaceTwin, { SpacePreview } from './SpaceTwin.jsx';
import './space-studio.css';

function Wipe({ position, move }) {
  function drag(e) {
    const rect = e.currentTarget.parentElement.getBoundingClientRect();
    move(Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 100));
  }
  return (
    <div
      role="slider"
      tabIndex="0"
      className="studio-divider"
      aria-label="시공 전후 비교 경계"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={position}
      aria-valuetext={'시공 전 ' + position + '%'}
      style={{ '--split': position + '%' }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e);
      }}
      onPointerUp={e=>{
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          drag(e);
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 10 : 1;
        const n = {
          Home: 0,
          End: 100,
          ArrowLeft: position - step,
          ArrowDown: position - step,
          ArrowRight: position + step,
          ArrowUp: position + step
        }[e.key];
        if (n !== undefined) {
          e.preventDefault();
          move(Math.max(0, Math.min(100, n)));
        }
      }}
    >
      <span aria-hidden="true">
        <Icon n="back" s={14} />
        <Icon n="chevron" s={14} />
      </span>
    </div>
  );
}

function Studio({ venture, alt, concept, stage, presenting }) {
  const photos = comparisonPhotos(venture.listing);
  const photo = photos.find((p) => p.url === stage.photoUrl) || photos[0];
  const [view, setView] = useState(() => (stage.mode === 'current' ? 'before' : presenting ? 'after' : 'pair'));
  const [source, setSource] = useState('model'),
    [preset, setPreset] = useState(presenting ? 'iso' : isFacadePhoto(photo) ? 'front' : 'inside');
  const [split, setSplit] = useState(50),
    [reset, setReset] = useState(0),
    [staticView, setStaticView] = useState(false);
  const [hasPreview, setHasPreview] = useState(false);
  const [brokenPhoto, setBrokenPhoto] = useState(null);
  const first = useRef(true);
  const { pair } = usePhotoPair(venture, alt, concept, photo?.url);
  const photoMode = source === 'photo' && !!pair?.before_url;
  const actualView = photoMode && !pair.after_url ? 'before' : view;
  const surveyed = venture.listing?.floorplan;
  const before = photoMode
    ? pair.example
      ? '적용 전 · AI 예시'
      : '적용 전 · 현장 사진'
    : surveyed?.rooms?.length
      ? '적용 전 · 도면 구조'
      : '적용 전 · 빈 공간 가정';
  const after = '적용 후 · 가안';
  const area = surveyed?.areaM2 || venture.listing?.areaM2?.value || alt.assumptions?.areaM2;
  const basis = photoMode
    ? pair.example
      ? 'AI 예시 사진'
      : pair.after_url
        ? '현장 사진과 인테리어 가안'
        : '현장 원본 사진'
    : staticView
      ? hasPreview
        ? '저장된 3D 조감도'
        : 'WebGL 미지원 · 배치 평면'
      : surveyed?.rooms?.length
        ? surveyed.verified
          ? '실측 도면'
          : '등록 도면 · 실측 전'
        : '면적 기준 3D 예시';
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setView(stage.mode === 'current' ? 'before' : presenting ? 'after' : 'pair');
  }, [stage.mode, presenting]);
  useEffect(() => {
    if (presenting || window.__render) return;
    const url = new URL(location.href);
    url.searchParams.set('venture', venture.id);
    url.searchParams.set('tab', 'space');
    url.searchParams.set('alt', alt.id);
    url.searchParams.set('concept', concept.id);
    if (photo) url.searchParams.set('photo', photo.url);
    else url.searchParams.delete('photo');
    url.hash = 'compare-3d';
    history.replaceState(history.state, '', url);
    return () => {
      if (location.hash === '#compare-3d') history.replaceState(history.state, '', location.pathname + location.search);
    };
  }, [presenting, venture.id, alt.id, concept.id, photo?.url]);
  useEffect(() => {
    if (presenting) return;
    function esc(e) {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) set({ stage: null });
    }
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [presenting]);
  function choosePreset(id) {
    setPreset(id);
    setReset((n) => n + 1);
  }
  function changeView(id) {
    setView(id);
    if (id === 'wipe') setSplit(50);
  }
  const modelProps = { listing: venture.listing, alt, concept, view, split };
  return (
    <div className="stage-space space-studio">
      <header className="studio-heading">
        <h4>
          {concept.name} <span>공간 비교</span>
        </h4>
        <div className="seg-ctl studio-concepts" role="group" aria-label="인테리어 가안">
          {alt.concepts.map((c) => (
            <button
              key={c.id}
              className={concept.id === c.id ? 'on' : ''}
              aria-pressed={concept.id === c.id}
              onClick={() => set({ selectedConceptId: c.id, stage: { ...stage, conceptId: c.id } })}
            >
              {c.name}
            </button>
          ))}
        </div>
      </header>
      <div className="studio-tools">
        <div className="studio-modes" role="group" aria-label="공간 자료">
          <button aria-pressed={!photoMode} onClick={() => setSource('model')}>
            <Icon n="cube" s={16} />
            {staticView ? (hasPreview ? '3D 조감도' : '배치 평면') : '3D 공간'}
          </button>
          {pair?.before_url && (
            <button aria-pressed={photoMode} onClick={() => setSource('photo')}>
              <Icon n="camera" s={16} />
              사진
            </button>
          )}
        </div>
        {(!photoMode || pair.after_url) && (
          <div className="studio-views" role="group" aria-label="전후 보기 방식">
            {[
              ['pair', '나란히'],
              ['wipe', '겹쳐 보기'],
              ['before', '전'],
              ['after', '후']
            ].map(([k, l]) => (
              <button key={k} aria-pressed={actualView === k} onClick={() => changeView(k)}>
                {l}
              </button>
            ))}
          </div>
        )}
      </div>
      <div
        className={'studio-viewport ' + actualView}
        role="region"
        aria-label={photoMode ? '사진 전후 비교' : '매장 배치 전후 비교'}
        style={{ '--split': split + '%' }}
      >
        <div className={'studio-model' + (photoMode ? ' concealed' : '')} aria-hidden={!!photoMode}>
          {staticView ? (
            <SpacePreview {...modelProps} ventureId={venture.id} preview={pair?.model_preview} onFormat={setHasPreview} />
          ) : (
            <SpaceTwin
              {...modelProps}
              mode="compare"
              preset={preset}
              reset={reset}
              onUnavailable={window.__render ? undefined : setStaticView}
            />
          )}
        </div>
        {photoMode && (
          <div className={'studio-pictures photo ' + actualView}>
            {actualView !== 'after' && (
              <div>
                <img src={pair.before_url} alt={before} onError={() => setBrokenPhoto(pair.before_url)} />
              </div>
            )}
            {actualView !== 'before' && (
              <div className="proposed">
                <img
                  src={pair.after_url}
                  alt={concept.name + ' 적용 가안'}
                  onError={() => setBrokenPhoto(pair.after_url)}
                />
              </div>
            )}
            {(brokenPhoto === pair.before_url || (brokenPhoto && brokenPhoto === pair.after_url)) && (
              <p className="studio-image-error" role="alert">
                사진을 불러오지 못했습니다.
              </p>
            )}
          </div>
        )}
        <div className="studio-tags" aria-hidden="true">
          {actualView !== 'after' && (actualView !== 'wipe' || split > 10) && <span>{before}</span>}
          {actualView !== 'before' && (actualView !== 'wipe' || split < 90) && <span className="proposed">{after}</span>}
        </div>
        {actualView === 'wipe' && <Wipe position={split} move={setSplit} />}
      </div>
      <div className="studio-bottom">
        {!photoMode && !staticView && (
          <div className="studio-camera" role="group" aria-label="카메라 시점">
            {[
              ['inside', '입구'],
              ['iso', '조감'],
              ['detail', '집기 가까이'],
              ['top', '평면'],
              ['front', '외관']
            ].map(([k, l]) => (
              <button key={k} aria-pressed={preset === k} onClick={() => choosePreset(k)}>
                {l}
              </button>
            ))}
          </div>
        )}
        <span className="studio-basis">
          {basis}
          {area ? ' · ' + area + '㎡' : ''}{' '}
          {!photoMode && !staticView && (
            <a href="/space-materials/credits.html" target="_blank" rel="noreferrer">
              소재 출처
            </a>
          )}
        </span>
      </div>
      <footer>
        <dl>
          <div>
            <dt>인테리어 예상 비용</dt>
            <dd>{manwon(concept.interior)}</dd>
          </div>
          <div>
            <dt>모집 목표</dt>
            <dd>{!presenting && venture.active?.alternativeId === alt.id && venture.active?.conceptId === concept.id
              ? <a className="studio-escrow" href={'/?venture=' + encodeURIComponent(venture.id) + '&tab=invest#escrow'}>{manwon(concept.target)} · 사업 금고 ↗</a>
              : manwon(concept.target)}</dd>
          </div>
          <div>
            <dt>추천 가안 대비</dt>
            <dd>
              {concept.deltaTarget === 0
                ? '기준'
                : (concept.deltaTarget > 0 ? '+' : '−') + manwon(Math.abs(concept.deltaTarget))}
            </dd>
          </div>
        </dl>
      </footer>
    </div>
  );
}

export default function SpaceStage({ stage }) {
  const v = useStore((s) => s.venture),
    presenting = useStore((s) => s.player.open);
  const alt =
    v?.plan?.alternatives?.find((a) => a.id === (stage.altId || v.plan.recommendedId)) || v?.plan?.alternatives?.[0];
  const concept =
    alt?.concepts?.find((c) => c.id === stage.conceptId) ||
    alt?.concepts?.find((c) => c.id === alt.recommendedConceptId) ||
    alt?.concepts?.[0];
  return concept ? <Studio key={v.id + '/' + alt.id} venture={v} {...{ alt, concept, stage, presenting }} /> : null;
}
