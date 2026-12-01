import { expect, test, type Page } from '@playwright/test';

/** Main panel, project view, combined settings, executive pages and the document viewer. */
const shot = (name: string) => ({ path: `../docs/screenshots/gui-${name}.png` });

async function login(page: Page, user: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill('DemoPass123!');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/projects/);
}

const problems: string[] = [];
test.beforeEach(({ page }) => {
  problems.length = 0;
  page.on('pageerror', (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

const mainPanels = (page: Page) => page.getByRole('navigation', { name: 'Main panels' }).getByRole('link');
const projectPanels = (page: Page) =>
  page.getByRole('navigation', { name: 'Workspace panels' }).getByRole('link');

test('main panel: centred title, three panels, orange in dark and blue in light', async ({ page }) => {
  await login(page, 'qa_admin');
  await expect(mainPanels(page)).toHaveText(['Projects', 'Studios', 'Cost']);
  const title = (await page.locator('.org-mainbar__title').boundingBox())!;
  expect(Math.abs(title.x + title.width / 2 - 720)).toBeLessThan(12);
  const hue = () =>
    page.locator('.org-mainbar').evaluate((el) => {
      const [r, , b] = getComputedStyle(el).borderBottomColor.match(/[\d.]+/g)!.map(Number);
      return r! > b! ? 'orange' : 'blue';
    });
  expect(await hue()).toBe('orange');
  await expect(page.locator('.org-xcard').first()).toBeVisible();
  await page.screenshot(shot('main-dark'));
  // Movie poster: 2:3.
  const cover = (await page.locator('.org-xcard__cover').first().boundingBox())!;
  expect(cover.height / cover.width).toBeGreaterThan(1.4);
  await page.getByRole('button', { name: 'Toggle theme' }).click();
  expect(await hue()).toBe('blue');
  await page.screenshot(shot('main-light'));
  await page.getByRole('button', { name: 'Toggle theme' }).click();
});

test('only Projects for everyone else', async ({ page }) => {
  for (const user of ['prod_maya', 'art_sam']) {
    await login(page, user);
    await expect(mainPanels(page)).toHaveText(['Projects']);
    for (const path of ['/studios', '/costs', '/super-cost']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/projects/);
    }
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
  }
});

test('project view topbar', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.locator('.org-xcard__open').first().click();
  await expect(page).toHaveURL(/\/entities/);
  await expect(projectPanels(page)).toHaveText(['ENTITIES', 'TASKS', 'SETTINGS']);
  for (const gone of ['Workspace', 'View', 'Help']) {
    await expect(page.getByRole('menuitem', { name: gone })).toHaveCount(0);
    await expect(page.locator('.org-topbar').getByText(gone, { exact: true })).toHaveCount(0);
  }
  await page.screenshot(shot('project-dark'));
  await page.locator('.org-topbar').getByRole('link', { name: 'QA Administrator' }).click();
  await expect(page).toHaveURL(/\/me/);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.locator('.org-projectlink').click();
  await expect(page).toHaveURL(/\/projects/);
});

test('combined settings: every section opens', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/settings');
  const nav = page.locator('.org-setnav');
  for (const title of ['People', 'Projects', 'General']) {
    await expect(nav.locator('.org-sidenav__title', { hasText: new RegExp(`^${title}$`, 'i') })).toBeVisible();
  }
  const names = await nav.locator('.org-sidenav button').allInnerTexts();
  expect(names.length).toBe(29);
  for (let i = 0; i < names.length; i++) {
    await nav.locator('.org-sidenav button').nth(i).click();
    // Something besides the navigation must be rendered.
    await expect
      .poll(() => page.locator('.org-settings > :not(.org-setnav)').first().innerText(), { message: names[i] })
      .not.toBe('');
  }
  await page.goto('/settings?section=members');
  await expect(page.getByText('Maya Chen')).toBeVisible();
  await page.screenshot(shot('settings-dark'));
  await page.goto('/users?section=roles');
  await expect(page).toHaveURL(/\/settings\?section=roles/);
});

test('producer settings hide what the role cannot use', async ({ page }) => {
  await login(page, 'prod_maya');
  await page.goto('/settings');
  const nav = page.locator('.org-setnav');
  await expect(nav.getByRole('button', { name: 'Cost' })).toBeVisible();
  for (const gone of ['Email (SMTP)', 'Role limits', 'Database', 'Companies (studios)']) {
    await expect(nav.getByRole('button', { name: gone, exact: true })).toHaveCount(0);
  }
});

test('cost of the selected project shows graphs', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/settings?section=cost');
  await expect(page.locator('.org-vchart')).toHaveCount(4);
  await expect(page.locator('.org-vsvg__col').first()).toBeVisible();
  await expect(page.locator('.org-vtile', { hasText: 'Projected cost' })).not.toContainText(/\s0\.00/);
  await page.screenshot({ ...shot('project-cost-dark'), fullPage: true });
});

test('executive cost: index on the left, graphs, keyboard readout', async ({ page }) => {
  await login(page, 'qa_admin');
  await mainPanels(page).filter({ hasText: 'Cost' }).click();
  await expect(page.getByRole('complementary', { name: 'Cost index' })).toBeVisible();
  await expect(page.locator('.org-vchart')).toHaveCount(6);
  const svg = page.locator('.org-vsvg').first();
  await svg.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.org-vchart__read strong').first()).toHaveText(/\d/);
  await page.screenshot(shot('executive-cost-dark'));
  await page.getByRole('button', { name: 'Toggle theme' }).click();
  await page.screenshot(shot('executive-cost-light'));
  await page.getByRole('button', { name: 'Toggle theme' }).click();
  for (const name of ['By project', 'By company', 'Share of production', 'Financing plan', 'Money sources', 'Costs']) {
    await page.locator('.org-sidenav').getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.org-xpage')).toContainText(/ORGANUM Demo|Demo Studio/);
  }
});

