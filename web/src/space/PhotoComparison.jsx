import { useEffect, useState } from 'react';
import { comparisonPhotos, isFacadePhoto, demoPhoto } from '@shared/space-photos.js';
import { api, post } from '../api.js';
import { loadVenture } from '../actions.js';
import { useStore } from '../store.js';
import { Sheet } from '../ui.jsx';
import './photo-comparison.css';

function ComparisonView({ venture, alt, concept, photo, onOpen }) {
  const [wall, setWall] = useState(['front', 'back', 'left', 'right'].includes(photo.wall) ? photo.wall : 'back');
  const [position, setPosition] = useState(50);
  const [aspect, setAspect] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!aspect) return;
    const abort = new AbortController();
    setResult(null); setError('');
    fetch('/api/ventures/' + encodeURIComponent(venture.id) + '/photo-comparison', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: abort.signal,
      body: JSON.stringify({ alternative_id: alt.id, concept_id: concept.id, photo_url: photo.url, wall, aspect_ratio: aspect })
    }).then(async response => {
      const body = await response.json();
      if (!response.ok || !body.available) throw Error(body.error || body.reason || '비교 이미지를 만들지 못했습니다.');
      if (!abort.signal.aborted) setResult(body);
    }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [venture.id, venture.planVersion, venture.updatedAt, alt.id, concept.id, photo.url, wall, aspect, retry]);
  return <>
    {!isFacadePhoto(photo) && <label>사진에 보이는 벽 <select value={wall} onChange={e => setWall(e.target.value)}>
      <option value="back">안쪽 벽</option><option value="front">출입구 쪽</option><option value="left">왼쪽 벽</option><option value="right">오른쪽 벽</option>
    </select></label>}
    <div className="photo-wipe" style={{ '--split': position + '%' }}>
      <img key={retry} src={photo.url} alt="매물 현장 원본" onLoad={e => setAspect(e.target.naturalWidth / e.target.naturalHeight)}
        onError={() => setError('원본 사진을 불러오지 못했습니다.')} />
      {result && <><img className="photo-overlay" src={result.overlay_url} alt={concept.name + ' 예상 집기 배치'} onError={() => setError('배치 이미지를 불러오지 못했습니다.')} />
        <i aria-hidden="true" /><span>{photo === demoPhoto ? '예시 원본' : '현장'}</span><span>가안</span>
        <input type="range" min="0" max="100" value={position} aria-label="현장 사진과 가안 비교 경계" onChange={e => setPosition(Number(e.target.value))} /></>}
    </div>
    {error ? <p role="alert">{error} <button onClick={() => { setError(''); setRetry(n => n + 1); }}>다시 시도</button></p>
      : !result ? <p role="status">사진과 배치를 불러오는 중…</p>
      : <p className="note">{result.plan_source} · 촬영 위치를 추정해 {isFacadePhoto(photo) ? '간판·파사드' : '집기'}를 겹친 예상 모습입니다.</p>}
    {photo === demoPhoto ? <small>예시 사진에 3D 집기를 합성했습니다. <a href={demoPhoto.page} target="_blank" rel="noreferrer">Nicholas Eckhart</a> · <a href="https://creativecommons.org/licenses/by/2.0/" target="_blank" rel="noreferrer">CC BY 2.0</a></small> : photo.source && <small>사진 출처 · {photo.source}</small>}
    <div className="link-row">
      <button className="btn sm" onClick={() => onOpen(concept.id)}>같은 가안의 3D 배치 보기</button>
      {result && <a className="link" href={result.after_url} target="_blank" rel="noreferrer">예상 이미지 크게 보기</a>}
    </div>
  </>;
}

export default function PhotoComparison({ venture, alt, base, onOpen }) {
  const photos = comparisonPhotos(venture.listing);
  const [url, setUrl] = useState('');
  const [conceptId, setConceptId] = useState(alt.selectedConceptId || base?.id);
  const me = useStore(s => s.me);
  const canUpload = me?.role === 'admin' || me?.roles?.some(r => r.ventureId === venture.id && r.role === 'field');
  const [saving, setSaving] = useState(false), [notice, setNotice] = useState('');
  const [kind, setKind] = useState('interior');
  async function registerPhoto(file) {
    if (!file || saving) return;
    setSaving(true); setNotice('');
    try {
      const form = new FormData();
      form.append('photos', file);
      const uploaded = await api('/api/uploads', { method: 'POST', form });
      const added = uploaded.photos?.[0];
      if (!added) throw Error('JPG, PNG, WebP 사진을 선택하세요.');
      await post('/api/listings/' + encodeURIComponent(venture.listing.id) + '/field', { photos: [{ url: added.url, kind }] });
      await loadVenture(venture.id);
      setUrl(added.url); setNotice('현장 사진을 등록했습니다.');
    } catch (e) { setNotice(e.message); }
    finally { setSaving(false); }
  }
  const photo = photos.find(p => p.url === url) || photos[0] || demoPhoto;
  const concept = alt.concepts.find(c => c.id === conceptId) || base;
  if (!photo || !concept) return null;
  return <Sheet label="현장 사진과 예상 배치">
    <div className="photo-compare">
      {photo === demoPhoto && <p className="note">이 매물의 현장 사진이 없어 예시 점포 사진으로 배치를 보여줍니다.</p>}
      {canUpload && <details><summary>이 매물에 현장 사진 등록</summary>
        <label>사진 종류 <select value={kind} disabled={saving} onChange={e => setKind(e.target.value)}><option value="interior">내부</option><option value="exterior">외관</option></select></label>
        <label>현장 사진 <input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving}
          onChange={e => { const file = e.target.files[0]; e.target.value = ''; registerPhoto(file); }} /></label>
        <small role="status">{saving ? '등록 중…' : notice}</small></details>}
      {photos.length > 1 && <label>현장 사진 <select value={photo.url} onChange={e => setUrl(e.target.value)}>
        {photos.map((p, i) => <option key={i} value={p.url}>사진 {i + 1} {p.shows || ''}</option>)}
      </select></label>}
      <label>인테리어 가안 <select value={concept.id} onChange={e => setConceptId(e.target.value)}>
        {alt.concepts.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      <ComparisonView key={photo.url + '/' + concept.id} {...{ venture, alt, concept, photo, onOpen }} />
    </div>
  </Sheet>;
}

