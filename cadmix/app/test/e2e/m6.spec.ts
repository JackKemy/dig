// M6 の機能：円弧・折れ線・角度と半径の寸法・交点の吸着・レイヤーの設定・印刷の範囲・IFC を開く・PDF の下図
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { makePdf } from '../unit/helpers/pdf';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const SHOTS = process.env.CADMIX_SHOTS ? join(here, '..', '..', '..', 'replica', 'clone-screens') : null;
// 拡大・移動の直後は、前の絵を伸ばして見せ、0.15 秒後に描き直す。その後を撮る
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
const cmd = (page: Page) => page.locator('.cmdline input');
const enter = async (page: Page, ...lines: string[]) => { for (const l of lines) { await cmd(page).fill(l); await cmd(page).press('Enter'); } };
const key = async (page: Page, k: string) => { await canvas(page).focus(); await page.keyboard.press(k); };
const status = (page: Page) => page.getByRole('status').or(page.locator('.statusbar'));
const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' / ')}`);
};


test('円弧（3点）と折れ線を描く。折れ線は c で閉じる', async ({ page }) => {
  await key(page, 'a');
  await enter(page, '0,0', '1000,1000', '2000,0');
  await expect(page.locator('.statusbar')).toContainText('円弧を描きました');
  await key(page, 'o');
  await enter(page, '0,-2000', '@2000,0', '@0,-1000', 'c');
  await expect(page.locator('.statusbar')).toContainText('閉じた折れ線を描きました');
  await key(page, 'o');
  await enter(page, '3000,0', '@1000,0', '@0,1000');
  await cmd(page).press('Enter');
  await expect(page.locator('.statusbar')).toContainText('折れ線を描きました');
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  await expect(page.getByRole('list', { name: 'レイヤー' }).getByRole('listitem').filter({ hasText: '作図' })).toContainText('3');
  await key(page, 'Escape');
  await key(page, 'f');
  await shot(page, 'S02-arc-polyline');
  expect(await axe(page)).toEqual([]);
});

test('折れ線を描いている途中に作図領域で c を押すと閉じる（円の道具にならない）', async ({ page }) => {
  await key(page, 'o');
  await enter(page, '0,0', '@2000,0', '@0,1000');
  await key(page, 'c');
  await expect(page.locator('.statusbar')).toContainText('閉じた折れ線を描きました');
  await expect(page.getByRole('button', { name: /^折れ線/ })).toHaveAttribute('aria-pressed', 'true');
});

test('点を入れた直後（画面の描き終わりの前）に c を押しても、最新の点で閉じる', async ({ page }) => {
  await key(page, 'o');
  await enter(page, '0,0', '@2000,0');
  // 3点目の入力と c を、ブラウザが画面を描く前に続けて送る（速く打つ人と同じ）
  await page.evaluate(async () => {
    const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
    const input = document.querySelector('.cmdline input') as HTMLInputElement;
    input.value = '@0,1000'; input.dispatchEvent(new Event('input', { bubbles: true })); await tick();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await tick();
    const cv = document.querySelector('[role=application]') as HTMLElement;
    cv.focus(); cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
  });
  await expect(page.locator('.statusbar')).toContainText('閉じた折れ線を描きました');
});

test('角度・半径の寸法を入れる', async ({ page }) => {
  await key(page, 'l');
  await enter(page, '0,0', '@3000,0');
  await cmd(page).press('Enter');
  await key(page, 'l');
  await enter(page, '0,0', '@3000<45');
  await cmd(page).press('Enter');
  await key(page, 'c');
  await enter(page, '6000,0', '500');
  await key(page, 'd');
  await page.getByRole('combobox', { name: '寸法の種類' }).selectOption('angle');
  await enter(page, '2000,0', '1500,1500', '1000,300');
  await expect(page.locator('.statusbar')).toContainText('角度の寸法を入れました');
  await key(page, 'd');
  await page.getByRole('combobox', { name: '寸法の種類' }).selectOption('radius');
  await enter(page, '6500,0', '6000,1000');
  await expect(page.locator('.statusbar')).toContainText('半径の寸法を入れました');
  expect(await axe(page)).toEqual([]);
});

test('レイヤーの名前・色・線種を変える。DXF のレイヤー表に出て、元に戻せる', async ({ page }) => {
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  await page.getByRole('button', { name: '作図 の設定' }).click();
  const dlg = page.getByRole('dialog', { name: /レイヤーの設定/ });
  await expect(dlg.getByLabel('名前')).toHaveValue('作図');
  await dlg.getByLabel('名前').fill('衛生器具');
  await dlg.getByLabel('赤（1）').check();
  await dlg.getByLabel('線種').selectOption('DASHED');
  expect(await axe(page)).toEqual([]);
  await shot(page, 'S13-layer-settings');
  await dlg.getByRole('button', { name: '変える' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole('button', { name: '衛生器具', exact: true })).toBeVisible();

  // 同じ名前は断る（ダイアログは開いたまま）
  await page.getByRole('button', { name: '衛生器具 の設定' }).click();
  await dlg.getByLabel('名前').fill('排水');
  await dlg.getByRole('button', { name: '変える' }).click();
  await expect(page.getByText(/同じ名前のレイヤーがもうあります/)).toBeVisible();
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'やめる' }).click();

  // DXF（R2018）のレイヤー表
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  const ex = page.getByRole('dialog', { name: '書き出す' });
  await ex.getByLabel('形式').selectOption('dxf-r2018');
  const [dl] = await Promise.all([page.waitForEvent('download'), ex.getByRole('button', { name: '書き出す' }).click()]);
  const out = JSON.parse(execFileSync('python3', ['-I', join(here, '..', 'check_dxf.py'), (await dl.path())!], { encoding: 'utf8' }));
  expect(out.errors).toEqual([]);
  expect(out.layer_props['衛生器具']).toEqual([1, 'DASHED']);

  // 元に戻す
  await key(page, 'Control+z');
  await expect(page.getByRole('button', { name: '作図', exact: true })).toBeVisible();
});

test('印刷の範囲を四角で指定して、印刷のダイアログに戻る', async ({ page }) => {
  await key(page, 'l');
  await enter(page, '0,0', '3000,0');
  await key(page, 'Escape');
  await page.getByRole('button', { name: '印刷' }).click();
  const dlg = page.getByRole('dialog', { name: '印刷' });
  await expect(dlg.getByLabel('印刷する図面')).toHaveValue('current');
  await dlg.getByLabel('範囲').selectOption('window');
  await expect(dlg).toBeHidden();
  await expect(page.locator('.cmdline')).toContainText('印刷の範囲：1つ目の角');
  await enter(page, '0,-500');
  await expect(page.locator('.cmdline')).toContainText('印刷の範囲：反対の角');
  await enter(page, '3000,500');
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel('範囲')).toHaveValue('window');
  await expect(dlg).toContainText('範囲：3000 × 1000 mm');
  await expect(dlg.getByRole('img', { name: /印刷のプレビュー（A3・1\/50・範囲）/ })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await shot(page, 'S10-print-window');
  // 図面全体に戻す
  await dlg.getByLabel('範囲').selectOption('all');
  await expect(dlg.getByRole('img', { name: /印刷のプレビュー（A3・1\/50）/ })).toBeVisible();
});

test('印刷の範囲の指定は Esc でやめて、ダイアログに戻る', async ({ page }) => {
  await page.getByRole('button', { name: '印刷' }).click();
  const dlg = page.getByRole('dialog', { name: '印刷' });
  await dlg.getByLabel('範囲').selectOption('window');
  await expect(dlg).toBeHidden();
  await key(page, 'Escape');
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel('範囲')).toHaveValue('all');
});

test('印刷の範囲は、作図領域を2回クリックしても決められる', async ({ page }) => {
  await page.getByRole('button', { name: '印刷' }).click();
  const dlg = page.getByRole('dialog', { name: '印刷' });
  await dlg.getByLabel('範囲').selectOption('window');
  await expect(dlg).toBeHidden();
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await expect(page.locator('.cmdline')).toContainText('反対の角');
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.6);
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel('範囲')).toHaveValue('window');
  await expect(page.locator('.statusbar')).toContainText('印刷の範囲を決めました');
});

test('線を描く時、2本の線の交点にカーソルを近づけると、交点に吸着する', async ({ page }) => {
  // 縦・横の線（交点 1000,1000）。3本目で全体表示の真ん中を交点に合わせる（線の中点とは重ならない）
  for (const l of [['1000,0', '1000,3000'], ['0,1000', '3000,1000'], ['-1000,-1000', '-900,-1000']]) {
    await key(page, 'l');
    await enter(page, ...l);
    await key(page, 'Escape');
  }
  await key(page, 'f');
  await key(page, 'l');
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2 + 4, box.y + box.height / 2 - 3);
  await expect(page.locator('.statusbar')).toContainText('吸着：交点');
  await expect(page.locator('.statusbar')).toContainText(/X 1,?000(\.0+)?\s+Y 1,?000(\.0+)?/);
  await shot(page, 'S02-snap-intersection');
  expect(await axe(page)).toEqual([]);
});

test('書き出した IFC を「開く」で開くと、配管に戻る', async ({ page }) => {
  await key(page, 'p');
  await enter(page, '0,0', '@3000,0', '@0,2000', '');
  await expect(page.locator('.statusbar')).toContainText('配管を描きました（管 2 本・エルボ 1 個）');
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  const ex = page.getByRole('dialog', { name: '書き出す' });
  await ex.getByLabel('形式').selectOption('ifc4');
  const [dl] = await Promise.all([page.waitForEvent('download'), ex.getByRole('button', { name: '書き出す' }).click()]);
  const bytes = readFileSync((await dl.path())!);
  // 図を消してから開く（保存していない変更の確認には「はい」）
  page.once('dialog', (dlg) => void dlg.accept());
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^開く/ }).click()]);
  await chooser.setFiles({ name: '配管.ifc', mimeType: 'application/x-step', buffer: bytes });
  await expect(page.getByText('IFC から配管に戻して開きました（管 2 本・継手 1 個・つながり 2 か所）')).toBeVisible();
  await expect(page.locator('.shell__title')).toContainText('配管');
  await page.getByRole('tab', { name: /材料表/ }).click();
  await expect(page.getByRole('row', { name: /エルボ 90°.*1 個/ })).toBeVisible();
  await shot(page, 'S01-ifc-open');
  expect(await axe(page)).toEqual([]);
});

test('IFC でないファイルを .ifc として開くと、理由を出す', async ({ page }) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^開く/ }).click()]);
  await chooser.setFiles({ name: 'x.ifc', mimeType: 'application/x-step', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert').filter({ hasText: 'IFC のファイルではありません' })).toBeVisible();
});

test('PDF の建築図を、縮尺を選んで下図にする', async ({ page }) => {
  const pdf = makePdf([
    { content: '100 100 200 100 re S\n100 100 m 300 200 l S\nBT /F1 10 Tf 1 0 0 1 120 300 Tm <000100020003> Tj ET' },
    { content: '0 0 m 100 0 l S', rotate: 90, box: [595, 842] },
  ]);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^下図を読み込む/ }).click()]);
  await chooser.setFiles({ name: '事務所.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
  const dlg = page.getByRole('dialog', { name: '下図を読み込む（PDF）' });
  await expect(dlg).toContainText('読み込む図形：3 個');
  await expect(dlg.getByLabel('縮尺')).toHaveValue('100');
  await dlg.getByLabel('縮尺').selectOption('50');
  await expect(dlg).toContainText('1pt（1/72 インチ）＝ 17.64 mm');
  await dlg.getByLabel('ページ').selectOption('2');
  await expect(dlg).toContainText('読み込む図形：1 個');
  expect(await axe(page)).toEqual([]);
  await shot(page, 'S05-pdf-underlay');
  await dlg.getByLabel('ページ').selectOption('1');
  await expect(dlg).toContainText('読み込む図形：3 個');
  await dlg.getByRole('button', { name: '読み込む' }).click();
  await expect(page.getByText('下図を読み込みました（図形 3 個）')).toBeVisible();
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  await expect(page.getByRole('button', { name: '下図_PDF', exact: true })).toBeVisible();
});

test('壊れた PDF は理由を出す', async ({ page }) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^下図を読み込む/ }).click()]);
  await chooser.setFiles({ name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
  await expect(page.getByRole('alert').filter({ hasText: 'PDF のファイルではないか、壊れています' })).toBeVisible();
});

test('DXF のハッチ・点とほかのアプリのおまけ情報は、描かずに保管すると知らせる', async ({ page }) => {
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles(join(here, '..', 'fixtures', 'm6', 'foreign-r2018.dxf'));
  const dlg = page.getByRole('dialog', { name: '下図を読み込む（DXF）' });
  const kept = dlg.getByRole('note', { name: '保管する物' });
  await expect(kept).toContainText('ハッチ（塗りつぶし）：1 個');
  await expect(kept).toContainText('点：1 個');
  await expect(kept).toContainText('DXF で書き出すと戻ります');
  await expect(dlg.getByRole('note', { name: '読み込まない物' })).toHaveCount(0);
  await shot(page, 'S05-dxf-kept');
  expect(await axe(page)).toEqual([]);
  await dlg.getByRole('button', { name: '読み込む' }).click();
  await expect(page.getByText(/下図を読み込みました（図形 \d+ 個）/)).toBeVisible();
});

test('保管した相手の CAD の図形は、レイヤーの設定で数を見て、消せる（元に戻せる）', async ({ page }) => {
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles(join(here, '..', 'fixtures', 'm6', 'foreign-r2018.dxf'));
  await page.getByRole('dialog', { name: '下図を読み込む（DXF）' }).getByRole('button', { name: '読み込む' }).click();
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  await page.getByRole('button', { name: '下図_仕上 の設定' }).click();
  const dlg = page.getByRole('dialog', { name: 'レイヤーの設定：下図_仕上' });
  await expect(dlg.getByRole('note', { name: '保管している物' })).toContainText('ハッチ（塗りつぶし）：1 個');
  expect(await axe(page)).toEqual([]);
  await dlg.getByRole('button', { name: '保管した図形を消す' }).click();
  await expect(page.locator('.statusbar')).toContainText('保管していた相手の CAD の図形を 1 個消しました');
  await expect(dlg.getByRole('note', { name: '保管している物' })).toHaveCount(0);
  await dlg.getByRole('button', { name: 'やめる' }).click();
  await page.getByRole('button', { name: /元に戻す/ }).click();
  await page.getByRole('button', { name: '下図_仕上 の設定' }).click();
  await expect(dlg.getByRole('note', { name: '保管している物' })).toContainText('ハッチ（塗りつぶし）：1 個');
});
