import { expect, test, type Page } from '@playwright/test';
import { PASSWORD } from './credentials';
import { newPassword } from './env';

const GUEST_PASSWORD = newPassword();

/** v04: login, projects, Cost Control, share and notifications on the demo project. */

async function login(page: Page, user: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(PASSWORD);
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

/** One production studio on the demo project, with nothing left over from earlier runs. */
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
  await api(page, 'PUT', `/api/v1/directory/projects/${p}/studios`, [
    { studio_id: s, share_pct: 60 },
  ]);
  const base = `/api/v1/cost/${p}/${s}`;
  for (const i of (await api(page, 'GET', `${base}/items`)).body) {
    await api(page, 'DELETE', `${base}/items/${i.id}`);
  }
  for (const x of (await api(page, 'GET', `${base}/financing`)).body.sources) {
    await api(page, 'DELETE', `${base}/sources/${x.id}`);
  }
  await api(page, 'PUT', `${base}/projection`, { months: {} });
  return { p, s, base };
}

test('aggregate views start from the main panel', async ({ page }) => {
  await login(page, 'qa_admin');
  await page
    .getByRole('navigation', { name: 'Main panels' })
    .getByRole('button', { name: 'Tasks of all active projects' })
    .click();
  await expect(page.getByText(/^[1-9]\d* tasks$/)).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-tasks-all-dark.png' });
  await page.getByRole('link', { name: 'ENTITIES' }).click();
  await expect(page.locator('.org-xlist__row').first()).toContainText('01_Production');
});

test('an artist sees only their own things', async ({ page }) => {
  await login(page, 'art_sam');
  await page.goto('/super-cost');
  await expect(page).toHaveURL(/\/projects/);
  expect((await api(page, 'GET', '/api/v1/cost/scopes')).status).toBe(403);
  expect((await api(page, 'GET', '/api/v1/cost/super/overview')).status).toBe(403);
  expect((await api(page, 'GET', '/api/v1/directory/audit')).status).toBe(403);
});

