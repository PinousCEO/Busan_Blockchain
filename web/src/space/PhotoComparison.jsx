import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { comparisonPhotos } from '@shared/space-photos.js';
import { api, post } from '../api.js';
import { loadVenture } from '../actions.js';
import { get, set, useStore } from '../store.js';
import { Icon } from '../ui.jsx';
import './photo-comparison.css';

async function upload(file) {
  const form = new FormData();
  form.append('photos', file);
  const response = await api('/api/uploads', { method: 'POST', form });
  const url = response.photos?.[0]?.url;
  if (!url) throw Error('JPG, PNG, WebP 사진을 선택하세요.');
  return url;
}

function CompareFrame({ before, after, example, name, position, onMove, onRatio }) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  return <div className="space-frame" style={{ '--split': position + '%' }}>
    <img className="space-before" src={before} alt={example ? '입구에서 바라본 예시 빈 점포' : '인테리어 적용 전 현장 사진'}
      onLoad={e => onRatio(e.target.naturalWidth / e.target.naturalHeight)} onError={() => setFailed(true)} />
    {after && <img className="space-after" src={after} alt={name + ' 인테리어 예상 모습'} onLoad={() => setReady(true)} onError={() => setFailed(true)} />}
    {failed ? <span className="frame-error" role="alert">사진을 불러오지 못했습니다.</span> : ready && <>
      {position > 15 && <span className="frame-tag original">{example ? 'AI 예시 원본' : '현장 원본'}</span>}
      {position < 85 && <span className="frame-tag proposed">인테리어 가안</span>}
      <span className="frame-divider" aria-hidden="true"><i><Icon n="back" s={14} /><Icon n="chevron" s={14} /></i></span>
      <input type="range" min="0" max="100" step="1" value={position} onChange={e => onMove(Number(e.target.value))}
        aria-label="원본과 인테리어 가안 비교 경계" aria-valuetext={'원본 ' + position + '%'} />
    </>}
  </div>;
}

function Views({ position, setPosition, onOpen }) {
  return <div className="space-controls">
    <div className="space-views" role="group" aria-label="사진 보기 방식">
      {[[100,'원본'], [50,'비교'], [0,'가안']].map(([value, label]) =>
        <button key={value} type="button" aria-pressed={value === 50 ? position > 0 && position < 100 : position === value}
          onClick={() => setPosition(value)}>{label}</button>)}
    </div>
    <button type="button" className="space-model-link" onClick={onOpen}><Icon n="cube" s={17} />3D 배치 보기</button>
  </div>;
}

function LargeView({ children, close, concept, choices, onSelect }) {
  const dialog = useRef(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog className="space-lightbox" ref={dialog} aria-label={concept.name + ' 전후 비교'} onCancel={e => { e.preventDefault(); close(); }}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="space-lightbox-body">
      <header><h2>{choices.length > 1 ? <select aria-label="확대 화면 인테리어 가안" value={concept.id} onChange={e => onSelect(e.target.value)}>
        {choices.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select> : concept.name}</h2>
        <button className="space-close" autoFocus aria-label="확대 보기 닫기" onClick={close}><Icon n="close" s={20} /></button></header>
      {children}
    </div>
  </dialog>;
}

function Pair({ venture, alt, concept, photo, canEdit, onOpen, onSelect, picker }) {
  const [pair, setPair] = useState(null), [draft, setDraft] = useState(null);
  const [position, setPosition] = useState(26), [large, setLarge] = useState(false), [ratio, setRatio] = useState(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(''), [retry, setRetry] = useState(0);
  const url = '/api/ventures/' + encodeURIComponent(venture.id) + '/photo-comparison';
  const selected = { alternative_id: alt.id, concept_id: concept.id, photo_url: photo?.url };
  useEffect(() => {
    const abort = new AbortController();
    setError(''); setDraft(null); setPair(null);
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ alternative_id: alt.id, concept_id: concept.id, photo_url: photo?.url }), signal: abort.signal })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw Error(data.error || '비교 사진 조회에 실패했습니다.');
        if (!abort.signal.aborted) setPair(data);
      }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [url, alt.id, concept.id, photo?.url, venture.planVersion, venture.updatedAt, retry]);
  async function edit(action, file) {
    if (busy || !pair) return;
    setBusy(action); setError('');
    const params = { ...selected, aspect_ratio: ratio, comparison_key: pair.comparison_key };
    try {
      if (action === 'prepare') {
        const result = await post(url + '/prepare', { ...params, regenerate: !!draft });
        setDraft(result.url); setPosition(50);
      } else if (action === 'upload') {
        setDraft(await upload(file)); setPosition(50);
      } else {
        const result = await post(url + '/publish', { ...params, after_url: draft });
        setPair(result); setDraft(null);
      }
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  }
  const after = draft || pair?.after_url;
  useEffect(() => {
    if (pair?.before_url && location.hash === '#compare') setLarge(true);
  }, [pair?.before_url]);
  const expand = () => {
    const link = new URL(location.href);
    link.searchParams.set('venture', venture.id); link.searchParams.set('tab', 'space');
    link.searchParams.set('alt', alt.id); link.searchParams.set('concept', concept.id);
    if (photo) link.searchParams.set('photo', photo.url); else link.searchParams.delete('photo');
    link.hash = 'compare'; history.replaceState(history.state, '', link);
    setLarge(true);
  };
  const close = () => {
    if (location.hash === '#compare') history.replaceState(history.state, '', location.pathname + location.search);
    setLarge(false);
  };
  const openModel = () => { close(); onOpen(concept.id); };
  const frame = pair?.before_url && <CompareFrame key={pair.before_url + (after || '')} before={pair.before_url} after={after}
    name={concept.name} example={pair.example} position={position} onMove={setPosition} onRatio={setRatio} />;
  const controls = after ? <Views position={position} setPosition={setPosition} onOpen={openModel} /> :
    <button className="space-model-link solo" onClick={openModel}><Icon n="cube" s={17} />이 가안의 3D 배치 보기</button>;
  const note = pair?.example ? '현장 사진 미등록 · 면적과 3D 배치를 바탕으로 만든 AI 예시입니다.'
    : draft ? '공개 전 미리보기 · 원본의 문·창 위치와 3D 가구 배치를 확인하세요.'
    : after ? '현장 원본과 선택한 3D 배치를 바탕으로 만든 예상 모습입니다.' : pair?.reason;
  return <>
    <div className="space-comparison-title"><h3>인테리어 전후 비교</h3>
      {after && <button className="space-expand" onClick={expand}><Icon n="ext" s={14} />크게 보기</button>}</div>
    {picker}
    {frame}
    {pair ? <>{controls}<p className="space-photo-note">{note}</p></> : !error && <p role="status">비교 사진을 불러오는 중…</p>}
    {error && <p className="space-photo-error" role="alert">{error} {!pair && <button onClick={() => setRetry(n => n + 1)}>다시 시도</button>}</p>}
    {canEdit && photo && pair && <details className="space-edit"><summary>예상 이미지 제작·등록</summary>
      <p>원본과 같은 구도로 제작한 이미지를 올려 배치를 확인한 뒤 공개하세요.</p>
      {pair.can_generate && <button className="btn sm" disabled={!!busy} onClick={() => edit('prepare')}>{busy === 'prepare' ? '원본과 3D 배치로 생성 중…' : draft ? '가안 다시 생성' : '원본과 3D 배치로 생성'}</button>}
      <label>제작한 이미지 선택<input type="file" accept="image/jpeg,image/png,image/webp" disabled={!!busy}
        onChange={e => { const file = e.target.files[0]; e.target.value = ''; if (file) edit('upload', file); }} /></label>
      {draft && <div><button className="btn sm" disabled={!!busy} onClick={() => edit('publish')}>확인한 이미지 공개</button>
        <button className="btn sm" disabled={!!busy} onClick={() => setDraft(null)}>취소</button></div>}
    </details>}
    {large && pair?.before_url && <LargeView concept={concept} choices={alt.concepts} onSelect={onSelect} close={close}>
      <div className="space-lightbox-frame" style={{ '--photo-ar': ratio || pair?.aspect_ratio || 1.5 }}>{frame}</div>
      {controls}<p className="space-photo-note">{note}</p>
    </LargeView>}
  </>;
}

