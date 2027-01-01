import { availableParallelism } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

// Les tests sont indépendants (contexte navigateur et mocks propres à chacun),
// mais les scènes MapLibre/WebGL saturent vite le CPU/GPU : au-delà de 2
// workers parallèles, les tests temps réel deviennent lents et instables
// (mesuré : 7 workers → 35 échecs et ~16 min sur 8 cœurs logiques).
const detectedWorkers = Math.min(2, Math.max(1, availableParallelism() - 1));
const configuredWorkers = Number(process.env.E2E_WORKERS);
const workers =
  Number.isFinite(configuredWorkers) && configuredWorkers > 0
    ? Math.floor(configuredWorkers)
    : detectedWorkers;

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: true,
  workers,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:8080',
    channel: 'chrome',
    trace: 'retain-on-failure',
    launchOptions: {
      // Accélération matérielle quand elle est disponible (D3D11/ANGLE sur
      // cette machine) : indispensable pour paralléliser les scènes MapLibre.
      // `--enable-unsafe-swiftshader` garde un repli logiciel si aucun GPU.
      args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
    },
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
});
