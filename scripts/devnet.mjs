import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEVNET_RPC } from '../server/chain/network.js';

const data = fileURLToPath(new URL('../data/', import.meta.url));
process.env.SOLANA_CLUSTER = 'devnet';
process.env.SOLANA_RPC_URL = process.env.DEVNET_RPC_URL || DEVNET_RPC;
process.env.DB_FILE = path.join(data, 'app.devnet.db');
process.env.PORT = process.env.DEVNET_PORT || '8788';
process.env.HOST = process.env.DEVNET_HOST || '127.0.0.1';

const { seedSolanaDemo } = await import('./seed-solana-demo.mjs');
seedSolanaDemo(path.join(data, 'app.db'), { publicSnapshot: true });
await import('../server/index.js');
