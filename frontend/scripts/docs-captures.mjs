/* global fetch, localStorage */
/**
 * Captures of the documentation (src/features/docs/captures), taken from the end-to-end fixture.
 *   DOCS_URL=http://127.0.0.1:5173 npm run docs:captures [name...]
 * Point it at a server with fixture data only: what is on screen is published with the application.
 * Signs in with DOCS_USER / DOCS_PASSWORD, or else with frontend/.e2e-root/data/e2e-credentials.json
 * (written by backend/tests/fixtures/e2e_project.py). No password is stored in this file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.DOCS_URL ?? 'http://127.0.0.1:5173';
const CREDENTIALS = path.resolve(HERE, '../.e2e-root/data/e2e-credentials.json');

function credentials() {
  if (process.env.DOCS_USER && process.env.DOCS_PASSWORD) {
    return { user: process.env.DOCS_USER, password: process.env.DOCS_PASSWORD };
  }
  if (!fs.existsSync(CREDENTIALS)) {
    throw new Error(
      `Set DOCS_USER and DOCS_PASSWORD, or build the fixture first (npm run test:e2e): ${CREDENTIALS}`,
    );
  }
  const saved = JSON.parse(fs.readFileSync(CREDENTIALS, 'utf8'));
  return { user: process.env.DOCS_USER ?? saved.admin, password: saved.password };
}

const { user: USER, password: PASSWORD } = credentials();
const OUT = path.resolve(HERE, '../src/features/docs/captures');
const only = process.argv.slice(2);

const view = (name) => async (page) => {
  await page.goto(`${BASE}/tasks`);
  await page
    .getByRole('complementary', { name: 'Task views' })
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click();
};
const at = (url) => (page) => page.goto(`${BASE}${url}`);
const gui = (patch) => async (page) => {
  await page.evaluate((p) => localStorage.setItem('organum.gui', JSON.stringify(p)), patch);
  await page.goto(`${BASE}/projects`);
  await page.locator('.org-xcard').first().waitFor();
};

/** File of the demo project with one extension. */
async function openFile(page, ext) {
  const id = await page.evaluate(async (e) => {
    const p = (await (await fetch('/api/v1/directory/projects')).json())[0].uuid;
    const tree = await (await fetch(`/api/v1/projects/${p}/entities`)).json();
    return tree.entities
      .flatMap((x) => x.departments)
      .flatMap((d) => d.tasks)
      .flatMap((t) => t.product?.versions ?? [])
      .flatMap((v) => v.files)
      .find((f) => f.filename.endsWith(e)).id;
  }, ext);
  await page.goto(`${BASE}/viewer?file=${id}`);
  await page.locator('[data-ui="viewer-topbar"]').waitFor();
}

const CAPTURES = {
  projects: async (page) => {
    await page.goto(`${BASE}/projects`);
    await page.locator('.org-xcard').first().waitFor();
    await page.getByRole('button', { name: /^Options of/ }).first().click();
  },
  'user-menu': async (page) => {
    await page.goto(`${BASE}/entities`);
    await page.getByRole('option', { name: /hero_robot/ }).click();
    await page.getByRole('button', { name: /^User menu/ }).click();
  },
  me: at('/me'),
  notifications: at('/notifications'),
  entities: async (page) => {
    await page.goto(`${BASE}/entities`);
    await page.getByRole('option', { name: /hero_robot/ }).click();
    await page
      .getByRole('tree', { name: 'Entity departments and tasks' })
      .getByRole('treeitem')
      .nth(1)
      .click();
  },
  viewer: async (page) => {
    await openFile(page, '.exr');
    await page.waitForTimeout(2500);
    await page.locator('.org-viewer-viewport-main').click({ button: 'right', position: { x: 240, y: 180 } });
  },
  document: (page) => openFile(page, '.pdf'),
  'tasks-grid': view('Grid'),
  'tasks-matrix': view('Matrix'),
  'tasks-gantt': view('Gantt'),
  'tasks-workload': view('Workload'),
  'tasks-kanban': view('Kanban'),
  'review-queue': view('Review Queue'),
  'tasks-confo': view('Confo'),
  cost: at('/settings?section=cost'),
  'executive-cost': at('/costs'),
  share: at('/settings?section=share'),
  'settings-users': async (page) => {
    await page.goto(`${BASE}/settings?section=accounts`);
    await page.locator('.org-xlist__row', { hasText: 'Artist' }).first().click();
  },
  'settings-studios': at('/settings?section=linked_studios'),
  'settings-departments': at('/settings?section=departments'),
  'settings-general': at('/settings?section=general'),
  'settings-gui': at('/settings?section=appearance'),
  'theme-ultra': gui({ theme: 'ultra' }),
  'theme-g': gui({ theme: 'g-light' }),
};

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.DOCS_CHROMIUM });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
let failed = 0;
page.on('pageerror', (e) => {
  console.error(`page error: ${e.message}`);
  failed++;
});
await page.goto(`${BASE}/login`);
await page.getByLabel('Username').fill(USER);
await page.getByLabel('Password').fill(PASSWORD);
await page.getByRole('button', { name: 'Sign In' }).click();
await page.waitForURL(/\/projects/);
await page.locator('.org-xcard__open').first().click();
await page.waitForURL(/\/entities/);

for (const [name, show] of Object.entries(CAPTURES)) {
  if (only.length && !only.includes(name)) continue;
  try {
    await show(page);
    await page.waitForTimeout(1800);
    await page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 82 });
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${e.message.split('\n')[0]}`);
  }
}
await browser.close();
process.exit(failed ? 1 : 0);
