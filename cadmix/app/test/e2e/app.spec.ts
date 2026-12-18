import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
import { readFileSync } from 'node:fs';

// 「上書き保存」の画面はテストで操作できないので、ダウンロード保存の道を使う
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
  await expect(page.getByRole('application', { name: /作図領域/ })).toBeVisible();
});
test.afterEach(async ({ page }) => { expect((page as any).__errors).toEqual([]); });

const cmd = (page: Page) => page.locator('.cmdline input');
async function typeRoute(page: Page, coords: string[]) {
  for (const c of coords) { await cmd(page).fill(c); await cmd(page).press('Enter'); }
  await cmd(page).press('Enter'); // 空の Enter で終わり
}
const takeoffTab = (page: Page) => page.getByRole('tab', { name: /材料表/ });
const propsTab = (page: Page) => page.getByRole('tab', { name: '属性' });

test('キーボードだけで配管を描くと、エルボが入り、材料表に出る', async ({ page }) => {
  await page.getByRole('application', { name: /作図領域/ }).focus();
  await page.keyboard.press('p');
  await page.keyboard.type('0'); // 数字を打つと命令入力欄へ
  await expect(cmd(page)).toBeFocused();
  await cmd(page).fill('0,0'); await cmd(page).press('Enter');
  await typeRoute(page, ['@3000,0', '@0,2000']);
  await expect(page.getByText('配管を描きました（管 2 本・エルボ 1 個）')).toBeVisible();
  await takeoffTab(page).click();
  const table = page.getByRole('table', { name: '材料表' });
  await expect(table.getByRole('row', { name: /直管 75A VP 5\.00 メートル/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /エルボ 90° 75A VP 1 個/ })).toBeVisible();
});

test('マウスで描く（クリック→クリック→クリック→右クリック）', async ({ page }) => {
  const c = page.getByRole('application', { name: /作図領域/ });
  const box = (await c.boundingBox())!;
  await page.mouse.click(box.x + 200, box.y + 500);
  await page.mouse.click(box.x + 600, box.y + 503); // 少しずれても角度スナップで水平になる
  await page.mouse.click(box.x + 600, box.y + 250);
  await page.mouse.click(box.x + 600, box.y + 250, { button: 'right' });
  await expect(page.getByText(/配管を描きました（管 2 本・エルボ 1 個）/)).toBeVisible();
});

test('45°・90° 以外の角度は、その場で理由を出して点を置かない', async ({ page }) => {
  await cmd(page).fill('0,0'); await cmd(page).press('Enter');
  await cmd(page).fill('@1000,0'); await cmd(page).press('Enter');
  await cmd(page).fill('@500,2000'); await cmd(page).press('Enter');
  await expect(page.locator('.cmdline__prompt')).toHaveText('曲がり角は 45° か 90° にしてください（今は 76°）');
  await cmd(page).fill('@0,2000'); await cmd(page).press('Enter');
  await cmd(page).press('Enter');
  await expect(page.getByText('配管を描きました（管 2 本・エルボ 1 個）')).toBeVisible();
});