test('studios: create, edit, delete', async ({ page }) => {
  await login(page, 'qa_admin');
  await mainPanels(page).filter({ hasText: 'Studios' }).click();
  await expect(page.locator('.org-studio')).not.toHaveCount(0);
  await page.getByRole('button', { name: 'New studio' }).click();
  await page.getByLabel('Studio name').fill('Temp Studio');
  await page.getByRole('button', { name: 'Create studio' }).click();
  const form = page.getByRole('complementary', { name: 'Studio Temp Studio' });
  await expect(form).toBeVisible();
  await page.getByLabel('Studio name').fill('Temp Renamed');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.org-studio', { hasText: 'Temp Renamed' })).toBeVisible();
  await page.locator('.org-studio', { hasText: 'Demo Studio North' }).click();
  await page.screenshot(shot('studios-dark'));
  await page.locator('.org-studio', { hasText: 'Temp Renamed' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.org-studio', { hasText: 'Temp Renamed' })).toHaveCount(0);
});

async function fileId(page: Page, ext: string): Promise<{ id: string; notes: string }> {
  return page.evaluate(async (e) => {
    const p = (await (await fetch('/api/v1/directory/projects')).json())[0].uuid;
    const tree = await (await fetch(`/api/v1/projects/${p}/entities`)).json();
    const files = tree.entities.flatMap((x: never) =>
      (x as { departments: { tasks: { product?: { versions: { files: { id: string; filename: string }[] }[] } }[] }[] }).departments.flatMap((d) =>
        d.tasks.flatMap((t) => (t.product?.versions ?? []).flatMap((v) => v.files)),
      ),
    ) as { id: string; filename: string }[];
    const id = files.find((f) => f.filename.endsWith(e))!.id;
    const notes = `/api/v1/projects/${p}/files/${id}/notes`;
    const csrf = decodeURIComponent(/organum_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '');
    for (const n of await (await fetch(notes)).json()) {
      await fetch(`${notes}/${n.id}`, { method: 'DELETE', headers: { 'X-CSRF-Token': csrf } });
    }
    return { id, notes };
  }, ext);
}

test('PDF: one annotations panel, pages at the bottom, full screen, share', async ({ page }) => {
  await login(page, 'qa_admin');
  const { id, notes } = await fileId(page, '.pdf');
  await page.goto(`/viewer?file=${id}`);
  await expect(page.locator('.org-pdf__tspan').first()).toBeAttached();

  const strip = page.locator('[data-ui="page-strip"]');
  const stage = (await page.locator('.org-pdf__viewport').boundingBox())!;
  const bar = (await strip.boundingBox())!;
  expect(bar.y).toBeGreaterThanOrEqual(stage.y + stage.height - 2);
  await strip.getByRole('button', { name: 'Next page' }).click();
  await expect(strip.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page');

  const feed = page.getByLabel('Annotations and comments');
  await page.getByLabel('Review annotation note').fill('Check this page');
  await page.keyboard.press('Enter');
  await expect(feed.locator('.org-docmsg')).toHaveCount(1);
  await expect(feed).toContainText('page 2');
  await expect(page.getByRole('radio', { name: 'Task comment' })).toHaveCount(0);

  // Drawing uses the pencil of the tool strip and lands in the same list.
  await page.keyboard.press('Escape');
  await page.locator('.org-pdf__viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('b');
  const box = (await page.locator('.org-doclayer').boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 120, { steps: 8 });
  await page.mouse.up();
  await expect(feed.locator('.org-docmsg')).toHaveCount(2);
  await page.screenshot(shot('pdf-dark'));
  // Nothing was copied anywhere else.
  expect(await page.evaluate(async (u) => (await (await fetch(u)).json()).length, notes)).toBe(2);

  // Choosing a note goes to its page.
  await strip.getByRole('button', { name: 'Page 1', exact: true }).click();
  await feed.locator('.org-docmsg__head').first().click();
  await expect(strip.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page');

  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect
    .poll(async () => (await page.locator('.org-viewer-center').boundingBox())!.x)
    .toBe(0);
  await page.screenshot(shot('pdf-fullscreen-dark'));
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(page.locator('.org-viewer-center[data-full]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Share this file' }).click();
  await expect(page.getByRole('dialog').locator('.org-xlist__row')).toHaveCount(1);
});

test('spreadsheet: a message is anchored to the picked cell', async ({ page }) => {
  await login(page, 'qa_admin');
  const { id } = await fileId(page, '.csv');
  await page.goto(`/viewer?file=${id}`);
  const note = page.getByLabel('Review annotation note');
  await expect(page.locator('.org-xsheet td').first()).toBeVisible();
  await note.fill('no cell yet');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Pick a cell first')).toBeVisible();
  await page.locator('.org-xsheet td').nth(1).click();
  await note.fill('on B1');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Annotations and comments')).toContainText('B1');
  await expect(page.locator('.org-xsheet td[data-note="true"]')).toHaveCount(1);
});

test('every product version can be shared as a playlist', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/entities');
  await page.getByRole('option', { name: /hero_robot/ }).click();
  await page.getByRole('tree', { name: 'Entity departments and tasks' }).getByRole('treeitem').nth(1).click();
  const share = page.getByRole('button', { name: /^Share v\d+/ }).first();
  await share.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Title')).toHaveValue(/hero_robot/);
  await expect(dialog.locator('.org-xlist__row').first()).toBeVisible();
});
