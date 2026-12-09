import { manwon } from '@shared/model.js';
// 트윈 디렉터: 지도 생성, 자료 레이어, 발표 큐(cue) 실행
import * as maplibregl from 'maplibre-gl';
import { buildStyle, ACCENT, INK, TEAL } from './style.js';
import { selectStores, selFilter, hoursSplit, DAY_KO } from '@shared/twin.js';
import { GROUPS } from '@shared/catalog.js';

maplibregl.setWorkerUrl('/vendor/maplibre-gl-worker.mjs');

export const BUSAN_VIEW = { center: [129.062, 35.158], zoom: 10.6, pitch: 52, bearing: -18 };
const BUSAN_BOUNDS = [[128.55, 34.82], [129.55, 35.52]];
const EMPTY = { type: 'FeatureCollection', features: [] };
const R = 6371008.8;

function circle(lng, lat, r, n = 72) {
  const pts = [];
  const dLat = (r / R) * (180 / Math.PI);
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2; pts.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]); }
  return pts;
}
const ease = (t) => 1 - Math.pow(1 - t, 3);

export class Director {
  constructor(container, handlers = {}) {
    this.h = handlers;
    this.zone = null; this.site = null;
    this.markers = { ventures: new Map(), tags: [], site: null, districts: [] };
    this.groupsOn = Object.fromEntries(Object.keys(GROUPS).map((g) => [g, true]));
    this.layersOn = { stores: true, listings: true, ventures: true, grid: true, buildings: true, districts: true, facilities: false, hours: false };
    this.raf = new Set(); this.cueActive = false;
    const map = this.map = new maplibregl.Map({
      container, style: buildStyle(), ...BUSAN_VIEW, maxBounds: BUSAN_BOUNDS, minZoom: 9.2, maxZoom: 19.5, maxPitch: 78,
      attributionControl: false, localIdeographFontFamily: "'Pretendard Variable', Pretendard, 'Malgun Gothic', sans-serif", canvasContextAttributes: { antialias: true, preserveDrawingBuffer: !!handlers.__r },
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
    map.touchZoomRotate.enableRotation();
    map.keyboard.enable();
    this.ready = new Promise((res) => map.once(handlers.__r ? 'load' : 'style.load', () => { this._setup(); res(); }));
    for (const ev of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart']) map.on(ev, (e) => { if (e.originalEvent) { this.h.onUserMove?.(); } });
    map.on('move', () => this.h.onMove?.(this.view()));
  }

  view() { const c = this.map.getCenter(); return { lng: c.lng, lat: c.lat, zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing() }; }

  _setup() {
    const map = this.map;
    try { map.setTerrain({ source: 'dem', exaggeration: 1.25 }); } catch { /* 지형 미지원 환경 */ }
    const src = (id, extra = {}) => map.addSource(id, { type: 'geojson', data: EMPTY, ...extra });
    ['districts', 'grid', 'ring', 'stores', 'hours', 'lift', 'links', 'sitebldg', 'facil'].forEach((id) => src(id, id === 'stores' ? { promoteId: 'id' } : {}));

    // 개략 모델: 구·군 경계 + 상가 밀도 기둥
    map.addLayer({ id: 'district-fill', type: 'fill', source: 'districts', paint: { 'fill-color': ACCENT, 'fill-opacity': ['case', ['boolean', ['feature-state', 'sel'], false], 0.1, ['boolean', ['feature-state', 'hover'], false], 0.06, 0] } }, 'building-flat');
    map.addLayer({ id: 'district-line', type: 'line', source: 'districts', paint: { 'line-color': INK, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.55, 14, 0.25, 16, 0], 'line-width': ['case', ['boolean', ['feature-state', 'sel'], false], 2.2, 0.9], 'line-dasharray': [3, 2] } });
    map.addLayer({ id: 'grid-3d', type: 'fill-extrusion', source: 'grid', maxzoom: 14.2,
      paint: { 'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'n'], 8, '#E9E4DA', 80, '#F3B9A5', 300, ACCENT],
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 9, ['*', ['get', 'n'], 3.2], 13, ['*', ['get', 'n'], 1.2], 14.2, 0],
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 12.6, 0.82, 14.2, 0] } });

    // 구역 상세
    map.addLayer({ id: 'ring-fill', type: 'fill', source: 'ring', paint: { 'fill-color': ACCENT, 'fill-opacity': 0.045 } });
    map.addLayer({ id: 'ring-line', type: 'line', source: 'ring', paint: { 'line-color': ACCENT, 'line-width': 1.6, 'line-dasharray': [4, 3] } });
    map.addLayer({ id: 'sitebldg', type: 'fill-extrusion', source: 'sitebldg', paint: { 'fill-extrusion-color': ACCENT, 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.92 } });
    map.addLayer({ id: 'links', type: 'line', source: 'links', paint: { 'line-color': INK, 'line-width': 1.4, 'line-dasharray': [1, 1.6] } });
    const gColor = ['match', ['get', 'g'], ...Object.entries(GROUPS).flatMap(([k, v]) => [k, v.color]), '#999'];
    map.addLayer({ id: 'stores-dot', type: 'circle', source: 'stores', minzoom: 13,
      paint: { 'circle-color': gColor, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 1.6, 16, 4.2, 19, 8], 'circle-stroke-color': '#fff', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 14, 0, 16, 1],
        'circle-opacity': 0.92, 'circle-pitch-alignment': 'map' } });
    map.addLayer({ id: 'stores-hl', type: 'circle', source: 'stores', filter: ['==', ['get', 'id'], '__none__'],
      paint: { 'circle-color': gColor, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 3, 16, 7, 19, 12], 'circle-stroke-color': INK, 'circle-stroke-width': 1.4, 'circle-pitch-alignment': 'map' } });
    map.addLayer({ id: 'hours-dot', type: 'circle', source: 'hours', layout: { visibility: 'none' },
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 3.5, 17, 9], 'circle-pitch-alignment': 'map',
        'circle-color': ['match', ['get', 'o'], 'open', '#F2B705', 'closed', '#5C6770', 'rgba(0,0,0,0)'], 'circle-stroke-color': ['match', ['get', 'o'], 'unparsed', '#5C6770', INK], 'circle-stroke-width': 1.3 } });
    map.addLayer({ id: 'lift', type: 'fill-extrusion', source: 'lift', paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-height': 0, 'fill-extrusion-opacity': 0.9 } });
    map.addLayer({ id: 'facil-dot', type: 'circle', source: 'facil', layout: { visibility: 'none' }, paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': TEAL, 'circle-stroke-width': 2.4 } });

    src('listings');
    map.addLayer({ id: 'listing-points', type: 'circle', source: 'listings', layout: { visibility: this.h.__r ? 'none' : 'visible' }, paint: {
      'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-width': 2,
      'circle-stroke-color': ['case', ['get', 'priced'], TEAL, INK],
    } });
    map.on('mousemove', 'district-fill', (e) => this._hoverDistrict(e.features[0]?.id));
    map.on('mouseleave', 'district-fill', () => this._hoverDistrict(null));
    map.on('click', (e) => {
      const listing = map.queryRenderedFeatures(e.point, { layers: ['listing-points'] })[0];
      if (listing) return this.h.onListingClick?.(listing.properties.id);
      const hit = map.queryRenderedFeatures(e.point, { layers: ['stores-hl', 'stores-dot'] })[0];
      if (hit) return this.h.onStoreClick?.(hit.properties, e.lngLat);
      if (map.getZoom() < 13.2) { const d = map.queryRenderedFeatures(e.point, { layers: ['district-fill'] })[0]; if (d) this.h.onDistrictClick?.(d.properties.name); }
    });
    map.on('mouseenter', 'stores-dot', () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', 'stores-dot', () => (map.getCanvas().style.cursor = ''));
  }

  _hoverDistrict(id) {
    if (this._hover != null) this.map.setFeatureState({ source: 'districts', id: this._hover }, { hover: false });
    this._hover = id;
    if (id != null) this.map.setFeatureState({ source: 'districts', id }, { hover: true });
    this.map.getCanvas().style.cursor = id != null && this.map.getZoom() < 13.2 ? 'pointer' : '';
  }

  // ── 부산 전체 ────────────────────────────────────────────────────────────
  setCity(city) {
    this.city = city;
    const feats = city.districts.features.map((f, i) => ({ ...f, id: i }));
    this.map.getSource('districts').setData({ type: 'FeatureCollection', features: feats });
    this.districtIndex = Object.fromEntries(feats.map((f) => [f.properties.name, f]));
    const g = city.grid;
    this.map.getSource('grid').setData({ type: 'FeatureCollection', features: g.cells.map((c) => {
      const hx = g.cellLng * 0.36, hy = g.cellLat * 0.36;
      return { type: 'Feature', properties: { n: c.n, food: c.food }, geometry: { type: 'Polygon', coordinates: [[[c.lng - hx, c.lat - hy], [c.lng + hx, c.lat - hy], [c.lng + hx, c.lat + hy], [c.lng - hx, c.lat + hy], [c.lng - hx, c.lat - hy]]] } };
    }) });
    this.markers.districts.forEach((m) => m.remove());
    this.markers.districts = feats.map((f) => {
      const el = document.createElement('button');
      el.className = 'mk-district';
      el.innerHTML = `<span><b>${f.properties.name}</b><i data-count></i></span>`;
      el.onclick = (e) => { e.stopPropagation(); this.h.onDistrictClick?.(f.properties.name); };
      return new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(f.properties.center).addTo(this.map);
    });
    this._zoomClass();
    this.map.on('zoom', () => this._zoomClass());
  }
  _zoomClass() { const z = this.map.getZoom(); const c = this.map.getContainer().classList; c.toggle('z-city', z < 12.4); c.toggle('z-zone', z >= 14.2); }

  setDistrictCounts(counts) {
    this.markers.districts.forEach((m) => { const el = m.getElement(); const name = el.querySelector('b').textContent; const n = counts[name] || 0; el.querySelector('[data-count]').textContent = n ? `투자 ${n}` : ''; el.classList.toggle('has', !!n); });
  }

  selectDistrict(name) {
    for (const f of Object.values(this.districtIndex || {})) this.map.setFeatureState({ source: 'districts', id: f.id }, { sel: f.properties.name === name });
    this.district = name || null; this._markDistrict();
    const f = name && this.districtIndex?.[name];
    if (!f) return;
    const b = new maplibregl.LngLatBounds();
    for (const poly of f.geometry.coordinates) for (const p of poly[0]) b.extend(p);

    // 지도에 이미 걸린 패널 여백에 더하지 않고, 지금 화면의 패널 여백 + 30px를 절대값으로 쓴다
    // (더하면 1600px보다 좁은 화면에서는 구역이 들어갈 자리가 없어 지도가 움직이지 않는다)
    const pad = this.padding(), m = 30;
    this.map.fitBounds(b, { padding: { top: pad.top + m, bottom: pad.bottom + m, left: pad.left + m, right: pad.right + m }, absolutePadding: true,
      pitch: 48, bearing: -12, duration: 1600, maxZoom: 13.4 });
  }

  setVentures(list, selectedId) {
    const seen = new Set();
    for (const v of list) {
      seen.add(v.id);
      let m = this.markers.ventures.get(v.id);
      if (!m) {
        const el = document.createElement('button');
        el.className = 'mk-venture';
        el.onclick = (e) => { e.stopPropagation(); this.h.onVentureClick?.(v.id); };
        m = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([v.lng, v.lat]).addTo(this.map);
        this.markers.ventures.set(v.id, m);
      }
      const el = m.getElement();
      el.style.setProperty('--c', v.statusColor);
      el.classList.toggle('sel', v.id === selectedId);
      el.dataset.g = v.sigungu || '';
      // 의향 접수 중인 투자 기회는 AI가 제안한 업종 이름, IR을 공개한 투자 기회는 모집 목표를 보여 준다
      const held = v.status === 'shelved';
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
      const label = held ? esc(v.idea || '투자 기회') : `${v.target ? manwon(v.target) : esc(v.statusLabel)}${v.conditional ? '<em>모집 예정</em>' : ''}`;
      el.classList.toggle('held', held);
      el.title = `${v.name} · ${v.statusLabel}`;
      el.innerHTML = `<span class="pin"><i style="background:${v.statusColor}"></i>${label}</span>`;
    }
    for (const [id, m] of this.markers.ventures) if (!seen.has(id)) { m.remove(); this.markers.ventures.delete(id); }
    this._markDistrict();
    this._layoutVentures();
    if (!this._ventureLayoutOn) { this._ventureLayoutOn = true; this.map.on('move', () => { if (this._vlRaf) return; this._vlRaf = requestAnimationFrame(() => { this._vlRaf = 0; this._layoutVentures(); }); }); }
  }

  // 고른 구·군의 사업은 부산 전체 축척에서도 금액표를 보여 준다(다른 구·군은 점으로 둔다)
  _markDistrict() { for (const m of this.markers.ventures.values()) { const el = m.getElement(); el.classList.toggle('focus', !!this.district && el.dataset.g === this.district); } }

  // 가까이 있는 사업 깃발이 서로 가리지 않게 기둥 높이를 단계별로 올린다
  _layoutVentures() {
    const placed = [];
    const items = [...this.markers.ventures.values()].map((m) => ({ m, p: this.map.project(m.getLngLat()) })).sort((x, y) => y.p.y - x.p.y);
    for (const it of items) {
      let lv = 0;
      while (lv < 6 && placed.some((o) => Math.abs(o.p.x - it.p.x) < 110 && Math.abs((o.p.y - o.lv * 38) - (it.p.y - lv * 38)) < 36)) lv++;
      it.lv = lv; placed.push(it);
      it.m.getElement().style.setProperty('--lift', lv * 38 + 'px');
      it.m.getElement().style.zIndex = String(10 - lv); // 낮은 깃발이 뒤쪽 깃발의 기둥을 가린다
    }
  }

  setListings(list, ventureListingIds = new Set()) {
    this.map.getSource('listings').setData({
      type: 'FeatureCollection',
      features: list.filter(l => !ventureListingIds.has(l.id)).map(l => ({
        type: 'Feature', properties: { id: l.id, priced: l.monthlyRent?.value != null },
        geometry: { type: 'Point', coordinates: [l.lng, l.lat] },
      })),
    });
  }

  // ── 구역 상세 ────────────────────────────────────────────────────────────
  setZone(zone, site) {
    this.zone = zone; this.site = site || null;
    const fc = (arr, f) => ({ type: 'FeatureCollection', features: arr.map(f) });
    this.map.getSource('stores').setData(zone ? fc(zone.stores, (s) => ({ type: 'Feature', properties: { id: s.id, g: s.g, s: s.s, t: s.t ?? undefined, d: s.d, n: s.n, f: s.f, a: s.a }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } })) : EMPTY);
    this.map.getSource('facil').setData(zone ? fc(zone.facilities, (s) => ({ type: 'Feature', properties: { k: s.k, n: s.n }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } })) : EMPTY);
    this.map.getSource('sitebldg').setData(site?.building?.ring ? { type: 'Feature', properties: { h: (site.building.levels || 3) * 3.6 + 3 }, geometry: { type: 'Polygon', coordinates: [site.building.ring] } } : EMPTY);
    this.markers.site?.remove(); this.markers.site = null;
    if (site) {
      const el = document.createElement('div');
      el.className = 'mk-site';
      el.innerHTML = '<span></span><span></span><i></i>';
      this.markers.site = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([site.lng, site.lat]).addTo(this.map);
    }
    this.clearCue();
    this._applyGroupFilter();
  }

  setGroups(on) { this.groupsOn = { ...on }; if (!this.cueActive) this._applyGroupFilter(); }
  setLayers(on) { this.layersOn = { ...on }; this._applyLayerVisibility(); }
  _applyGroupFilter() {
    const on = Object.keys(this.groupsOn).filter((g) => this.groupsOn[g]);
    this.map.setFilter('stores-dot', ['in', ['get', 'g'], ['literal', on]]);
    this.map.setPaintProperty('stores-dot', 'circle-opacity', 0.92);
  }
  _applyLayerVisibility() {
    const vis = (id, on) => this.map.getLayer(id) && this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    const L = this.layersOn;
    vis('stores-dot', L.stores); vis('grid-3d', L.grid); vis('building-3d', L.buildings); vis('district-line', L.districts);
    vis('facil-dot', L.facilities || this._cueFacil); vis('hours-dot', L.hours || this._cueHours);
    vis('listing-points', L.listings && !this.h.__r);
    for (const m of this.markers.ventures.values()) m.getElement().style.display = L.ventures ? '' : 'none';
    if (L.hours && !this._cueHours && this.zone) this._hoursData(4, 21);
  }

  // ── 카메라 ───────────────────────────────────────────────────────────────
  fly(opts) { this.map.flyTo({ duration: 2200, curve: 1.5, ...opts }); }
  flyHome() { this.fly({ ...BUSAN_VIEW, duration: 2400 }); }
  flySite(site, o = {}) { this.fly({ center: [site.lng, site.lat], zoom: o.zoom ?? 16.6, pitch: o.pitch ?? 58, bearing: o.bearing ?? 24, padding: this.padding(), ...o }); }
  padding() { return this.h.padding?.() || { top: 60, bottom: 60, left: 40, right: 40 }; }
  // 화면 여백만 바꾼다: 지금 가운데 있던 지점이 새 빈 곳의 가운데로 옮겨 간다
  refit() { this.map.easeTo({ padding: this.padding(), duration: 700 }); }
  // ── 발표 큐 ──────────────────────────────────────────────────────────────
  clearCue() {
    this.cueActive = false; this._cueFacil = false; this._cueHours = false;
    this.map.getContainer().classList.remove('cue-on');
    for (const id of this.raf) cancelAnimationFrame(id);
    this.raf.clear();
    if (!this.map.getSource('lift')) return;
    this.map.getSource('lift').setData(EMPTY);
    this.map.getSource('links').setData(EMPTY);
    this.map.getSource('ring').setData(EMPTY);
    this.map.setFilter('stores-hl', ['==', ['get', 'id'], '__none__']);
    this.markers.tags.forEach((m) => m.remove()); this.markers.tags = [];
    this._applyGroupFilter(); this._applyLayerVisibility();
  }

  _animate(ms, fn) {
    const t0 = performance.now();
    const step = (t) => { const k = Math.min(1, (t - t0) / ms); fn(ease(k)); if (k < 1) { const id = requestAnimationFrame(step); this.raf.add(id); } };
    this.raf.add(requestAnimationFrame(step));
  }

  _ring(r) {
    if (!this.site || !r) return this.map.getSource('ring').setData(EMPTY);
    this._animate(900, (k) => this.map.getSource('ring').setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circle(this.site.lng, this.site.lat, Math.max(2, r * k))] } }));
  }

  // 강조 점포를 기둥으로 띄운다. 같은 주소의 점포는 한 좌표에 겹치므로 한 기둥으로 합치고 높이에 수를 반영한다.
  _lift(items, color, { tags = 6, tagText } = {}) {
    const byPt = new Map();
    for (const s of items) { const k = `${s.lng.toFixed(6)},${s.lat.toFixed(6)}`; (byPt.get(k) || byPt.set(k, []).get(k)).push(s); }
    const cols = [...byPt.values()].map((list) => ({ list, lng: list[0].lng, lat: list[0].lat, d: list[0].d ?? 0 }));
    this.map.getSource('lift').setData({ type: 'FeatureCollection', features: cols.map((c) => ({ type: 'Feature', properties: { h: 16 + Math.min(8, c.list.length) * 9, c: typeof color === 'function' ? color(c.list[0]) : color }, geometry: { type: 'Polygon', coordinates: [circle(c.lng, c.lat, 3.2, 6)] } })) });
    this._animate(1100, (k) => this.map.setPaintProperty('lift', 'fill-extrusion-height', ['*', ['get', 'h'], k]));
    this.markers.tags.forEach((m) => m.remove());
    this.markers.tags = cols.sort((a, b) => a.d - b.d).slice(0, tags).map((c, i) => {
      const el = document.createElement('div');
      el.className = 'mk-tag';
      el.style.setProperty('--i', i);
      const first = c.list[0];
      el.innerHTML = `<span><b>${tagText ? tagText(c.list) : first.n}</b>${c.list.length > 1 ? `<em>외 ${c.list.length - 1}곳</em>` : ''}${first.d != null ? `<i>${first.d}m</i>` : ''}</span>`;
      return new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] }).setLngLat([c.lng, c.lat]).addTo(this.map);
    });
  }

  _hoursData(day, hour, radius = null) {
    const { open, closed, unparsed } = hoursSplit(this.zone.hoursPois, day, hour, radius);
    const f = (p, o) => ({ type: 'Feature', properties: { o, n: p.n }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } });
    this.map.getSource('hours').setData({ type: 'FeatureCollection', features: [...open.map((p) => f(p, 'open')), ...closed.map((p) => f(p, 'closed')), ...unparsed.map((p) => f(p, 'unparsed'))] });
    return { open, closed, unparsed };
  }

  /** 큐 실행 → 화면 상단에 띄울 요약(HUD)을 돌려준다 */
  applyCue(cue = {}) {
    if (!this.map.getSource('lift')) return null;
    this.clearCue();
    const site = this.site, zone = this.zone;
    let hud = null;
    const cam = cue.camera;
    if (cam) {
      const t = cam.target || 'site';
      if (t === 'city') this.fly({ ...BUSAN_VIEW, ...(cam.zoom ? { zoom: cam.zoom } : {}) });
      else if (t === 'district' && site?.sigungu && this.districtIndex?.[site.sigungu]) this.selectDistrict(site.sigungu);
      else if (site) this.map.jumpTo({ center: [site.lng, site.lat], zoom: cam.zoom ?? (t === 'zone' ? 15.6 : 17.2), pitch: cam.pitch ?? (t === 'zone' ? 45 : 48), bearing: cam.bearing ?? 18, padding: this.padding() });
    }
    if (!zone || !site) return hud;
    const show = cue.show;
    if (cue.ring) this._ring(cue.ring);
    if (!show) return hud;
    this.cueActive = true;
    this.map.getContainer().classList.add('cue-on');
    const dim = () => { this.map.setFilter('stores-dot', null); this.map.setPaintProperty('stores-dot', 'circle-opacity', 0.14); };
    if (show.type === 'stores') {
      const sel = show.sel || {};
      const items = selectStores(zone.stores, sel);
      dim();
      this.map.setFilter('stores-hl', selFilter(sel));
      if (show.lift !== false) this._lift(items, (s) => GROUPS[s.g]?.color || ACCENT, { tags: show.tags ?? 5 });
      hud = { label: show.label || '강조 점포', value: `${items.length}곳`, note: `${sel.radius ? `반경 ${sel.radius}m · ` : ''}상가정보 ${zone.source?.baseDate || ''} 기준` };
      if (show.split) {
        // 확인 범위 / 미확인 범위를 함께 표시(예: 메뉴 확인 가능 업종 vs 미확인)
        const other = selectStores(zone.stores, show.split.sel);
        hud.extra = [{ label: show.split.label, value: `${other.length}곳` }];
      }
    } else if (show.type === 'hours') {
      this._cueHours = true; this._applyLayerVisibility();
      dim();
      const { open, closed, unparsed } = this._hoursData(show.day, show.hour, show.radius);
      this._lift(open.map((p) => ({ ...p, n: p.n, d: null })), '#F2B705', { tags: 5 });
      hud = { label: `${DAY_KO[show.day]}요일 ${String(Math.floor(show.hour)).padStart(2, '0')}시 영업 기록`, value: `${open.length}곳`, note: `영업시간이 기록된 ${open.length + closed.length + unparsed.length}곳 기준 · 유동인구 아님`,
        extra: [{ label: '영업 종료', value: `${closed.length}곳` }, ...(unparsed.length ? [{ label: '해석 불가', value: `${unparsed.length}곳` }] : [])] };
    } else if (show.type === 'competitors') {
      const items = selectStores(zone.stores, { subs: show.subs, radius: show.radius || 500 }).sort((a, b) => a.d - b.d);
      dim();
      this.map.setFilter('stores-hl', selFilter({ subs: show.subs, radius: show.radius || 500 }));
      this.map.getSource('links').setData({ type: 'FeatureCollection', features: items.slice(0, 8).map((s) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[site.lng, site.lat], [s.lng, s.lat]] } })) });
      this._lift(items, INK, { tags: 6 });
      hud = { label: show.label || '관련 업종 등록 위치', value: `${items.length}건`, note: `상가정보 반경 ${show.radius || 500}m${items[0] ? ' · 가장 가까운 등록 위치 ' + items[0].d + 'm' : ''} · 개별 판매 품목 미확인` };
    } else if (show.type === 'facilities') {
      this._cueFacil = true; this._applyLayerVisibility();
      const R2 = (a, b) => Math.round(Math.hypot((a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180), (a.lat - b.lat) * 110540));
      const items = zone.facilities.filter((f) => show.kinds.includes(f.k) && f.n).map((f) => ({ ...f, d: R2(f, site) })).sort((a, b) => a.d - b.d);
      const uniq = []; const seen = new Set();
      for (const f of items) { if (seen.has(f.n)) continue; seen.add(f.n); uniq.push(f); }
      const top = uniq.slice(0, show.max || 5);
      this.map.setFilter('facil-dot', ['in', ['get', 'k'], ['literal', show.kinds]]);
      this.map.getSource('links').setData({ type: 'FeatureCollection', features: top.map((s) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[site.lng, site.lat], [s.lng, s.lat]] } })) });
      this._lift(top.map((f) => ({ ...f, n: f.n })), TEAL, { tags: 5 });
      hud = { label: show.label || '주변 시설', value: `${top.length}곳`, note: 'OpenStreetMap 기준' };
    }
    return hud;
  }

  destroy() { for (const id of this.raf) cancelAnimationFrame(id); this.map.remove(); }
}
