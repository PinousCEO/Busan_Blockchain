import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import compression from 'compression';
import { config, ROOT } from './config.js';
import { bus, sweepInterrupted } from './tasks.js';
import { mountMcp } from './mcp/registry.js';
import './mcp/planning-servers.js';

// 백그라운드 작업(렌더·AI 호출)의 처리되지 않은 오류로 서버 전체가 내려가지 않게 하고, 종료 흔적을 파일에 남긴다
const crashLog = path.join(config.dataDir, 'server.crash.log');
const note = (kind, e) => { try { fs.appendFileSync(crashLog, `${new Date().toISOString()} ${kind} ${e?.stack || e}\n`); } catch {} };
process.on('unhandledRejection', (e) => { console.error('[unhandledRejection]', e); note('unhandledRejection', e); });
process.on('uncaughtException', (e) => { console.error('[uncaughtException]', e); note('uncaughtException', e); });
process.on('exit', (code) => note('exit', `code ${code}`));
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, () => { note('signal', sig); process.exit(0); });

const app = express();
app.use(compression({filter:(req,res)=>req.path !== '/api/events' && req.path.split('/')[1] !== 'mcp' && compression.filter(req,res)}));
app.use(express.json({ limit: '25mb' }));

// 실시간 이벤트(작업 진행·사업 변경)
app.get('/api/events', (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  res.write(': ok\n\n');
  const on = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  bus.on('event', on);
  const ka = setInterval(() => res.write(': ka\n\n'), 25000);
  req.on('close', () => { bus.off('event', on); clearInterval(ka); });
});

mountMcp(app);

// 기능별 라우트(있는 것만 붙인다)
for (const f of ['tiles', 'api', 'ir', 'ops', 'chain']) {
  const file = path.join(ROOT, 'server', 'routes', f + '.js');
  if (fs.existsSync(file)) { const m = await import('file://' + file.replace(/\\/g, '/')); m.default(app); }
}

app.use('/media/plan-ir', express.static(path.join(ROOT, 'server/examples/plan-ir')));
app.use('/media/audio', express.static(config.audioDir, { maxAge: '7d' }), express.static(path.join(ROOT, 'server/examples/public-demo/media/audio'), { maxAge: '7d' }));
// 회원이 올린 사진: 이미지로만 해석되게 한다(형식 추측 금지, 스크립트 실행 차단)
app.use('/media/uploads', express.static(config.uploadDir, { setHeaders: (res) => res.set({ 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" }) }));
app.use('/media/gen', express.static(path.join(config.dataDir, 'gen')), express.static(path.join(ROOT, 'server/examples/public-demo/media/gen')));
// 사업 사진(후보지 장면)이 아직 없는 사업: 화면은 기본 배경을 쓰므로 오류 대신 빈 응답
app.get(/^\/media\/gen\/[^/]+\/(cue-site|space-concept-[^/]+)\.png$/, (req, res) => res.status(204).end());

const dist = path.join(ROOT, 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use('/assets',express.static(path.join(dist,'assets'),{immutable:true,maxAge:'1y'}));
  app.use(express.static(dist));
  app.get(/^\/(?!api|mcp|tiles|media)(?!.*\.[^/]+$).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  const status = err.status || (err.code === 'NOT_CONFIGURED' || err.code === 'AI_NOT_CONFIGURED' ? 503 : 500);
  if (status >= 500 && !err.code) console.error(err);
  res.status(status).json({ error: err.message, code: err.code || null, action: err.action || null });
});

sweepInterrupted();
app.listen(config.port, process.env.HOST || undefined, () => console.log(`부산 AI 공동창업 플랫폼 http://localhost:${config.port} (${config.solanaCluster})`));
