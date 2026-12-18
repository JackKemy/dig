// M8 A：ダクト（角・丸）を描く・選ぶ・消す。材料表に出る
// （書き出しと 3D・干渉は単体の試験で確かめる）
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
const statusbar = (page: Page) => page.locator('.statusbar');

test('ダクトを描く：設定を変えて点を置き、エンターで終える。曲がりにエルボが入り、材料表に長さと面積が出る', async ({ page }) => {
  await page.getByRole('button', { name: /^ダクトを描く/ }).click();
  const panel = page.getByRole('region', { name: 'これから描くダクト' });
  await panel.getByRole('combobox', { name: 'これから描くダクトの系統' }).selectOption('ea');
  await panel.getByLabel('ダクトの幅', { exact: true }).fill('500');
  await panel.getByLabel('ダクトの幅', { exact: true }).press('Tab');
  expect(await axe(page)).toEqual([]);
  await enter(page, '0,0', '5000,0', '5000,3000');
  await cmd(page).press('Enter');
  await expect(statusbar(page)).toContainText('ダクトを描きました（排気 500×300・ダクト 2 本・エルボ 1 個）');
  await page.getByRole('tab', { name: /^材料表/ }).click();
  const table = page.getByRole('table', { name: 'ダクトの材料表' });
  await expect(table.getByRole('row', { name: /角ダクト 500×300 排気 8.00 12.80/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /角エルボ 90° 500×300 排気 1/ })).toBeVisible();
});

test('丸ダクトは直径だけ。曲がりが 45°・90° でない点は置けない。ダクトを選んで消せて、元に戻せる', async ({ page }) => {
  await page.getByRole('button', { name: /^ダクトを描く/ }).click();
  const panel = page.getByRole('region', { name: 'これから描くダクト' });
  await panel.getByRole('combobox', { name: 'ダクトの形' }).selectOption('round');
  await expect(panel.getByLabel('ダクトの高さ', { exact: true })).toHaveCount(0);
  await panel.getByLabel('ダクトの直径', { exact: true }).fill('250');
  await panel.getByLabel('ダクトの直径', { exact: true }).press('Tab');
  await enter(page, '0,0', '4000,0', '0,100');
  await expect(page.locator('.cmdline')).toContainText('45° か 90°');
  await cmd(page).fill('');
  await cmd(page).press('Enter');
  await expect(statusbar(page)).toContainText('ダクトを描きました（給気 φ250・ダクト 1 本・エルボ 0 個）');
  // 全体を表示すると、ダクトが画面の真ん中に来る。真ん中をクリックして選ぶ
  await page.getByRole('button', { name: /^全体を表示/ }).click();
  await page.getByRole('button', { name: /^選ぶ/ }).click();
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole('region', { name: 'ダクト 1 本を選択中' })).toContainText('φ250');
  await page.keyboard.press('Delete');
  await expect(statusbar(page)).toContainText('1 個消しました');
  await page.getByRole('button', { name: /^元に戻す/ }).click();
  await page.getByRole('tab', { name: /^材料表/ }).click();
  await expect(page.getByRole('table', { name: 'ダクトの材料表' }).getByRole('row', { name: /丸ダクト φ250 給気 4.00 3.14/ })).toBeVisible();
});

test('ダクトを選んで複写すると、材料表の長さが倍になる。動かしても長さは変わらない', async ({ page }) => {
  await page.getByRole('button', { name: /^ダクトを描く/ }).click();
  await page.getByRole('region', { name: 'これから描くダクト' }).getByRole('combobox', { name: 'ダクトの形' }).selectOption('round');
  await enter(page, '0,0', '4000,0');
  await cmd(page).press('Enter');
  await page.getByRole('button', { name: /^全体を表示/ }).click();
  await page.getByRole('button', { name: /^選ぶ/ }).click();
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByRole('button', { name: /^複写/ }).click();
  await enter(page, '0,0', '0,3000');
  await expect(statusbar(page)).toContainText('複写');
  await page.getByRole('button', { name: /^移動/ }).click();
  await enter(page, '0,0', '1000,0');
  await expect(statusbar(page)).toContainText('動かしました');
  await page.getByRole('tab', { name: /^材料表/ }).click();
  await expect(page.getByRole('table', { name: 'ダクトの材料表' }).getByRole('row', { name: /丸ダクト φ400 給気 8.00/ })).toBeVisible();
});

