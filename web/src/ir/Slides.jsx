// IR 슬라이드(화면용). 같은 자료로 PPT도 만든다(server/lib/deck.js).
import { manwon, profitLabel, won } from '@shared/model.js';
import { M, Tag } from '../ui.jsx';

const Row = ({ label, v, strong, note, i = 0, sign }) => (
  <div className={'sl-row' + (strong ? ' strong' : '')} style={{ '--i': i }}>
    <span>{label}{note && <em>{note}</em>}</span><b className="num">{sign}{manwon(v)}</b>
  </div>
);

function Budget({ s }) {
  const max = s.target;
  return (
    <div className="sl-budget">
      <div className="sl-cols">
        <div><h5>예상 설립비</h5>{s.setupItems.map((x, i) => <Row key={x.code} label={x.label} v={x.amount} i={i} note={s.flags?.[x.code] === 'assumed' ? '가정' : null} />)}<Row label="설립비 합계" v={s.setup} strong i={6} /></div>
        <div><h5>초기 운영자금</h5>{s.opexItems.filter((x) => x.amount > 0).map((x, i) => <Row key={x.code} label={x.label} v={x.amount} i={i + 2} />)}<Row label="운영자금 합계" v={s.opex} strong i={9} /></div>
      </div>
      <div className="sl-stack">
        {[['예상 설립비', s.setup, 'a'], ['초기 운영자금', s.opex, 'b'], ['예비비 30%', s.reserve, 'c']].map(([l, v, k], i) => (
          <div key={k} className={'seg ' + k} style={{ '--w': `${(v / max) * 100}%`, '--i': i }}><span>{l}</span><b className="num">{manwon(v)}</b></div>
        ))}
      </div>
      <div className="sl-total"><span className="mono">{s.formula}</span><b className="num">{manwon(s.target)}</b></div>
      {s.rentNote && <p className="sl-note">임대 조건: {s.rentNote}</p>}
    </div>
  );
}

function Compare({ s }) {
  const maxT = Math.max(...s.rows.map((r) => r.target));
  return (
    <div className="sl-compare">
      {s.rows.map((r, i) => (
        <div key={r.id} className={'cmp' + (r.id === s.recommendedId ? ' rec' : '')} style={{ '--i': i }}>
          <header>{r.id === s.recommendedId && <Tag tone="accent">AI 추천</Tag>}<h5>{r.name.replace(/\(가제\)/g, '')}</h5><span>{r.type}</span></header>
          <p className="cmp-benefit">{r.tagline || r.pros?.[0]}</p>
          <div className="cmp-bar"><i style={{ '--w': `${(r.target / maxT) * 100}%` }} /></div>
          <dl>
            <div><dt>모집 목표</dt><dd className="num">{manwon(r.target)}</dd></div>
            <div><dt>월 매출(가정)</dt><dd className="num">{manwon(r.revenue)}</dd></div>
            <div><dt>월 손익(가정)</dt><dd className={'num ' + (r.profit < 0 ? 'neg' : '')}>{manwon(r.profit)}</dd></div>
            <div><dt>손익분기</dt><dd className="num">{r.bep == null ? '도달 불가' : `하루 ${r.bep}건`}</dd></div>
          </dl>
        </div>
      ))}
    </div>
  );
}

