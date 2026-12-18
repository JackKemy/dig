// M8：操作モード（標準・Jw_cad 風・AutoCAD 風）と、3D 中に干渉の「2本を選ぶ」で平面に戻る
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
const mode = (page: Page) => page.getByRole('combobox', { name: '操作モード' });

test('AutoCAD 風：文字は命令の欄に入り、空白か Enter で決まる。モードは開き直しても覚えている', async ({ page }) => {
  await mode(page).selectOption('acad');
  await expect(page.locator('.statusbar')).toContainText('操作モードを「AutoCAD 風」にしました');
  await expect(page.getByRole('button', { name: '複写（CO）' })).toBeVisible();
  await canvas(page).focus();
  await page.keyboard.press('l');
  await expect(cmd(page)).toHaveValue('l');
  await expect(page.getByRole('button', { name: /^線/ })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: /^線/ })).toHaveAttribute('aria-pressed', 'true');
  await enter(page, '0,0', '1000,0');
  await expect(page.locator('.statusbar')).toContainText('線');
  await enter(page, 'c'); // 複写（CO）などは先に選ぶ物が要るので、円で確かめる
  await expect(page.getByRole('button', { name: /^円（C）/ })).toHaveAttribute('aria-pressed', 'true');
  // キーの一覧
  await page.getByRole('button', { name: 'キーの一覧' }).click();
  const dlg = page.getByRole('dialog', { name: 'キーの一覧（AutoCAD 風）' });
  await expect(dlg.getByRole('row', { name: /複写 CO・CP・COPY/ })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await dlg.getByRole('button', { name: '閉じる' }).click();
  await page.reload();
  await expect(mode(page)).toHaveValue('acad');
});

test('Jw_cad 風：何もしていない時の Esc で1つ前に戻る。図面と記録はモードを変えても残る', async ({ page }) => {
  await enter(page, '0,0', '@3000,0');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました');
  await mode(page).selectOption('jww');
  await expect(page.getByRole('button', { name: /^元に戻す/ })).toBeEnabled();
  await canvas(page).focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('.statusbar')).toContainText('元に戻しました');
  await expect(page.getByRole('tab', { name: '材料表（0）' })).toBeVisible();
});

test('3D 表示のまま干渉の「2本を選ぶ」を押すと、平面に戻ってその場所を出す', async ({ page }) => {
  await enter(page, '100A', '0,0', '@4000,0');
  await cmd(page).press('Enter');
  await page.getByRole('combobox', { name: '系統' }).selectOption('supply');
  await enter(page, '20A', '2000,-1000', '@0,2000');
  await cmd(page).press('Enter');
  await page.getByRole('button', { name: /^3D 表示/ }).click();
  await expect(page.getByRole('application', { name: /^3D 表示/ })).toBeVisible();
  await page.getByRole('tab', { name: '確認（2）' }).click();
  await page.getByRole('list', { name: '干渉 1 件' }).getByRole('button', { name: '2本を選ぶ' }).click();
  await expect(page.getByRole('application', { name: /^3D 表示/ })).toBeHidden();
  await expect(canvas(page)).toBeVisible();
  await expect(page.locator('.statusbar')).toContainText('ぶつかっている2本を選びました');
});
