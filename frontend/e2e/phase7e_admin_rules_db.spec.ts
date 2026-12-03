import { expect, test } from '@playwright/test';
import { PASSWORD } from './credentials';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loginAs, logoutViaMenu } from './helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCREENSHOTS_DIR = path.resolve(__dirname, '../../docs/screenshots/phase7e');

test.describe('Phase 7E — Admin Console Rules Engine, Raw DB Viewer, Templates & Security', () => {
  test('verifies Rules editor (preview + apply), Default Tasks, Dep Templates, DB viewer redaction, SQL console guard, Audit, and Producer/Client boundaries', async ({
    page,
  }) => {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      const text = msg.text();
      // Expected 400 when probing forbidden SQL (DELETE FROM users)
      if (msg.type() === 'error' && !text.includes('status of 400')) {
        errors.push(text);
      }
    });

    // The old Admin Console sections live in Settings now.
    const open = async (section: string) => {
      await page.goto(`/settings?section=${section}`);
      await expect(page).toHaveURL(new RegExp(`section=${section}`));
    };

    // 1. Admin (qa_admin) opens /admin -> Settings > Roles
    await loginAs(page, 'qa_admin', PASSWORD, { targetPath: '/admin' });
    await expect(page).toHaveURL(/\/settings\?section=roles/);
    await expect(page.getByRole('table', { name: 'Role permissions matrix' })).toBeVisible({
      timeout: 10000,
    });

    // 2. Default Tasks & Dependency Templates sections
    await open('default_tasks');
    await expect(page.locator('[data-ui="admin-default-tasks"]')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Department default tasks' })).toBeVisible();

    await open('dep_templates');
    await expect(page.locator('[data-ui="admin-dep-templates"]')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Dependency templates' })).toBeVisible();

    // 3. Rules Editor: create rule, verify live sentence, Preview matches, Save, Apply
    await open('rules');
    const rulesView = page.locator('[data-ui="admin-rules"]');
    await expect(rulesView).toBeVisible();

    await rulesView.getByRole('button', { name: '+ New Rule' }).click();
    await rulesView.getByLabel('Rule Name').fill('High priority shots');
    await rulesView.getByLabel('Condition 1 value').fill('shot');
    await expect(rulesView.locator('[data-ui="rule-sentence"]')).toContainText(
      'entity.type = shot',
    );
    await rulesView.getByRole('button', { name: 'Preview matches' }).click();
    // Earlier runs may already have applied the rule: the preview then predicts no change.
    await expect(rulesView.getByText(/Preview Matches \(\d+ tasks?, \d+ changes?\)/)).toBeVisible({
      timeout: 10000,
    });

    await rulesView.getByRole('button', { name: 'Save Rule' }).click();
    await expect(page.getByText('Saved rule "High priority shots".')).toBeVisible({
      timeout: 10000,
    });

    await rulesView.getByRole('button', { name: 'Apply to existing tasks' }).click();
    await expect(page.getByText(/Applied rule:/)).toBeVisible({ timeout: 10000 });

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'rules_dark.png') });
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'rules_light.png') });
    await page.getByRole('button', { name: 'Toggle theme' }).click();

    // 4. Enable SQL Console in Project > Production (verify Working Days & Link Depth too)
    await open('production');
    await expect(page.getByText('Working Days')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Link Dependency Depth' })).toBeVisible();
    const sqlCheckbox = page.getByRole('checkbox', { name: 'Enable read-only admin SQL console' });
    const sqlToggle = page.locator('.org-checkbox', { hasText: 'Enable read-only admin SQL console' });
    if (!(await sqlCheckbox.isChecked())) {
      await sqlToggle.click();
    }
    await expect(sqlCheckbox).toBeChecked();
    await page.getByRole('button', { name: 'Save Project Settings' }).click();
    await expect(page.getByText('Saved project settings.')).toBeVisible({ timeout: 10000 });

    // 5. Raw Read-Only Database Viewer & SQL Console
    await open('database');
    const dbView = page.locator('[data-ui="admin-database"]');
    await expect(dbView).toBeVisible();
    await dbView.getByRole('button', { name: /^users\b/ }).click();
    const usersTable = dbView.getByRole('table', { name: 'Table users' });
    await expect(usersTable).toBeVisible({ timeout: 10000 });
    await expect(usersTable.getByText('[REDACTED]').first()).toBeVisible();

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'database_dark.png') });
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'database_light.png') });
    await page.getByRole('button', { name: 'Toggle theme' }).click();

    // SQL Console: run safe SELECT and reject DELETE
    await dbView.getByRole('tab', { name: 'SQL Console' }).click();
    await dbView.getByLabel('Read-only SQL query').fill('SELECT username FROM users ORDER BY username ASC');
    await dbView.getByRole('button', { name: 'Run SELECT' }).click();
    await expect(dbView.getByRole('table', { name: 'SQL query results' })).toContainText('qa_admin', {
      timeout: 10000,
    });

    await dbView.getByLabel('Read-only SQL query').fill('DELETE FROM users');
    await dbView.getByRole('button', { name: 'Run SELECT' }).click();
    await expect(dbView.getByText(/Only read-only SELECT queries are permitted/i)).toBeVisible({
      timeout: 10000,
    });

    // 6. Audit Log shows rule & db inspection entries
    await open('audit');
    await expect(page.getByRole('cell', { name: 'admin.db.query' }).first()).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByRole('cell', { name: 'rule.created' }).first()).toBeVisible();

    // Restore SQL console disabled by default
    await open('production');
    await sqlToggle.click();
    await expect(sqlCheckbox).not.toBeChecked();
    await page.getByRole('button', { name: 'Save Project Settings' }).click();
    await expect(page.getByText('Saved project settings.')).toBeVisible({ timeout: 10000 });

    // 7. Producer (prod_maya): has Rules, but neither Roles nor Database
    await logoutViaMenu(page);
    await loginAs(page, 'prod_maya', PASSWORD, { targetPath: '/settings?section=rules' });
    await expect(page.locator('[data-ui="admin-rules"]')).toBeVisible({ timeout: 10000 });
    const tabs = page.locator('.org-setpanel__tab');
    await page.goto('/settings?section=accounts');
    await expect(tabs.first()).toBeVisible();
    await expect(tabs.filter({ hasText: /^Roles$/ })).toHaveCount(0);
    const nav = page.getByRole('complementary', { name: 'Settings panels' });
    await expect(nav.getByRole('button', { name: 'Audit & database' })).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
