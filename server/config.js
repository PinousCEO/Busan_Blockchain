import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// .env (KEY=VALUE) — 셸 환경변수가 우선한다.
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const env = (k, d = '') => (process.env[k] ?? d);
const solanaCluster = env('SOLANA_CLUSTER', 'localnet');
const devnet = solanaCluster === 'devnet';

export const config = {
  port: Number(env('PORT', '8787')),
  dataDir: path.join(ROOT, 'data'),
  rawDir: path.join(ROOT, 'data', 'raw'),
  cacheDir: path.join(ROOT, 'data', 'cache'),
  uploadDir: path.join(ROOT, 'data', 'uploads'),
  audioDir: path.join(ROOT, 'data', 'audio'),
  dbFile: env('DB_FILE', path.join(ROOT, 'data', devnet ? 'app.devnet.db' : 'app.db')),

  // AI
  anthropicKey: env('ANTHROPIC_API_KEY'),
  anthropicFallbackKey: env('ANTHROPIC_API_KEY_FALLBACK'), // CLI 사용량이 부족할 때만 쓰는 예비 키
  aiProvider: env('AI_PROVIDER'), // 'anthropic' | 'claude-cli' | '' (auto)
  aiModel: env('AI_MODEL', 'claude-opus-5-5'),
  aiCliModel: env('AI_CLI_MODEL', 'opus'),
  aiQaCliModel: env('AI_QA_CLI_MODEL', ''),

  // 음성
  ttsProvider: env('TTS_PROVIDER'), // 'sapi' | 'elevenlabs' | '' (auto)
  ttsVoice: env('TTS_VOICE', 'Microsoft Heami Desktop'),
  elevenKey: env('ELEVENLABS_API_KEY'),
  elevenVoice: env('ELEVENLABS_VOICE_ID', ''),

  // 공공데이터
  dataGoKrKey: env('DATA_GO_KR_SERVICE_KEY'),
  listingsEndpoint: env('LISTINGS_ENDPOINT'),
  listingsToken: env('LISTINGS_TOKEN'),
  daangnRealty: env('DAANGN_REALTY'), // on 이면 당근 부동산 공개 매물 페이지(상가 월세)를 읽는다. 약관 확인·제휴 전에는 시연용

  // Solana
  solanaRpc: env('SOLANA_RPC_URL', devnet ? 'https://api.devnet.solana.com' : 'http://127.0.0.1:8899'),
  solanaCluster,
  keysDir: env('SOLANA_KEYS_DIR', path.join(ROOT, 'data', 'keys')),

  userAgent: 'BusanTwin/0.1 (local research prototype)',
};

for (const d of [config.dataDir, config.rawDir, config.cacheDir, config.uploadDir, config.audioDir, config.keysDir]) {
  fs.mkdirSync(d, { recursive: true });
}
