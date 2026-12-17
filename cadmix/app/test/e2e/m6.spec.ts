// M6 の機能：円弧・折れ線・角度と半径の寸法・交点の吸着・レイヤーの設定・印刷の範囲・IFC を開く・PDF の下図
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.CADMIX_SHOTS ? join(here, '..', '..', '..', 'replica', 'clone-screens') : null;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };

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
const key = async (page: Page, k: string) => { await canvas(page).focus(); await page.keyboard.press(k); };
const status = (page: Page) => page.getByRole('status').or(page.locator('.statusbar'));
const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' / ')}`);
};


test('円弧（3点）と折れ線を描く。折れ線は c で閉じる', async ({ page }) => {
  await key(page, 'a');
  await enter(page, '0,0', '1000,1000', '2000,0');
  await expect(page.locator('.statusbar')).toContainText('円弧を描きました');
  await key(page, 'o');
  await enter(page, '0,-2000', '@2000,0', '@0,-1000', 'c');
  await expect(page.locator('.statusbar')).toContainText('閉じた折れ線を描きました');
  await key(page, 'o');
  await enter(page, '3000,0', '@1000,0', '@0,1000');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('折れ線を描きました');
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  await expect(page.getByRole('list', { name: 'レイヤー' }).getByRole('listitem').filter({ hasText: '作図' })).toContainText('3');
  expect(await axe(page)).toEqual([]);
});

test('折れ線を描いている途中に作図領域で c を押すと閉じる（円の道具にならない）', async ({ page }) => {
  await key(page, 'o');
  await enter(page, '0,0', '@2000,0', '@0,1000');
  await key(page, 'c');
  await expect(page.locator('.statusbar')).toContainText('閉じた折れ線を描きました');
  await expect(page.getByRole('button', { name: /^折れ線/ })).toHaveAttribute('aria-pressed', 'true');
});

test('角度・半径の寸法を入れる', async ({ page }) => {
  await key(page, 'l');
  await enter(page, '0,0', '@3000,0');
  await cmd(page).press('Enter');
  await key(page, 'l');
  await enter(page, '0,0', '@3000<45');
  await cmd(page).press('Enter');
  await key(page, 'c');
  await enter(page, '6000,0', '500');
  await key(page, 'd');
  await page.getByRole('combobox', { name: '寸法の種類' }).selectOption('angle');
  await enter(page, '2000,0', '1500,1500', '1000,300');
  await expect(page.locator('.statusbar')).toContainText('角度の寸法を入れました');
  await key(page, 'd');
  await page.getByRole('combobox', { name: '寸法の種類' }).selectOption('radius');
  await enter(page, '6500,0', '6000,1000');
  await expect(page.locator('.statusbar')).toContainText('半径の寸法を入れました');
  expect(await axe(page)).toEqual([]);
});