function Monthly({ s }) {
  const max = s.revenue || 1;
  const rows = [['월 매출', s.revenue, 'rev'], ['재료·상품 원가', s.cogs, 'cost'], ['카드 수수료', s.fee, 'cost'], ...s.fixedItems.map((x) => [x.label, x.amount, 'cost']), ['월 손익', s.profit, s.profit < 0 ? 'neg' : 'pro']];
  return (
    <div className="sl-monthly">
      <p className="sl-assume mono">하루 결제 {s.visitors}건 × 객단가 {s.ticket.toLocaleString('ko-KR')}원 × 월 {s.openDays}일 — 가정값</p>
      <div className="wf">{rows.map(([l, v, k], i) => <div key={l} className={'wf-row ' + k} style={{ '--i': i }}><span>{l}</span><i style={{ '--w': `${(Math.abs(v) / max) * 100}%` }} /><b className="num">{k === 'cost' || k === 'neg' ? '−' : ''}{manwon(Math.abs(v))}</b></div>)}</div>
      <div className="sl-kpis">
        <div><span>손익분기 결제 건수</span><b className="num">{s.bepVisitors == null ? '도달 불가' : `하루 ${s.bepVisitors}건`}</b></div>
        <div><span>손익분기 매출</span><b className="num">{manwon(s.bepRevenue)}</b></div>
        <div><span>투입 자금 회수</span><b className="num">{s.payback ? `${s.payback}개월` : '흑자 아님'}</b></div>
      </div>
      <table className="sl-sens"><thead><tr><th>하루 결제 건수</th>{s.sens.map((x) => <th key={x.dailyVisitors} className="num">{x.dailyVisitors}건</th>)}</tr></thead>
        <tbody><tr><td>월 손익</td>{s.sens.map((x) => <td key={x.dailyVisitors} className={'num ' + (x.monthlyProfit < 0 ? 'neg' : '')}>{manwon(x.monthlyProfit)}</td>)}</tr></tbody></table>
    </div>
  );
}

const Interior = ({ s }) => (
  <div className="sl-interior">
    {s.concepts.map((c, i) => (
      <div key={c.id} className={'ic-card' + (c.recommended ? ' rec' : '')} style={{ '--i': i }}>
        <div className="swatches">{Object.values(c.palette).map((h, j) => <i key={j} style={{ background: h }} />)}</div>
        <header><h5>{c.name}</h5>{c.recommended && <Tag tone="accent">AI 추천</Tag>}</header>
        <p>{c.mood}</p>
        <dl><div><dt>인테리어</dt><dd className="num">{manwon(c.interior)}</dd></div><div><dt>모집 목표</dt><dd className="num">{manwon(c.target)}</dd></div>
          <div><dt>추천안 대비</dt><dd className="num">{c.deltaTarget === 0 ? '기준' : `${c.deltaTarget > 0 ? '+' : '−'}${manwon(Math.abs(c.deltaTarget))}`}</dd></div></dl>
        <small>{c.materials}</small>
      </div>
    ))}
  </div>
);

const Site = ({ s }) => (
  <div className="sl-site">
    <h4>{s.name}</h4><p className="mono">{s.address} <em>({s.addressBasis})</em></p>
    <div className="status-grid">{s.status.map((x, i) => <div key={x.label} className={['confirmed_vacant', 'confirmed', 'field', 'listed'].includes(x.state) ? 'ok' : x.state === 'evidence' ? 'est' : ''} style={{ '--i': i }}><span>{x.label}</span><b>{x.value}</b>{x.basis && <small>{x.basis}</small>}</div>)}</div>
    <ul className="ev">{s.evidence.map((e, i) => <li key={i} style={{ '--i': i + 5 }}>{e.text}<small>{e.source}{e.date ? ` · ${e.date}` : ''}</small></li>)}</ul>
  </div>
);

const Thesis = ({ s }) => (
  <div className="sl-thesis">
    <div><h5><i className="dot fact" />확인한 사실</h5><ul>{s.facts.map((f, i) => <li key={i} style={{ '--i': i }}>{f}</li>)}</ul></div>
    <div><h5><i className="dot hyp" />AI의 가설 — 확인 필요</h5><ul>{s.hypotheses.map((h, i) => <li key={i} style={{ '--i': i + 3 }}>{h.claim}<small>확인 방법: {h.howToVerify}</small></li>)}</ul></div>
  </div>
);

