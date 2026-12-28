import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Connect, Plugin } from 'vite';
import { defineConfig } from 'vite';

// Two pages: the landing page (index.html, static, served at /) and the app (app.html: live scan,
// reports and the text pages). Every other path without a file extension is the app; the
// production proxy does the same rewrite.
export function appPath(url: string): boolean {
  const path = url.split('?')[0] ?? '/';
  if (path === '/' || path === '/index.html') return false;
  if (path.startsWith('/api/') || path.startsWith('/@') || path.startsWith('/src/')) return false;
  if (path.startsWith('/node_modules/') || path.startsWith('/assets/')) return false;
  return !/\.[a-z0-9]+$/i.test(path);
}

function appFallback(): Plugin {
  const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
    if (req.url && (req.method === 'GET' || req.method === 'HEAD') && appPath(req.url)) {
      req.url = '/app.html';
    }
    next();
  };
  return {
    name: 'openhood-app-fallback',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

// In development the API runs on its own port; the dev server forwards /api to it so the
// browser only ever talks to one origin, as it does in production behind the proxy.
export default defineConfig({
  plugins: [appFallback(), react(), tailwindcss()],
  appType: 'mpa',
  server: {
    proxy: { '/api': { target: 'http://127.0.0.1:3001', changeOrigin: false } },
  },
  build: {
    target: 'es2022',
    assetsDir: 'build',
    sourcemap: true,
    rollupOptions: { input: { index: 'index.html', app: 'app.html' } },
  },
});
