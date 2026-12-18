// M3 の機能：立て管・枝分かれ・勾配・確認・伸縮・Excel
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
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

const takeoffTab = (page: Page) => page.getByRole('tab', { name: /材料表/ });

test('命令入力欄で z を打つと立て管ができる', async ({ page }) => {
  await enter(page, '0,0', '@3000,0', 'z2500', '@0,2000');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました（管 3 本・エルボ 2 個）');
  await takeoffTab(page).click();
  await expect(page.getByRole('row', { name: /直管 75A VP 7\.50 メートル/ })).toBeVisible();
});

test('描く前に z を打つと、これから描く高さが変わる', async ({ page }) => {
  await key(page, 'p');
  await enter(page, 'z-300');
  await expect(page.locator('.statusbar')).toContainText('これから描く高さを FL-300 にしました');
});

test('既存の管の途中から枝を描くとチーズが入り、材料表に出る', async ({ page }) => {
  await enter(page, '100A', '0,0', '@6000,0');
  await cmd(page).press('Enter');
  await key(page, 'p');
  await enter(page, '75A', '3000,0', '@0,2000');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('既存の管につなぎました（チーズ 100A×75A）');
  await takeoffTab(page).click();
  await expect(page.getByRole('row', { name: /チーズ 100A×75A VP 1 個/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /直管 100A VP 6\.00 メートル/ })).toBeVisible();
});

test('エルボの位置から描こうとすると、理由を出す', async ({ page }) => {
  await enter(page, '0,0', '@3000,0', '@0,2000');
  await cmd(page).press('Enter');
  await key(page, 'p');
  await enter(page, '3000,0', '@2000,0');
  await cmd(page).press('Enter');
  await expect(page.getByText('継手の位置にはつなげません')).toBeVisible();
});

/** 1本の管を描いて全体表示にし、真ん中をクリックして選ぶ */
const drawAndSelectOne = async (page: Page) => {
  await enter(page, '0,0', '@4000,0');
  await cmd(page).press('Enter');
  await key(page, 's');
  await page.keyboard.press('f');
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByText('属性（管 1 本を選択中）')).toBeVisible();
};

test('系統を変えると、材料表はそのまま、元に戻せる', async ({ page }) => {
  await drawAndSelectOne(page);
  await page.getByLabel('系統', { exact: true }).selectOption('vent');
  await expect(page.locator('.statusbar')).toContainText('属性を変えました');
  await expect(page.getByLabel('系統', { exact: true })).toHaveValue('vent');
  await takeoffTab(page).click();
  await expect(page.getByRole('row', { name: /直管 75A VP 4\.00 メートル/ })).toBeVisible();
});

test('G で出口をクリックし -300 と打つと、勾配が入って属性に 1/100 と出る', async ({ page }) => {
  await drawAndSelectOne(page); // (0,0)→(4000,0) 75A 排水、全体表示
  await key(page, 'g');
  await expect(page.locator('.cmdline__prompt')).toContainText('勾配：出口');
  await enter(page, '0,0'); // 座標でも出口を選べる
  await expect(page.locator('.statusbar')).toContainText('出口を選びました');
  await enter(page, '-300');
  await expect(page.locator('.statusbar')).toContainText('勾配をつけました（管 1 本、出口の管底 FL-300）');
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole('row', { name: /勾配 1\/100/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /管底高 FL−300〜FL−260/ })).toBeVisible();
});

test('確認タブの項目を押すと、その管が選ばれる（axe も）', async ({ page }) => {
  await enter(page, '0,0', '@4000,0');
  await cmd(page).press('Enter');
  await page.getByRole('tab', { name: /確認/ }).click();
  await expect(page.getByRole('tab', { name: '確認（1）' })).toBeVisible();
  const list = page.getByRole('list', { name: /結果/ });
  await expect(list.getByText('排水の横管に勾配がありません')).toBeVisible();
  await expect(list.getByText('排水の出口（いちばん低い端）')).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await shot(page, 'S09-M3-check');
  await list.getByRole('listitem').filter({ hasText: '勾配がありません' }).getByRole('button', { name: '図で見る' }).click();
  await expect(page.locator('.statusbar')).toContainText('の場所を選びました');
  await page.getByRole('tab', { name: '属性' }).click();
  await expect(page.getByText('属性（管 1 本を選択中）')).toBeVisible();
});

