import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error script em JS puro, sem tipos
import { appVersion } from '../scripts/version.mjs';

const VERSION = appVersion() as { version: string; commit: string; dirty: boolean; builtAt: string };

const API = 'http://127.0.0.1:3001';

/**
 * Arquivos de apoio do pdf.js (visualizador de PDF do chat): fontes padrão, CMaps de idiomas
 * asiáticos, decodificadores wasm (PDFs escaneados) e perfis de cor. Ficam em /pdfjs/<pasta>/,
 * servidos do node_modules no dev e copiados para o dist no build.
 */
const PDFJS_DIR = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const PDFJS_ASSETS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];

function pdfjsAssets(): Plugin {
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '').split('?')[0]!).replace(/^\/+/, '');
        const dir = rel.split('/')[0]!;
        const base = path.join(PDFJS_DIR, dir);
        const file = path.resolve(base, rel.slice(dir.length + 1));
        if (!PDFJS_ASSETS.includes(dir) || !file.startsWith(base + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
          next();
          return;
        }
        res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const dir of PDFJS_ASSETS) {
        for (const name of readdirSync(path.join(PDFJS_DIR, dir))) {
          const source = path.join(PDFJS_DIR, dir, name);
          if (statSync(source).isFile()) this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: readFileSync(source) });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsAssets()],
  define: {
    __APP_VERSION__: JSON.stringify(VERSION),
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': API,
      '/socket.io': { target: API, ws: true },
    },
  },
});
