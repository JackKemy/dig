// M7 助手A：M6 の後回しの直し（画面で見る所：絵だけの PDF の理由）
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { makePdf } from '../unit/helpers/pdf';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as any).showSaveFilePicker;
    delete (window as any).showOpenFilePicker;
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  (page as any).__errors = errors;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(canvas(page)).toBeVisible();
});
test.afterEach(async ({ page }) => { expect((page as any).__errors).toEqual([]); });

const canvas = (page: Page) => page.getByRole('application', { name: /作図領域/ });
const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' / ')}`);
};

test('絵だけ（スキャンした図）の PDF は、読めない理由を出す', async ({ page }) => {
  const pdf = makePdf([{ content: 'q 500 0 0 500 0 0 cm /Im1 Do Q', image: true }]);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^下図を読み込む/ }).click()]);
  await chooser.setFiles({ name: 'スキャン.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
  const dlg = page.getByRole('dialog', { name: '下図を読み込む（PDF）' });
  await expect(dlg).toContainText('読み込む図形：0 個');
  await expect(dlg.getByRole('note', { name: 'PDF の知らせ' })).toContainText('絵（スキャンした図面など）だけで、読める線や文字がありません');
  await expect(dlg.getByRole('button', { name: '読み込む' })).toBeDisabled();
  expect(await axe(page)).toEqual([]);
});
