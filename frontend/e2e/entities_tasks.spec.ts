import { expect, test, type Page } from '@playwright/test';
import { PASSWORD } from './credentials';

/** New entity, moving entities, department choices, the task side panel and project rules. */
async function login(page: Page, user: string) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/projects/);
  await page.locator('.org-xcard__open').first().click();
  await expect(page).toHaveURL(/\/entities/);
}

async function api(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ([m, p, b]) => {
      const csrf = decodeURIComponent(/organum_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '');
      const r = await fetch(p as string, {
        method: m as string,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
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

const entities = (page: Page) => page.getByRole('listbox', { name: 'Entities list' });

test('new entity: button, type presets, created in the open folder, then moved by dragging', async ({
  page,
}) => {
  await login(page, 'qa_admin');
  const p = (await api(page, 'GET', '/api/v1/directory/projects')).body[0].uuid as string;
  const depts = (await api(page, 'GET', `/api/v1/projects/${p}/departments`)).body as {
    id: string;
    name: string;
  }[];
  const id = (n: string) => depts.find((d) => d.name === n)!.id;
  await api(page, 'PUT', `/api/v1/projects/${p}/options/entities`, {
    types: ['Character', 'Prop'],
    presets: { Prop: [id('Modeling'), id('Lookdev')] },
  });
  await page.reload();

  // Inside the "props" folder: the entity is created there.
  await entities(page).getByRole('option', { name: /props/ }).dblclick();
  await page.getByRole('button', { name: 'New entity' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Entity' });
  await expect(dialog.getByLabel('Parent folder')).toHaveCount(0);
  await dialog.getByLabel('Entity name').fill('E2E Lamp');
  await expect(dialog).toContainText('01_Production/props/E2E_Lamp');
  await dialog.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Prop', exact: true }).click();
  const chosen = dialog.getByLabel('Chosen departments');
  await expect(chosen).toContainText('Modeling');
  await expect(chosen).toContainText('Lookdev');
  await dialog.getByRole('button', { name: 'Clear all' }).click();
  await expect(chosen.locator('.org-badge')).toHaveCount(0);
  await dialog.getByRole('combobox', { name: 'Add department' }).click();
  await page.getByRole('option', { name: 'Rigging', exact: true }).click();
  await expect(chosen).toContainText('Rigging');
  await dialog.getByRole('button', { name: 'Create' }).click();
  const lamp = entities(page).getByRole('option', { name: /E2E_Lamp/ });
  await expect(lamp).toBeVisible();

  // Drag to the root of 01_Production (the path above the list), confirm, files move.
  await lamp.dragTo(page.getByRole('button', { name: '01_Production' }));
  const confirm = page.getByRole('dialog', { name: 'Move entity' });
  await expect(confirm).toContainText('Its folder and every file in it');
  await confirm.getByRole('button', { name: 'Move' }).click();
  await expect(page.getByText("Moved 'E2E_Lamp' to 01_Production/")).toBeVisible();
  const tree = (await api(page, 'GET', `/api/v1/projects/${p}/entities`)).body;
  const moved = tree.entities.find((e: { name: string }) => e.name === 'E2E_Lamp');
  expect(moved.rel_path).toBe('E2E_Lamp');
  expect(moved.entity_type).toBe('Prop');
  expect(moved.departments.map((d: { name: string }) => d.name)).toEqual(['Rigging']);
  await api(page, 'DELETE', `/api/v1/projects/${p}/entities/${moved.id}`);
  await api(page, 'PUT', `/api/v1/projects/${p}/options/entities`, { types: [], presets: {} });
});

test('artists below the minimum level have no New entity button', async ({ page }) => {
  await login(page, 'art_sam');
  await expect(entities(page).getByRole('option').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'New entity' })).toHaveCount(0);
});

test('add department: New department opens Settings, quick department is added', async ({
  page,
}) => {
  await login(page, 'qa_admin');
  await entities(page).getByRole('option', { name: /hero_robot/ }).click();
  const col = page.getByRole('tree', { name: 'Entity departments and tasks' });
  await col.click({ button: 'right', position: { x: 10, y: 5 } });
  await page.getByRole('menuitem', { name: 'Add Department...' }).first().click();
  const dialog = page.getByRole('dialog', { name: /Add Department to hero_robot/ });
  await dialog.getByLabel('Quick department name').fill('E2E Grooming');
  await dialog.getByRole('button', { name: 'Create & add' }).click();
  await expect(col).toContainText('E2E Grooming');

  await col.click({ button: 'right', position: { x: 10, y: 5 } });
  await page.getByRole('menuitem', { name: 'Add Department...' }).first().click();
  await page.getByRole('combobox', { name: 'Department from catalog' }).click();
  await page.getByRole('option', { name: /New department/ }).click();
  await expect(page).toHaveURL(/section=departments/);

  const p = (await api(page, 'GET', '/api/v1/directory/projects')).body[0].uuid as string;
  const tree = (await api(page, 'GET', `/api/v1/projects/${p}/entities`)).body;
  const hero = tree.entities.find((e: { name: string }) => e.name === 'hero_robot');
  const ed = hero.departments.find((d: { name: string }) => d.name === 'E2E Grooming');
  await api(page, 'DELETE', `/api/v1/projects/${p}/entity-departments/${ed.id}`);
  const dept = (await api(page, 'GET', `/api/v1/projects/${p}/departments`)).body.find(
    (d: { name: string }) => d.name === 'E2E Grooming',
  );
  await api(page, 'DELETE', `/api/v1/projects/${p}/departments/${dept.id}`);
});

test('a task opens in the side panel, saved with Save; versions can be sent to review', async ({
  page,
}) => {
  await login(page, 'qa_admin');
  await entities(page).getByRole('option', { name: /hero_robot/ }).click();
  const col = page.getByRole('tree', { name: 'Entity departments and tasks' });
  const task = col.getByRole('treeitem', { name: /^beauty/ });
  await task.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Show Task…' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await task.click();

  const panel = page.locator('.org-viewer-layout [data-ui="task-detail"]');
  await expect(panel).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Annotation' })).toHaveCount(0);
  for (const gone of ['Summary', 'History', 'Versions & Sharing', 'Log Time']) {
    await expect(panel.getByText(gone, { exact: true })).toHaveCount(0);
  }
  await expect(panel.getByLabel('Depends on')).toBeVisible();
  await expect(panel.getByLabel('Needed by')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Share with client' })).toBeVisible();

  const desc = panel.getByLabel('Task description');
  const before = await desc.inputValue();
  const save = panel.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await desc.fill(`${before} (e2e)`);
  await expect(panel).toContainText('1 unsaved change');
  await save.click();
  await expect(panel).toContainText('No changes');
  await desc.fill(before);
  await save.click();
  await expect(panel).toContainText('No changes');
  await page.screenshot({ path: '../docs/screenshots/gui-task-panel-dark.png' });

  // A file brings the annotations back.
  const products = page.getByRole('tree', { name: 'Task product versions' });
  const file = products.getByRole('treeitem').filter({ hasText: /\.(exr|png|jpg|mp4)/ }).first();
  await file.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Submit for review' })).toBeVisible();
  await page.keyboard.press('Escape');
  await file.click();
  await expect(panel).toHaveCount(0);
});

test('pen settings close when the canvas is clicked', async ({ page }) => {
  await login(page, 'qa_admin');
  await entities(page).getByRole('option', { name: /hero_robot/ }).click();
  await page
    .getByRole('tree', { name: 'Entity departments and tasks' })
    .getByRole('treeitem', { name: /^beauty/ })
    .click();
  await page
    .getByRole('tree', { name: 'Task product versions' })
    .getByRole('treeitem', { name: /beauty_aovs\.exr/ })
    .first()
    .click();
  const viewer = page.locator('[data-ui="image-viewer-2d"]');
  await viewer.click({ button: 'right' });
  const size = page.getByRole('slider', { name: 'Stroke size slider' });
  await expect(size).toBeVisible();
  await size.focus();
  await page.keyboard.press('ArrowRight');
  await expect(size).toBeVisible();
  await viewer.click({ position: { x: 30, y: 30 } });
  await expect(size).toHaveCount(0);
});

test('topbar of a project: no wordmark, project name on the left', async ({ page }) => {
  await login(page, 'qa_admin');
  await expect(page.locator('.org-topbar [data-ui="brand-wordmark"]')).toHaveCount(0);
  const link = (await page.locator('.org-projectlink').boundingBox())!;
  expect(link.x).toBeLessThan(60);
});

test('settings: entity types, and per-person overrides instead of levels', async ({ page }) => {
  await login(page, 'qa_admin');
  await page.goto('/settings?section=entity_types');
  await page.getByLabel('New entity type').fill('E2E Vehicle');
  await page.getByRole('button', { name: 'Add type' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Entity types saved')).toBeVisible();
  await page.getByRole('button', { name: 'Remove type E2E Vehicle' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.goto('/settings?section=accounts');
  await page.getByRole('button', { name: /Sam Rivera/ }).click();
  // Each permission of the person: Default (follow the role) / Allow / Deny.
  const create = page.getByRole('radiogroup', { name: 'entity.create', exact: true });
  await expect(create).toBeVisible();
  await expect(create.getByRole('radio', { name: 'Default' })).toHaveAttribute('aria-checked', 'true');
});
