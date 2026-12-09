// 회원: 오른쪽 위 계정 버튼과 메뉴, 로그인·가입 창, 이용 안내, 내 페이지
import { useEffect, useRef, useState } from 'react';
import { useStore, set, get as useStoreGet, toast } from '../store.js';
import { api, post } from '../api.js';
import { Icon } from '../ui.jsx';
import * as wallet from '../wallet.js';
import WalletPicker, { authenticateWallet } from './WalletPicker.jsx';
import { manwon } from '@shared/model.js';
import { PROCESS_STEPS, VOTE_RULE } from '@shared/policy.js';
import { selectVenture } from '../actions.js';
import { NetChip } from './next.jsx';

export async function refreshMe() {
  const token = localStorage.getItem('bt.token');
  if (!token) return set({ me: null });
  try {
    const r = await api('/api/me/overview');
    if (localStorage.getItem('bt.token') !== token) return;
    let preferred;
    try { preferred = JSON.parse(localStorage.getItem('bt.wallet.' + r.member.id)); } catch { /* 기존 저장 형식 */ }
    const w = preferred && r.wallets.some((entry) => entry.address === preferred.address) ? preferred : r.wallets[0] || null;
    const prev = useStoreGet().me;
    set({ me: { ...r.member, token, wallets: r.wallets, wallet: w, balance: w && prev?.wallet?.address === w.address ? prev.balance : null, participations: r.participations, roles: r.roles, pilotNotices: r.pilotNotices || [] } });
    // 잔액은 체인 확인이 느릴 수 있어 나중에 채운다(로그인 표시를 기다리게 하지 않는다)
    if (w) api(`/api/wallets/${w.address}/balance`).then((b) => { const me = useStoreGet().me; if (me?.token === token && me.wallet?.address === w.address) set({ me: { ...me, balance: b.balance } }); }).catch(() => {});
  } catch (e) { if (localStorage.getItem('bt.token') !== token) return; if (e.status === 401) localStorage.removeItem('bt.token'); set({ me: null }); }
}

function preferWallet(memberId, w) {
  localStorage.setItem('bt.wallet.' + memberId, JSON.stringify({ kind: w.kind, address: w.address }));
}

const openVotes = (me) => (me?.participations || []).reduce((s, p) => s + p.openVotes, 0);
const logout = () => { localStorage.removeItem('bt.token'); set({ me: null, acct: null }); toast('로그아웃했습니다'); };
export const openLogin = () => set({ acct: 'login' });
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const krwt = (n) => (n >= 10000 ? `${manwon(n).replace('원', '')} KRWT` : `${n.toLocaleString('ko-KR')} KRWT`);

