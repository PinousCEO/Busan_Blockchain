// 디지털 트윈 지도 스타일 — "측량 도면" 톤: 종이색 땅, 짙은 청록 바다, 흰 건물 모형, 주홍 강조 한 가지
export const INK = '#12171C';
export const PAPER = '#F1EEE8';
export const SEA = '#0F3B49';
export const ACCENT = '#F0441F';
export const TEAL = '#0B7A75';

const FONT = ['Noto Sans Regular'];
const FONT_B = ['Noto Sans Bold'];
const roadW = (a, b, c) => ['interpolate', ['exponential', 1.6], ['zoom'], 10, a, 14, b, 18, c];
// 도로 등급별 폭: 줌 보간이 가장 바깥에 와야 한다
const byClass = (t) => { const z = (i) => ['match', ['get', 'class'], ...Object.entries(t).filter(([k]) => k !== '_').flatMap(([k, v]) => [k, v[i]]), t._[i]]; return ['interpolate', ['exponential', 1.6], ['zoom'], 10, z(0), 14, z(1), 18, z(2)]; };

export function buildStyle() {
  const o = location.origin;
  return {
    version: 8,
    glyphs: `${o}/tiles/fonts/{fontstack}/{range}.pbf`,
    sources: {
      omt: { type: 'vector', tiles: [`${o}/tiles/v/{z}/{x}/{y}.pbf`], minzoom: 0, maxzoom: 14, attribution: 'OpenFreeMap © OpenMapTiles · © OpenStreetMap contributors' },
      dem: { type: 'raster-dem', tiles: [`${o}/tiles/dem/{z}/{x}/{y}.png`], encoding: 'terrarium', tileSize: 256, maxzoom: 13, attribution: 'Mapzen Terrarium' },
      dem2: { type: 'raster-dem', tiles: [`${o}/tiles/dem/{z}/{x}/{y}.png`], encoding: 'terrarium', tileSize: 256, maxzoom: 13 },
    },
    light: { anchor: 'viewport', color: '#ffffff', intensity: 0.28, position: [1.4, 215, 38] },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': PAPER } },
      { id: 'landcover-wood', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest']]], paint: { 'fill-color': '#DCE3D0', 'fill-opacity': 0.9 } },
      { id: 'landcover-grass', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland', 'wetland']]], paint: { 'fill-color': '#E6E8D9', 'fill-opacity': 0.8 } },
      { id: 'landcover-sand', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'sand'], paint: { 'fill-color': '#F2E3C2' } },
      { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': '#D9E2CB', 'fill-opacity': 0.7 } },
      { id: 'landuse-res', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['residential', 'suburb', 'neighbourhood']]], paint: { 'fill-color': '#ECE8E0' } },
      { id: 'landuse-ind', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['industrial', 'railway', 'commercial', 'retail']]], paint: { 'fill-color': '#E7E2D8' } },
      { id: 'landuse-school', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['school', 'university', 'college', 'hospital']]], paint: { 'fill-color': '#EDE6D6' } },
      { id: 'hillshade', type: 'hillshade', source: 'dem2', paint: { 'hillshade-shadow-color': 'rgba(52,64,72,0.34)', 'hillshade-highlight-color': 'rgba(255,255,255,0.5)', 'hillshade-accent-color': 'rgba(60,70,80,0.12)', 'hillshade-exaggeration': 0.55, 'hillshade-illumination-direction': 315 } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': SEA } },
      { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', paint: { 'line-color': '#2B6475', 'line-width': roadW(0.4, 1.2, 4) } },
      { id: 'aeroway', type: 'fill', source: 'omt', 'source-layer': 'aeroway', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#E2DDD2' } },

      { id: 'road-case', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 12,
        filter: ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']]], ['!=', ['get', 'brunnel'], 'tunnel']],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#CFC9BD', 'line-width': byClass({ motorway: [1.6, 5, 30], trunk: [1.4, 4.6, 28], primary: [1.2, 4.2, 26], secondary: [0.9, 3.4, 22], tertiary: [0.7, 2.8, 18], service: [0, 1, 7], _: [0.3, 1.8, 13] }) } },
      { id: 'road', type: 'line', source: 'omt', 'source-layer': 'transportation',
        filter: ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']]], ['!=', ['get', 'brunnel'], 'tunnel']],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['match', ['get', 'class'], 'motorway', '#FBF3E2', 'trunk', '#FCF6EA', '#FFFFFF'],
          'line-width': byClass({ motorway: [0.9, 3.6, 26], trunk: [0.8, 3.2, 24], primary: [0.7, 3, 22], secondary: [0.4, 2.2, 18], tertiary: [0.3, 1.8, 14], service: [0, 0.5, 5], _: [0, 1, 10] }) } },
      { id: 'tunnel', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['all', ['==', ['get', 'brunnel'], 'tunnel'], ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]]],
        paint: { 'line-color': '#DCD6CA', 'line-width': roadW(0.5, 2, 14), 'line-dasharray': [2, 1.4] } },
      { id: 'path', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 15, filter: ['in', ['get', 'class'], ['literal', ['path', 'pedestrian']]], paint: { 'line-color': '#FFFFFF', 'line-width': roadW(0, 0.6, 4), 'line-dasharray': [1.5, 1] } },
      { id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['==', ['get', 'class'], 'rail'], paint: { 'line-color': '#9AA3A8', 'line-width': roadW(0.4, 1, 3), 'line-dasharray': [3, 2] } },

      { id: 'building-flat', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 12.5, maxzoom: 14.2, paint: { 'fill-color': '#E3DED4', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13.2, 0.9] } },
      { id: 'building-3d', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 13.6,
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], 0, '#F3F0EA', 30, '#FAF8F4', 120, '#FFFFFF'],
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.6, 0, 14.4, ['coalesce', ['get', 'render_height'], 7]],
          'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 13.6, 0, 14.4, ['coalesce', ['get', 'render_min_height'], 0]],
          'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': true,
        } },

      { id: 'label-road', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 15,
        layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']], 'text-font': FONT, 'text-size': 11, 'text-letter-spacing': 0.02 },
        paint: { 'text-color': '#6B747B', 'text-halo-color': PAPER, 'text-halo-width': 1.4 } },
      { id: 'label-water', type: 'symbol', source: 'omt', 'source-layer': 'water_name', filter: ['==', ['geometry-type'], 'Point'],
        layout: { 'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']], 'text-font': FONT, 'text-size': 12, 'text-letter-spacing': 0.3 },
        paint: { 'text-color': '#8FB6C2', 'text-halo-color': SEA, 'text-halo-width': 1 } },
      { id: 'label-poi', type: 'symbol', source: 'omt', 'source-layer': 'poi', minzoom: 15.2, filter: ['<=', ['get', 'rank'], 12],
        layout: { 'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']], 'text-font': FONT, 'text-size': 10.5, 'text-max-width': 7, 'text-optional': true },
        paint: { 'text-color': '#7B848B', 'text-halo-color': PAPER, 'text-halo-width': 1.2 } },
      { id: 'label-place', type: 'symbol', source: 'omt', 'source-layer': 'place', filter: ['in', ['get', 'class'], ['literal', ['suburb', 'quarter', 'neighbourhood', 'town', 'village']]], minzoom: 11.5,
        layout: { 'text-field': ['coalesce', ['get', 'name:ko'], ['get', 'name']], 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10.5, 16, 14], 'text-letter-spacing': 0.04, 'text-max-width': 6 },
        paint: { 'text-color': '#3A444C', 'text-halo-color': 'rgba(241,238,232,0.92)', 'text-halo-width': 1.6 } },
    ],
  };
}