export function DemandNumbers({ s }) {
  const low = s.scenarios[0];
  return <div className="demand-numbers">
    <div className="demand-pair">{[[s.daily, s.profit, '기본 가정'], [low.dailyVisitors, low.monthlyProfit, '수요 하락 가정']].map(([count, profit, label]) =>
      <div key={label}><span>{label} · 하루 {count}건</span><b className={profit < 0 ? 'loss' : ''}>월 {profitLabel(profit)}</b></div>)}</div>
    <p>손익분기 <strong>{s.breakEven == null ? '도달 불가' : '하루 ' + s.breakEven + '건'}</strong> · 객단가 {won(s.ticket)} · 월 {s.openDays}일 영업</p>
  </div>;
}
const Decision = ({ s }) => <div className="sl-decision">
  <p>모집 목표 <strong>{manwon(s.target)}</strong></p>
  <DemandNumbers s={s} />
  <h5>발표 시점의 시범 판매</h5>
  <p>{s.days ? `${s.firstDay} ~ ${s.lastDay} 중 기록 ${s.days}일 · 실제 결제 ${s.paid}건 · 미결제 예약 ${s.reserved}건` : '등록된 시범 판매 기록이 없습니다.'}</p>
</div>;
const Pitch = ({ s }) => (
  <div className="sl-pitch">
    <p className="pt-head">{s.headline}</p>
    <p className="pt-line">{s.oneLine}</p>
    <ol className="pt-reasons">{s.reasons.map((r, i) => <li key={r.no} style={{ '--i': i }}><span className="pt-no">{r.no}</span><div><b>{r.title}</b><ul>{r.evidence.slice(0, 1).map((e, k) => <li key={k}>{e}</li>)}</ul><em className={r.strength === '추정' ? 'est' : 'ok'}>{r.strength}</em></div></li>)}</ol>
    <div className="pt-foot"><span>모집 목표</span><b className="num">{manwon(s.target)}</b>{s.condition && <small>{s.condition}</small>}</div>
  </div>
);
const Counter = ({ s }) => (
  <div className="sl-counter">
    {s.counter && <blockquote><span className="cap">손님의 다른 선택</span>{s.counter.text}</blockquote>}
    {(s.counter?.response || s.counter?.howToCheck) && <div className="ct-check"><b>이 사업이 주는 편의</b><p>{s.counter.response || s.counter.howToCheck}</p></div>}
  </div>
);

const Funding = ({ s }) => (
  <div className="sl-funding">
    <div className="sl-stack">{[['예상 설립비', s.setup, 'a'], ['초기 운영자금', s.opex, 'b'], ['예비비 30%', s.reserve, 'c']].map(([l, v, k], i) => <div key={k} className={'seg ' + k} style={{ '--w': `${(v / s.target) * 100}%`, '--i': i }}><span>{l}</span><b className="num">{manwon(v)}</b></div>)}</div>
    <div className="sl-total"><span>총 모집 목표</span><b className="num">{manwon(s.target)}</b></div>
    <dl className="terms"><div><dt>개인 최소 참여금</dt><dd>{s.minContribution ? manwon(s.minContribution) : '미정'}</dd></div><div><dt>모집 기한</dt><dd>{s.deadline || '미정'}</dd></div><div><dt>플랫폼 수수료</dt><dd>{s.feeRate != null ? `${s.feeRate * 100}%` : '미정'}</dd></div></dl>
    {s.note && <p className="sl-note">{s.note}</p>}
  </div>
);

const Steps = ({ s }) => <ol className="sl-steps">{s.steps.map((x, i) => <li key={x.key} style={{ '--i': i }}><span className="mono">{String(i + 1).padStart(2, '0')}</span><b>{x.label}</b><p>{x.detail}</p></li>)}</ol>;
const List = ({ s }) => <div className="sl-list"><ul>{s.items.map((x, i) => <li key={x} style={{ '--i': i }}><span className="mono">{String(i + 1).padStart(2, '0')}</span>{x}</li>)}</ul>{s.footer && <p className="sl-note">{s.footer}</p>}</div>;
const Risks = ({ s }) => (
  <div className="sl-thesis risks">
    <div><h5><i className="dot hyp" />주요 불확실성</h5><ul>{s.uncertainties.map((f, i) => <li key={i} style={{ '--i': i }}>{f}</li>)}</ul></div>
    <div><h5><i className="dot stop" />중단 조건</h5><ul>{s.stops.map((f, i) => <li key={i} style={{ '--i': i + 3 }}>{f}</li>)}</ul><h5 className="mt"><i className="dot fact" />환급 원칙</h5><ul>{s.refund.map((f, i) => <li key={i} style={{ '--i': i + 6 }}>{f}</li>)}</ul></div>
  </div>
);

