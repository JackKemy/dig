// M8 E：相手の CAD で直された図面（JWW・DXF）と、いまの図面の違いを「確認」タブに出す。
// 押すとその場所へ移り、画面に印が付く。いまの図面は変えない。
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
/** 相手の CAD で直した DXF のまね：線を 100 mm 上へ動かし、線を1本足した */
const line = (x1: number, y1: number, x2: number, y2: number) => ['0', 'LINE', '8', '0', '10', x1, '20', y1, '30', '0', '11', x2, '21', y2, '31', '0'].join('\n');
const partnerDxf = ['0', 'SECTION', '2', 'ENTITIES', line(0, 100, 3000, 100), line(0, 2000, 1000, 2000), '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
const pick = (page: Page, name: string, text: string) =>
  page.getByLabel('比べる JWW・DXF ファイル').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) });

test('相手の DXF と比べると、動いた線と増えた線が一覧に出て、押すとその場所へ移る。図面は変わらない', async ({ page }) => {
  await page.getByRole('button', { name: /^線/ }).click();
  await enter(page, '0,0', '3000,0');
  await expect(page.getByRole('button', { name: /^元に戻す/ })).toBeEnabled();
  await page.getByRole('tab', { name: /^確認/ }).click();
  const panel = page.getByRole('region', { name: '相手の CAD で直された図面と比べる' });
  await pick(page, '直した.dxf', partnerDxf);
  await expect(panel).toContainText('直した.dxf');
  await expect(panel).toContainText('動いた 1');
  await expect(panel).toContainText('増えた 1');
  await expect(panel).toContainText('消えた 0');
  const list = panel.getByRole('list', { name: /違い 2 件/ });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  expect(await axe(page)).toEqual([]);
  await list.getByRole('listitem').filter({ hasText: '増えた' }).getByRole('button', { name: '場所を見る' }).click();
  await expect(page.locator('.statusbar')).toContainText('増えた図形の場所に移りました');
  // 図面は変えない（元に戻すの記録は線を描いた1つだけ）
  await page.getByRole('button', { name: /^元に戻す/ }).click();
  await expect(page.getByRole('button', { name: /^元に戻す/ })).toBeDisabled();
  await expect(panel).toContainText('図面が変わったので、印が古いかもしれません');
  await panel.getByRole('button', { name: '比べるのをやめる' }).click();
  await expect(panel).not.toContainText('直した.dxf');
});

test('開けないファイル・JWW か DXF でないファイルは、日本語で知らせる', async ({ page }) => {
  await page.getByRole('tab', { name: /^確認/ }).click();
  await pick(page, 'こわれた.jww', 'こわれた');
  await expect(page.locator('.toast--danger').filter({ hasText: '比べるファイルが開けません' })).toBeVisible();
  await pick(page, 'メモ.txt', 'abc');
  await expect(page.locator('.toast--danger').filter({ hasText: 'JWW か DXF' })).toBeVisible();
});
