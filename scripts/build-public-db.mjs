import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (process.env.RENDER === 'true') {
  process.env.SOLANA_CLUSTER = 'devnet';
  process.env.DB_FILE = fileURLToPath(new URL('../data/app.devnet.db', import.meta.url));
  if (existsSync(process.env.DB_FILE)) throw new Error('Expected an empty build database');
  const { seedSolanaDemo } = await import('./seed-solana-demo.mjs');
  seedSolanaDemo(null, { publicSnapshot: true });
  const { db, kvSet } = await import('../server/db.js');
  kvSet('demo.renderBuildCommit', process.env.RENDER_GIT_COMMIT);
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  console.log('Prepared public venture database');
}
