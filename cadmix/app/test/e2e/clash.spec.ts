// 干渉チェック（管どうし）：交差する2本を描くと確認タブに出て、押すと2本が選ばれる
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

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

test('交差する排水と給水を描くと、確認タブに干渉が出て、押すと2本が選ばれる（axe も）', async ({ page }) => {
  // 排水 100A を横に 4 m
  await enter(page, '100A', '0,0', '@4000,0');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました');
  // 給水 20A を同じ高さで縦に交差させる
  await page.getByRole('combobox', { name: '系統' }).selectOption('supply');
  await enter(page, '20A', '2000,-1000', '@0,2000');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました');

  // 確認タブの数：勾配の無い排水（1）＋干渉（1）
  await page.getByRole('tab', { name: '確認（2）' }).click();
  const list = page.getByRole('list', { name: '干渉 1 件' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('排水 100A と 給水 20A が 70 mm 重なっています');
  await expect(list).toContainText('重なり');
  expect(await axe(page)).toEqual([]);
  if (process.env.CADMIX_CLASH_SHOT) await page.screenshot({ path: process.env.CADMIX_CLASH_SHOT });

  await list.getByRole('button', { name: '2本を選ぶ' }).click();
  await expect(page.locator('.statusbar')).toContainText('ぶつかっている2本を選びました');
  await page.getByRole('tab', { name: '属性' }).click();
  await expect(page.getByText('属性（管 2 本を選択中）')).toBeVisible();
});

test('高さを離して描き直すと、干渉は消える', async ({ page }) => {
  await enter(page, '100A', '0,0', '@4000,0');
  await cmd(page).press('Enter');
  await page.getByRole('combobox', { name: '系統' }).selectOption('supply');
  await enter(page, '20A', 'z=1000', '2000,-1000', '@0,2000');
  await cmd(page).press('Enter');
  await page.getByRole('tab', { name: /確認/ }).click();
  await expect(page.getByText('ぶつかっている管はありません')).toBeVisible();
});
