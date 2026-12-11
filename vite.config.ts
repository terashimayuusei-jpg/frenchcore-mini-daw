import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const require = createRequire(import.meta.url);
const configDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * signalsmith-stretch の ES Module (base64 WASM + AudioWorklet 内包) を
 * dev/build の両方で独立アセット `/vendor/SignalsmithStretch.mjs` として配信するプラグイン。
 */
function resolveSignalsmithStretchMjs(): string {
  const dirs: string[] = [];

  // 1. メインエントリの解決結果からディレクトリを取得
  try {
    const entryPath = require.resolve('signalsmith-stretch');
    dirs.push(path.dirname(entryPath));
  } catch {
    // ESM-only解決等で失敗した場合は下の直接パス探索にフォールバック
  }

  // 2. vite.config.ts 基準の node_modules 直接パス（src/ 配下から npm 実行しても安全）
  dirs.push(path.join(configDir, 'node_modules', 'signalsmith-stretch'));

  const fileNames = [
    'SignalsmithStretch.mjs',
    path.join('dist', 'SignalsmithStretch.mjs'),
    'SignalsmithStretch.js',
  ];

  for (const dir of dirs) {
    for (const rel of fileNames) {
      const candidate = path.join(dir, rel);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return require.resolve('signalsmith-stretch');
}

function signalsmithStretchPlugin(): Plugin {
  const virtualPublicPath = 'vendor/SignalsmithStretch.mjs';

  return {
    name: 'signalsmith-stretch-standalone-asset',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url ?? '').split('?')[0];
        if (!cleanUrl.endsWith(`/${virtualPublicPath}`)) {
          next();
          return;
        }
        try {
          const sourcePath = resolveSignalsmithStretchMjs();
          const code = fs.readFileSync(sourcePath, 'utf-8');
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(code);
        } catch (err) {
          next(err);
        }
      });
    },
    generateBundle() {
      const sourcePath = resolveSignalsmithStretchMjs();
      const source = fs.readFileSync(sourcePath, 'utf-8');
      this.emitFile({
        type: 'asset',
        fileName: virtualPublicPath,
        source,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), signalsmithStretchPlugin()],
  optimizeDeps: {
    exclude: ['signalsmith-stretch'],
  },
});