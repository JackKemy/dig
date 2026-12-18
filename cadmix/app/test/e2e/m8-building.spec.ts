// M8 B：IFC の壁・梁・柱・床を開くと、平面に薄く描き、管との干渉（貫通・重なり）を確認タブに出す
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { withStructure } from '../unit/helpers/structure';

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
const cmd = (page: Page) => page.locator('.cmdline input');
const enter = async (page: Page, ...lines: string[]) => { for (const l of lines) { await cmd(page).fill(l); await cmd(page).press('Enter'); } };
const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' / ')}`);
};


const openStructure = async (page: Page) => {
  page.once('dialog', (dlg) => void dlg.accept());
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^開く/ }).click()]);
  await chooser.setFiles({ name: '建物.ifc', mimeType: 'application/x-step', buffer: Buffer.from(withStructure()) });
  await expect(page.getByText('配管でない物 6 個（壁など）を保管しました。壁・梁・柱・床 6 個は干渉チェックに使い、床のほかは薄く描きます。IFC4 で書き出すと戻ります')).toBeVisible();
};

test('IFC の壁・梁を開いて、壁を横切る給水と梁の中を通る給水を描くと、確認タブに「貫通」と「重なり」が出る。押すと管を選ぶ', async ({ page }) => {
  await openStructure(page);
  await page.getByRole('button', { name: /^配管を描く/ }).click();
  await page.getByRole('combobox', { name: '系統' }).selectOption('supply');
  await enter(page, '20A', 'z=1000', '3000,1000', '@0,2000');
  await cmd(page).press('Enter');
  await enter(page, 'z=2900', '3000,4000', '@0,2000');
  await cmd(page).press('Enter');
  await page.getByRole('tab', { name: /^確認/ }).click();
  const list = page.getByRole('list', { name: '干渉 2 件' });
  await expect(list).toContainText('給水 20A と 梁 B-1 が 113 mm 重なっています');
  await expect(list).toContainText('給水 20A が 壁 W-1 を通ります（スリーブか開口が要ります）');
  await expect(list).toContainText('貫通');
  expect(await axe(page)).toEqual([]);
  if (process.env.CADMIX_BLD_SHOT) await page.screenshot({ path: process.env.CADMIX_BLD_SHOT });
  await list.getByRole('listitem').filter({ hasText: '壁 W-1' }).getByRole('button', { name: '管を選ぶ' }).click();
  await expect(page.locator('.statusbar')).toContainText('管を選びました（壁・床を通る所を真ん中に出しています）');
  await page.getByRole('tab', { name: '属性' }).click();
  await expect(page.getByText('属性（管 1 本を選択中）')).toBeVisible();
});
