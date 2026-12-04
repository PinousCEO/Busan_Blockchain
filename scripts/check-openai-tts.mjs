// OpenAI 나레이션 확인: 짧은 문장 하나를 합성해 본다(키는 출력하지 않는다)
import '../server/config.js';
import { ttsStatus, synthesize, openaiRoute } from '../server/lib/tts.js';
const st = ttsStatus(); console.log('공급자:', st.provider, '| 목소리:', st.voice, '| 경로:', JSON.stringify(openaiRoute()));
const t0 = Date.now();
try { const [r] = await synthesize([process.env.CHECK_TEXT || '부산 트윈 나레이션 확인입니다. 모집 목표는 8,926만원입니다.']); console.log('OK', Date.now() - t0 + 'ms', r.url, r.durationMs + 'ms'); }
catch (e) { console.log('FAIL', String(e.message).replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***').slice(0, 400)); }
process.exit(0);