function useOutside(ref, on, close) {
  useEffect(() => {
    if (!on) return;
    const down = (e) => { if (!ref.current?.contains(e.target)) close(); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [on]);
}

// Gachi 로고: 같이·가게의 ㄱ 두 개를 겹쳤다(큰 ㄱ 주홍, 작은 ㄱ 글자색)
export const Logo = ({ s = 28 }) => <svg width={s} height={s} viewBox="0 0 32 32" aria-hidden="true"><path d="M6 8.5H25.5V26" fill="none" stroke="#F0441F" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" /><path d="M6 17.2H16.6V26" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

// 오른쪽 위: 이용 안내 + (☰ · 프로필) 버튼과 짧은 메뉴
export function AccountDock() {
  const me = useStore((s) => s.me); const acct = useStore((s) => s.acct);
  const ref = useRef(null);
  const open = acct === 'menu';
  useOutside(ref, open, () => set({ acct: null }));
  const votes = openVotes(me);
  const go = (patch) => set({ acct: null, ...patch });
  return (
    <div className="dock" ref={ref}>
      <NetChip />
      <button className="pill txt" onClick={() => set({ acct: 'guide' })}>이용 안내</button>
      <button className={'pill acct' + (open ? ' open' : '')} onClick={() => set({ acct: open ? null : 'menu' })} aria-label="계정 메뉴" aria-expanded={open}>
        <Icon n="list" s={17} />
        {me ? <span className="ava me">{me.nickname.slice(0, 1)}</span> : <span className="ava"><svg width="20" height="20" viewBox="0 0 32 32"><circle cx="16" cy="12" r="6" fill="#fff" /><path d="M5 28c2-6 6-9 11-9s9 3 11 9" fill="#fff" /></svg></span>}
        {votes > 0 && <i className="ava-dot">{votes}</i>}
      </button>
      {open && (
        <div className="menu" role="menu">
          {me ? <>
            <button className="b" onClick={() => go({ acct: 'me', meTab: 'votes' })}>투표할 안건{votes > 0 && <em>{votes}</em>}</button>
            <button className="b" onClick={() => go({ acct: 'me', meTab: 'ventures' })}>참여한 사업</button>
            <button className="b" onClick={() => go({ acct: 'me', meTab: 'wallet' })}>지갑{me.balance != null && <em className="mute">{krwt(me.balance)}</em>}</button>
            <hr />
            <button onClick={() => go({ acct: 'me', meTab: null })}>내 페이지</button>
            <button onClick={() => go({ acct: 'guide' })}>이용 안내</button>
            <hr />
            <button onClick={logout}>로그아웃</button>
          </> : <>
            <button className="b" onClick={() => go({ acct: 'login' })}>로그인 또는 회원 가입</button>
            <hr />
            <button onClick={() => go({ acct: 'guide' })}>이용 안내</button>
          </>}
        </div>
      )}
    </div>
  );
}

// 별명 로그인과 Solana 지갑 로그인이 같은 회원 계정을 사용한다.
export function AuthModal() {
  const mode = useStore((s) => s.acct);
  const open = mode === 'login' || mode === 'wallet-login';
  const [step, setStep] = useState('nick');
  const [nickname, setN] = useState(''), [pw, setPw] = useState(''), [pw2, setPw2] = useState('');
  const [agree1, setA1] = useState(false), [agree2, setA2] = useState(false);
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [enrollment, setEnrollment] = useState(null);
  const attempt = useRef(0), dialog = useRef(null);

  useEffect(() => {
    if (!open) return;
    setStep(mode === 'wallet-login' ? 'wallet' : 'nick'); setN(''); setPw(''); setPw2(''); setA1(false); setA2(false); setEnrollment(null); setBusy(''); setErr('');
    return () => { attempt.current++; };
  }, [open, mode]);
  useEffect(() => {
    if (open && step === 'wallet') dialog.current?.querySelector('.wallet-choices button, .wallet-installs a')?.focus();
  }, [open, step]);
  if (!open) return null;

  const close = () => { attempt.current++; set({ acct: null }); };
  const go = (next) => { attempt.current++; setBusy(''); setErr(''); setPw(''); setPw2(''); setStep(next); };
  const run = async (label, action) => {
    if (busy) return;
    const id = ++attempt.current;
    const active = () => id === attempt.current && useStoreGet().acct === mode;
    setBusy(label); setErr('');
    try { await action(active); }
    catch (e) { if (active()) setErr(wallet.walletError(e)); }
    finally { if (active()) setBusy(''); }
  };
  const finish = (r, selectedWallet) => {
    if (selectedWallet) preferWallet(r.id, selectedWallet);
    localStorage.setItem('bt.token', r.token); close(); refreshMe(); toast(r.nickname + ' 님, 환영합니다');
  };
  const choose = (kind) => run(kind, async (active) => {
    const { wallet: selected, result } = await authenticateWallet(kind, 'login', active);
    if (!active()) return;
    if (result.token) { finish(result, selected); return; }
    setEnrollment({ wallet: selected, registrationToken: result.registrationToken });
    setStep('walletJoin');
  });
  const next = (e) => {
    e.preventDefault();
    const name = nickname.trim();
    if (name.length < 2) return setErr('별명은 2자 이상입니다');
    run('nickname', async (active) => {
      const r = await post('/api/auth/check', { nickname: name });
      if (active()) setStep(r.walletOnly ? 'wallet' : r.exists ? 'login' : 'join');
    });
  };
  const walletJoin = step === 'walletJoin', existing = step === 'walletExisting';
  const passwordLogin = step === 'login' || existing;
  const submit = (e) => {
    e.preventDefault();
    if (nickname.trim().length < 2) return setErr('별명은 2자 이상입니다');
    if (!passwordLogin) {
      if (!walletJoin && pw.length < 4) return setErr('비밀번호는 4자 이상입니다');
      if (!walletJoin && pw !== pw2) return setErr('비밀번호가 서로 다릅니다');
      if (!agree1 || !agree2) return setErr('두 항목에 모두 동의해 주세요');
    }
    run('submit', async (active) => {
      const usesWallet = walletJoin || existing;
      const path = usesWallet ? '/api/auth/wallet/join' : passwordLogin ? '/api/auth/login' : '/api/auth/join';
      const body = { nickname: nickname.trim() };
      if (!walletJoin) body.passcode = pw;
      if (usesWallet) Object.assign(body, { existing, registrationToken: enrollment.registrationToken, terms: agree2, accountRule: agree1 });
      const member = await post(path, body);
      if (active()) finish(member, usesWallet ? enrollment.wallet : null);
    });
  };
  const keyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key !== 'Tab') return;
    const controls = [...dialog.current.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), summary')].filter((el) => el.getClientRects().length);
    if (!controls.length) return;
    if (e.shiftKey && document.activeElement === controls[0]) { e.preventDefault(); controls.at(-1).focus(); }
    if (!e.shiftKey && document.activeElement === controls.at(-1)) { e.preventDefault(); controls[0].focus(); }
  };
  const errorText = err && <p className="m-err" role="alert">{err}</p>;
  const title = step === 'wallet' ? 'Solana 지갑 선택' : existing ? '기존 계정에 지갑 연결' : passwordLogin ? '로그인' : '회원 가입 마무리';
  return (
    <div className="modal-wrap" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-label={step === 'nick' ? '로그인 또는 회원 가입' : title} onKeyDown={keyDown}>
        {step === 'nick' ? <>
          <button className="m-x" onClick={close} aria-label="닫기"><Icon n="close" s={16} /></button>
          <div className="m-logo"><Logo s={44} /></div>
          <h2>로그인 또는 회원 가입</h2>
          <button className="cta wallet-login" onClick={() => go('wallet')}><Icon n="wallet" s={19} />지갑으로 로그인</button>
          <div className="or">또는 별명으로 로그인</div>
          <form onSubmit={next}>
            <label className="in f"><small>별명</small><input autoFocus value={nickname} onChange={(e) => setN(e.target.value)} maxLength={16} autoComplete="username" placeholder="별명을 입력하세요" /></label>
            <p className="help">처음 쓰는 별명이면 다음 화면에서 바로 가입합니다.</p>
            {errorText}
            <button className="ghost" disabled={!!busy}>계속</button>
          </form>
          <button className="wallet-browse" onClick={close}>로그인 없이 공개 IR 둘러보기</button>
        </> : <>
          <div className="m-head"><button className="m-back" onClick={() => go(existing ? 'walletJoin' : walletJoin ? 'wallet' : 'nick')} aria-label="뒤로"><Icon n="back" s={16} /></button>{title}<button className="m-x in-head" onClick={close} aria-label="닫기"><Icon n="close" s={16} /></button></div>
          {step === 'wallet' ? <><WalletPicker busy={busy} onSelect={choose} />{errorText}</> :
            <form onSubmit={submit}>
              {(walletJoin || existing) && <p className="m-who">{wallet.walletName(enrollment.wallet.kind)} · {short(enrollment.wallet.address)}</p>}
              {step === 'login' && <p className="m-who"><b>{nickname.trim()}</b> 님, 다시 오셨네요.</p>}
              <div className="group">
                {step !== 'login' && <label className="in"><small>별명</small><input autoFocus={walletJoin || existing} value={nickname} onChange={(e) => setN(e.target.value)} maxLength={16} autoComplete="username" /></label>}
                {!walletJoin && <label className="in"><small>비밀번호</small><input autoFocus={!existing} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={passwordLogin ? 'current-password' : 'new-password'} /></label>}
                {step === 'join' && <label className="in"><small>비밀번호 확인</small><input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></label>}
              </div>
              {!passwordLogin && <>
                <p className="help">별명은 투표와 질문 기록에 공개됩니다.{walletJoin ? ' 다음부터 이 지갑의 서명으로 로그인할 수 있습니다.' : ' 비밀번호는 4자 이상입니다.'}</p>
                <label className="check"><input type="checkbox" checked={agree1} onChange={(e) => setA1(e.target.checked)} /><i /><span>한 사람이 계정 하나만 씁니다. 경영 의결은 예치 금액과 관계없이 회원 한 명당 한 표입니다.</span></label>
                <label className="check"><input type="checkbox" checked={agree2} onChange={(e) => setA2(e.target.checked)} /><i /><span>이용약관과 개인정보 처리방침에 동의합니다.</span></label>
              </>}
              {errorText}
              <button className="cta" disabled={!!busy}>{existing ? '로그인하고 지갑 연결' : passwordLogin ? '로그인' : '동의하고 가입하기'}</button>
              {walletJoin && <button className="wallet-browse" type="button" onClick={() => go('walletExisting')}>이미 가입했어요 · 기존 계정에 연결</button>}
            </form>}
        </>}
      </div>
    </div>
  );
}

