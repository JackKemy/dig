import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

// この作業環境では入っているブラウザを使う。オーナーのPCでは通常どおり npx playwright install したものを使う。
const localChromium = '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: 'test/e2e',
  use: {
    baseURL: 'http://localhost:4173',
    launchOptions: {
      ...(existsSync(localChromium) ? { executablePath: localChromium } : {}),
      // 日本語のファイル名を保つため、ブラウザを UTF-8 の言語設定で動かす（作業環境に言語設定がない時の対策）
      env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    },
  },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', port: 4173, reuseExistingServer: true },
});
