import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { manwon, RESERVE_RATE, won } from '@shared/model.js';
import { pause } from './ir/player.js';
import { get } from './store.js';
import { Icon } from './ui.jsx';
import './budget-breakdown.css';

function ReserveDialog({ budget, percent, dialog }) {
  const title = useId();
  const base = Number.isFinite(budget.setup) && Number.isFinite(budget.opex)
    ? budget.setup + budget.opex : null;
  return createPortal(
    <dialog ref={dialog} className="reserve-dialog" aria-labelledby={title}
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <article>
        <header><h2 id={title}>예비비는 왜 필요한가요?</h2>
          <button type="button" aria-label="예비비 설명 닫기" onClick={() => dialog.current.close()}><Icon n="close" s={20} /></button>
        </header>
        <p>공사를 시작한 뒤 추가 배선이 필요하거나 설비 견적이 오를 수 있습니다. 이 사업은 이런 추가 비용에 대비해 설립비와 초기 운영자금 합계의 {percent}를 모집 목표에 포함합니다.</p>
        <dl>
          <div><dt>예상 설립비</dt><dd>{won(budget.setup)}</dd></div>
          <div><dt>초기 운영자금</dt><dd>{won(budget.opex)}</dd></div>
          <div className="reserve-result"><dt>예비비</dt><dd>{won(budget.reserve)}</dd></div>
        </dl>
        {base !== null && <p className="reserve-formula">산정 기준 <b>{won(base)} × {percent}</b></p>}
        <h3>예비비를 쓰거나 남기면 어떻게 되나요?</h3>
        <p>공사비가 늘면 참여자가 증액을 의결하고, 검수를 거쳐 지급합니다. 개업 정산 때 금고에서 확정된 미지급 비용과 남겨 둘 운영자금을 빼고 남은 돈은 참여 비율대로 돌려줍니다.</p>
      </article>
    </dialog>, document.body
  );
}

export function ReserveHelp({ budget, segmentStyle }) {
  const dialog = useRef(null);
  const amountId = useId();
  const percent = (budget.reserveRate ?? RESERVE_RATE).toLocaleString('ko-KR', { style: 'percent', maximumFractionDigits: 2 });
  function show(event) {
    if (get().player.playing) pause();
    event.currentTarget.focus({ preventScroll: true });
    dialog.current.showModal();
  }
  return <>
    <button type="button" className={segmentStyle ? 'seg c reserve-segment' : 'reserve-inline'}
      style={segmentStyle} aria-haspopup="dialog" aria-label={'예비비 ' + percent + ' 설명 보기'}
      aria-describedby={segmentStyle ? amountId : undefined} onClick={show}>
      <span className="reserve-label">예비비 {percent} <i aria-hidden="true">?</i></span>
      {segmentStyle && <b className="num" id={amountId}>{manwon(budget.reserve)}</b>}
    </button>
    <ReserveDialog budget={budget} percent={percent} dialog={dialog} />
  </>;
}

export default function BudgetBreakdown({ budget }) {
  const style = (amount, index) => ({ '--w': (budget.target > 0 ? amount / budget.target * 100 : 0) + '%', '--i': index });
  return <div className="sl-stack budget-breakdown">
    <div className="seg a" style={style(budget.setup, 0)}><span>예상 설립비</span><b className="num">{manwon(budget.setup)}</b></div>
    <div className="seg b" style={style(budget.opex, 1)}><span>초기 운영자금</span><b className="num">{manwon(budget.opex)}</b></div>
    <ReserveHelp budget={budget} segmentStyle={style(budget.reserve, 2)} />
  </div>;
}
