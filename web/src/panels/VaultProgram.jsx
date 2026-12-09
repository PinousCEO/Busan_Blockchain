// 참여 탭: Solana에 올린 사업 금고 프로그램의 규칙과 Devnet 검증 기록
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Icon, Sheet } from '../ui.jsx';
import './vault-program.css';

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-6)}` : '');
const RULES = [
  ['wallet', '예치금은 사업별 에스크로에 따로 보관합니다', '사업마다 금고가 따로 있어 다른 사업의 돈과 섞이지 않습니다. 금고의 주인은 사람이 아니라 Solana 프로그램이어서, 운영자도 임의로 꺼낼 수 없습니다.'],
  ['vote', '참여자가 승인한 지출만 나갑니다', '시공비 같은 지출은 받는 업체와 금액을 먼저 공개합니다. 승인한 참여자의 예치액이 전체의 절반을 넘어야 집행됩니다.'],
  ['refresh', '사업 진행이 막히면 전액을 돌려줍니다', '예상 비용이 계획보다 크게 늘거나, 선정된 시공 업체의 계약이 취소되거나, 임대차에 문제가 생기면 사업을 취소할 수 있습니다. 자금을 집행하기 전에 취소되면 예치금 전액을 예치한 지갑으로 돌려줍니다. 일부를 집행한 뒤라면 남은 금액을 예치 비율대로 돌려줍니다.'],
];

export default function VaultProgram() {
  const [p, setP] = useState(null);
  useEffect(() => { let on = true; api('/api/chain/program').then((x) => on && setP(x)).catch(() => {}); return () => { on = false; }; }, []);
  if (!p?.deployed) return null;
  const run = p.run; const rejected = run?.steps.filter((s) => s.rejected).length || 0;
  return (
    <Sheet label="예치금 보호 규칙" title="예치금은 승인된 곳에만 쓰이고, 사업이 막히면 돌아옵니다" className="vp">
      <ul className="vp-rules">{RULES.map(([icon, title, text]) => <li key={title}><span><Icon n={icon} s={17} /></span><div><b>{title}</b><p>{text}</p></div></li>)}</ul>
      <dl className="defs vp-ids">
        <div><dt>금고 프로그램</dt><dd>{p.explorer ? <a href={p.explorer} target="_blank" rel="noreferrer">{short(p.programId)} <Icon n="ext" s={11} /></a> : short(p.programId)}<small>Solana {p.cluster === 'devnet' ? 'Devnet' : p.cluster}에 배포 · 소스 {p.source}</small></dd></div>
        {run && <div><dt>검증용 금고</dt><dd><a href={run.vaultExplorer} target="_blank" rel="noreferrer">{short(run.vault)} <Icon n="ext" s={11} /></a><small>예치 {run.deposited.toLocaleString('ko-KR')} · 지출 {run.spent.toLocaleString('ko-KR')} · 환급 {run.refunded.toLocaleString('ko-KR')} KRWT · 잔액 0</small></dd></div>}
      </dl>
      {run && <details className="vp-run">
        <summary>이 규칙을 Solana Devnet에서 거래 {run.steps.length}건으로 검증 · 규칙을 어긴 시도 {rejected}건은 모두 거부</summary>
        <ol>{run.steps.map((s, i) => <li key={s.signature} className={s.rejected ? 'no' : s.kind === 'setup' ? 'pre' : 'ok'}>
          <span className="vp-n">{String(i + 1).padStart(2, '0')}</span>
          <div><b>{s.label}</b>{s.rejected && <em>프로그램이 거부 — {s.rejected}</em>}</div>
          {s.explorer && <a href={s.explorer} target="_blank" rel="noreferrer" aria-label="Solana Explorer에서 거래 보기"><Icon n="ext" s={13} /></a>}
        </li>)}</ol>
      </details>}
      <p className="note">이 화면의 모의 예치는 아직 서버가 서명하는 사업별 금고를 씁니다. 위 프로그램 금고는 Devnet에 배포해 전 과정을 검증했고, 실제 모집 흐름을 이 금고로 옮기는 것이 다음 단계입니다.</p>
    </Sheet>
  );
}
