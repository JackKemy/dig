import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  (page as any).__errors = errors;
  await page.goto('/design.html');
  await expect(page.getByRole('heading', { name: 'CAD MIX 部品の見本帳' })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect((page as any).__errors).toEqual([]);
});

test('道具の帯：Tab で1回止まり、← → で移動する', async ({ page }) => {
  const bar = page.getByRole('toolbar', { name: '作図の道具' });
  await bar.getByRole('button', { name: /開く/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(bar.getByRole('button', { name: /保存/ })).toBeFocused();
  await page.keyboard.press('End');
  await expect(bar.getByRole('button', { name: /元に戻す/ })).toBeFocused(); // 「やり直す」は使えないので飛ばす
  await page.keyboard.press('ArrowRight');
  await expect(bar.getByRole('button', { name: /開く/ })).toBeFocused();
  const tabbable = await bar.locator('button[tabindex="0"]').count();
  expect(tabbable).toBe(1);
});

test('道具を押すと、押されている状態が1つだけになる', async ({ page }) => {
  const bar = page.getByRole('toolbar', { name: '作図の道具' });
  await bar.getByRole('button', { name: /^線/ }).click();
  await expect(bar.getByRole('button', { name: /^線/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('button', { name: /配管を描く/ })).toHaveAttribute('aria-pressed', 'false');
});

test('数値欄：数字でないと理由を出し、エスケープで元に戻す、↑で増える', async ({ page }) => {
  const f = page.getByLabel('長さ', { exact: true });
  await f.fill('abc');
  await f.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: '数字を入れてください' })).toBeVisible();
  await expect(f).toHaveAttribute('aria-invalid', 'true');
  await f.press('Escape');
  await expect(f).toHaveValue('1500');
  await f.press('ArrowUp');
  await expect(f).toHaveValue('1510');
  await f.fill('１８００'); // 全角の数字も受け付ける
  await f.press('Enter');
  await expect(page.getByText('長さを 1800 ミリにしました')).toBeVisible();
});

test('範囲外の値は確定しない', async ({ page }) => {
  const f = page.getByLabel('勾配の分母').first();
  await f.fill('5');
  await f.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: '10 以上にしてください' })).toBeVisible();
});

test('ダイアログ：エスケープで閉じ、開いたボタンに戻る', async ({ page }) => {
  const open = page.getByRole('button', { name: 'DXF で保存…' });
  await open.click();
  const dlg = page.getByRole('dialog', { name: 'DXF で保存' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText('管と管のつながり（接続口）')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  await expect(open).toBeFocused();
});

test('お知らせ：失敗は alert で出て、自分で閉じられる', async ({ page }) => {
  await page.getByRole('button', { name: '失敗のお知らせ' }).click();
  const a = page.getByRole('alert').filter({ hasText: 'ファイルを書き込めませんでした' });
  await expect(a).toBeVisible();
  await a.getByRole('button', { name: 'お知らせを閉じる' }).click();
  await expect(a).toBeHidden();
});

test('部品の木：↓ → ← エンターで動かせる', async ({ page }) => {
  const tree = page.getByRole('tree', { name: '継手の一覧' });
  await tree.getByRole('treeitem', { name: /VP（塩ビ）/ }).first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(tree.getByRole('treeitem', { name: 'エルボ 90°' }).first()).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tree.getByRole('treeitem', { name: /VP（塩ビ）/ }).first()).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tree.getByRole('treeitem', { name: /VP（塩ビ）/ }).first()).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByText('elbow90 を選びました')).toBeVisible();
});

test('レイヤー：目のボタンで表示を切り替える', async ({ page }) => {
  const b = page.getByRole('button', { name: '通気 を表示する' });
  await b.click();
  await expect(page.getByRole('button', { name: '通気 を隠す' })).toHaveAttribute('aria-pressed', 'true');
});

test('エーアイの変更案：適用すると「元に戻す」が出る', async ({ page }) => {
  const card = page.getByRole('article', { name: 'エーアイの変更案' });
  await card.getByRole('button', { name: 'この内容で適用' }).click();
  await expect(card.getByText('適用しました')).toBeVisible();
  await expect(card.getByRole('button', { name: '元に戻す' })).toBeVisible();
});

test('空の状態の文が出る', async ({ page }) => {
  await expect(page.getByText('まだ配管がありません。配管を描くと、ここに材料が出ます。')).toBeVisible();
  await expect(page.getByText('問題は見つかりませんでした')).toBeVisible();
});

test('見やすさの自動検査（axe）で重大な問題がない', async ({ page }) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});
