import { expect, test } from '@playwright/test';
import { PASSWORD } from './credentials';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annotationsSwitch,
  clearAnnotations,
  expectAnnotationCount,
  loginAs,
  selectDemoFile,
  selectTask,
} from './helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCREENSHOTS_DIR = path.resolve(__dirname, '../../docs/screenshots');

test.describe('Phase 2 /viewer Vertical Slice', () => {
  test('loads products, switches EXR AOVs & PSD layers, saves annotations, ignores laser, captures dark/light screenshots', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await loginAs(page, 'qa_admin', PASSWORD, { targetPath: '/viewer' });
    await expect(page.locator('.org-topbar .org-projectlink')).toBeVisible();
    await selectTask(page, 'beauty');
    const prodTree = page.getByRole('tree', { name: 'Task product versions' });
    await expect(prodTree.getByRole('treeitem', { name: /beauty\.png/ }).first()).toBeVisible();
    await expect(prodTree.getByRole('treeitem', { name: /beauty_aovs\.exr/ }).first()).toBeVisible();
    await expect(prodTree.getByRole('treeitem', { name: /concept_layers\.psd/ }).first()).toBeVisible();

    // Verify no A/B or N control exists in viewer topbar
    const topbar = page.getByRole('toolbar', { name: 'Viewer controls' });
    await expect(topbar).toBeVisible();
    await expect(topbar.getByText('A/B')).toHaveCount(0);

    // 1. Open beauty_aovs.exr: AOVs in the layer strip, file info under Structure & Info
    await selectDemoFile(page, 'beauty', /beauty_aovs\.exr/);
    const aovs = page.getByRole('region', { name: 'EXR AOVs' });
    await expect(aovs.getByRole('button', { name: 'depth.Z' })).toBeVisible();
    await page.getByRole('radio', { name: 'Structure & Info' }).click();
    await expect(page.getByText('SHA-256')).toBeVisible();
    await aovs.getByRole('button', { name: 'depth.Z' }).click();
    await expect(aovs.getByRole('button', { name: 'depth.Z' })).toHaveAttribute('aria-pressed', 'true');

    // 2. Adjust exposure & zoom on EXR + check NumberField fill, switch to PSD & back -> state restored
    // Arrow keys step 0.1 stop; double-click resets to 0.
    const evInput = page.getByRole('slider', { name: 'Exposure stops slider' });
    await evInput.focus();
    await page.keyboard.press('ArrowRight', { delay: 10 });
    for (let i = 1; i < 15; i++) await page.keyboard.press('ArrowRight');
    await expect(evInput).toHaveAttribute('aria-valuenow', /^1\.5/);

    // 2b. Test View Background popover (Default -> Gradient -> Default)
    await page.getByRole('button', { name: 'View settings' }).click();
    await page.getByRole('combobox', { name: 'Viewport background' }).click();
    await page.getByRole('option', { name: 'Gradient' }).click();
    await expect(page.locator('[data-ui="image-viewer-2d"]')).toHaveAttribute('data-bg', 'gradient');
    await page.getByRole('combobox', { name: 'Viewport background' }).click();
    await page.getByRole('option', { name: 'Default' }).click();
    await page.keyboard.press('Escape');

    await page.getByRole('treeitem', { name: /concept_layers\.psd/ }).click();
    const psdLayers = page.getByRole('region', { name: 'PSD Layers' });
    await expect(psdLayers.getByRole('button', { name: /RimAccent/ }).first()).toBeVisible();
    await psdLayers.getByRole('button', { name: /RimAccent/ }).first().click(); // isolate layer

    await page.getByRole('treeitem', { name: /beauty_aovs\.exr/ }).click();
    await expect(evInput).toHaveAttribute('aria-valuenow', /^1\.5/);

    // 3. Draw a 2D vector stroke on beauty.png, verify Saved, reload and assert persistence
    await page.getByRole('treeitem', { name: /beauty\.png/ }).click();
    // Clean slate if an earlier aborted run left an annotation
    await clearAnnotations(page);

    await page.getByRole('button', { name: 'Free Draw' }).click();
    const svg = page.locator('[data-ui="annotation-layer-2d"]');
    const box = await svg.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + 120, box!.y + 120);
    await page.mouse.down();
    await page.mouse.move(box!.x + 180, box!.y + 160);
    await page.mouse.move(box!.x + 220, box!.y + 130);
    await page.mouse.up();

    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 5000 });

    // 4. Draw Laser stroke and verify saved annotation count stays 1
    await page.getByRole('button', { name: 'Laser Pointer (ephemeral)' }).click();
    await page.mouse.move(box!.x + 100, box!.y + 200);
    await page.mouse.down();
    await page.mouse.move(box!.x + 160, box!.y + 220);
    await page.mouse.up();
    await expectAnnotationCount(page, 1);

    // Reload page and confirm annotation persisted
    await page.reload();
    await expectAnnotationCount(page, 1);

    // Capture Dark screenshot
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'phase2-viewer-dark.png') });

    // Switch to Light theme and capture Light screenshot
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'phase2-viewer-light.png') });

    // Clean up test annotations & test Enter-to-submit annotation history
    await annotationsSwitch(page).click();
    const noteBox = page.getByRole('textbox', { name: 'Review annotation note' });
    await noteBox.fill('Second note submitted with Enter');
    await noteBox.press('Enter');
    await expectAnnotationCount(page, 2);
    await expect(page.getByText('Second note submitted with Enter')).toBeVisible();

    await clearAnnotations(page);

    expect(errors).toEqual([]);
  });
});

