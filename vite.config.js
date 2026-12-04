import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';

// MapLibre v6 워커(ESM)와 공유 청크를 정적 파일로 제공한다
const copyMapWorker = () => ({ name: 'copy-map-worker', buildStart() { const out = path.resolve('web/public/vendor'); fs.mkdirSync(out, { recursive: true }); for (const f of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) fs.copyFileSync(path.resolve('node_modules/maplibre-gl/dist', f), path.join(out, f)); } });

export default defineConfig({
  root: 'web',
  plugins: [react(), copyMapWorker()],
  resolve: { alias: { '@shared': path.resolve('shared') } },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 3000 },
  server: { port: 5173, proxy: Object.fromEntries(['/api', '/mcp', '/tiles', '/media'].map((p) => [p, 'http://127.0.0.1:8787'])) },
});
