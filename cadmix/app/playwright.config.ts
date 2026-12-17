import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

// この作業環境では入っているブラウザを使う。オーナーのPCでは通常どおり npx playwright install したものを使う。
const localChromium = '/opt/pw-browsers/chromium';
// 何人かが同時に試す時は CADMIX_E2E_PORT で番号を分ける（同じ番号だと、ほかの人の作った画面を試してしまう）
const port = Number(process.env.CADMIX_E2E_PORT ?? 4173);

export default defineConfig({
  testDir: 'test/e2e',
  use: {
    baseURL: `http://localhost:${port}`,
    launchOptions: {
      ...(existsSync(localChromium) ? { executablePath: localChromium } : {}),
      // 日本語のファイル名を保つため、ブラウザを UTF-8 の言語設定で動かす（作業環境に言語設定がない時の対策）
      env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    },
  },
  webServer: { command: `npx vite preview --port ${port} --strictPort`, port, reuseExistingServer: !process.env.CADMIX_E2E_PORT },
});
