// M7 助手E：IFC・JWW の「CAD MIX が描かない物」を保管して、同じ形式で書き戻す
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { buildJww, moji, sen, solid, ten } from '../unit/helpers/jwwBuild';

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
const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' / ')}`);
};

/** 書き出した IFC4 に、ほかのソフトが書いたような壁を1枚足す */
function addWall(ifc: string): string {
  const id = (type: string) => new RegExp(`#(\\d+)=${type}\\(`).exec(ifc)![1];
  const oh = id('IFCOWNERHISTORY'), body = id('IFCGEOMETRICREPRESENTATIONSUBCONTEXT'), storey = id('IFCBUILDINGSTOREY');
  const lines = [
    '#90001=IFCCARTESIANPOINT((0.,0.,0.));', '#90002=IFCAXIS2PLACEMENT3D(#90001,$,$);', '#90003=IFCLOCALPLACEMENT($,#90002);',
    '#90004=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,4000.,200.);', '#90005=IFCDIRECTION((0.,0.,1.));',
    '#90006=IFCEXTRUDEDAREASOLID(#90004,#90002,#90005,2700.);',
    `#90007=IFCSHAPEREPRESENTATION(#${body},'Body','SweptSolid',(#90006));`, '#90008=IFCPRODUCTDEFINITIONSHAPE($,$,(#90007));',
    `#90009=IFCWALL('3KeepE2eWall0000000000',#${oh},'Wall',$,$,#90003,#90008,$,.STANDARD.);`,
    `#90010=IFCRELCONTAINEDINSPATIALSTRUCTURE('3KeepE2eCont0000000000',#${oh},$,$,(#90009),#${storey});`,
  ];
  return ifc.replace(/\nENDSEC;\nEND-ISO-10303-21;/, `\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`);
}

test('IFC を開くと、管でない壁は保管し（M8 から薄く描いて干渉に使う）、レイヤーの設定と書き出しの一覧で分かる', async ({ page }) => {
  await key(page, 'p');
  await enter(page, '0,0', '@3000,0', '');
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  const ex = page.getByRole('dialog', { name: '書き出す' });
  await ex.getByLabel('形式').selectOption('ifc4');
  const [dl] = await Promise.all([page.waitForEvent('download'), ex.getByRole('button', { name: '書き出す' }).click()]);
  const text = addWall(readFileSync((await dl.path())!, 'utf8'));
  page.once('dialog', (dlg) => void dlg.accept());
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^開く/ }).click()]);
  await chooser.setFiles({ name: '建物.ifc', mimeType: 'application/x-step', buffer: Buffer.from(text) });
  await expect(page.getByText('配管でない物 1 個（壁など）を保管しました。壁・梁・柱・床 1 個は干渉チェックに使い、床のほかは薄く描きます。IFC4 で書き出すと戻ります')).toBeVisible();
  await page.getByRole('tab', { name: 'レイヤー' }).click();
  await page.getByRole('button', { name: 'IFC_WALL の設定' }).click();
  const dlg = page.getByRole('dialog', { name: 'レイヤーの設定：IFC_WALL' });
  await expect(dlg.getByRole('note', { name: '保管している物' })).toContainText('壁（IfcWall）：1 個');
  await expect(dlg.getByRole('note', { name: '保管している物' })).toContainText('読み込んだ時と同じ形式で書き出すと');
  expect(await axe(page)).toEqual([]);
  await dlg.getByRole('button', { name: 'やめる' }).click();
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  await ex.getByLabel('形式').selectOption('ifc4');
  await expect(ex.getByRole('list', { name: '書き出し方のお知らせ' })).toContainText('IFC から保管した物（壁・部屋など 1 個）は、そのまま書き戻します');
  await ex.getByLabel('形式').selectOption('dxf-r2018');
  await expect(ex).toContainText('IFC から保管した物（1 個）は、この形式には書けません（.cadmix と IFC4 には残ります）');
});

test('長さの単位が mm でない IFC を開くと、壁を保管できなかった理由を知らせる', async ({ page }) => {
  await key(page, 'p');
  await enter(page, '0,0', '@3000,0', '');
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  const ex = page.getByRole('dialog', { name: '書き出す' });
  await ex.getByLabel('形式').selectOption('ifc4');
  const [dl] = await Promise.all([page.waitForEvent('download'), ex.getByRole('button', { name: '書き出す' }).click()]);
  const text = addWall(readFileSync((await dl.path())!, 'utf8')).replace('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)', 'IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)');
  page.once('dialog', (dlg) => void dlg.accept());
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^開く/ }).click()]);
  await chooser.setFiles({ name: 'メートル.ifc', mimeType: 'application/x-step', buffer: Buffer.from(text) });
  await expect(page.getByText(/うち 1 個は、長さの単位が mm でないため保管できませんでした/)).toBeVisible();
});

test('JWW の点・ソリッドは描かずに保管すると知らせ、JWW で書き出すと戻ると伝える', async ({ page }) => {
  const bytes = buildJww(700, [sen(0, 0, 10, 0), ten(5, 5, false), solid([[0, 0], [1, 0], [1, 1], [0, 1]])], [], { scales: [100] });
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles({ name: '建築.jww', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  const dlg = page.getByRole('dialog', { name: '下図を読み込む（JWW）' });
  const kept = dlg.getByRole('note', { name: '保管する物' });
  await expect(kept).toContainText('点：1 個');
  await expect(kept).toContainText('ソリッド（塗りつぶし）：1 個');
  await expect(kept).toContainText('JWW で書き出すと戻ります');
  await expect(dlg.getByRole('note', { name: '読み込まない物' })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
  await dlg.getByRole('button', { name: '読み込む' }).click();
  await page.getByRole('button', { name: '書き出す（DXF・JWW・IFC）' }).click();
  const ex = page.getByRole('dialog', { name: '書き出す' });
  await ex.getByLabel('形式').selectOption('jww');
  await expect(ex.getByRole('list', { name: '書き出し方のお知らせ' })).toContainText('JWW から保管した物（点・ソリッドなど 2 個）は、そのまま書き戻します');
});

test('JWW の画像を保管する時は、縮尺を変えずに書き出した時だけ戻ると伝える', async ({ page }) => {
  const img = new Uint8Array([0x42, 0x4d, 1, 2, 3, 4]);
  const bytes = buildJww(700, [sen(0, 0, 10, 0), moji(10, 10, 3, 0, '^@BM%temp%pic.bmp,100,80')], [], { scales: [100], images: [{ name: 'pic.bmp', data: img }] });
  await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles({ name: '画像つき.jww', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  const kept = page.getByRole('dialog', { name: '下図を読み込む（JWW）' }).getByRole('note', { name: '保管する物' });
  await expect(kept).toContainText('画像：1 個');
  await expect(kept).toContainText('画像は、縮尺を変えずに JWW で書き出した時だけ戻ります');
});