// 이용 안내: 진행 절차와 원칙
export function GuideModal() {
  const open = useStore((s) => s.acct === 'guide');
  if (!open) return null;
  const close = () => set({ acct: null });
  return (
    <div className="modal-wrap" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label="이용 안내">
        <div className="m-head">이용 안내<button className="m-x in-head" onClick={close} aria-label="닫기"><Icon n="close" s={16} /></button></div>
        <p className="g-lead">AI가 부산의 실제 자료로 빈 가게 자리를 찾고 사업을 기획합니다. 설명을 듣고, 묻고, 마음에 들면 소액으로 참여합니다.</p>
        <ol className="g-steps">{PROCESS_STEPS.map((s, i) => <li key={s.key}><span>{i + 1}</span><div><b>{s.label}</b><p>{s.detail}</p></div></li>)}</ol>
        <div className="g-rules"><div><b>의결</b><p>{VOTE_RULE.basis}. {VOTE_RULE.text}</p></div><div><b>환급</b><p>모집 목표를 채우지 못하거나 현장 확인에서 조건이 맞지 않으면 예치금을 돌려줍니다.</p></div></div>
      </div>
    </div>
  );
}

// 지갑 연결·테스트 자산(참여 탭과 내 페이지에서 함께 쓴다)
export function WalletBox({ network, onFunded } = {}) {
  const me = useStore((s) => s.me);
  const [busy, setBusy] = useState(''), [choosing, setChoosing] = useState(false), [error, setError] = useState('');
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, [me?.id]);
  if (!me) return null;
  const link = async (kind) => {
    const id = ++request.current;
    const active = () => request.current === id && useStoreGet().me?.id === me.id;
    setBusy(kind); setError('');
    try {
      const { wallet: selected } = await authenticateWallet(kind, 'link', active);
      if (!active()) return;
      preferWallet(me.id, selected); await refreshMe(); setChoosing(false); toast('지갑을 연결했습니다');
    } catch (e) { if (active()) setError(wallet.walletError(e)); }
    finally { if (active()) setBusy(''); }
  };
  const faucet = async () => {
    setBusy('faucet'); setError('');
    try { await post('/api/wallets/faucet', { address: me.wallet.address, amount: 30_000_000 }); await refreshMe(); onFunded?.(); toast('테스트 자산 3,000만 KRWT를 받았습니다'); }
    catch (e) { setError([e.message, e.action].filter(Boolean).join(' · ')); }
    finally { setBusy(''); }
  };
  const toggle = () => { request.current++; setBusy(''); setError(''); setChoosing(!choosing); };
  return <div className="wallet-box">
    {me.wallet ? <>
      <div className="wallet-line"><span>{short(me.wallet.address)}</span><em>{wallet.walletName(me.wallet.kind)}</em></div>
      <div className="wallet-bal"><span>잔액</span><b className="num">{me.balance == null ? '체인 연결 대기' : me.balance.toLocaleString('ko-KR') + ' KRWT'}</b></div>
      <button className="btn wide" disabled={!!busy || network?.state === 'needs_sol'} onClick={faucet}>{busy === 'faucet' ? '받는 중… (최대 1분)' : '테스트 자산 받기'}</button>
      <p className="hint">KRWT는 실제 가치가 없는 테스트 토큰입니다(1 KRWT = 1원으로 표시).</p>
    </> : <p className="hint">예치에 사용할 Solana 지갑을 연결해 주세요.</p>}
    <button className="btn wide" disabled={busy === 'faucet'} onClick={toggle} aria-expanded={choosing}>
      <Icon n="wallet" s={16} />{choosing ? '지갑 선택 닫기' : me.wallet ? '사용할 지갑 변경' : 'Solana 지갑 연결'}
    </button>
    {choosing && <WalletPicker busy={busy} onSelect={link} />}
    {(!me.wallet || choosing) && <button className="btn wide" disabled={!!busy} onClick={() => link('test')}>{me.wallets?.some((w) => w.kind === 'test') ? '이 브라우저의 테스트 지갑 사용' : '테스트 지갑 만들기'}</button>}
    {error && <p className="m-err" role="alert">{error}</p>}
  </div>;
}