test('X でトリミング、E で伸ばす（元に戻せる）', async ({ page }) => {
  await key(page, 'l');
  await enter(page, '0,0', '@4000,0');
  await cmd(page).press('Escape');
  await key(page, 'l');
  await enter(page, '2000,-1000', '@0,2000');
  await cmd(page).press('Escape');
  await key(page, 'l');
  await enter(page, '6000,-1000', '@0,2000');
  await cmd(page).press('Escape');
  await key(page, 'f');
  // 図の範囲 x:0〜6000、y:-1000〜1000。横の線の x=3000 あたり（右側）をクリック → 右の部分が消える
  const box = (await canvas(page).boundingBox())!;
  const scale = Math.min(box.width / 6000, box.height / 2000) * 0.92; // 全体表示の倍率（fitView と同じ）
  const W = (x: number) => box.x + box.width / 2 + (x - 3000) * scale;
  await key(page, 'x');
  await expect(page.locator('.cmdline__prompt')).toContainText('トリミング');
  await page.mouse.click(W(3000), box.y + box.height / 2);
  await expect(page.locator('.statusbar')).toContainText('線を切りました');
  await key(page, 'e');
  await page.mouse.click(W(1900), box.y + box.height / 2);
  await expect(page.locator('.statusbar')).toContainText('線を伸ばしました');
  await page.getByRole('button', { name: /元に戻す/ }).click();
  await page.getByRole('button', { name: /元に戻す/ }).click();
  await expect(page.getByRole('button', { name: /やり直す/ })).toBeEnabled();
});

test('材料表：系統ごとに分けられ、エクセルで保存できる（openpyxl で開ける）', async ({ page }) => {
  await enter(page, '0,0', '@2000,0');
  await cmd(page).press('Enter');
  await page.getByLabel('系統', { exact: true }).selectOption('supply');
  await enter(page, '20A', '0,1000', '@1500,0');
  await cmd(page).press('Enter');
  await takeoffTab(page).click();
  await page.getByLabel('系統ごとに分ける').check();
  await expect(page.getByRole('row', { name: /給水 直管 20A VP 1\.50 メートル/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /排水 直管 75A VP 2\.00 メートル/ })).toBeVisible();
  await shot(page, 'S10-M3-takeoff');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'エクセルで保存' }).click()]);
  expect(dl.suggestedFilename()).toBe('無題の物件_材料表.xlsx');
  const file = join(mkdtempSync(join(tmpdir(), 'cadmix-')), 'a.xlsx'); // openpyxl は名前の .xlsx で形を見分ける
  await dl.saveAs(file);
  const r = JSON.parse(execFileSync('python3', ['-I', join(here, '..', 'check_xlsx.py'), file], { encoding: 'utf8' }));
  expect(r.sheets).toEqual(['材料表', '系統別']);
  expect(r.rows['系統別']).toContainEqual(['給水', '直管', '20A', 'VP', 1.5, 'm']);
});

test('小さな現場（便所1か所）をキーボードだけで描き、材料表が手計算と一致する', async ({ page }) => {
  // 本管 100A：出口 (0,0) → (6000,0) → (6000,3000) → 大便器の立て管 300 上がる
  await enter(page, '100A', '0,0', '@6000,0', '@0,3000', 'z300');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました（管 3 本・エルボ 2 個）');
  // 枝 75A：本管の途中 (3000,0) から 2000
  await key(page, 'p');
  await enter(page, '75A', '3000,0', '@0,2000');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('既存の管につなぎました（チーズ 100A×75A）');
  await key(page, 'f');
  await shot(page, 'S06-M3-branch');
  // 勾配：出口の管底 FL-500
  await key(page, 'g');
  await enter(page, '0,0', '-500');
  await expect(page.locator('.statusbar')).toContainText('勾配をつけました（管 5 本、出口の管底 FL-500）');
  await expect(page.getByRole('tab', { name: '確認（0）' })).toBeVisible();
  await takeoffTab(page).click();
  const table = page.getByRole('table', { name: '材料表' });
  const rows = await table.locator('tbody tr').allInnerTexts();
  expect(rows.map((r) => r.replace(/\s+/g, ' ').trim())).toEqual([
    '直管 75A VP 2.00 メートル',
    '直管 100A VP 9.30 メートル',
    'エルボ 90° 100A VP 2 個',
    'チーズ 100A×75A VP 1 個',
  ]);
  // 枝を選ぶと、勾配と管底高が見える
  await page.getByRole('tab', { name: '属性' }).click();
  await key(page, 's');
  const box = (await canvas(page).boundingBox())!;
  const scale = Math.min(box.width / 6000, box.height / 3000) * 0.92;
  await page.mouse.click(box.x + box.width / 2 + (3000 - 3000) * scale, box.y + box.height / 2 - (1000 - 1500) * scale);
  await expect(page.getByRole('row', { name: /勾配 1\/100/ })).toBeVisible();
  await shot(page, 'S03-M3-slope');
});

test('右の箱のタブの名前は1行に収まる（4つに増えても折り返さない）', async ({ page }) => {
  const tabs = page.getByRole('tablist', { name: '右の箱' }).getByRole('tab');
  await expect(tabs).toHaveCount(4);
  const wrapped = await tabs.evaluateAll((els) => els.filter((e) => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  expect(wrapped).toEqual([]);
});
