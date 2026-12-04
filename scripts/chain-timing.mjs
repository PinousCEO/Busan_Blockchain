// dev: measure local validator transaction latency (processed-bank visibility)
import fs from 'node:fs';
import { Connection, Keypair, Transaction, SystemProgram } from '@solana/web3.js';

const c = new Connection('http://127.0.0.1:8899', 'processed');
const p = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync('data/keys/platform.json', 'utf8'))));
const rpc = (method, params) => fetch('http://127.0.0.1:8899', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((r) => r.json());
for (let n = 0; n < 2; n++) {
  const to = Keypair.generate().publicKey;
  const bh = await c.getLatestBlockhash('processed');
  const tx = new Transaction({ feePayer: p.publicKey, recentBlockhash: bh.blockhash }).add(SystemProgram.transfer({ fromPubkey: p.publicKey, toPubkey: to, lamports: 1_000_000 + n }));
  tx.sign(p);
  const raw = tx.serialize().toString('base64');
  const t2 = Date.now();
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  let balAt = null, simAt = null, stAt = null;
  for (let i = 0; i < 400 && !(balAt && simAt); i++) {
    if (!balAt && (await c.getBalance(to, 'processed')) > 0) balAt = Date.now() - t2;
    if (!simAt) { const s = await rpc('simulateTransaction', [raw, { encoding: 'base64', commitment: 'processed', sigVerify: false }]); if (JSON.stringify(s.result?.value?.err || '').includes('AlreadyProcessed')) simAt = Date.now() - t2; }
    if (!stAt && (await c.getSignatureStatuses([sig])).value[0]) stAt = Date.now() - t2;
    await new Promise((r) => setTimeout(r, 150));
  }
  console.log(`tx${n}: balance visible ${balAt}ms, simulate AlreadyProcessed ${simAt}ms, signatureStatus ${stAt}ms`);
}
