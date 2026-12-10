import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);
const localAssets = new Map([
  ['ocr/chi_sim.traineddata.gz', require.resolve('@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz')],
  ['ocr/eng.traineddata.gz', require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')],
  ['ocr/LICENSE.txt', require.resolve('tesseract.js-core/LICENSE')],
]);
const pdfRoot = dirname(require.resolve('pdfjs-dist/package.json'));
localAssets.set('pdf-text/LICENSE', join(pdfRoot, 'LICENSE'));
localAssets.set('licenses/fflate-MIT.txt', join(dirname(require.resolve('fflate')), '..', 'LICENSE'));
for (const folder of ['cmaps', 'standard_fonts']) {
  for (const file of readdirSync(join(pdfRoot, folder))) {
    localAssets.set(`pdf-text/${folder}/${file}`, join(pdfRoot, folder, file));
  }
}
const offlineAssets: Plugin = {
  name: 'offline-document-assets',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const source = localAssets.get(request.url?.slice(1) ?? '');
      if (!source) return next();
      response.setHeader('Content-Type', 'application/octet-stream');
      response.end(readFileSync(source));
    });
  },
  generateBundle() {
    for (const [name, path] of localAssets) {
      this.emitFile({ type: 'asset', fileName: name, source: readFileSync(path) });
    }
  },
};

export default defineConfig({
  plugins: [react(), offlineAssets],
  clearScreen: false,
  server: {
    host: '127.0.0.1', port: 1420, strictPort: true,
    watch: { ignored: ['**/src-tauri/target/**', '**/.cargo/**', '**/.rustup/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: { target: 'chrome105', rollupOptions: { input: { main: 'index.html', break: 'break.html', water: 'water.html' } } },
});