const FIELD_KO = { monthlyRent: '월 임대료', deposit: '보증금', dailyVisitors: '하루 결제 건수', ticket: '객단가', cogsRate: '원가율', staffCount: '상주 인력', areaM2: '면적', adsMonthly: '월 광고비', utilities: '관리비·공과금', openDays: '월 영업일' };
const fv = (k, v) => (['monthlyRent', 'deposit', 'adsMonthly', 'utilities'].includes(k) ? manwon(v) : k === 'ticket' ? `${Number(v).toLocaleString('ko-KR')}원` : k === 'cogsRate' ? `${Math.round(v * 100)}%` : k === 'staffCount' ? `${v}명` : k === 'areaM2' ? `${v}㎡` : k === 'dailyVisitors' ? `${v}건` : v);
export function CalcCard({ calc }) {
  const beforeBep = calc.before.bepDailyVisitors, afterBep = calc.after.bepDailyVisitors;
  const deltaBep = beforeBep != null && afterBep != null ? Math.round((afterBep - beforeBep) * 10) / 10 : null;
  const rows = [['월 매출', 'revenue'], ['월 고정비', 'fixed'], ['월 손익', 'profit'], ['모집 목표', 'target']];
  return (
    <div className="sl-calc">
      <p className="sl-assume">{calc.altName} · {calc.label}</p>
      <div className="calc-changes">{calc.changes.map((c) => <span key={c.field}><em>{FIELD_KO[c.field] || c.field}</em><b className="num">{fv(c.field, c.from)}</b><i>→</i><b className="num to">{fv(c.field, c.to)}</b></span>)}</div>
      <table><thead><tr><th /><th>현재 계획</th><th>조건 변경 시</th><th>차이</th></tr></thead><tbody>
        {rows.map(([l, k], i) => <tr key={k} style={{ '--i': i }}><td>{l}</td><td className="num">{manwon(calc.before[k])}</td><td className={'num ' + (k === 'profit' && calc.after[k] < 0 ? 'neg' : '')}>{manwon(calc.after[k])}</td><td className="num d">{calc.after[k] - calc.before[k] >= 0 ? '+' : '−'}{manwon(Math.abs(calc.after[k] - calc.before[k]))}</td></tr>)}
        <tr style={{ '--i': 4 }}><td>손익분기 결제 건수</td><td className="num">{beforeBep == null ? '도달 불가' : `하루 ${beforeBep}건`}</td><td className="num">{afterBep == null ? '도달 불가' : `하루 ${afterBep}건`}</td><td className="num d">{deltaBep == null ? '—' : (deltaBep >= 0 ? '+' : '−') + Math.abs(deltaBep) + '건'}</td></tr>
      </tbody></table>
    </div>
  );
}

export default function Slide({ slide }) {
  if (!slide) return null;
  const Body = { budget: Budget, compare: Compare, monthly: Monthly, decision: Decision, interior: Interior, site: Site, thesis: Thesis, pitch: Pitch, counter: Counter, funding: Funding, steps: Steps, list: List, risks: Risks }[slide.type];
  return (
    <div className={'slide slide-' + slide.type}>
      <header className="slide-head"><span className="mono cap">IR SLIDE</span><h4>{slide.title}</h4>{slide.altName && <span className="slide-sub">{slide.altName.replace(/\(가제\)/g, '')}</span>}</header>
      {Body ? <Body s={slide} /> : null}
    </div>
  );
}