test('cost control: source, cost, cashflow drag, version, super admin', async ({ page }) => {
  const { base } = await setup(page);
  await page.goto('/cost?tab=financing');
  // Every studio linked to the project has its own block; work in the test's own studio.
  const mine = page.getByRole('region', { name: 'E2E Studio' });
  await mine.getByRole('button', { name: 'Add source' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('ICEC grant');
  await dialog.getByRole('button', { name: 'Add date' }).click();
  await dialog.getByRole('button', { name: 'Add required task' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: 'ICEC grant' }).getByRole('button')).toBeVisible();
  await expect(page.locator('.org-cost-alert[data-alert="red"]')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-cost-financing-dark.png' });

  await page.goto('/cost?tab=budget');
  await mine.getByRole('tab', { name: 'Table' }).click();
  await mine.getByRole('button', { name: 'Add cost' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Licences');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(mine.getByText('1 costs')).toBeVisible();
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
  await expect(mine.getByText('Projected total 90.00')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-cost-spending-dark.png' });

  await mine.getByRole('tab', { name: 'Calendar' }).click();
  const bar = mine.getByRole('button', { name: /^Licences/ });
  await bar.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(async () => (await api(page, 'GET', `${base}/items`)).body[0].months)
    .toEqual({ '2026-01': 30, '2026-02': 30, '2026-03': 30 });
  // Drag the right edge one month further with the mouse.
  const grip = mine.locator('.org-mgantt__grip[data-side="end"]').first();
  const box = (await grip.boundingBox())!;
  const cell = (await mine
    .locator('.org-mgantt__head .org-mgantt__cells > span')
    .first()
    .boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 2 + cell.width, box.y + 5, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => Object.keys((await api(page, 'GET', `${base}/items`)).body[0].months).length)
    .toBe(4);
  await page.screenshot({ path: '../docs/screenshots/v04-cost-cashflow-dark.png' });

  await mine.getByRole('tab', { name: 'Table' }).click();
  await mine.getByRole('button', { name: 'Versions…' }).click();
  const versions = page.getByRole('dialog', { name: /^Versions/ });
  await versions.getByLabel('Version label').fill('e2e');
  await versions.getByRole('button', { name: 'Save as draft' }).click();
  await expect(versions.getByText('No changes.')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-cost-saves-dark.png' });
  await page.keyboard.press('Escape');

  await page.goto('/costs?section=share');
  await expect(page.getByText('E2E Studio 60%')).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-super-cost-dark.png' });
});

test('a pasted block edits the spending grid', async ({ page }) => {
  const { base } = await setup(page);
  for (const name of ['A', 'B']) {
    await api(page, 'POST', `${base}/items`, { name, start: '2026-01-01', amount: 1 });
  }
  await page.goto('/cost?tab=budget');
  const mine = page.getByRole('region', { name: 'E2E Studio' });
  await mine.getByRole('tab', { name: 'Table' }).click();
  const grid = mine.getByRole('grid', { name: 'Budget' });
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

test('financing: expected spending per month; entity dialog creates its cost', async ({ page }) => {
  const { p, base } = await setup(page);
  await api(page, 'POST', `${base}/items`, {
    name: 'Paid',
    start: '2026-01-10',
    amount: 40,
    paid: true,
  });
  await page.goto('/cost?tab=financing');
  const mine = page.getByRole('region', { name: 'E2E Studio' });
  await expect(mine.locator('.org-vtile', { hasText: 'Spent (paid costs)' })).toContainText(
    '40.00',
  );
  await mine.getByRole('button', { name: 'Add expected spending…' }).click();
  const plan = page.getByRole('dialog', { name: 'Expected spending per month' });
  await plan.getByRole('textbox', { name: 'Expected 2026-01' }).fill('55,5');
  await plan.getByRole('button', { name: 'Save' }).click();
  await expect(plan).toHaveCount(0);
  await expect(mine.locator('.org-vlegend').first()).toContainText('Expected');
  const fin = (await api(page, 'GET', `${base}/financing`)).body;
  expect(fin.projection).toEqual({ '2026-01': 55.5 });

  // A new entity, with a new cost made for it from the same dialog.
  const old = (await api(page, 'GET', `/api/v1/projects/${p}/entities`)).body.entities.find(
    (e: { name: string }) => e.name === 'E2E_Costed',
  );
  if (old) await api(page, 'DELETE', `/api/v1/projects/${p}/entities/${old.id}`);
  await page.goto('/entities');
  await page.getByRole('button', { name: 'New entity' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Entity' });
  await dialog.getByLabel('Entity name').fill('E2E Costed');
  // Other studios of the project may be listed too: use the test's own.
  await expect(dialog.getByRole('combobox', { name: 'Bind to a cost' })).toBeVisible();
  const studio = dialog.getByRole('combobox', { name: 'Cost studio' });
  if (await studio.count()) {
    await studio.click();
    await page.getByRole('option', { name: 'E2E Studio', exact: true }).click();
  }
  await dialog.getByRole('combobox', { name: 'Bind to a cost' }).click();
  await page.getByRole('option', { name: 'Create a new cost…' }).click();
  await dialog.getByLabel('Cost price').fill('120');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  const tree = (await api(page, 'GET', `/api/v1/projects/${p}/entities`)).body;
  const ent = tree.entities.find((e: { name: string }) => e.name === 'E2E_Costed');
  await expect
    .poll(async () =>
      (await api(page, 'GET', `${base}/items`)).body
        .filter((i: { entities: string[] }) => i.entities.includes(ent.id))
        .map((i: { name: string; amount: number }) => [i.name, i.amount]),
    )
    .toEqual([['E2E Costed', 120]]);
  // The Budget table names the entity.
  await page.goto('/cost?tab=budget');
  await mine.getByRole('tab', { name: 'Table' }).click();
  await expect(mine.getByRole('grid', { name: 'Budget' })).toContainText('E2E_Costed');
  await api(page, 'DELETE', `/api/v1/projects/${p}/entities/${ent.id}`);
});

test('review link: guest flow, then revoked', async ({ page, browser }) => {
  await login(page, 'qa_admin');
  await page.locator('[data-ui="project-card"] .org-xcard__open').click();
  await page.goto('/share');
  await page.getByRole('button', { name: 'New review link' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title').fill('E2E review');
  await dialog.getByLabel('Guest password').fill(GUEST_PASSWORD);
  await dialog.getByPlaceholder('Find files to add').fill('png');
  await dialog.locator('button.org-xlist__row').first().click();
  await dialog.getByRole('button', { name: 'Create link' }).click();
  const url = await dialog.getByLabel('Link', { exact: true }).inputValue();
  const path = new URL(url).pathname;

  const ctx = await browser.newContext();
  const guest = await ctx.newPage();
  await guest.goto(`http://127.0.0.1:14173${path}`);
  await guest.getByRole('textbox', { name: /Password/ }).fill(GUEST_PASSWORD);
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
  await expect(
    guest.locator('.org-review-comment', { hasText: 'Looks great' }).first(),
  ).toContainText('Gina Guest');
  await guest.screenshot({ path: '../docs/screenshots/v04-guest-review-dark.png' });
  expect((await api(guest, 'GET', '/api/v1/directory/projects')).status).toBe(401);

  await page.goto('/notifications');
  await expect(page.getByText(/Gina Guest \(guest\) commented/).first()).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-notifications-dark.png' });

  // The link's items list their comments; one can be copied into the task's comments.
  await page.goto('/share');
  await page.getByRole('button', { name: 'Items and comments' }).first().click();
  await page.locator('.org-review-items button.org-xlist__row').first().click();
  const card = page.locator('.org-review-comment', { hasText: 'Looks great' });
  await expect(card).toContainText('Gina Guest');
  await card.getByRole('button', { name: 'Import to task comments' }).click();
  await expect(page.getByText('Added to the task comments')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Import to task comments' })).toHaveCount(0);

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
  await page.goto('/users');
  await page.getByRole('button', { name: /Maya Chen/ }).click();
  // No numeric levels: the person has a role and per-permission overrides.
  await expect(page.getByLabel('Power', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('radiogroup', { name: 'cost.view', exact: true })).toBeVisible();
  await page.screenshot({ path: '../docs/screenshots/v04-users-dark.png' });
});

test('PDF annotation: draw a stroke, reload, export', async ({ page }) => {
  await login(page, 'qa_admin');
  const p = (await api(page, 'GET', '/api/v1/directory/projects')).body[0].uuid;
  const tree = (await api(page, 'GET', `/api/v1/projects/${p}/entities`)).body;
  type F = { id: string; filename: string };
  const files: F[] = tree.entities.flatMap(
    (e: { departments: { tasks: { product?: { versions: { files: F[] }[] } }[] }[] }) =>
      e.departments.flatMap((d) =>
        d.tasks.flatMap((t) => (t.product?.versions ?? []).flatMap((v) => v.files)),
      ),
  );
  const pdf = files.find((f) => f.filename.endsWith('.pdf'))!;
  const notes = `/api/v1/projects/${p}/files/${pdf.id}/notes`;
  for (const n of (await api(page, 'GET', notes)).body)
    await api(page, 'DELETE', `${notes}/${n.id}`);
  await page.goto(`/viewer?file=${pdf.id}`);
  // The page is laid out only once the canvas has its real size.
  await expect(page.locator('.org-pdf__tspan').first()).toBeAttached();
  await page.keyboard.press('b');
  const layer = page.locator('.org-doclayer');
  const box = (await layer.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 140, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel('Annotations and comments').getByText('page 1')).toBeVisible();
  await expect.poll(async () => (await api(page, 'GET', notes)).body.length).toBe(1);
  await page.screenshot({ path: '../docs/screenshots/v04-pdf-notes-dark.png' });
  const head = await page.evaluate(async (u) => {
    const r = await fetch(u);
    return [r.status, (await r.text()).slice(0, 5)];
  }, `/api/v1/projects/${p}/files/${pdf.id}/annotated.pdf`);
  expect(head).toEqual([200, '%PDF-']);
});