export default function PhotoComparison({ venture, alt, base, onOpen }) {
  const photos = comparisonPhotos(venture.listing);
  const [url, setUrl] = useState(() => {
    const q = new URLSearchParams(location.search);
    return q.get('venture') === venture.id && q.get('tab') === 'space' ? q.get('photo') || '' : '';
  });
  const cid = useStore(s => s.selectedConceptId);
  const me = useStore(s => s.me);
  const canEdit = me?.role === 'admin' || me?.roles?.some(r => r.ventureId === venture.id && r.role === 'field');
  const [saving, setSaving] = useState(false), [notice, setNotice] = useState(''), [kind, setKind] = useState('interior');
  const photo = photos.find(p => p.url === url) || photos[0];
  const concept = alt.concepts.find(c => c.id === (cid || alt.selectedConceptId)) || base;
  if (!concept) return null;
  function selectConcept(id) {
    const stage = get().stage;
    const modelOpen = stage?.type === 'space' && (stage.altId || venture.plan.recommendedId) === alt.id;
    if (location.hash === '#compare') {
      const link = new URL(location.href);
      link.searchParams.set('concept', id); history.replaceState(history.state, '', link);
    }
    set({ selectedConceptId: id, ...(modelOpen ? { stage: { ...stage, mode: 'concept', conceptId: id } } : {}) });
  }
  async function addOriginal(file) {
    if (!file || saving) return;
    setSaving(true); setNotice('');
    try {
      const added = await upload(file);
      await post('/api/listings/' + encodeURIComponent(venture.listing.id) + '/field', { photos: [{ url: added, kind }] });
      await loadVenture(venture.id); setUrl(added); setNotice('현장 사진을 등록했습니다.');
    } catch (e) { setNotice(e.message); } finally { setSaving(false); }
  }
  const picker = <div className="space-pickers">
    {photos.length > 1 && <label>사진<select aria-label="현장 사진" value={photo.url} onChange={e => setUrl(e.target.value)}>
      {photos.map((p, i) => <option key={p.url} value={p.url}>사진 {i + 1} {p.shows || ''}</option>)}</select></label>}
    <label>가안<select aria-label="인테리어 가안" value={concept.id} onChange={e => selectConcept(e.target.value)}>
      {alt.concepts.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
  </div>;
  return <section className="sheet-sec photo-section" aria-label="인테리어 전후 비교">
    <Pair key={[venture.planVersion, photo?.url, concept.id].join('/')} {...{venture, alt, concept, photo, canEdit, onOpen, picker}} onSelect={selectConcept} />
    {canEdit && <details className="space-edit"><summary>현장 원본 사진 등록</summary>
      <label>촬영 위치<select value={kind} disabled={saving} onChange={e => setKind(e.target.value)}><option value="interior">매장 내부</option><option value="exterior">매장 외관</option></select></label>
      <input type="file" aria-label="현장 원본 사진" accept="image/jpeg,image/png,image/webp" disabled={saving}
        onChange={e => { const f = e.target.files[0]; e.target.value = ''; addOriginal(f); }} />
      <small role="status">{saving ? '등록 중…' : notice}</small>
    </details>}
  </section>;
}
