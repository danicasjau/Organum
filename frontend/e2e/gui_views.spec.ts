import { expect, test, type Page } from '@playwright/test';
import { PASSWORD } from './credentials';
import { newPassword } from './env';

/** Main panel, project view, combined settings, executive pages and the document viewer. */
const shot = (name: string) => ({ path: `../docs/screenshots/gui-${name}.png` });

async function login(page: Page, user: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(PASSWORD);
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
    page.locator('.org-mainnav').evaluate((el) => {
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

test('main panels follow the role: Cost needs cost.view, Studios needs an administrator', async ({ page }) => {
  const cases = [
    { user: 'prod_maya', panels: ['Projects', 'Cost'], closed: ['/studios'] },
    { user: 'art_sam', panels: ['Projects'], closed: ['/studios', '/costs', '/super-cost'] },
  ];
  for (const { user, panels, closed } of cases) {
    await login(page, user);
    await expect(mainPanels(page)).toHaveText(panels);
    for (const path of closed) {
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
  await expect(projectPanels(page)).toHaveText(['ENTITIES', 'TASKS', 'COST', 'REVIEW LINKS', 'SETTINGS']);
  for (const gone of ['Workspace', 'View', 'Help']) {
    await expect(page.getByRole('menuitem', { name: gone })).toHaveCount(0);
    await expect(page.locator('.org-topbar').getByText(gone, { exact: true })).toHaveCount(0);
  }
  await page.screenshot(shot('project-dark'));
  const topbar = page.locator('.org-topbar');
  const size = (sel: string) =>
    topbar.locator(sel).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(await size('.org-projectlink')).toBeGreaterThan(await size('.org-panelswitch__tab'));
  await topbar.getByRole('button', { name: /^User menu/ }).click();
  await page.getByRole('menuitem', { name: 'My user' }).click();
  await expect(page).toHaveURL(/\/me/);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.locator('.org-projectlink').click();
  await expect(page).toHaveURL(/\/projects/);
});

test('combined settings: every section opens', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/settings');
  const nav = page.locator('.org-setnav');
  for (const title of ['Organization', 'Project', 'Application']) {
    await expect(nav.locator('.org-sidenav__title', { hasText: new RegExp(`^${title}$`, 'i') })).toBeVisible();
  }
  await expect(nav.locator('.org-sidenav button')).toHaveText([
    'Users & permissions',
    'Studios',
    'Departments & tasks',
    'General',
    'Audit & database',
    'GUI',
    'All projects',
    'Programs & system',
    'Credits',
  ]);
  const names = await nav.locator('.org-sidenav button').allInnerTexts();
  const content = page.locator('.org-setpanel > :not(.org-setpanel__head)').first();
  let tabs = 0;
  for (let i = 0; i < names.length; i++) {
    await nav.locator('.org-sidenav button').nth(i).click();
    await expect(page.locator('.org-setpanel__title')).toHaveText(names[i]!);
    const tab = page.locator('.org-setpanel__tab');
    for (let t = 0; t < Math.max(1, await tab.count()); t++) {
      if (await tab.count()) await tab.nth(t).click();
      // Something besides the navigation must be rendered.
      await expect.poll(() => content.innerText(), { message: `${names[i]} ${t}` }).not.toBe('');
      tabs++;
    }
  }
  expect(tabs).toBeGreaterThan(names.length);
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
  await expect(nav.getByRole('button', { name: 'GUI' })).toBeVisible();
  for (const gone of ['Audit & database', 'Programs & system']) {
    await expect(nav.getByRole('button', { name: gone })).toHaveCount(0);
  }
  const names = await nav.locator('.org-sidenav button').allInnerTexts();
  const tabs: string[] = [];
  for (let i = 0; i < names.length; i++) {
    await nav.locator('.org-sidenav button').nth(i).click();
    await expect(page.locator('.org-setpanel__title')).toHaveText(names[i]!);
    tabs.push(...(await page.locator('.org-setpanel__tab').allInnerTexts()));
  }
  expect(tabs).toContain('Members & permissions');
  for (const gone of ['Email (SMTP)', 'Roles', 'Database', 'All studios']) expect(tabs).not.toContain(gone);
});

test('cost of the selected project shows graphs', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/settings?section=cost');
  // The project page opens on Financing: spending graphs per studio, no aggregate tab.
  const tabs = page.getByRole('complementary', { name: 'Cost tab' }).getByRole('button');
  await expect(tabs).toHaveText(['Financing', 'Budget']);
  await expect(page.locator('.org-vchart').first()).toBeVisible();
  await expect(page.locator('.org-vsvg__col').first()).toBeVisible();
  const budgeted = page.locator('.org-vtile', { hasText: 'Budgeted' });
  await expect(budgeted.filter({ hasNotText: /Budgeted\s*0\.00/ }).first()).toBeVisible();
  await page.screenshot({ ...shot('project-cost-dark'), fullPage: true });
});

test('executive cost: tabs in the side column, graphs, keyboard readout', async ({ page }) => {
  await login(page, 'qa_admin');
  await mainPanels(page).filter({ hasText: 'Cost' }).click();
  const tabs = page.getByRole('complementary', { name: 'Cost tab' }).getByRole('button');
  const names = ['Graphs', 'Financing', 'Budget', 'Totals'];
  await expect(tabs).toHaveText(names);
  await expect(page.locator('.org-vchart').first()).toBeVisible();
  const svg = page.locator('.org-vsvg').first();
  await svg.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.org-vchart__read strong').first()).toHaveText(/\d/);
  await page.screenshot(shot('executive-cost-dark'));
  await page.getByRole('button', { name: 'Toggle theme' }).click();
  await page.screenshot(shot('executive-cost-light'));
  await page.getByRole('button', { name: 'Toggle theme' }).click();
  for (const name of names.slice(1)) {
    await tabs.filter({ hasText: name }).click();
    await expect(tabs.filter({ hasText: name })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.org-xpage').first()).toContainText(/ORGANUM Demo|Demo Studio|E2E Studio/);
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

test('projects window: star, hide, archive, list and new project', async ({ page }) => {
  await login(page, 'qa_admin');
  const card = page.locator('.org-xcard', { hasText: 'ORGANUM Demo' });
  const show = async (name: string | RegExp) => {
    await page.getByRole('button', { name: 'Projects to show' }).click();
    await page.getByRole('menuitemradio', { name }).click();
  };
  const option = async (name: string | RegExp) => {
    await card.getByRole('button', { name: /^Options of/ }).click();
    await page.getByRole('menuitem', { name }).click();
  };
  await expect(card.locator('.org-xcard__info')).toHaveCSS('opacity', '0');
  await card.hover();
  await expect(card.locator('.org-xcard__info')).toHaveCSS('opacity', '1');

  await option('Star');
  await show('Starred');
  await expect(card).toBeVisible();
  await page.reload();
  await show('Starred');
  await expect(card).toBeVisible();
  await option('Remove star');
  await expect(card).toHaveCount(0);

  await show('All active');
  await option('Hide');
  await expect(card).toHaveCount(0);
  await show(/^Hidden/);
  await option('Show again');

  await show('All active');
  await option(/^Archive/);
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  await expect(card).toHaveCount(0);
  await show('Archived');
  await option('Restore from archive');
  await show('All active');
  await expect(card).toBeVisible();

  await show('List');
  await expect(card).toHaveAttribute('data-layout', 'list');
  await page.reload();
  await expect(card).toHaveAttribute('data-layout', 'list');
  await page.getByRole('button', { name: 'New project' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Create project' })).toBeDisabled();
});

test('people who are not administrators cannot archive or create projects', async ({ page }) => {
  await login(page, 'art_sam');
  await expect(page.getByRole('button', { name: 'New project' })).toHaveCount(0);
  await page.getByRole('button', { name: /^Options of/ }).first().click();
  await expect(page.getByRole('menuitem', { name: 'Hide' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Archive|settings/ })).toHaveCount(0);
});

test('review queue: the decisions of the task, and changes need a comment', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/tasks');
  await page
    .getByRole('complementary', { name: 'Task views' })
    .getByRole('button', { name: /^Review Queue/ })
    .click();
  const row = page.getByRole('listitem').filter({ hasText: 'hero_robot_LIG_beauty' });
  for (const name of ['View', 'Approve', 'Request changes', 'Hold']) {
    await expect(row.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await row.getByRole('button', { name: 'Request changes' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Request changes/ }).click();
  await expect(dialog).toContainText('A comment is required');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await row.getByRole('button', { name: 'View', exact: true }).click();
  await expect(page).toHaveURL(/\/viewer\?task=/);
});

test('viewer: thin topbar, pen settings on right click, coloured folder', async ({ page }) => {
  await login(page, 'qa_admin');
  const { id } = await fileId(page, '.exr');
  await page.goto(`/viewer?file=${id}`);
  const bar = page.getByRole('toolbar', { name: 'Viewer controls' });
  await expect(bar.getByRole('slider', { name: 'Exposure stops slider' })).toBeVisible();
  expect((await page.locator('.org-viewer-toprow').boundingBox())!.height).toBeLessThan(56);
  await expect(bar.getByRole('slider', { name: 'Stroke opacity slider' })).toHaveCount(0);
  await page.locator('[data-ui="image-viewer-2d"]').click({ button: 'right' });
  const opacity = page.getByRole('slider', { name: 'Stroke opacity slider' });
  await expect(opacity).toBeVisible();
  await opacity.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(opacity).toHaveAttribute('aria-valuenow', '99');
  await expect(page.getByRole('slider', { name: 'Stroke size slider' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(opacity).toHaveCount(0);

  const set = (color: string) =>
    page.evaluate(async (c) => {
      const pr = (await (await fetch('/api/v1/directory/projects')).json())[0].uuid;
      const csrf = decodeURIComponent(/organum_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '');
      const r = await fetch(`/api/v1/directory/projects/${pr}/folders`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ rel_path: 'props', display_name: '', color: c, visibility: 'inherit', rules: [] }),
      });
      return r.status;
    }, color);
  expect(await set('--series-5')).toBe(204);
  await page.goto('/entities');
  const folder = page.getByRole('option', { name: /props/ });
  const plain = page.getByRole('option', { name: /shots/ });
  await expect(folder).toHaveAttribute('data-colored', 'true');
  await expect(folder.locator('.org-color-dot')).toHaveCount(0);
  const bg = (l: typeof folder) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg(folder)).not.toBe(await bg(plain));
  await folder.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Folder settings…' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await set('')).toBe(204);
});

test('GUI settings: themes, corners and text size are kept', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/settings?section=gui');
  const html = page.locator('html');
  for (const [name, skin, theme] of [
    ['White', 'classic', 'light'],
    ['Ultra dark', 'ultra', 'dark'],
    ['G dark', 'g', 'dark'],
    ['G white', 'g', 'light'],
  ] as const) {
    await page.getByRole('radio', { name: new RegExp(`^${name}`) }).click();
    await expect(html).toHaveAttribute('data-skin', skin);
    await expect(html).toHaveAttribute('data-theme', theme);
  }
  const button = page.getByRole('button', { name: 'Restore defaults' });
  const style = (p: 'fontSize' | 'borderTopLeftRadius') =>
    button.evaluate((el, k) => parseFloat(getComputedStyle(el)[k]), p);
  expect(await style('borderTopLeftRadius')).toBeGreaterThan(8);
  await page.getByRole('radio', { name: 'Square' }).click();
  expect(await style('borderTopLeftRadius')).toBeLessThan(4);
  await page.getByRole('radio', { name: '130%' }).click();
  expect(await style('fontSize')).toBeCloseTo(15.6, 1);
  await page.reload();
  expect(await style('fontSize')).toBeCloseTo(15.6, 1);
  await page.getByRole('button', { name: 'Toggle theme' }).click();
  await expect(html).toHaveAttribute('data-skin', 'g');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await button.click();
  await expect(html).toHaveAttribute('data-skin', 'classic');
  expect(await style('fontSize')).toBe(12);
});

test('documentation opens from the user, with a capture in every chapter', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.getByRole('button', { name: /^User menu/ }).click();
  await page.getByRole('menuitem', { name: 'Documentation' }).click();
  await expect(page).toHaveURL(/\/docs/);
  const items = page.getByRole('complementary', { name: 'Documentation chapters' }).getByRole('button');
  await expect(items.first()).toBeVisible();
  const n = await items.count();
  expect(n).toBeGreaterThan(20);
  for (let i = 0; i < n; i++) {
    await items.nth(i).click();
    const img = page.locator('.org-docs__capture img');
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1440);
  }
  await page.getByLabel('Search the documentation').fill('gantt push');
  await expect(items).toHaveCount(1);
});

test('users panel: account, permissions, departments and time of one person', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/users');
  await page.getByRole('button', { name: /Sam Rivera/ }).click();
  const person = page.getByRole('complementary', { name: 'User Sam Rivera' });
  for (const title of ['Account', 'Permissions in ORGANUM Demo', 'Departments and studio', 'Time and capacity']) {
    await expect(person.getByRole('button', { name: title })).toBeVisible();
  }
  // Per permission: Default (follow the role), Allow or Deny; an override always wins.
  const rule = person.getByRole('radiogroup', { name: 'cost.view', exact: true });
  const pick = (name: string) => rule.getByRole('radio', { name }).click();
  await pick('Deny');
  await expect(rule.getByRole('radio', { name: 'Deny' })).toHaveAttribute('aria-checked', 'true');
  await pick('Default');
  await expect(rule.getByRole('radio', { name: 'Default' })).toHaveAttribute('aria-checked', 'true');
});

test('sign in: says which field is wrong, and shows the password on demand', async ({ page }) => {
  await page.goto('/login');
  const user = page.getByLabel('Username');
  const pass = page.getByLabel('Password');
  await user.fill('no_such_person');
  await pass.fill(newPassword());
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByText('No account with this username')).toBeVisible();
  await expect(user).toHaveAttribute('aria-invalid', 'true');
  await page.screenshot({ path: '../docs/screenshots/gui-login-unknown-dark.png' });

  await user.fill('art_sam');
  await pass.fill(newPassword());
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByText(/Incorrect password\. \d+ attempts? left/)).toBeVisible();
  await expect(page.getByText('The password is not correct for this account.')).toBeVisible();
  await expect(pass).toHaveValue('');
  await expect(pass).toBeFocused();
  await page.screenshot({ path: '../docs/screenshots/gui-login-password-dark.png' });

  await pass.fill(PASSWORD);
  await expect(pass).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show the characters' }).click();
  await expect(pass).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide the characters' }).click();
  await expect(pass).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/projects/);
});

test('status badge: click it to change the status, only with the moves you may make', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/tasks');
  const grid = page.getByRole('table', { name: 'Tasks table' });
  const badge = grid.getByRole('button', { name: /change status$/ }).first();
  await badge.click();
  const menu = page.getByRole('menu', { name: /^Change status of/ });
  await expect(menu.getByRole('menuitem').first()).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Put on hold|Resume/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});
