import fs from 'node:fs';
import { requireAdmin } from '../auth.js';
import path from 'node:path';
import { config } from '../config.js';
import { q, P } from '../db.js';
import { listTasks, getTask } from '../tasks.js';
import { aiStatus } from '../ai/provider.js';
import * as C from '../lib/commerce.js';
import * as L from '../lib/listings.js';
import * as V from '../lib/ventures.js';
import * as PL from '../lib/planning.js';
import { planNewVenture } from '../ai/planner.js';
import { ARCHETYPES, GROUPS, VENTURE_STATUS, RENT_ASSUMPTION } from '../../shared/catalog.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const running = new Map();

export default function (app) {
  app.get('/api/status', (req, res) => {
    res.json({
      ai: aiStatus(),
      datasets: q.all('SELECT * FROM datasets'),
      counts: { stores: q.get('SELECT count(*) c FROM stores').c, listings: q.get('SELECT count(*) c FROM listings').c, ventures: q.get('SELECT count(*) c FROM ventures').c },
      providers: L.providers(),
    });
  });

  app.get('/api/catalog', (req, res) => res.json({ groups: GROUPS, statuses: VENTURE_STATUS, rentAssumption: RENT_ASSUMPTION,
    types: ARCHETYPES.map((a) => ({ id: a.id, name: a.name, competitorSubs: a.competitorSubs, unmanned: !!a.unmanned, hours: a.hours, equipmentList: a.equipmentList })) }));

  // 부산 전체 개략 자료
  app.get('/api/city', (req, res) => {
    const districts = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'busan-districts.json'), 'utf8'));
    res.json({ districts, stats: C.districtStats(), grid: C.cityGrid(), source: C.registrySource() });
  });

  // 구역 상세(점포·영업시간·시설) — 지도·분석·발표가 같은 자료를 쓴다
  app.get('/api/zone', wrap(async (req, res) => {
    const lat = Number(req.query.lat), lng = Number(req.query.lng), r = Math.min(800, Number(req.query.r) || 300);
    if (!lat || !lng) return res.status(400).json({ error: 'lat,lng 필요' });
    res.json(await C.zoneLayer(lat, lng, r));
  }));
  app.get('/api/zone/summary', wrap(async (req, res) => res.json(await C.tradeArea(Number(req.query.lat), Number(req.query.lng), Math.min(800, Number(req.query.r) || 300)))));

  app.get('/api/listings', (req, res) => res.json(L.searchListings({ sigungu: req.query.sigungu || undefined, limit: 400 }).filter((l) => l.provider !== 'test').map((l) => ({ ...l, building: l.building ? { ...l.building, ring: l.building.ring } : null }))));
  app.get('/api/listings/:id', (req, res) => { const l = L.getListing(req.params.id); if (!l) return res.status(404).json({ error: '매물 없음' }); res.json({ ...l, roadview: L.roadviewLinks(l.lat, l.lng) }); });

  app.get('/api/ventures', (req, res) => res.json(V.listVentures({ includeTest: req.query.all === '1' })));
  app.get('/api/ventures/:id', (req, res) => {
    const v = V.ventureView(req.params.id);
    if (!v) return res.status(404).json({ error: '사업 없음' });
    if (v.listing) v.listing.roadview = L.roadviewLinks(v.listing.lat, v.listing.lng);
    v.planVersions = V.planVersions(v.id);
    res.json(v);
  });
  app.get('/api/ventures/:id/screening', wrap(async (req, res) => {
    const v = V.getVentureRaw(req.params.id); const l = v && L.getListing(v.plan.listingId);
    if (!l) return res.status(404).json({ error: '사업 없음' });
    res.json(await PL.screenBusinessTypes(l));
  }));

  // AI 업무
  // 검증용 사업의 업무 기록은 공개 목록에서 뺀다(해당 사업을 직접 열면 보인다)
  const testIds = () => new Set(V.listVentures({ includeTest: true }).filter((v) => v.isTest).map((v) => v.id));
  app.get('/api/tasks', (req, res) => res.json(listTasks({ ventureId: req.query.venture || undefined, parentId: req.query.parent || undefined, topOnly: req.query.top === '1', limit: Number(req.query.limit) || 300 }).filter((t) => req.query.venture || req.query.all === '1' || !t.venture_id || !testIds().has(t.venture_id))));
  app.get('/api/tasks/:id', (req, res) => res.json({ task: getTask(req.params.id), children: listTasks({ parentId: req.params.id, limit: 500 }).reverse() }));

  // AI에게 새 사업 후보 발굴을 맡긴다(기획은 AI가 한다)
  app.post('/api/ai/plan', (req, res) => {
    requireAdmin(req);
    const key = 'plan';
    if (running.get(key)) return res.status(409).json({ error: 'AI가 이미 사업 후보를 조사하고 있습니다' });
    const st = aiStatus();
    if (!st.ready) return res.status(503).json({ error: st.reason, action: st.action });
    const p = planNewVenture({ sigungu: req.body?.sigungu || null, listingId: req.body?.listingId || null, note: req.body?.note || '' })
      .then(async (r) => { if (r.review?.overall === 'pass' && req.body?.ir !== false) { const { produceIr } = await import('../ai/irwriter.js'); await produceIr(r.ventureId, {}).catch(() => {}); } return r; })
      .catch((e) => ({ error: e.message })).finally(() => running.delete(key));
    running.set(key, p);
    res.status(202).json({ started: true });
  });
  app.get('/api/ai/running', (req, res) => res.json({ plan: running.has('plan') }));
}
