import { defineConfig } from '@playwright/test';
import { E2E_DATA, ensureRunPassword, serverEnv } from './e2e/env';

// Runs against its own data folder (frontend/.e2e-root), filled by the fixture builder.
ensureRunPassword();

const API_PORT = 18000;
const WEB_PORT = 14173;

export default defineConfig({
  testDir: './e2e',
  // Needs its own empty data root: run via `npm run test:e2e:bootstrap`.
  testIgnore: /cr04_bootstrap\.spec\.ts/,
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 1440, height: 900 },
  },
  webServer: [
    {
      command:
        'uv run python -m tests.fixtures.e2e_project && ' +
        `uv run uvicorn app.main:app --host 127.0.0.1 --port ${API_PORT}`,
      cwd: '../backend',
      url: `http://127.0.0.1:${API_PORT}/healthz`,
      timeout: 600_000,
      reuseExistingServer: false,
      env: { ...serverEnv(E2E_DATA, WEB_PORT), ORGANUM_E2E_PASSWORD: process.env.ORGANUM_E2E_PASSWORD ?? '' },
    },
    {
      command: `npm run preview -- --host 127.0.0.1 --port ${WEB_PORT}`,
      port: WEB_PORT,
      env: { ORGANUM_API_TARGET: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
    },
  ],
});
