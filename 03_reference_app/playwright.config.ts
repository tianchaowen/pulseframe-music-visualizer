import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.dirname(fileURLToPath(import.meta.url));
const evidenceDir = path.resolve(appDir, '../04_rubric/evidence');

export default defineConfig({
  testDir: path.resolve(appDir, '../04_rubric'),
  testMatch: 'verify.spec.ts',
  outputDir: path.join(tmpdir(), 'pulseframe-studio-playwright-output'),
  fullyParallel: false,
  workers: 1,
  reporter: [['json', { outputFile: path.join(evidenceDir, 'playwright-report.json') }]],
  use: {
    baseURL: 'http://127.0.0.1:5175',
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 5175 --strictPort',
    url: 'http://127.0.0.1:5175',
    reuseExistingServer: false,
    timeout: 30_000
  }
});
