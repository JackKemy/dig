import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

// この作業環境では入っているブラウザを使う。オーナーのPCでは通常どおり npx playwright install したものを使う。
const localChromium = '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: 'test/e2e',
  use: {
    baseURL: 'http://localhost:4173',
    launchOptions: existsSync(localChromium) ? { executablePath: localChromium } : {},
  },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', port: 4173, reuseExistingServer: true },
});
