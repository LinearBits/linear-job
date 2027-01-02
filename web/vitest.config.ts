import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.join(here, 'standalone'),
      '@jobs': path.join(here, 'apps/jobs'),
      '@jobs-platform': path.join(here, 'jobsPlatform'),
      '@test': path.join(here, 'standalone/test'),
      '@linearbits/jobs-contracts': path.join(here, 'host-contracts'),
    },
  },
  test: {
    server: { deps: { inline: [/@linearbits\//] } },
    environment: 'node',
    globals: true,
    clearMocks: true,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    testTimeout: 20_000,
    hookTimeout: 20_000,
    setupFiles: [path.join(here, 'standalone/testSetup.ts')],
    include: [
      'apps/**/*.test.{ts,tsx}',
      'jobsPlatform/**/*.test.{ts,tsx}',
      'modules/**/*.test.{ts,tsx}',
      'standalone/**/*.test.{ts,tsx}',
    ],
    exclude: ['node_modules/**', 'dist/**'],
  },
});
