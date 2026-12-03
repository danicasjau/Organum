import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Data of the main end-to-end run, built by backend/tests/fixtures/e2e_project.py. */
export const E2E_DATA = path.join(FRONTEND, '.e2e-root', 'data');
export const E2E_PROJECT = path.join(E2E_DATA, 'e2e_project');
/** Written by the fixture builder (git-ignored): what docs-captures and manual runs sign in with. */
export const CREDENTIALS_FILE = path.join(E2E_DATA, 'e2e-credentials.json');
/** Empty data root of playwright.bootstrap.config.ts (wiped on each run). */
export const EMPTY_ROOT = path.join(FRONTEND, '.e2e-bootstrap-root');

/** A random password, made when a run starts. No password is written in the tests. */
export function newPassword(): string {
  return `E2e-${randomBytes(18).toString('base64url')}`;
}

/** The run's password: the configs set it once, before servers and workers start. */
export function ensureRunPassword(): void {
  process.env.ORGANUM_E2E_PASSWORD ??= newPassword();
}

/** Settings that point a test server at its own data folder, never the real data/. */
export function serverEnv(dataDir: string, webPort: number): Record<string, string> {
  const data = dataDir.split(path.sep).join('/');
  return {
    ORGANUM_APP_DB_URL: `sqlite+aiosqlite:///${data}/app.db`,
    ORGANUM_DATABASE_URL: `sqlite+aiosqlite:///${data}/organum.db`,
    ORGANUM_PROJECTS_ROOT: data,
    ORGANUM_ICONS_DIR: `${data}/icons`,
    ORGANUM_STORAGE_ROOT: `${data}/products`,
    ORGANUM_CACHE_ROOT: `${data}/cache`,
    ORGANUM_CORS_ORIGINS: JSON.stringify([`http://127.0.0.1:${webPort}`]),
  };
}
