import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Empty data root used by playwright.bootstrap.config.ts (wiped on each run). */
export const EMPTY_ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '.e2e-bootstrap-root',
);

/** Test-only value, passed to the server through ORGANUM_INITIAL_ADMIN_PASSWORD. */
export const INITIAL_ADMIN_PASSWORD = 'E2eInitialPass1!';
