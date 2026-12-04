import { useEffect, useState } from 'react';
import { Icon } from '../ui.jsx';
import { connect, signMessage, walletOptions, watchWallets } from '../wallet.js';
import { post } from '../api.js';

export async function authenticateWallet(kind, purpose, active = () => true) {
  const wallet = await connect(kind);
  if (!active()) throw new Error('지갑 연결을 취소했습니다.');
  const challenge = await post('/api/auth/wallet/challenge', { ...wallet, purpose });
  if (!active()) throw new Error('지갑 연결을 취소했습니다.');
  const signature = await signMessage(wallet, challenge.message);
  if (!active()) throw new Error('지갑 연결을 취소했습니다.');
  const result = await post('/api/auth/wallet/verify', { challengeId: challenge.challengeId, signature });
  return { wallet, result };
}

export default function WalletPicker({ busy, onSelect }) {
  const [options, setOptions] = useState(walletOptions);
  useEffect(() => {
    const refresh = () => setOptions(walletOptions());
    const stop = watchWallets(refresh);
    refresh();
    return stop;
  }, []);
  const available = options.filter((w) => w.installed);
  const missing = options.filter((w) => !w.installed && w.url);
  const mobile = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const install = <ul className="wallet-installs">{missing.map((w) => <li key={w.kind}>
    <a href={w.url} target="_blank" rel="noopener noreferrer" aria-label={w.name + ' 공식 설치 페이지'}>{w.name}<span aria-hidden="true">↗</span></a>
  </li>)}</ul>;
  return <div className="wallet-picker" aria-busy={!!busy}>
    {available.length ? <>
      <p className="wallet-prompt">연결할 지갑을 선택하고 지갑 창에서 서명해 주세요.</p>
      <ul className="wallet-choices">{available.map((w) => <li key={w.kind}><button type="button" disabled={!!busy}
        aria-label={w.name + ' 지갑 연결'} onClick={() => onSelect(w.kind)}>
        {w.icon ? <img src={w.icon} width="28" height="28" alt="" /> : <Icon n="wallet" s={24} />}
        <b>{w.name}</b><span>{busy === w.kind ? '승인 대기' : '연결'}</span>
      </button></li>)}</ul>
      {!!missing.length && <details><summary>다른 지갑 설치하기</summary>{install}</details>}
    </> : <>
      <p className="wallet-prompt">설치한 지갑이 보이지 않으면 지갑을 열어 계정 설정과 사이트 접근을 확인한 뒤 새로고침해 주세요. 새 지갑은 아래에서 설치할 수 있습니다.</p>
      {install}
    </>}
    {mobile && <p className="help">휴대폰에서는 지갑 앱의 브라우저로 접속해 주세요. MetaMask로 Devnet 예치를 시연할 때는 PC 확장 프로그램을 사용하세요.</p>}
    {busy && <p className="help" role="status">지갑 창에서 승인을 기다리고 있습니다.</p>}
  </div>;
}
