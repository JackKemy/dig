// M7（助手 D）：画像（PNG）の書き出しと、版を残す・版に戻す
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
const takeoffRow = (page: Page, name: RegExp) => page.getByRole('table', { name: '材料表' }).getByRole('row', { name });

test('PNG で保存：本物の PNG（印と大きさ）で、図が描かれている', async ({ page }) => {
  await pipe(page, '0,0', '@3000,0');
  await page.getByRole('button', { name: '印刷' }).click();
  const dlg = page.getByRole('dialog', { name: '印刷' });
  await dlg.getByLabel('PNG の細かさ').selectOption('100');
  await expect(dlg).toContainText('PNG：1654 × 1169 画素');
  expect(await axe(page)).toEqual([]);
  const [dl] = await Promise.all([page.waitForEvent('download'), dlg.getByRole('button', { name: 'PNG で保存' }).click()]);
  expect(dl.suggestedFilename()).toBe('無題の物件-1階 平面図.png');
  const b = readFileSync((await dl.path())!);
  expect([...b.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(b.toString('latin1', 12, 16)).toBe('IHDR');
  expect(b.readUInt32BE(16)).toBe(1654);
  expect(b.readUInt32BE(20)).toBe(1169);
  expect(b.toString('latin1', 37, 41)).toBe('pHYs');
  expect(b.readUInt32BE(41)).toBe(3937); // 100dpi = 3937 点 / m
  // 読み直して、白い背景と、黒くない線（図）があること
  const px = await page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height); const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let white = 0, ink = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] !== 255) return { white: -1, ink: -1 }; if (d[i]! > 250 && d[i + 1]! > 250 && d[i + 2]! > 250) white++; else ink++; }
    return { white, ink };
  }, b.toString('base64'));
  expect(px.white).toBeGreaterThan(px.ink); // 背景は白（透明ではない）
  expect(px.ink).toBeGreaterThan(1000);     // 枠・表題欄・管が描かれている
  await expect(page.locator('.toast').filter({ hasText: 'PNG で保存しました' })).toBeVisible();
});

test('PNG：大きな用紙で細かくしすぎると、上限に下げることを知らせる', async ({ page }) => {
  await page.getByRole('button', { name: '印刷' }).click();
  const dlg = page.getByRole('dialog', { name: '印刷' });
  await dlg.getByLabel('用紙').selectOption('A1');
  await dlg.getByLabel('PNG の細かさ').selectOption('300');
  await expect(dlg).toContainText('大きすぎる');
  await expect(dlg).toContainText(/細かさ \d+ に下げて/);
});

test('版を残す → 変える → 版に戻す → 元に戻すで今の図面に戻る。開き直しても版は残る', async ({ page }) => {
  await pipe(page, '0,0', '@3000,0');
  const openVersions = async () => {
    await page.getByRole('button', { name: '版（残す・戻す）' }).click();
    const dlg = page.getByRole('dialog', { name: '版（残す・戻す）' });
    await expect(dlg).toBeVisible();
    return dlg;
  };
  let dlg = await openVersions();
  await expect(dlg).toContainText('いまの図面：管 1 本・図形 0 個');
  await expect(dlg).toContainText('まだ版はありません');
  await dlg.getByLabel('版の名前').fill('管1本');
  await dlg.getByRole('button', { name: '版を残す' }).click();
  const list = dlg.getByRole('list', { name: '残した版' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('listitem').first()).toContainText('管1本');
  await expect(list.getByRole('listitem').first()).toContainText('管 1 本・図形 0 個');
  await expect(dlg.getByLabel('版の名前')).toHaveValue('');
  // 名前なし → 日付と時刻。新しい順に並ぶ
  await dlg.getByRole('button', { name: '版を残す' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').first()).toContainText(/\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}/);
  expect(await axe(page)).toEqual([]);
  // 画面のボタンは Tab で届く（道具の帯の ← → の対象にならない）
  for (const b of await dlg.getByRole('button').all()) expect(await b.getAttribute('tabindex')).toBeNull();
  await dlg.getByRole('button', { name: '閉じる' }).click();

  // 図面を変える
  await pipe(page, '0,3000', '@2000,0');
  await page.getByRole('tab', { name: /材料表/ }).click();
  await expect(takeoffRow(page, /直管 75A VP 5\.00 メートル/)).toBeVisible();

  // 版に戻す
  dlg = await openVersions();
  await expect(dlg).toContainText('いまの図面：管 2 本・図形 0 個');
  await list.getByRole('listitem').filter({ hasText: '管1本' }).getByRole('button', { name: 'この版に戻す' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('.statusbar')).toContainText('版「管1本」に戻しました');
  await expect(takeoffRow(page, /直管 75A VP 3\.00 メートル/)).toBeVisible();

  // 元に戻すで、戻す前の図面に
  await page.getByRole('button', { name: /^元に戻す/ }).click();
  await expect(page.locator('.statusbar')).toContainText('元に戻しました：版に戻す');
  await expect(takeoffRow(page, /直管 75A VP 5\.00 メートル/)).toBeVisible();

  // 版を消す（確認を出す）
  dlg = await openVersions();
  page.once('dialog', (d) => void d.accept());
  await list.getByRole('listitem').filter({ hasNotText: '管1本' }).getByRole('button', { name: '消す' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await dlg.getByRole('button', { name: '閉じる' }).click();

  // 開き直して「続きから戻す」（同じ図面）と、版は残っている
  await page.waitForTimeout(2200); // 自動保存は変更が止まって 1.5 秒後
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  await page.getByRole('dialog', { name: '前回の続きがあります' }).getByRole('button', { name: '続きから戻す' }).click();
  dlg = await openVersions();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('listitem').first()).toContainText('管1本');
  // 新しい図面には、前の図面の版は出ない
  await dlg.getByRole('button', { name: '閉じる' }).click();
  await page.getByRole('button', { name: '新しい図面' }).click();
  await page.getByRole('dialog', { name: /新しい図面/ }).getByRole('button', { name: /作る/ }).click();
  dlg = await openVersions();
  await expect(dlg).toContainText('まだ版はありません');
});

test('ブラウザの保存の場所がいっぱいの時は、理由を出して止まらない', async ({ page }) => {
  await pipe(page, '0,0', '@3000,0');
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = function () { throw new DOMException('いっぱい', 'QuotaExceededError'); };
  });
  await page.getByRole('button', { name: '版（残す・戻す）' }).click();
  const dlg = page.getByRole('dialog', { name: '版（残す・戻す）' });
  await dlg.getByRole('button', { name: '版を残す' }).click();
  await expect(dlg.getByRole('alert')).toContainText('保存の場所がいっぱいで、版を残せませんでした');
  await expect(dlg).toContainText('まだ版はありません');
  // 画面はそのまま使える
  await dlg.getByRole('button', { name: '閉じる' }).click();
  await pipe(page, '0,3000', '@2000,0');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました');
});
