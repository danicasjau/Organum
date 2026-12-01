import { expect, test, type Page } from '@playwright/test';

/** v04: login, projects, Cost Control, share and notifications on the demo project. */
const PW = 'DemoPass123!';

async function login(page: Page, user: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/projects/);
}

async function api(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ([m, p, b]) => {
      const csrf = /organum_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '';
      const r = await fetch(p as string, {
        method: m as string,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': decodeURIComponent(csrf) },
        body: b === undefined ? undefined : JSON.stringify(b),
      });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null };
    },
    [method, path, body] as const,
  );
}

const problems: string[] = [];
test.beforeEach(({ page }) => {
  problems.length = 0;
  page.on('pageerror', (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

/** One production company on the demo project, with nothing left over from earlier runs. */
async function setup(page: Page) {
  await login(page, 'qa_admin');
  const projects = (await api(page, 'GET', '/api/v1/directory/projects')).body;
  const p = projects[0].uuid as string;
  let studios = (await api(page, 'GET', '/api/v1/directory/studios')).body;
  if (!studios.some((s: { name: string }) => s.name === 'E2E Studio')) {
    await api(page, 'POST', '/api/v1/directory/studios', { name: 'E2E Studio' });
    studios = (await api(page, 'GET', '/api/v1/directory/studios')).body;
  }
  const s = studios.find((x: { name: string }) => x.name === 'E2E Studio').id as string;
  await api(page, 'PUT', `/api/v1/directory/projects/${p}/studios`, [{ studio_id: s, share_pct: 60 }]);
  const base = `/api/v1/cost/${p}/${s}`;
  for (const i of (await api(page, 'GET', `${base}/items`)).body) {
    await api(page, 'DELETE', `${base}/items/${i.id}`);
  }
  for (const x of (await api(page, 'GET', `${base}/financing`)).body.sources) {
    await api(page, 'DELETE', `${base}/sources/${x.id}`);
  }
  return { p, s, base };
}

test('projects grid, topbar and project switcher', async ({ page }) => {
  await login(page, 'qa_admin');
  await expect(page.locator('[data-ui="project-card"]')).toHaveCount(1);
  for (const tab of ['PROJECT SETTINGS', 'COST CONTROL', 'ALL COSTS', 'SHARE']) {
    await expect(page.getByRole('link', { name: tab, exact: true })).toBeVisible();
  }
  await page.screenshot({ path: '../docs/screenshots/v04-projects-dark.png' });
  await page.locator('[data-ui="project-card"] .org-xcard__open').click();
  await expect(page).toHaveURL(/\/entities/);
  await expect(page.locator('.org-project-chip').first()).toContainText('ORGANUM Demo');
  await page.getByRole('button', { name: 'Switch project' }).click();
  await page.getByRole('menuitem', { name: 'All active projects' }).click();
  await expect(page.locator('.org-xlist__row').first()).toContainText('01_Production');
  await page.getByRole('link', { name: 'TASKS' }).click();
  await expect(page.getByText(/^[1-9]\d* tasks$/)).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-tasks-all-dark.png' });
});

test('an artist sees only their own things', async ({ page }) => {
  await login(page, 'art_sam');
  for (const tab of ['PROJECT SETTINGS', 'COST CONTROL', 'ALL COSTS']) {
    await expect(page.getByRole('link', { name: tab, exact: true })).toHaveCount(0);
  }
  await page.goto('/super-cost');
  await expect(page).toHaveURL(/\/projects/);
  expect((await api(page, 'GET', '/api/v1/cost/scopes')).status).toBe(403);
  expect((await api(page, 'GET', '/api/v1/cost/super/overview')).status).toBe(403);
  expect((await api(page, 'GET', '/api/v1/directory/audit')).status).toBe(403);
});

test('cost control: source, cost, cashflow drag, version, super admin', async ({ page }) => {
  const { base } = await setup(page);
  await page.goto('/cost?tab=financing');
  await page.getByRole('button', { name: 'Add source' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('ICEC grant');
  await dialog.getByRole('button', { name: 'Add date' }).click();
  await dialog.getByRole('button', { name: 'Add requirement' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'ICEC grant' })).toBeVisible();
  await expect(page.locator('.org-cost-alert[data-alert="red"]')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-cost-financing-dark.png' });

  await page.getByRole('link', { name: 'COST CONTROL' }).click();
  await page.goto('/cost?tab=spending');
  await page.getByRole('button', { name: 'Add cost' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Licences');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('1 costs')).toBeVisible();
  const item = (await api(page, 'GET', `${base}/items`)).body[0];
  await api(page, 'PUT', `${base}/items/${item.id}`, {
    rev: item.rev,
    name: 'Licences',
    type: 'limited',
    start: '2026-01-01',
    end: '2026-02-28',
    amount: 90,
    tags: ['bills'],
  });
  await page.reload();
  await expect(page.getByText('Projected total 90.00')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-cost-spending-dark.png' });

  await page.goto('/cost?tab=cashflow');
  const bar = page.getByRole('button', { name: /^Licences/ });
  await bar.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(async () => (await api(page, 'GET', `${base}/items`)).body[0].months)
    .toEqual({ '2026-01': 30, '2026-02': 30, '2026-03': 30 });
  // Drag the right edge one month further with the mouse.
  const grip = page.locator('.org-mgantt__grip[data-side="end"]').first();
  const box = (await grip.boundingBox())!;
  const cell = (await page.locator('.org-mgantt__head .org-mgantt__cells > span').first().boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 2 + cell.width, box.y + 5, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => Object.keys((await api(page, 'GET', `${base}/items`)).body[0].months).length)
    .toBe(4);
  await page.screenshot({ path: '../docs/screenshots/v04-cost-cashflow-dark.png' });

  await page.goto('/cost?tab=saves');
  await page.getByLabel('Version label').fill('e2e');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByText('No changes.')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-cost-saves-dark.png' });

  await page.goto('/super-cost');
  await expect(page.getByText('E2E Studio 60%')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-super-cost-dark.png' });
});

test('a pasted block edits the spending grid', async ({ page }) => {
  const { base } = await setup(page);
  for (const name of ['A', 'B']) {
    await api(page, 'POST', `${base}/items`, { name, start: '2026-01-01', amount: 1 });
  }
  await page.goto('/cost?tab=spending');
  const grid = page.getByRole('grid', { name: 'Spending' });
  await grid.getByText('1.00').first().click();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', '10\n20');
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.getByText('Projected total 30.00')).toBeVisible();
});

test('review link: guest flow, then revoked', async ({ page, browser }) => {
  await login(page, 'qa_admin');
  await page.locator('[data-ui="project-card"] .org-xcard__open').click();
  await page.goto('/share');
  await page.getByRole('button', { name: 'New review link' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title').fill('E2E review');
  await dialog.getByLabel('Guest password').fill('guestpass');
  await dialog.getByPlaceholder('Find files to add').fill('png');
  await dialog.locator('button.org-xlist__row').first().click();
  await dialog.getByRole('button', { name: 'Create link' }).click();
  const url = await dialog.getByLabel('Link', { exact: true }).inputValue();
  const path = new URL(url).pathname;

  const ctx = await browser.newContext();
  const guest = await ctx.newPage();
  await guest.goto(`http://127.0.0.1:14173${path}`);
  await guest.getByRole('textbox', { name: /Password/ }).fill('guestpass');
  await guest.getByLabel('Your name').fill('Gina Guest');
  await guest.getByLabel('Your email').fill('gina@example.com');
  await guest.getByRole('button', { name: 'Open review' }).click();
  await expect(guest.getByRole('heading', { name: 'E2E review' })).toBeVisible();
  const img = guest.locator('img.org-review-media');
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await guest.getByLabel('New comment').fill('Looks great');
  await guest.getByRole('button', { name: 'Send comment' }).click();
  await expect(guest.getByLabel('New comment')).toHaveValue('');
  await expect(guest.locator('.org-xbox', { hasText: 'Looks great' })).toContainText('Gina Guest');
  await guest.screenshot({ path: '../docs/screenshots/v04-guest-review-dark.png' });
  expect((await api(guest, 'GET', '/api/v1/directory/projects')).status).toBe(401);

  await page.goto('/notifications');
  await expect(page.getByText(/Gina Guest \(guest\) commented/).first()).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-notifications-dark.png' });

  await page.goto('/share');
  await page.getByRole('button', { name: 'Revoke' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByText('Revoked').first()).toBeVisible();
  await guest.reload();
  await expect(guest.getByText('no longer active')).toBeVisible();
  await ctx.close();
});

test('project settings and users panel', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/project-settings');
  await expect(page.getByLabel('Title')).toHaveValue('ORGANUM Demo');
  await page.getByRole('tab', { name: 'Members & permissions' }).or(page.getByRole('button', { name: 'Members & permissions' })).click();
  await expect(page.getByText('Maya Chen')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-project-settings-dark.png' });
  await page.goto('/users');
  await page.getByRole('button', { name: /Maya Chen/ }).click();
  await expect(page.getByLabel('Power', { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-users-dark.png' });
});

test('PDF annotation: draw a stroke, reload, export', async ({ page }) => {
  await login(page, 'qa_admin');
  const p = (await api(page, 'GET', '/api/v1/directory/projects')).body[0].uuid;
  const tree = (await api(page, 'GET', `/api/v1/projects/${p}/entities`)).body;
  type F = { id: string; filename: string };
  const files: F[] = tree.entities.flatMap((e: { departments: { tasks: { product?: { versions: { files: F[] }[] } }[] }[] }) =>
    e.departments.flatMap((d) => d.tasks.flatMap((t) => (t.product?.versions ?? []).flatMap((v) => v.files))),
  );
  const pdf = files.find((f) => f.filename.endsWith('.pdf'))!;
  const notes = `/api/v1/projects/${p}/files/${pdf.id}/notes`;
  for (const n of (await api(page, 'GET', notes)).body) await api(page, 'DELETE', `${notes}/${n.id}`);
  await page.goto(`/viewer?file=${pdf.id}`);
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  // The page is laid out only once the canvas has its real size.
  await expect(page.locator('.org-pdf__tspan').first()).toBeAttached();
  const layer = page.locator('.org-doclayer');
  const box = (await layer.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 140, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel('Annotations').getByText('page 1')).toBeVisible();
  await expect.poll(async () => (await api(page, 'GET', notes)).body.length).toBe(1);
  await page.screenshot({ path: '../docs/screenshots/v04-pdf-notes-dark.png' });
  const head = await page.evaluate(async (u) => {
    const r = await fetch(u);
    return [r.status, (await r.text()).slice(0, 5)];
  }, `/api/v1/projects/${p}/files/${pdf.id}/annotated.pdf`);
  expect(head).toEqual([200, '%PDF-']);
});
