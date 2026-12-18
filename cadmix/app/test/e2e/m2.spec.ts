// M2 の機能：線・文字・消す・四角で選ぶ・移動・下図の読み込み・印刷・自動保存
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

test('線を描いて、選んで、Delete で消し、元に戻す', async ({ page }) => {
  await key(page, 'l');
  await enter(page, '0,0', '@2000,0', '@0,1000');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('線を終えました');
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  await expect(page.getByRole('list', { name: 'レイヤー' }).getByRole('listitem').filter({ hasText: '作図' })).toContainText('2');
  // 四角で全部選ぶ（左上→右下＝窓選択）
  await key(page, 's');
  const b = (await canvas(page).boundingBox())!;
  await page.mouse.move(b.x + 5, b.y + 5); await page.mouse.down();
  await page.mouse.move(b.x + b.width - 5, b.y + b.height - 5, { steps: 4 }); await page.mouse.up();
  await expect(page.locator('.statusbar')).toContainText('2 個選びました');
  await page.getByRole('tab', { name: '属性' }).click();
  await expect(page.getByText('属性（図形 2 個を選択中）')).toBeVisible();
  await key(page, 'Delete');
  await expect(page.locator('.statusbar')).toContainText('2 個消しました');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.statusbar')).toContainText('元に戻しました：消す');
});

test('文字を書いて直す', async ({ page }) => {
  await key(page, 't');
  await enter(page, '1000,1000');
  await expect(cmd(page)).toBeFocused();
  await expect(page.locator('.cmdline__prompt')).toHaveText('文字：入れたい文字を打って Enter');
  await enter(page, '便所');
  await expect(page.locator('.statusbar')).toContainText('文字を書きました');
  // 選んで直す
  await key(page, 's');
  await key(page, 'f');
  const b = (await canvas(page).boundingBox())!;
  await page.mouse.move(b.x + 5, b.y + 5); await page.mouse.down();
  await page.mouse.move(b.x + b.width - 5, b.y + b.height - 5, { steps: 4 }); await page.mouse.up();
  await page.getByRole('textbox', { name: '文字' }).fill('男子便所');
  await page.getByRole('button', { name: '文字を直す' }).click();
  await expect(page.locator('.statusbar')).toContainText('文字を直しました');
});

test('配管を1本選んで移動すると、つながり全体が動く（座標で指定）', async ({ page }) => {
  await enter(page, '0,0', '@3000,0', '@0,2000');
  await cmd(page).press('Enter');
  await key(page, 's');
  const b = (await canvas(page).boundingBox())!;
  await page.mouse.move(b.x + 5, b.y + 5); await page.mouse.down();
  await page.mouse.move(b.x + b.width - 5, b.y + b.height - 5, { steps: 4 }); await page.mouse.up();
  await key(page, 'm');
  await enter(page, '0,0', '@1000,500');
  await expect(page.locator('.statusbar')).toContainText('動かしました');
  await expect(page.getByRole('button', { name: /選ぶ/ })).toHaveAttribute('aria-pressed', 'true');
});

test('何も選ばずに移動を押すと、理由を出す', async ({ page }) => {
  await key(page, 'm');
  await expect(page.locator('.cmdline__prompt')).toHaveText('先に物を選んでから、移動を押してください');
});

test('建築図の DXF を下図として読み込む（UTF-8・ブロック付き）', async ({ page }) => {
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles(join(here, '..', 'fixtures', 'arch-r2018-mm.dxf'));
  const dlg = page.getByRole('dialog', { name: '下図を読み込む（DXF）' });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('文字コード：UTF-8');
  await expect(dlg).toContainText('ハッチ（塗りつぶし）：1 個');
  await shot(page, 'S05-import');
  expect(await axe(page)).toEqual([]);
  await dlg.getByRole('button', { name: '読み込む' }).click();
  await expect(page.getByText(/下図を読み込みました（図形 \d+ 個）/)).toBeVisible();
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  const wall = page.getByRole('list', { name: 'レイヤー' }).getByRole('listitem').filter({ hasText: '下図_壁' });
  await expect(wall.getByRole('button', { name: '下図_壁 をロック解除' })).toHaveAttribute('aria-pressed', 'true');
  // ロックした下図は四角で囲んでも選ばれない
  await key(page, 's');
  const b = (await canvas(page).boundingBox())!;
  await page.mouse.move(b.x + 5, b.y + 5); await page.mouse.down();
  await page.mouse.move(b.x + b.width - 5, b.y + b.height - 5, { steps: 4 }); await page.mouse.up();
  await expect(page.locator('.statusbar')).toContainText('0 個選びました');
  // 下図の上に配管を描く
  await key(page, 'p');
  await enter(page, '1000,1000', '@3000,0');
  await cmd(page).press('Enter');
  await expect(page.getByText('配管を描きました（管 1 本・エルボ 0 個）')).toBeVisible();
  await shot(page, 'S04-layers');
  expect(await axe(page)).toEqual([]);
});

