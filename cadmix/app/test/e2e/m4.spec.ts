// M4 の機能：DXF R12・R2018・JWW・IFC4・IFC2x3 で書き出す、欠ける情報を見せる、CAD MIX の DXF を配管に戻す、JWW を下図にする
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
  await expect(page.getByRole('application', { name: /作図領域/ })).toBeVisible();
});
test.afterEach(async ({ page }) => { expect((page as any).__errors).toEqual([]); });

const cmd = (page: Page) => page.locator('.cmdline input');
const enter = async (page: Page, ...lines: string[]) => { for (const l of lines) { await cmd(page).fill(l); await cmd(page).press('Enter'); } };
const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' / ')}`);
};
/** 管 2 本・エルボ 1 個を描く */
const drawPipes = async (page: Page) => {
  await enter(page, '0,0', '@3000,0', '@0,2000');
  await cmd(page).press('Enter');
  await expect(page.getByText('配管を描きました（管 2 本・エルボ 1 個）')).toBeVisible();
};
const exportAs = async (page: Page, format: string) => {
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  const dlg = page.getByRole('dialog', { name: '書き出す' });
  await dlg.getByLabel('形式').selectOption(format);
  const [dl] = await Promise.all([page.waitForEvent('download'), dlg.getByRole('button', { name: '書き出す' }).click()]);
  return { name: dl.suggestedFilename(), bytes: readFileSync((await dl.path())!) };
};

test('5つの形式で書き出せる。形式ごとに欠ける情報が変わる', async ({ page }) => {
  await drawPipes(page);
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  const dlg = page.getByRole('dialog', { name: '書き出す' });
  await expect(dlg.getByLabel('形式')).toHaveValue('dxf-r12');
  await expect(dlg).toContainText('CAD MIX で開けば配管に戻せます（管 2 本・継手 1 個）');
  await dlg.getByLabel('形式').selectOption('jww');
  await expect(dlg).toContainText('CAD MIX で配管に戻せません');
  await expect(dlg).toContainText('ファイル名：無題の物件.jww');
  await dlg.getByLabel('形式').selectOption('ifc4');
  await expect(dlg).toContainText('管 2 本・継手 1 個・つながり 2 か所を、形・接続口・系統つきで出します');
  await shot(page, 'S12-M4-export');
  expect(await axe(page)).toEqual([]);
  await dlg.getByRole('button', { name: 'キャンセル' }).click();

  const r12 = await exportAs(page, 'dxf-r12');
  expect(r12.name).toBe('無題の物件.dxf');
  expect(r12.bytes.subarray(0, 4).toString()).toBe('  0\r');
  const r2018 = await exportAs(page, 'dxf-r2018');
  expect(r2018.name).toBe('無題の物件.dxf');
  expect(r2018.bytes.toString('utf8')).toContain('AC1032');
  const jww = await exportAs(page, 'jww');
  expect(jww.name).toBe('無題の物件.jww');
  expect(jww.bytes.subarray(0, 8).toString('latin1')).toBe('JwwData.');
  const ifc4 = await exportAs(page, 'ifc4');
  expect(ifc4.name).toBe('無題の物件.ifc');
  expect(ifc4.bytes.toString('utf8').startsWith('ISO-10303-21;')).toBe(true);
  expect(ifc4.bytes.toString('utf8')).toContain("FILE_SCHEMA(('IFC4'))");
  const ifc2 = await exportAs(page, 'ifc2x3');
  expect(ifc2.name).toBe('無題の物件-IFC2x3.ifc');
  expect(ifc2.bytes.toString('utf8')).toContain("FILE_SCHEMA(('IFC2X3'))");
  await expect(page.getByText('IFC2x3 で書き出しました（無題の物件-IFC2x3.ifc）')).toBeVisible();
});

test('CAD MIX が出した DXF を、配管に戻して新しい図面として開く', async ({ page }) => {
  await drawPipes(page);
  const dxf = await exportAs(page, 'dxf-r2018');
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles({ name: '戻す.dxf', mimeType: 'application/dxf', buffer: dxf.bytes });
  const ask = page.getByRole('dialog', { name: 'CAD MIX の配管が入った DXF です' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('保存していない変更は消えます');
  await shot(page, 'S11-M4-restore');
  expect(await axe(page)).toEqual([]);
  await ask.getByRole('button', { name: '配管に戻して新しい図面として開く' }).click();
  await expect(page.getByText('配管に戻して開きました（管 2 本・継手 1 個・つながり 2 か所）')).toBeVisible();
  await expect(page.locator('.shell__title')).toContainText('戻す');
  // まだ .cadmix に保存していないので「未保存」と出す（閉じる時の注意・自動保存のため）
  await expect(page.locator('.shell__title')).toContainText('未保存の変更あり');
  await page.getByRole('tab', { name: /材料表/ }).click();
  const table = page.getByRole('table', { name: '材料表' });
  await expect(table.getByRole('row', { name: /直管 75A VP 5\.00 メートル/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /エルボ 90° 75A VP 1 個/ })).toBeVisible();
});

test('おまけ情報が欠けた管は、線のまま残したと知らせる', async ({ page }) => {
  await drawPipes(page);
  const dxf = await exportAs(page, 'dxf-r12');
  const edited = Buffer.from(dxf.bytes.toString('latin1').replace('size=75A', 'size='), 'latin1');
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles({ name: '直された.dxf', mimeType: 'application/dxf', buffer: edited });
  await page.getByRole('dialog', { name: 'CAD MIX の配管が入った DXF です' }).getByRole('button', { name: '配管に戻して新しい図面として開く' }).click();
  await expect(page.getByText('配管に戻して開きました（管 1 本・継手 1 個・つながり 1 か所）')).toBeVisible();
  await expect(page.getByText(/おまけ情報が欠けていて線のまま残した管 1 本/)).toBeVisible();
});

test('CAD MIX が出した DXF でも、下図として読み込める', async ({ page }) => {
  await drawPipes(page);
  const dxf = await exportAs(page, 'dxf-r12');
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles({ name: '戻す.dxf', mimeType: 'application/dxf', buffer: dxf.bytes });
  await page.getByRole('dialog', { name: 'CAD MIX の配管が入った DXF です' }).getByRole('button', { name: '下図にする' }).click();
  const dlg = page.getByRole('dialog', { name: '下図を読み込む（DXF）' });
  await expect(dlg).toContainText('文字コード：シフトJIS');
  await dlg.getByRole('button', { name: '読み込む' }).click();
  await expect(page.getByText(/下図を読み込みました（図形 \d+ 個）/)).toBeVisible();
});

test('JWW を下図として読み込む', async ({ page }) => {
  await enter(page, '0,0', '@3000,0', '@0,2000');
  await cmd(page).press('Enter');
  const jww = await exportAs(page, 'jww');
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles({ name: '建築.jww', mimeType: 'application/octet-stream', buffer: jww.bytes });
  const dlg = page.getByRole('dialog', { name: '下図を読み込む（JWW）' });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('JWW 7.00');
  await expect(dlg.getByLabel('単位')).toHaveCount(0);
  await shot(page, 'S11-M4-jww');
  expect(await axe(page)).toEqual([]);
  await dlg.getByRole('button', { name: '読み込む' }).click();
  await expect(page.getByText(/下図を読み込みました（図形 \d+ 個）/)).toBeVisible();
});

test('JWW でないファイルは、理由を出す', async ({ page }) => {
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles({ name: 'x.jww', mimeType: 'application/octet-stream', buffer: Buffer.from('hello world, not jww') });
  await expect(page.getByRole('alert').filter({ hasText: 'JWW ファイルではありません' })).toBeVisible();
});
