import { fileURLToPath, URL } from 'node:url';
import { loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

function normalizeBase(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value || value === '/') return '/';
  return `/${value.replace(/^\/+|\/+$/g, '')}/`;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    base: normalizeBase(env.VITE_BASE_PATH),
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
      globals: true,
      exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
    },
  };
});
