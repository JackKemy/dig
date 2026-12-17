// M7：3D で立体表示・回転（ドラッグ・矢印キーで回す、ホイールで寄る、Esc・V・ボタンで平面に戻る）
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.CADMIX_SHOTS ? join(here, '..', '..', '..', 'replica', 'clone-screens') : null;
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };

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
const canvas3d = (page: Page) => page.getByRole('application', { name: /^3D 表示/ });
const toggle = (page: Page) => page.getByRole('button', { name: /^3D 表示/ });
const cmd = (page: Page) => page.locator('.cmdline input');
const enter = async (page: Page, ...lines: string[]) => { for (const l of lines) { await cmd(page).fill(l); await cmd(page).press('Enter'); } };
const key = async (page: Page, k: string) => { await canvas(page).focus(); await page.keyboard.press(k); };
const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' / ')}`);
};
const num = async (page: Page, attr: string) => Number(await canvas3d(page).getAttribute(attr));
/** 3D の絵の中で、背景の色と違う点の数（何か描かれているか） */
const inked = (page: Page) => canvas3d(page).evaluate((c: HTMLCanvasElement) => {
  const g = c.getContext('2d')!;
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const [r, gg, b] = [d[0], d[1], d[2]];
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - r!) + Math.abs(d[i + 1]! - gg!) + Math.abs(d[i + 2]! - b!) > 30) n++;
  return n;
});

/** 排水の横管と立て管、高い所の給水を描く */
const drawSite = async (page: Page) => {
  await enter(page, '100A', '0,0', '@6000,0', '@0,3000', 'z1500');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました（管 3 本');
  await key(page, 'p');
  await enter(page, 'z2700', '0,1000', '@4000,0');
  await cmd(page).press('Enter');
};

test('3D 表示に切りかえると、管が立体で描かれ、作図はできないと出る。Esc で平面に戻る', async ({ page }) => {
  await drawSite(page);
  await toggle(page).click();
  await expect(canvas3d(page)).toBeVisible();
  await expect(canvas(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.statusbar')).toContainText('3D 表示の間は、描く・直すはできません');
  await expect.poll(() => num(page, 'data-drawn')).toBeGreaterThanOrEqual(4); // 管 4 本と継手
  expect(await inked(page)).toBeGreaterThan(500);
  // 描く道具のキー（P）は効かない。命令入力欄も断る
  await canvas3d(page).focus();
  await page.keyboard.press('p');
  await expect(canvas3d(page)).toBeVisible();
  await enter(page, '0,0');
  await expect(page.locator('.cmdline')).toContainText('3D 表示の間は描けません');
  expect(await axe(page)).toEqual([]);
  await shot(page, 'S07-3d-view');
  await canvas3d(page).focus();
  await page.keyboard.press('Escape');
  await expect(canvas(page)).toBeVisible();
  await expect(canvas3d(page)).toHaveCount(0);
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  // 平面に戻ったら、また描ける
  await key(page, 'p');
  await enter(page, '0,-2000', '@2000,0');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました（管 1 本');
});

test('ドラッグで回し、ホイールで寄る。F で全体に戻す', async ({ page }) => {
  await drawSite(page);
  await key(page, 'v');
  await expect(canvas3d(page)).toBeVisible();
  const yaw0 = await num(page, 'data-yaw'), pitch0 = await num(page, 'data-pitch'), dist0 = await num(page, 'data-dist');
  const before = await canvas3d(page).screenshot();
  const box = (await canvas3d(page).boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 120, cy + 40, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => num(page, 'data-yaw')).not.toBe(yaw0);
  expect(await num(page, 'data-pitch')).toBeGreaterThan(pitch0);
  expect(Buffer.compare(before, await canvas3d(page).screenshot())).not.toBe(0); // 絵も変わる
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -400);
  await expect.poll(() => num(page, 'data-dist')).toBeLessThan(dist0);
  await page.keyboard.press('f');
  await expect.poll(() => num(page, 'data-dist')).toBe(dist0);
  // ボタンでも平面に戻る
  await toggle(page).click();
  await expect(canvas(page)).toBeVisible();
});

test('キーボードだけで回す・寄る（矢印キー・＋・−）。V で平面に戻る', async ({ page }) => {
  await drawSite(page);
  await key(page, 'v');
  await expect(canvas3d(page)).toBeFocused();
  const yaw0 = await num(page, 'data-yaw'), pitch0 = await num(page, 'data-pitch'), dist0 = await num(page, 'data-dist');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => num(page, 'data-yaw')).toBe((yaw0 + 15) % 360);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => num(page, 'data-yaw')).toBe((yaw0 + 345) % 360);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => num(page, 'data-pitch')).toBe(pitch0 + 10);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => num(page, 'data-pitch')).toBe(pitch0 - 10);
  await page.keyboard.press('+');
  await expect.poll(() => num(page, 'data-dist')).toBeLessThan(dist0);
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await expect.poll(() => num(page, 'data-dist')).toBeGreaterThan(dist0);
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press('v');
  await expect(canvas(page)).toBeVisible();
  await expect(canvas(page)).toBeFocused();
});

test('何も無い図面でも 3D に切りかえられ、その旨を出す。描く道具のボタンで平面に戻る', async ({ page }) => {
  await toggle(page).click();
  await expect(canvas3d(page)).toBeVisible();
  await expect(page.getByText('3D で見せる物がまだありません')).toBeVisible();
  expect(await axe(page)).toEqual([]);
  // 描く道具のボタンを押すと、平面に戻ってその道具になる
  await page.getByRole('button', { name: /^線/ }).click();
  await expect(canvas(page)).toBeVisible();
  await expect(page.getByRole('button', { name: /^線/ })).toHaveAttribute('aria-pressed', 'true');
});

test('3D 表示のまま印刷の範囲を選ぶと、平面に戻って範囲を選べる', async ({ page }) => {
  await drawSite(page);
  await toggle(page).click();
  await expect(canvas3d(page)).toBeVisible();
  await page.getByRole('button', { name: '印刷' }).click();
  const dlg = page.getByRole('dialog', { name: '印刷' });
  await dlg.getByLabel('範囲').selectOption('window');
  await expect(dlg).toBeHidden();
  await expect(canvas3d(page)).toBeHidden();
  await expect(canvas(page)).toBeVisible();
  await expect(page.locator('.cmdline')).toContainText('印刷の範囲：1つ目の角');
});
