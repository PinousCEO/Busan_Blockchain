import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DEVNET_GENESIS, checkGenesis, devnetExplorer } from '../server/chain/network.js';

test('서명 전에 설정한 테스트 원장을 구분한다', () => {
  checkGenesis('devnet', DEVNET_GENESIS);
  checkGenesis('localnet', 'local-test-genesis');
  assert.throws(() => checkGenesis('localnet', DEVNET_GENESIS));
  assert.throws(() => checkGenesis('devnet', 'local-test-genesis'));
  assert.throws(() => checkGenesis('localnet', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'));
  assert.throws(() => checkGenesis('mainnet-beta', DEVNET_GENESIS));
});

test('한 장부를 다른 네트워크로 다시 열 수 없다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solana-ledger-binding-'));
  const db = path.join(dir, 'test.db');
  const open = (cluster) => execFileSync(process.execPath, ['--input-type=module', '-e', "await import('./server/db.js')"], {
    stdio: 'pipe', env: { ...process.env, SOLANA_CLUSTER: cluster, DB_FILE: db, SOLANA_KEYS_DIR: dir }
  });
  try { open('localnet'); assert.throws(() => open('devnet'), /다른 네트워크의 거래 장부/); open('localnet'); }
  finally { for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name)); fs.rmdirSync(dir); }
});

test('확인된 Devnet 예치·환급만 원본 사업에서 시연 증빙으로 연결한다', async () => {
  process.env.SOLANA_CLUSTER = 'devnet';
  process.env.DB_FILE = ':memory:';
  const { q, J } = await import('../server/db.js');
  const { txList, demoReceipts } = await import('../server/chain/solana.js');
  q.run('INSERT INTO ventures(id,plan) VALUES(?,?)', 'demo', J({ isTest: true, testSourceId: 'source' }));
  q.run("INSERT INTO deposits(id,venture_id,wallet,amount,status,signature) VALUES('d','demo','testwallet',42,'refunded','sig-in')");
  q.run("INSERT INTO payouts(id,venture_id,wallet,amount,kind,basis,status,signature) VALUES('p','demo','testwallet',42,'refund',?,'paid','sig-out')", J({ depositId: 'd' }));
  const provenance = J({ cluster: 'devnet', genesis: DEVNET_GENESIS });
  for (const [sig, kind] of [['sig-in','deposit'],['sig-out','refund']]) {
    q.run("INSERT INTO chain_txs(signature,venture_id,kind,status,detail) VALUES(?,'demo',?,'confirmed',?)", sig, kind, provenance);
  }
  assert.equal(demoReceipts('source').refund, devnetExplorer('tx','sig-out'));
  assert.equal(demoReceipts('other'), null);
  for (const [status,detail] of [['ledger_reset',provenance],['requested',provenance],['confirmed','{}'],['confirmed',J({cluster:'localnet',genesis:'other'})]]) {
    q.run('UPDATE chain_txs SET status=?,detail=? WHERE signature=?', status, detail, 'sig-out');
    assert.equal(txList('demo').find((r) => r.kind === 'refund').explorer,null);
    assert.equal(demoReceipts('source'),null);
  }
});
