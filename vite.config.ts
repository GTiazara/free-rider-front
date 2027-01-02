import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

function normalizeBase(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value || value === '/') return '/';
  return `/${value.replace(/^\/+|\/+$/g, '')}/`;
}

function readPackageVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string };
  if (!pkg.version) throw new Error('package.json doit contenir une version');
  return pkg.version;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    base: normalizeBase(env.VITE_BASE_PATH),
    define: {
      __APP_VERSION__: JSON.stringify(readPackageVersion()),
    },
    plugins: [vue()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: env.API_PROXY_TARGET || 'http://localhost:3000',
          changeOrigin: true,
          rewrite: path => path.replace(/^\/api/, ''),
        },
      },
    },
    test: {
      environment: 'jsdom',
      environmentOptions: {
        jsdom: {
          url: 'http://localhost/',
        },
      },
      globals: true,
      // Les tests de performance/géométrie et les scénarios d'intégration
      // peuvent dépasser 5 s lorsque les 8 workers saturent le CPU : garder un
      // délai généreux sans masquer les blocages réels.
      testTimeout: 15_000,
      setupFiles: ['./vitest.setup.ts'],
      exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
    },
  };
});
