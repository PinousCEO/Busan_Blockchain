import { useState } from 'react';
import { api } from '../api.js';

export default function SolanaReceipt({ ventureId, transfer }) {
  const [receipt,setReceipt]=useState(null), [busy,setBusy]=useState(false);
  async function compare() {
    if (busy) return;
    setBusy(true);
    try { setReceipt(await api('/api/ventures/'+ventureId+'/chain/receipts/'+encodeURIComponent(transfer.signature))); }
    catch(e) { setReceipt({status:'unavailable',reason:e.message}); }
    finally { setBusy(false); }
  }
  return <div className="solana-compare">
    <button className="btn sm" type="button" disabled={busy} onClick={compare}>{busy?'원장 조회 중…':receipt?'다시 대조':'Solana 원장 대조'}</button>
    <div role="status">{receipt && (receipt.status==='verified' ? <div>
      <strong>{receipt.kind==='contract_award'?'금고 서명과 낙찰 계약 해시 일치':receipt.kind==='escrow_open'?'금고 주소·토큰·출금 권한 일치':receipt.issued?'테스트 토큰 발행액과 금고 잔액 변동 일치':'서명·토큰 계정·정확한 이체액·잔액 변동 일치'}</strong>
      <dl><div><dt>슬롯</dt><dd>{receipt.slot.toLocaleString('ko-KR')}</dd></div>
        <div><dt>거래 서명</dt><dd>{receipt.signature}</dd></div>
        <div><dt>사업 금고</dt><dd>{receipt.vault}</dd></div>
        {receipt.wallet && <div><dt>{receipt.kind==='deposit'?'예치 지갑':'수취 지갑'}</dt><dd>{receipt.wallet}</dd></div>}
        {receipt.contractHash && <div><dt>선정 계약 SHA-256</dt><dd>{receipt.contractHash}</dd></div>}
        {receipt.inspectionHash && <div><dt>검수 지급 근거 SHA-256</dt><dd>{receipt.inspectionHash}</dd></div>}
      </dl></div> : <p className={receipt.status==='mismatch'?'bid-error':'note'}><strong>{receipt.status==='mismatch'?'원문 불일치':'대조 보류'}</strong> · {receipt.reason}</p>)}</div>
  </div>;
}
