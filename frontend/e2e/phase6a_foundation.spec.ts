import { expect, test } from '@playwright/test';
import { PASSWORD } from './credentials';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loginAs } from './helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCREENSHOTS_DIR = path.resolve(__dirname, '../../docs/screenshots');

test.describe('Phase 6A Foundation — Projects, Settings, Departments & PanelSwitcher', () => {
  test('opens /entities default workspace, creates a project in Projects, manages departments & launchers', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const tempProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'organum-e2e-proj-'));

    try {
      await loginAs(page, 'qa_admin', PASSWORD, { targetPath: '/entities' });
      await expect(page).toHaveURL(/\/entities/);
      await expect(page.locator('.org-topbar .org-projectlink')).toBeVisible();
      await expect(page.getByRole('link', { name: 'ENTITIES', exact: true })).toBeVisible();

      // Demo project entity loaded by default on startup + default viewer loaded
      await expect(page.getByRole('option', { name: /hero_robot/ })).toBeVisible({
        timeout: 10000,
      });
      await expect(page.locator('[data-ui="image-viewer-2d"]')).toBeVisible({ timeout: 10000 });
      await expect(page.locator('.org-viewer2d__overlay')).toHaveCount(0, { timeout: 10000 });
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'phase6a-workspace-dark.png'),
      });

      // Create an empty project from Projects > New project
      await page.goto('/projects');
      await page.getByRole('button', { name: 'New project' }).click();
      await page.getByLabel('Project name').fill('E2E Alpha Show');
      await page.getByLabel('Project folder').fill(tempProjectDir);
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'phase6a-settings-project-dark.png'),
      });
      await page.getByRole('button', { name: 'Create project' }).click();
      const alpha = page.locator('.org-xcard', { hasText: 'E2E Alpha Show' });
      await expect(alpha).toBeVisible({ timeout: 15000 });

      // Verify project files written on disk
      expect(fs.existsSync(path.join(tempProjectDir, '00_Pipeline', 'project.json'))).toBe(true);
      expect(fs.existsSync(path.join(tempProjectDir, '00_Pipeline', 'project.db'))).toBe(true);
      expect(fs.existsSync(path.join(tempProjectDir, '01_Production'))).toBe(true);

      // Open it: accounts are global, so there is no second sign-in.
      await alpha.locator('.org-xcard__open').click();
      await expect(page).toHaveURL(/\/entities/);
      await expect(page.getByRole('link', { name: 'E2E Alpha Show' })).toBeVisible();

      // Starting departments come from project_defaults.json; add a custom one
      await page.goto('/settings?section=departments');
      const departments = page.locator('[data-ui="departments-settings"]').getByRole('list', {
        name: 'Departments',
      });
      await expect(departments.getByRole('button', { name: /^Modeling name:/ })).toBeVisible();
      await expect(departments.getByRole('button', { name: /^Compositing name:/ })).toBeVisible();
      await page.getByLabel('New department name').fill('CFX Cloth');
      await page.getByLabel('New department name').press('Enter');
      await expect(departments.getByRole('button', { name: /^CFX Cloth name:/ })).toBeVisible();
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, 'phase6a-settings-departments-dark.png'),
      });

      // Settings > Programs & system > Applications (autodetect + add + save)
      await page.goto('/settings?section=applications');
      await page.getByRole('button', { name: 'Autodetect Installed DCCs' }).click();
      await page.getByRole('button', { name: 'Add Launcher' }).click();
      await page.getByRole('button', { name: 'Save Launchers' }).click();
      await expect(page.getByText('Saved application launchers')).toBeVisible();

      // Back to the fixture project
      await page.goto('/projects');
      await page.locator('.org-xcard', { hasText: 'ORGANUM Demo' }).locator('.org-xcard__open').click();
      await expect(page.getByRole('option', { name: /hero_robot/ })).toBeVisible({
        timeout: 10000,
      });

      expect(errors).toEqual([]);
    } finally {
      // Remove created project reference via Forget before cleaning up temp dir
      await page.evaluate(async () => {
        const csrfMatch = document.cookie.match(/(?:^|; )organum_csrf=([^;]+)/);
        const csrf = csrfMatch?.[1] ? decodeURIComponent(csrfMatch[1]) : '';
        const res = await fetch('/api/v1/projects', { credentials: 'include' });
        if (!res.ok) return;
        const list = (await res.json()) as Array<{ uuid: string; name: string }>;
        for (const target of list.filter((p) => p.name === 'E2E Alpha Show')) {
          await fetch(`/api/v1/projects/${target.uuid}`, {
            method: 'DELETE',
            credentials: 'include',
            headers: csrf ? { 'X-CSRF-Token': csrf } : {},
          });
        }
      });
      try {
        fs.rmSync(tempProjectDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Ignore transient Windows file lock if server cleanup lags
      }
    }
  });
});

