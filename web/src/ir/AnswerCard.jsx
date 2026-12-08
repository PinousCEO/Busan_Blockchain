// 질문 답변 다시 보기: 발표 재생 막대를 열지 않고, 지도 위 작은 창에서 답변 문장과 음성만 재생한다
import { useEffect, useRef } from 'react';
import { useStore } from '../store.js';
import { Icon } from '../ui.jsx';
import * as player from './player.js';
import './answer-card.css';

export default function AnswerCard() {
  const card = useStore((s) => s.answerCard);
  const close = useRef(null);
  useEffect(() => {
    if (!card) return;
    close.current?.focus({ preventScroll: true });
    const onKey = (e) => { if (e.key === 'Escape') player.closeAnswer(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [card?.qa.id]);
  if (!card) return null;
  const { qa, playing } = card;
  return (
    <section className="answer-card" role="dialog" aria-label="질문 답변" key={qa.id}>
      <header>
        <span className="ac-kicker"><Icon n="ask" s={14} />AI 답변</span>
        <button ref={close} className="ac-x" onClick={player.closeAnswer} aria-label="답변 닫기"><Icon n="close" s={15} /></button>
      </header>
      <p className="ac-q">“{qa.question}”</p>
      <p className="ac-a">{qa.answer}</p>
      {qa.missing?.length > 0 && <p className="ac-missing"><b>부족한 자료</b>{qa.missing.join(' · ')}</p>}
      <footer>
        <button className={'ac-play' + (playing ? ' on' : '')} onClick={player.toggleAnswer}>
          <Icon n={playing ? 'pause' : 'play'} s={14} fill />{playing ? '듣는 중 · 멈춤' : '답변 듣기'}
        </button>
        <span className="ac-meta">{qa.asker} · 사업계획 v{qa.planVersion}</span>
      </footer>
    </section>
  );
}
