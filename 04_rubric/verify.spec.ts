import { test, expect, type Page } from '../03_reference_app/node_modules/@playwright/test';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const specDir = path.resolve(process.cwd(), '../04_rubric');
const evidenceDir = path.join(specDir, 'evidence');
const distDir = path.resolve(specDir, '../03_reference_app/dist');

type RuntimeState = {
  testMode: boolean;
  isPlaying: boolean;
  activeTrackId: string;
  activePresetId: string;
  aspectRatio: string;
  sensitivity: number;
  smoothing: number;
  subtitle: string;
  frameCount: number;
  isRecording: boolean;
  lastRecordingSizeBytes: number;
  lastRecordingMimeType: string;
};

const state = (page: Page): Promise<RuntimeState> =>
  page.evaluate(() => (window as Window & { __PULSEFRAME_STATE__: RuntimeState }).__PULSEFRAME_STATE__);

async function allFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) found.push(...(await allFiles(absolute)));
    else found.push(absolute);
  }
  return found;
}

async function waitForNextFrame(page: Page, previousFrameCount: number): Promise<void> {
  await expect.poll(async () => (await state(page)).frameCount, { timeout: 3_000 }).toBeGreaterThan(previousFrameCount);
}

async function pixelDeltaAcrossFrames(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#visualizer-canvas');
    if (!canvas) throw new Error('Visualizer canvas is missing.');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas 2D context is unavailable.');
    const before = context.getImageData(0, 0, canvas.width, canvas.height).data;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const after = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let changedPixels = 0;
    for (let index = 0; index < before.length; index += 4) {
      if (
        before[index] !== after[index] ||
        before[index + 1] !== after[index + 1] ||
        before[index + 2] !== after[index + 2] ||
        before[index + 3] !== after[index + 3]
      ) changedPixels += 1;
    }
    return changedPixels;
  });
}