test('描いた後のダクトを選んで、大きさ・系統・高さを変える。道のり全体（エルボも）が変わり、元に戻せる', async ({ page }) => {
  await page.getByRole('button', { name: /^ダクトを描く/ }).click();
  await enter(page, '0,0', '4000,0', '4000,3000');
  await cmd(page).press('Enter');
  await page.getByRole('button', { name: /^全体を表示/ }).click();
  await page.getByRole('button', { name: /^選ぶ/ }).click();
  // 四角で全部を囲んで選ぶ（左上→右下＝囲んだ物）
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 5); await page.mouse.down();
  await page.mouse.move(box.x + box.width - 5, box.y + box.height - 5, { steps: 4 }); await page.mouse.up();
  const sel = page.getByRole('region', { name: 'ダクト 2 本を選択中' });
  await expect(sel).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await sel.getByLabel('選んだダクトの幅', { exact: true }).fill('600');
  await sel.getByLabel('選んだダクトの幅', { exact: true }).press('Enter');
  await expect(statusbar(page)).toContainText('ダクトの属性を変えました（ダクトとエルボ 3 個）');
  await sel.getByRole('combobox', { name: '選んだダクトの系統' }).selectOption('ra');
  await sel.getByLabel('選んだダクトの中心の高さ（FLから）', { exact: true }).fill('3000');
  await sel.getByLabel('選んだダクトの中心の高さ（FLから）', { exact: true }).press('Enter');
  await expect(sel).toContainText('角 600×300');
  await page.getByRole('tab', { name: /^材料表/ }).click();
  const table = page.getByRole('table', { name: 'ダクトの材料表' });
  await expect(table.getByRole('row', { name: /角ダクト 600×300 還気 7.00/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /角エルボ 90° 600×300 還気 1/ })).toBeVisible();
  // 大きすぎる値は断る
  await page.getByRole('tab', { name: '属性' }).click();
  await sel.getByLabel('選んだダクトの幅', { exact: true }).fill('5000');
  await sel.getByLabel('選んだダクトの幅', { exact: true }).press('Enter');
  await expect(sel.getByLabel('選んだダクトの幅', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(sel).toContainText('3000 以下にしてください');
  await sel.getByLabel('選んだダクトの幅', { exact: true }).press('Escape');
  await expect(sel.getByLabel('選んだダクトの幅', { exact: true })).toHaveValue('600');
  // 元に戻す（3回）で、元の大きさ・系統に戻る
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: /^元に戻す/ }).click();
  await page.getByRole('tab', { name: /^材料表/ }).click();
  await expect(table.getByRole('row', { name: /角ダクト 400×300 給気 7.00/ })).toBeVisible();
});

test('立てダクト：z3000 で高さを決め、途中で z3500 と打つと同じ位置で上がる。材料表に上がった分の長さも入る', async ({ page }) => {
  await page.getByRole('button', { name: /^ダクトを描く/ }).click();
  await expect(page.locator('.cmdline')).toContainText('z3000 で高さ');
  await enter(page, 'z3000');
  await expect(statusbar(page)).toContainText('これから描くダクトの高さ（中心）を FL+3000 にしました');
  await enter(page, '0,0', '4000,0', 'z3000');
  await expect(page.locator('.cmdline')).toContainText('今と同じ高さです（FL+3000）');
  await enter(page, 'z3500');
  await expect(statusbar(page)).toContainText('立てダクト：FL+3500 まで上げます');
  await enter(page, '4000,3000');
  await cmd(page).fill('');
  await cmd(page).press('Enter');
  await expect(statusbar(page)).toContainText('ダクトを描きました（給気 400×300・ダクト 3 本・エルボ 2 個）');
  await page.getByRole('tab', { name: /^材料表/ }).click();
  const table = page.getByRole('table', { name: 'ダクトの材料表' });
  await expect(table.getByRole('row', { name: /角ダクト 400×300 給気 7.50 10.50/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /角エルボ 90° 400×300 給気 2/ })).toBeVisible();
});
