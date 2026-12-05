import { useEffect, useState } from 'react';

export function usePhotoPair(venture, alt, concept, photoUrl, revision = 0) {
  const url = '/api/ventures/' + encodeURIComponent(venture.id) + '/photo-comparison';
  const key = JSON.stringify([venture.id, venture.planVersion, venture.updatedAt, alt.id, concept.id, photoUrl, revision]);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const abort = new AbortController();
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: abort.signal,
      body: JSON.stringify({ alternative_id: alt.id, concept_id: concept.id, photo_url: photoUrl })
    })
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw Error(data.error || '비교 사진을 불러오지 못했습니다.');
        return data;
      })
      .then((pair) => {
        if (!abort.signal.aborted) setResult({ key, pair });
      })
      .catch((e) => {
        if (!abort.signal.aborted) setResult({ key, error: e.message });
      });
    return () => abort.abort();
  }, [key, url, alt.id, concept.id, photoUrl]);
  return {
    url,
    pair: result?.key === key ? result.pair : null,
    error: result?.key === key ? result.error : '',
    publish: (pair) => setResult({ key, pair })
  };
}
