// 예비 API 키 확인: 아주 짧은 호출 한 번으로 키와 API 경로가 동작하는지 본다(키는 출력하지 않는다).
import { config } from '../server/config.js';

if (!config.anthropicFallbackKey && !config.anthropicKey) { console.log('등록된 API 키가 없습니다'); process.exit(1); }
config.anthropicKey ||= config.anthropicFallbackKey;
config.aiProvider = 'anthropic';
const { ask, aiStatus } = await import('../server/ai/provider.js');
console.log('provider:', aiStatus().provider, aiStatus().model);
try {
  const r = await ask({ system: '한 단어로만 답한다.', prompt: '부산의 대표 해수욕장 이름 하나만.', effort: 'low' });
  console.log('OK', r.model, `${r.ms}ms`, '응답:', r.text.trim().slice(0, 40), 'usage:', JSON.stringify({ in: r.usage?.input_tokens, out: r.usage?.output_tokens }));
} catch (e) { console.log('FAIL', e.message.slice(0, 300)); process.exit(1); }
process.exit(0);
