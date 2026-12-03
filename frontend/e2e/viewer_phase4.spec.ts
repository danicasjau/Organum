import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PASSWORD } from './credentials';
import { E2E_PROJECT } from './env';
import {
  annotationsSwitch,
  clearAnnotations,
  expectAnnotationCount,
  loginAs,
  selectDemoFile,
} from './helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCREENSHOTS_DIR = path.resolve(__dirname, '../../docs/screenshots');
// The fixture builder writes the video only when ffmpeg is installed.
const HAS_VIDEO = fs.existsSync(
  path.join(E2E_PROJECT, '01_Production/hero_robot/Animation/turntable/products/v0001/turntable.mp4'),
);

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
}

test.describe('Phase 4 Time-Based Media (Video, Sequences, Audio, EDL)', () => {
  test('video: transport, frame-range annotation, waveform', async ({ page }) => {
    test.skip(!HAS_VIDEO, 'turntable.mp4 is only built when ffmpeg is on PATH');
    const errors = collectErrors(page);
    await loginAs(page, 'qa_admin', PASSWORD, { targetPath: '/viewer' });

    await selectDemoFile(page, 'turntable', /turntable\.mp4/);
    await expect(page.locator('[data-ui="video-viewer"]')).toBeVisible();
    await expect(page.locator('[data-ui="audio-waveform-strip"]')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('[data-ui="timebar"]')).toBeVisible();
    await expect(page.locator('[data-ui="transport-controls"]')).toBeVisible();
    await expect(page.locator('.org-videoview__overlay')).toHaveCount(0, { timeout: 10000 });
    await clearAnnotations(page);

    const frameField = page.getByRole('spinbutton', { name: 'Current frame' });
    await expect(frameField).toHaveValue('0');
    await page.getByRole('button', { name: 'Step forward' }).click();
    await expect(frameField).toHaveValue('1');
    await page.getByRole('button', { name: 'Step forward' }).click();
    await expect(frameField).toHaveValue('2');
    await page.getByRole('button', { name: 'Step back' }).click();
    await expect(frameField).toHaveValue('1');

    // Range scope (frames 1..4), then a stroke on frame 1
    await page.getByRole('button', { name: 'Annotation frame scope' }).click();
    await page.getByRole('radio', { name: 'Range' }).click();
    for (const [name, value] of [
      ['Annotation frame in', '1'],
      ['Annotation frame out', '4'],
    ] as const) {
      const field = page.getByRole('spinbutton', { name });
      await field.dblclick();
      await field.fill(value);
      await field.press('Enter');
    }
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Free Draw' }).click();
    const box = (await page.locator('[data-ui="annotation-layer-2d"]').boundingBox())!;
    await page.mouse.move(box.x + 140, box.y + 120);
    await page.mouse.down();
    await page.mouse.move(box.x + 220, box.y + 160, { steps: 5 });
    await page.mouse.up();
    await expectAnnotationCount(page, 1);

    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'phase4-video-dark.png') });
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'phase4-video-light.png') });
    await page.getByRole('button', { name: 'Toggle theme' }).click();

    await annotationsSwitch(page).click();
    await expect(page.locator('[data-kind="annotation"]').first()).toContainText('f1–4');
    await clearAnnotations(page);
    expect(errors).toEqual([]);
  });

  test('image sequence, audio waveform/spectrogram and EDL timeline', async ({ page }) => {
    const errors = collectErrors(page);
    await loginAs(page, 'qa_admin', PASSWORD, { targetPath: '/viewer' });

    // Image sequence: step F1 -> F2
    await selectDemoFile(page, 'beauty', /turntable\.####\.png/);
    await expect(page.locator('[data-ui="video-viewer"]')).toBeVisible();
    const frame = page.getByRole('spinbutton', { name: 'Current frame' });
    await expect(frame).toHaveValue('1');
    await page.getByRole('button', { name: 'Step forward' }).click();
    await expect(frame).toHaveValue('2');

    // Audio: waveform, then spectrogram
    await selectDemoFile(page, 'audio', /sfx\.wav/);
    await expect(page.locator('[data-ui="audio-viewer"]')).toBeVisible();
    await expect(page.getByText(/48000 Hz · 2ch/)).toBeVisible({ timeout: 10000 });
    const spectrogram = page.getByRole('button', { name: 'Spectrogram' });
    await spectrogram.click();
    await expect(spectrogram).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'phase4-audio-dark.png') });
    await spectrogram.click();

    // EDL: tracks and clips
    await selectDemoFile(page, 'edit', /edit\.edl/);
    await expect(page.locator('[data-ui="timeline-viewer"]')).toBeVisible();
    for (const clip of ['turntable.mp4', 'beauty.png']) {
      await expect(page.locator('.org-timelineview__clip', { hasText: clip })).toBeVisible();
    }
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'phase4-timeline-dark.png') });

    expect(errors).toEqual([]);
  });
});