test('PulseFrame requirements, rendering, responsive layout, and WebM export', async ({ page, baseURL }) => {
  await mkdir(evidenceDir, { recursive: true });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const runtimeExternalRequests: string[] = [];
  const metrics: Record<string, unknown> = {
    consoleErrors,
    pageErrors,
    runtimeExternalRequests,
    externalDistReferences: 0
  };

  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.stack ?? error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== baseURL) {
      runtimeExternalRequests.push(request.url());
    }
  });

  try {
    const response = await page.goto(`${baseURL}/?testMode=1`, { waitUntil: 'load' });
    expect(response?.ok()).toBeTruthy();
    await expect(page.getByTestId('play-toggle')).toBeVisible();
    await expect(page.locator('#visualizer-canvas')).toBeVisible();
    await expect.poll(async () => (await state(page)).testMode).toBe(true);
    await expect.poll(async () => (await state(page)).isPlaying).toBe(true);
    await expect.poll(async () => (await state(page)).frameCount).toBeGreaterThan(2);

    const exposure = await page.evaluate(() => {
      const descriptor = Object.getOwnPropertyDescriptor(window, '__PULSEFRAME_STATE__');
      return {
        hasGetter: typeof descriptor?.get === 'function',
        hasSetter: typeof descriptor?.set === 'function',
        configurable: descriptor?.configurable,
        frozenSnapshot: Object.isFrozen((window as Window & { __PULSEFRAME_STATE__: unknown }).__PULSEFRAME_STATE__)
      };
    });
    expect(exposure).toEqual({ hasGetter: true, hasSetter: false, configurable: false, frozenSnapshot: true });

    await page.getByTestId('track-amber-horizon').click();
    await expect.poll(async () => (await state(page)).activeTrackId).toBe('amber-horizon');
    await expect(page.locator('#now-playing-label')).toContainText('Amber Horizon');
    await page.getByTestId('track-midnight-pulse').click();
    await expect.poll(async () => (await state(page)).activeTrackId).toBe('midnight-pulse');
    await expect(page.locator('#now-playing-label')).toContainText('Midnight Pulse');

    const sensitivity = page.locator('#sensitivity-slider');
    await sensitivity.focus();
    await sensitivity.press('ArrowRight');
    await expect.poll(async () => (await state(page)).sensitivity).toBe(1.25);
    await expect(page.locator('#sensitivity-value')).toHaveText('1.25x');
    await sensitivity.press('ArrowLeft');
    await expect.poll(async () => (await state(page)).sensitivity).toBe(1.2);

    const smoothing = page.locator('#smoothing-slider');
    await smoothing.focus();
    await smoothing.press('ArrowRight');
    await expect.poll(async () => (await state(page)).smoothing).toBe(0.73);
    await expect(page.locator('#smoothing-value')).toHaveText('0.73');
    await smoothing.press('ArrowLeft');
    await expect.poll(async () => (await state(page)).smoothing).toBe(0.72);

    const subtitle = page.locator('#subtitle-input');
    const originalSubtitle = await subtitle.inputValue();
    await subtitle.fill('PulseFrame QA Check');
    await expect.poll(async () => (await state(page)).subtitle).toBe('PulseFrame QA Check');
    await subtitle.fill(originalSubtitle);
    await expect.poll(async () => (await state(page)).subtitle).toBe(originalSubtitle);

    const firstContentfulPaintMs = await page.evaluate(() => {
      const entry = performance.getEntriesByName('first-contentful-paint')[0];
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      return entry?.startTime ?? navigation?.domContentLoadedEventEnd ?? Number.NaN;
    });
    metrics.firstContentfulPaintMs = firstContentfulPaintMs;
    expect(firstContentfulPaintMs, 'First-screen content must paint in under 2 seconds.').toBeGreaterThan(0);
    expect(firstContentfulPaintMs, 'First-screen content must paint in under 2 seconds.').toBeLessThan(2_000);

    const canvas = page.locator('#visualizer-canvas');
    await expect(canvas).toHaveJSProperty('width', 1280);
    await expect(canvas).toHaveJSProperty('height', 720);
    const frameCountBeforePixels = (await state(page)).frameCount;
    const pixelDelta = await pixelDeltaAcrossFrames(page);
    metrics.framePixelDelta = pixelDelta;
    expect(pixelDelta, 'At least one canvas pixel must differ across animation frames.').toBeGreaterThan(0);
    await waitForNextFrame(page, frameCountBeforePixels);

    const presetEvidence = [
      { id: 'neon-ring', file: '01_neon_ring_1280x720.png' },
      { id: 'mirrored-bars', file: '02_mirrored_bars_1280x720.png' },
      { id: 'particle-nebula', file: '03_particle_nebula_1280x720.png' }
    ];
    for (const preset of presetEvidence) {
      const beforeCount = (await state(page)).frameCount;
      await page.getByTestId(`preset-${preset.id}`).click();
      await expect.poll(async () => (await state(page)).activePresetId).toBe(preset.id);
      await expect(page.getByTestId(`preset-${preset.id}`)).toHaveClass(/active/);
      await waitForNextFrame(page, beforeCount);
      await page.waitForTimeout(180);
      await page.screenshot({ path: path.join(evidenceDir, preset.file), fullPage: false });
    }

    await page.getByTestId('ratio-9-16').click();
    await expect.poll(async () => (await state(page)).aspectRatio).toBe('9:16');
    await expect(canvas).toHaveJSProperty('width', 720);
    await expect(canvas).toHaveJSProperty('height', 1280);
    await expect(page.locator('#framing-badge')).toContainText('720×1280');
    await expect(page.locator('#canvas-frame')).toHaveClass(/ratio-9-16/);

    await page.getByTestId('ratio-16-9').click();
    await expect.poll(async () => (await state(page)).aspectRatio).toBe('16:9');
    await expect(canvas).toHaveJSProperty('width', 1280);
    await expect(canvas).toHaveJSProperty('height', 720);
    await expect(page.locator('#framing-badge')).toContainText('1280×720');
    await page.getByTestId('ratio-9-16').click();
    await expect.poll(async () => (await state(page)).aspectRatio).toBe('9:16');

    const layoutResults: Array<Record<string, unknown>> = [];
    for (const width of [1280, 960, 768]) {
      await page.setViewportSize({ width, height: 720 });
      const layout = await page.evaluate(() => {
        const panel = document.querySelector<HTMLElement>('.control-sidebar');
        if (!panel) throw new Error('Control sidebar is missing.');
        const panelRect = panel.getBoundingClientRect();
        const selectors = [
          '.section-title', '.section-tag', '.track-title', '.track-meta',
          '.dropzone-main', '.dropzone-sub', '.preset-name', '.preset-desc',
          '.slider-label-row label', '.meta-key', '.meta-val', '.secondary-btn', '.recording-notice'
        ].join(',');
        const clipped = Array.from(panel.querySelectorAll<HTMLElement>(selectors)).flatMap((element) => {
          const rect = element.getBoundingClientRect();
          const computed = getComputedStyle(element);
          const overflowsBox = element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1;
          const clipsContent = overflowsBox && (computed.overflowX === 'hidden' || computed.overflowX === 'clip' || computed.textOverflow === 'ellipsis');
          const outsidePanel = rect.right > panelRect.right + 1 || rect.left < panelRect.left - 1;
          return clipsContent || outsidePanel
            ? [{ text: (element.textContent ?? '').trim(), scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, outsidePanel }]
            : [];
        });
        return {
          viewportWidth: window.innerWidth,
          documentClientWidth: document.documentElement.clientWidth,
          documentScrollWidth: document.documentElement.scrollWidth,
          panelClientWidth: panel.clientWidth,
          panelScrollWidth: panel.scrollWidth,
          clipped
        };
      });
      layoutResults.push(layout);
      expect(layout.documentScrollWidth, `Document horizontally overflows at ${width}px.`).toBeLessThanOrEqual(layout.documentClientWidth as number);
      expect(layout.panelScrollWidth, `Control panel horizontally overflows at ${width}px.`).toBeLessThanOrEqual(layout.panelClientWidth as number);
      expect(layout.clipped, `Control panel text clips or extends outside its box at ${width}px.`).toEqual([]);
    }
    metrics.layout = layoutResults;

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByTestId('record-toggle').click();
    await expect.poll(async () => (await state(page)).isRecording).toBe(true);
    await expect(page.locator('#ratio-16-9-btn')).toBeDisabled();
    await expect(page.locator('#ratio-9-16-btn')).toBeDisabled();
    await page.waitForTimeout(700);
    await page.screenshot({
      path: path.join(evidenceDir, '04_portrait_9x16_recording_1280x720.png'),
      fullPage: false
    });

    const downloadPromise = page.waitForEvent('download');
    await page.waitForTimeout(2_200);
    await page.getByTestId('record-toggle').click();
    const download = await downloadPromise;
    const exportPath = path.join(evidenceDir, 'pulseframe-test-export.webm');
    await download.saveAs(exportPath);
    await expect.poll(async () => (await state(page)).isRecording).toBe(false);
    const exported = await state(page);
    const exportedBytes = (await readFile(exportPath)).byteLength;
    metrics.exportedBytes = exportedBytes;
    metrics.exportedMimeType = exported.lastRecordingMimeType;
    expect(download.suggestedFilename()).toMatch(/\.webm$/i);
    expect(exportedBytes).toBeGreaterThan(10 * 1024);
    expect(exported.lastRecordingSizeBytes).toBeGreaterThan(10 * 1024);
    expect(exported.lastRecordingMimeType).toMatch(/^video\/webm/);

    const builtFiles = await allFiles(distDir);
    const externalRefPattern = /(?:\b(?:src|href|poster)\s*=\s*["']\s*https?:\/\/|url\(\s*["']?\s*https?:\/\/|@import\s+(?:url\(\s*)?["']\s*https?:\/\/)/i;
    const externalDistReferences: string[] = [];
    for (const file of builtFiles) {
      const contents = await readFile(file, 'utf8');
      if (externalRefPattern.test(contents)) externalDistReferences.push(path.relative(distDir, file).replaceAll(path.sep, '/'));
    }
    metrics.externalDistReferences = externalDistReferences.length;
    expect(externalDistReferences, 'Built files must contain zero external resource URLs.').toEqual([]);
    expect(runtimeExternalRequests, 'The app must make zero external HTTP(S) requests.').toEqual([]);

    expect(consoleErrors, 'Browser console errors must remain at zero.').toEqual([]);
    expect(pageErrors, 'Uncaught page errors must remain at zero.').toEqual([]);
  } finally {
    metrics.consoleErrors = consoleErrors;
    metrics.pageErrors = pageErrors;
    metrics.runtimeExternalRequests = runtimeExternalRequests;
    metrics.errorCount = consoleErrors.length + pageErrors.length;
    await writeFile(
      path.join(evidenceDir, 'console-errors.log'),
      `${JSON.stringify({ consoleErrors, pageErrors, count: consoleErrors.length + pageErrors.length }, null, 2)}\n`,
      'utf8'
    );
    await writeFile(path.join(evidenceDir, 'verification-metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`, 'utf8');
  }
});
