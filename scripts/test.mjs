// 자동 검사 한 번에 실행: npm test
// 실제 데이터(data/app.db, data/keys)는 건드리지 않는다. DB는 메모리, 지갑 키는 임시 폴더를 쓴다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = fs.readdirSync(path.join(root, 'scripts'))
  .filter((f) => /^verify-.*\.mjs$/.test(f) && fs.readFileSync(path.join(root, 'scripts', f), 'utf8').includes("from 'node:test'"))
  .map((f) => path.join('scripts', f));
const keys = fs.mkdtempSync(path.join(os.tmpdir(), 'busan-test-keys-'));
try {
  const run = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--test', '--test-concurrency=1', ...files], {
    cwd: root, stdio: 'inherit', env: { ...process.env, DB_FILE: ':memory:', SOLANA_KEYS_DIR: keys },
  });
  process.exitCode = run.status ?? 1;
} finally {
  fs.rmSync(keys, { recursive: true, force: true });
}