// 참여 탭에서 로그인하지 않았을 때
export function AuthBox() {
  return <div className="auth-cta"><p>예치·투표는 로그인한 회원만 할 수 있습니다.</p><button className="btn accent wide" onClick={openLogin}>로그인 또는 회원 가입</button></div>;
}

const ROLE = { field: '현장 담당', vendor: '공급·시공 업체', manager: '매장 매니저', recruiter: '채용 담당', staff: '직원' };

// 내 페이지: 화면 전체를 덮는 별도 페이지
export function MyPage() {
  const open = useStore((s) => s.acct === 'me'); const me = useStore((s) => s.me); const focus = useStore((s) => s.meTab);
  const noticeTick = useStore((s) => s.noticeTick || 0);
  useEffect(() => { if (open && me) refreshMe(); }, [open, noticeTick]);
  useEffect(() => { if (open && focus) setTimeout(() => document.getElementById('me-' + focus)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150); }, [open, focus]);
  useEffect(() => { if (open && !me) set({ acct: 'login' }); }, [open, me]);
  if (!open || !me) return null;
  const parts = me.participations || []; const roles = me.roles || [];
  const total = parts.reduce((s, p) => s + p.amount, 0); const received = parts.reduce((s, p) => s + p.received, 0); const votes = openVotes(me);
  const go = (id, tab) => { set({ acct: null }); selectVenture(id, { tab }); };
  const jump = (id) => document.getElementById('me-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const voteTarget = parts.find((p) => p.openVotes > 0);
  const joined = me.joinedAt ? ` · ${me.joinedAt.slice(0, 4)}년 ${Number(me.joinedAt.slice(5, 7))}월 가입` : '';
  return (
    <div className="mypage">
      <header className="mp-bar"><button className="mp-logo" onClick={() => set({ acct: null })}><Logo s={30} />Gachi</button><span className="sp" /><AccountDock /></header>
      <div className="mp-body">
        <h1>내 페이지</h1>
        <p className="mp-sub"><b>{me.nickname}</b><span> · {me.role === 'admin' ? '플랫폼 운영자' : '회원'}{joined} · </span><button className="u" onClick={() => set({ acct: null })}>지도로 돌아가기</button></p>
        {voteTarget && <div className="mp-todo"><span className="ic-box"><Icon n="vote" s={24} /></span><div><b>투표할 안건이 {voteTarget.openVotes}건 있습니다</b><span>{voteTarget.name}</span></div><button className="btn dark" onClick={() => go(voteTarget.ventureId, 'community')}>투표하기</button></div>}
        <div className="mp-cards">
          <button className="mp-card" onClick={() => jump('votes')}><Icon n="vote" s={30} /><p className={'n' + (votes ? ' r' : '')}>{votes}건</p><b>투표할 안건</b><p>참여한 사업에서 진행 중인 안건</p></button>
          <button className="mp-card" onClick={() => jump('ventures')}><Icon n="home" s={30} /><p className="n">{manwon(total)}</p><b>참여한 사업 {parts.length}곳</b><p>지금까지 받은 금액 {manwon(received)}</p></button>
          <button className="mp-card" onClick={() => jump('wallet')}><Icon n="wallet" s={30} /><p className="n">{me.balance == null ? (me.wallet ? '—' : '연결 전') : krwt(me.balance)}</p><b>지갑</b><p>{me.wallet ? `${wallet.walletName(me.wallet.kind)} ${short(me.wallet.address)}` : '예치할 때 연결합니다'}</p></button>
        </div>

        {!!me.pilotNotices?.length && <><h2>참여한 사업의 시범 판매·계획 알림</h2>
          <ul className="mp-list">{me.pilotNotices.map((n) => <li key={n.id}><div><b>{n.title} · {n.name}</b>
            <span>{new Date(n.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })} · {n.body}</span></div>
            <button className="btn" onClick={() => go(n.ventureId, 'pilot')}>기록 보기</button></li>)}</ul></>}
        <h2 id="me-ventures">참여한 사업</h2>
        {parts.length === 0 ? <p className="empty">아직 참여한 사업이 없습니다. 지도에서 사업을 고르고 ‘참여’에서 예치할 수 있습니다.</p>
          : parts.map((p) => (
            <button className="mp-trip" key={p.ventureId} onClick={() => go(p.ventureId, p.openVotes ? 'community' : 'invest')}>
              <span className="th" style={{ backgroundImage: `url(/media/gen/${p.ventureId}/cue-site.png)` }} />
              <div className="tx"><span className="st" style={{ '--c': p.statusColor }}><i />{p.statusLabel}{p.openVotes > 0 && <em>투표 {p.openVotes}건</em>}</span><b>{p.name}</b></div>
              <div className="nums"><div><span>예치</span><b>{manwon(p.amount)}</b></div><div><span>참여 비율</span><b>{(p.share * 100).toFixed(1)}%</b></div><div><span>받은 금액</span><b>{manwon(p.received)}</b></div></div>
            </button>))}

        <h2 id="me-votes">투표할 안건</h2>
        {votes === 0 ? <p className="empty">지금 투표할 안건이 없습니다.</p>
          : <ul className="mp-list">{parts.filter((p) => p.openVotes > 0).map((p) => <li key={p.ventureId}><div><b>{p.name}</b><span>진행 중인 안건 {p.openVotes}건</span></div><button className="btn" onClick={() => go(p.ventureId, 'community')}>안건 보기</button></li>)}</ul>}

        {roles.length > 0 && <><h2>담당 업무</h2>
          <ul className="mp-list">{roles.map((r) => <li key={r.ventureId + r.role}><div><b>{ROLE[r.role] || r.role} · {r.name}</b><span>{r.todo > 0 ? `할 일 ${r.todo}건` : '할 일 없음'}{r.title ? ` · ${r.title}` : ''}</span></div><button className="btn" onClick={() => go(r.ventureId, r.role === 'manager' ? 'ops' : 'progress')}>열기</button></li>)}</ul></>}

        <h2 id="me-wallet">지갑</h2>
        <div className="mp-wallet"><WalletBox /></div>
        <p className="mp-out"><button className="u" onClick={logout}>로그아웃</button></p>
      </div>
    </div>
  );
}