test('Shift_JIS の古い DXF も文字化けせずに読める', async ({ page }) => {
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles(join(here, '..', 'fixtures', 'arch-r12-sjis.dxf'));
  const dlg = page.getByRole('dialog', { name: '下図を読み込む（DXF）' });
  await expect(dlg).toContainText('文字コード：Shift_JIS');
  await dlg.getByRole('button', { name: '読み込む' }).click();
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  await expect(page.getByRole('list', { name: 'レイヤー' })).toContainText('下図_通り芯');
});

test('印刷：縮尺を変えるとプレビューと表題欄が変わり、SVG で保存できる', async ({ page }) => {
  await enter(page, '0,0', '@3000,0', '@0,2000');
  await cmd(page).press('Enter');
  await page.getByRole('button', { name: '印刷' }).click();
  const dlg = page.getByRole('dialog', { name: '印刷' });
  await expect(dlg.getByRole('img', { name: /印刷のプレビュー（A3・1\/50）/ })).toBeVisible();
  await shot(page, 'S07-print');
  expect(await axe(page)).toEqual([]);
  await dlg.getByLabel('縮尺').selectOption('100');
  await expect(dlg.getByRole('img', { name: /1\/100/ })).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), dlg.getByRole('button', { name: 'SVG で保存' }).click()]);
  expect(dl.suggestedFilename()).toBe('無題の物件_印刷.svg');
  const svg = readFileSync((await dl.path())!, 'utf8');
  expect(svg).toContain('width="420mm"');
  expect(svg).toContain('1/100');
  expect(svg).toContain('D 75A');
  await dlg.getByRole('button', { name: '閉じる' }).click();
  await expect(page.locator('.statusbar')).toContainText('縮尺 1/100');
});

test('入りきらない図面は、印刷画面で知らせる', async ({ page }) => {
  await key(page, 'l');
  await enter(page, '0,0', '@40000,0');
  await cmd(page).press('Enter');
  await page.getByRole('button', { name: '印刷' }).click();
  await expect(page.getByRole('dialog', { name: '印刷' })).toContainText('図面が用紙の枠に入りきりません');
});

test('自動保存：ページを開き直すと「前回の続き」から戻せる', async ({ page }) => {
  await enter(page, '0,0', '@3000,0');
  await cmd(page).press('Enter');
  await page.waitForTimeout(2200); // 自動保存は変更が止まって 1.5 秒後
  page.on('dialog', (d) => void d.accept()); // 「保存していない変更」の確認
  await page.reload();
  const dlg = page.getByRole('dialog', { name: '前回の続きがあります' });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: '続きから戻す' }).click();
  await expect(page.locator('.shell__title')).toContainText('（未保存の変更あり）');
  await page.getByRole('tab', { name: /材料表/ }).click();
  await expect(page.getByRole('table', { name: '材料表' }).getByRole('row', { name: /直管 75A VP 3\.00 m/ })).toBeVisible();
});

test('M2 の画面の見本（線・円・文字・寸法・配管）', async ({ page }) => {
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles(join(here, '..', 'fixtures', 'arch-r2018-mm.dxf'));
  await page.getByRole('dialog', { name: '下図を読み込む（DXF）' }).getByRole('button', { name: '読み込む' }).click();
  await key(page, 'p');
  await enter(page, '500,5000', '@4000,0', '@0,-3000');
  await cmd(page).press('Enter');
  await page.getByLabel('系統', { exact: true }).selectOption('supply');
  await enter(page, '5500,5500', '@3500,0');
  await cmd(page).press('Enter');
  await key(page, 'c');
  await enter(page, '7000,4200', '300');
  await key(page, 't');
  await enter(page, '7450,4100', '給湯器');
  await key(page, 'd');
  await enter(page, '500,5000', '4500,5000', '2500,5600');
  await expect(page.locator('.statusbar')).toContainText('寸法を入れました');
  await key(page, 'f');
  await shot(page, 'S02-M2-drawn');
});
