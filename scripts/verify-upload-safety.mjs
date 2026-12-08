// 회원 사진 업로드가 HTML·SVG를 사진으로 위장해 같은 사이트에서 실행되게 만들지 못하는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';

process.env.DB_FILE = ':memory:';
process.env.SOLANA_CLUSTER = 'offline-test';
const { config } = await import('../server/config.js');
const { join } = await import('../server/auth.js');
const { default: mountOps } = await import('../server/routes/ops.js');

test('위장한 HTML 업로드는 이미지 확장자로 저장되어 이미지로만 제공된다', async (t) => {
  const app = express(); app.use(express.json()); mountOps(app);
  app.use('/media/uploads', express.static(config.uploadDir));
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const saved = [];
  t.after(() => { server.closeAllConnections(); server.close(); for (const f of saved) fs.rmSync(f, { force: true }); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const member = join('업로드검증' + process.pid, 'fixture-password');
  const upload = async (name, type) => {
    const form = new FormData();
    form.append('photos', new Blob(['<script>alert(localStorage.getItem("bt.token"))</script>'], { type }), name);
    return (await fetch(base + '/api/uploads', { method: 'POST', headers: { authorization: 'Bearer ' + member.token }, body: form })).json();
  };
  const { photos } = await upload('x.html', 'image/png');
  assert.equal(photos.length, 1);
  assert.match(photos[0].url, /^\/media\/uploads\/[\w-]+\.png$/);
  saved.push(path.join(config.uploadDir, path.basename(photos[0].url)));
  const served = await fetch(base + photos[0].url);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.deepEqual((await upload('x.svg', 'image/svg+xml')).photos, []);
  assert.equal((await fetch(base + '/api/uploads', { method: 'POST', body: new FormData() })).status, 401);
});