test('管を選んで管径を変える → 材料表が変わる → 元に戻す', async ({ page }) => {
  await cmd(page).fill('0,0'); await cmd(page).press('Enter');
  await typeRoute(page, ['@4000,0']);
  await page.keyboard.press('Escape');
  await page.getByRole('application', { name: /作図領域/ }).focus();
  await page.keyboard.press('s');
  await page.keyboard.press('f'); // 全体表示
  const c = page.getByRole('application', { name: /作図領域/ });
  const box = (await c.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // 全体表示なので真ん中に管がある
  await expect(page.getByText('属性（管 1 本を選択中）')).toBeVisible();
  await page.getByLabel('管径', { exact: true }).selectOption('100A');
  await takeoffTab(page).click();
  await expect(page.getByRole('row', { name: /直管 100A VP 4\.00 メートル/ })).toBeVisible();
  await page.getByRole('button', { name: /元に戻す/ }).click();
  await expect(page.getByRole('row', { name: /直管 75A VP 4\.00 メートル/ })).toBeVisible();
  await page.getByRole('button', { name: /やり直す/ }).click();
  await expect(page.getByRole('row', { name: /直管 100A VP 4\.00 メートル/ })).toBeVisible();
});

test('保存して、新しい図面にして、開き直すと元に戻る', async ({ page }) => {
  await cmd(page).fill('0,0'); await cmd(page).press('Enter');
  await typeRoute(page, ['@3000,0', '@0,1500']);
  await expect(page.locator('.shell__title')).toContainText('未保存の変更あり');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  expect(dl.suggestedFilename()).toBe('無題の物件.cadmix');
  const path = await dl.path();
  await expect(page.locator('.shell__title')).not.toContainText('未保存');

  await page.getByRole('button', { name: '新しい図面' }).click();
  await page.getByLabel('物件名').fill('別の物件');
  await page.getByRole('button', { name: '作る' }).click();
  await expect(page.locator('.shell__title')).toContainText('別の物件');
  await takeoffTab(page).click();
  await expect(page.getByText('まだ配管がありません。')).toBeVisible();

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^開く/ }).click()]);
  await chooser.setFiles(path!);
  await expect(page.locator('.shell__title')).toContainText('無題の物件');
  await expect(page.getByRole('row', { name: /直管 75A VP 4\.50 メートル/ })).toBeVisible();
});

test('CAD MIX の図面でないファイルを開くと、理由を出す', async ({ page }) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^開く/ }).click()]);
  await chooser.setFiles({ name: 'x.cadmix', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
  await expect(page.getByRole('alert').filter({ hasText: 'CAD MIX の図面ファイルではありません' })).toBeVisible();
});

test('DXF で書き出したファイルを、ほかのソフト（ezdxf）でエラーなく開ける', async ({ page }) => {
  await page.getByLabel('これから描く管径').selectOption('100A');
  await cmd(page).fill('0,0'); await cmd(page).press('Enter');
  await typeRoute(page, ['@3000,0', '@1000,1000']);
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  const dlg = page.getByRole('dialog', { name: '書き出す' });
  await expect(dlg.getByLabel('形式')).toHaveValue('dxf-r12');
  await expect(dlg.getByText(/CAD MIX で開けば配管に戻せます（管 2 本・継手 1 個）/)).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), dlg.getByRole('button', { name: '書き出す' }).click()]);
  expect(dl.suggestedFilename()).toBe('無題の物件.dxf');
  const file = await dl.path();
  expect(readFileSync(file!).subarray(0, 4).toString()).toBe('  0\r');
  const out = JSON.parse(execFileSync('python3', ['-I', join(here, '..', 'check_dxf.py'), file!], { encoding: 'utf8' }));
  expect(out.errors).toEqual([]);
  expect(out.fixes).toEqual([]);
  expect(out.lines).toBe(2);
  expect(out.lines_with_xdata).toBe(2);
  expect(out.drain_sizes).toEqual(['100A', '100A']);
});

test('材料表を CSV で保存できる', async ({ page }) => {
  await cmd(page).fill('0,0'); await cmd(page).press('Enter');
  await typeRoute(page, ['@2000,0']);
  await takeoffTab(page).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV で保存' }).click()]);
  expect(dl.suggestedFilename()).toBe('無題の物件_材料表.csv');
  const text = readFileSync((await dl.path())!, 'utf8');
  expect(text).toContain('直管,75A,VP,2,m');
});

import AxeBuilder from '@axe-core/playwright';
test('作図画面：見やすさの自動検査（axe）で重大な問題がない', async ({ page }) => {
  await cmd(page).fill('0,0'); await cmd(page).press('Enter');
  await typeRoute(page, ['@3000,0', '@0,2000']);
  for (const tab of ['属性', '材料表']) {
    await page.getByRole('tab', { name: new RegExp(tab) }).click();
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' / ')}`)).toEqual([]);
  }
});
