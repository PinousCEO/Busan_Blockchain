// 후보 공간: 반경 300m 상권과 업종 적합도 상위 3개(상가정보·인구·OSM으로 계산한 상대 지수)
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Sheet, Skeleton } from '../ui.jsx';
import './listing-insight.css';

const fmt = (n) => (n ?? 0).toLocaleString('ko-KR');

export default function ListingInsight({ listingId }) {
  const [data, setData] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setData(null); setError('');
    api(`/api/listings/${listingId}/screening`).then((d) => live && setData(d), (e) => live && setError(e.message));
    return () => { live = false; };
  }, [listingId]);
  if (error) return <Sheet no="02" label="주변 상권"><p className="note">상권 자료를 불러오지 못했습니다. {error}</p></Sheet>;
  if (!data) return <Sheet no="02" label="주변 상권 · 반경 300m"><Skeleton rows={4} /></Sheet>;
  const { area, types, population } = data;
  const stations = area.facilities?.station?.nearest?.[0];
  const subs = [...area.foodBySub, ...area.nonFoodBySub].sort((a, b) => b.count - a.count).slice(0, 6);
  return <>
    <Sheet no="02" label="주변 상권 · 반경 300m">
      <div className="li-stats">
        <div><span>등록 업소</span><b>{fmt(area.totals.stores)}</b></div>
        <div><span>음식점</span><b>{fmt(area.totals.food)}</b></div>
        {population && <div><span>{(population.dong || '행정동').split(' ').pop()} 인구</span><b>{fmt(population.population)}</b></div>}
        {population?.households != null && <div><span>세대</span><b>{fmt(population.households)}</b></div>}
      </div>
      {subs.length > 0 && <ul className="li-subs">{subs.map((s) => <li key={s.name}><span>{s.name}</span><b>{s.count}</b></li>)}</ul>}
      {stations && <p className="li-note">가까운 역 · {stations.name} {stations.d}m</p>}
      <p className="li-src">{area.source?.title} · {area.source?.baseDate} 기준</p>
    </Sheet>
    <Sheet no="03" label="이 자리에 맞는 업종" title={types[0] ? `${types[0].name} · ${types[0].fitLabel}` : null}>
      {data.pending && <p className="li-note">주변 시설·영업시간 자료(OpenStreetMap)를 받는 중입니다. 잠시 뒤 이 후보지를 다시 열면 업종 적합도가 표시됩니다.</p>}
      <ol className="li-types">{types.map((t, i) => <li key={t.typeId}>
        <div className="li-type-head"><span className="li-rank">{i + 1}</span><b>{t.name}</b><em className={'li-fit ' + (t.fitLabel === '양호' ? 'good' : t.fitLabel === '보통' ? 'mid' : 'low')}>{t.fitLabel} {t.fitIndex}</em></div>
        <div className="li-bar"><i style={{ width: `${t.fitIndex}%` }} /></div>
        <p>300m 안 같은 업종 {t.competitors300}곳{t.nearest ? ` · 가장 가까운 곳 ${t.nearest.name} ${t.nearest.d}m` : ''} · {t.floorNote}</p>
      </li>)}</ol>
      {data.guidance && <p className="li-note warn">{data.guidance}</p>}
      {types.length > 0 && <p className="li-src">적합 지수는 후보지끼리 비교하는 상대 값이며 매출 예측이 아닙니다.</p>}
    </Sheet>
  </>;
}
