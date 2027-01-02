import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { normalizePwaBase, serviceWorkerScopeForBase } from '@linearbits/shared/pwa/scope';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = normalizePwaBase(process.env.VITE_APP_BASE_PATH || '/jobs/');
const swScope = serviceWorkerScopeForBase(base);

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here, '');
  const jobsApiTarget = env.VITE_JOBS_API_URL || 'http://127.0.0.1:8082';
  const coreApiTarget = env.VITE_CORE_API_URL || 'http://127.0.0.1:8080';

  return {
    base,
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'auto',
        scope: swScope,
        manifest: {
          name: 'Linear Jobs',
          short_name: 'Linear Jobs',
          description:
            'Job search, pipeline tracking, Resume Studio, AI Apply, and hiring workspace.',
          start_url: base,
          scope: swScope,
          display: 'standalone',
          theme_color: '#131413',
          background_color: '#131413',
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          globIgnores: ['**/on-demand/**'],
          runtimeCaching: [
            {
              urlPattern: ({ sameOrigin, url }) =>
                sameOrigin &&
                /\/assets\/(?:on-demand\/[^/]+\.js|pdf\.worker\.min-[\w-]+\.mjs)$/.test(
                  url.pathname,
                ),
              handler: 'CacheFirst',
              options: {
                cacheName: 'linear-jobs-on-demand-v1',
                cacheableResponse: { statuses: [200] },
                expiration: { maxEntries: 20, maxAgeSeconds: 30 * 24 * 60 * 60 },
              },
            },
          ],
          navigateFallback: `${base}index.html`,
          navigateFallbackAllowlist: [/^\/jobs(?:\/|$)/],
          navigateFallbackDenylist: [/^\/api(?:\/|$)/, /^\/ws(?:\/|$)/, /^\/healthz$/],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.join(here, 'standalone'),
        '@jobs': path.join(here, 'apps/jobs'),
        '@jobs-platform': path.join(here, 'jobsPlatform'),
        '@linearbits/jobs-contracts': path.join(here, 'host-contracts'),
      },
    },
    server: {
      port: 5176,
      strictPort: true,
      proxy: {
        '/api/jobs': { target: jobsApiTarget, changeOrigin: true },
        '/api/resumes': { target: jobsApiTarget, changeOrigin: true },
        '/api/employer': { target: jobsApiTarget, changeOrigin: true },
        '/api/public/resumes': { target: jobsApiTarget, changeOrigin: true },
        '/api/public/offer-shares': { target: jobsApiTarget, changeOrigin: true },
        '/api/extension': { target: jobsApiTarget, changeOrigin: true },
        '/api/oauth': { target: jobsApiTarget, changeOrigin: true },
        '/.well-known/oauth-': { target: jobsApiTarget, changeOrigin: true },
        '/.well-known/openid-configuration': { target: jobsApiTarget, changeOrigin: true },
        '/.well-known/mcp': { target: jobsApiTarget, changeOrigin: true },
        '/api/mcp': { target: jobsApiTarget, changeOrigin: true },
        '/api/telegram': { target: jobsApiTarget, changeOrigin: true },
        '/api/mail/inbound': { target: jobsApiTarget, changeOrigin: true },
        '/api': { target: coreApiTarget, changeOrigin: true },
        '/healthz': { target: jobsApiTarget, changeOrigin: true },
      },
    },
    build: {
      outDir: path.join(here, 'dist'),
      emptyOutDir: true,
      rolldownOptions: {
        output: {
          chunkFileNames(chunk) {
            const optionalTool =
              /\/(?:pdfjs-dist|@pdf-lib\/fontkit|docx|jspdf|html2canvas|@linearbits\/encyclopedia|linear-encyclopedia)\//;
            return chunk.isDynamicEntry && optionalTool.test(chunk.facadeModuleId ?? '')
              ? 'assets/on-demand/[name]-[hash].js'
              : 'assets/[name]-[hash].js';
          },
        },
      },
    },
  };
});
