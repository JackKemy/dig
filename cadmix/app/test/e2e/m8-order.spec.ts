// M8：発注用の材料表（割り増し・定尺の本数・手直しの数とメモ・CSV と Excel）
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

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
const pipe = async (page: Page, from: string, to: string) => { await enter(page, from, to); await cmd(page).press('Enter'); };
const orderRow = (page: Page, name: RegExp) => page.getByRole('table', { name: '発注用の材料表' }).getByRole('row', { name });


test('発注用の材料表：定尺の本数・割り増し・手直し（元に戻せる）・CSV で保存', async ({ page }) => {
  await pipe(page, '0,0', '@9000,0');
  await page.getByRole('tab', { name: /材料表/ }).click();
  await page.getByText('開く（割り増し・定尺の本数・手直し）').click();
  const row = orderRow(page, /直管 75A VP/);
  await expect(row).toContainText('9.00 メートル');
  await expect(row).toContainText('3 本');
  // 割り増し 50%：13.5m → 4m で 4本
  const all = page.getByLabel('割り増し（全体）');
  await all.fill('50');
  await all.press('Enter');
  await expect(row).toContainText('4 本');
  // 定尺の設定（VP は 4000 mm から）
  await expect(page.getByLabel('定尺 VP')).toHaveValue('4000');
  // 手直し
  await row.getByRole('button', { name: '直す' }).click();
  const dlg = page.getByRole('dialog', { name: '発注の数を直す：直管 75A VP' });
  await dlg.getByLabel('手直しの数').fill('6');
  await dlg.getByLabel('メモ').fill('予備を足す');
  await dlg.getByRole('button', { name: '決める' }).click();
  await expect(dlg).toBeHidden();
  await expect(row).toContainText('6');
  await expect(row).toContainText('予備を足す');
  expect(await axe(page)).toEqual([]);
  // 元に戻すで手直しの前に戻る
  await page.getByRole('button', { name: /^元に戻す/ }).click();
  await expect(row).not.toContainText('予備を足す');
  await expect(row).toContainText('4 本');
  // CSV で保存
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '発注用を CSV で保存' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/_発注用\.csv$/);
  const text = readFileSync((await dl.path())!, 'utf8');
  expect(text).toContain('品名,管径,材質,図面の数');
  expect(text).toContain('直管,75A,VP,9,m,50,4000,4,4,本');
});

test('図面から消えた行の手直しは「図面に無い」と出て、消せる', async ({ page }) => {
  await pipe(page, '0,0', '@3000,0');
  await page.getByRole('tab', { name: /材料表/ }).click();
  await page.getByText('開く（割り増し・定尺の本数・手直し）').click();
  await orderRow(page, /直管 75A VP/).getByRole('button', { name: '直す' }).click();
  const dlg = page.getByRole('dialog', { name: /発注の数を直す/ });
  await dlg.getByLabel('手直しの数').fill('2');
  await dlg.getByRole('button', { name: '決める' }).click();
  // 管を選んで消す（全体表示なので真ん中に管がある）
  await canvas(page).focus();
  await page.keyboard.press('s');
  await page.keyboard.press('f');
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await canvas(page).focus();
  await page.keyboard.press('Delete');
  const gone = orderRow(page, /直管 75A VP/);
  await expect(gone).toContainText('図面に無い');
  await gone.getByRole('button', { name: '消す' }).click();
  await expect(page.getByRole('table', { name: '発注用の材料表' })).toHaveCount(0);
});
