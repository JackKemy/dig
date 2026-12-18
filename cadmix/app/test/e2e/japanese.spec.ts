// 画面の言葉は日本語（オーナーの指示 2026-12-18）：いろいろな画面を開き、見える文字と読み上げの名前に英語が残っていないかを見る。
// 残してよい物（日本語にすると意味が変わる物）：
// - 形式の名前と拡張子（DXF・JWW・IFC・PDF・CSV・PNG・SVG と、その版の名前 R12・R2018・IFC4・IFC2x3、文字コードの UTF-8・JIS）
// - 図面に書く記号（管径の 20A の A、材料の VP・HIVP・SGP、ダクトの系統 SA・RA・EA・OA、床からの高さ FL、用紙の A1〜A4）
// - キーに書いてある1文字・数字（P・L・F8 など）と、オートキャド風のモードで打つ命令（L・PL・CO など）、高さを打つ z
// - アプリの名前「CAD MIX」と、利用者が選んだファイルの名前
import { test, expect, type Page } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const FORMATS = ['DXF', 'JWW', 'IFC', 'IFC4', 'IFC2x3', 'PDF', 'CSV', 'PNG', 'SVG', 'R12', 'R2018', 'UTF', 'JIS', 'dxf', 'jww', 'ifc', 'pdf', 'csv', 'png', 'svg', 'xlsx', 'cadmix'];
const SYMBOLS = ['A', 'VP', 'HIVP', 'SGP', 'SA', 'RA', 'EA', 'OA', 'FL', 'A1', 'A2', 'A3', 'A4', 'z'];
const COMMANDS = ['LINE', 'CIRCLE', 'ARC', 'PL', 'PLINE', 'MT', 'TEXT', 'DIM', 'DLI', 'MOVE', 'CO', 'CP', 'COPY', 'RO', 'ROTATE', 'TR', 'TRIM', 'EX', 'EXTEND', 'ERASE', 'ZE', 'PI', 'PIPE', 'DU', 'DUCT', 'SL', 'SELECT'];
const ALLOWED = new Set([...FORMATS, ...SYMBOLS, ...COMMANDS]);
const allowed = (w: string) => ALLOWED.has(w) || /^[A-Z]$/.test(w) || /^F([1-9]|1[0-2])$/.test(w);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as any).showSaveFilePicker;
    delete (window as any).showOpenFilePicker;
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('application', { name: /作図領域/ })).toBeVisible();
});

/** 今の画面で見える文字・読み上げの名前・選ぶ欄の項目にある、残してはいけない英語 → その文（はじめの1つ） */
async function englishOn(page: Page, where: string, found: Map<string, string>) {
  const texts = await page.evaluate(() => {
    const out: string[] = [];
    const shown = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) { const t = n.textContent!.trim(); if (t && n.parentElement && shown(n.parentElement)) out.push(t); }
    for (const el of document.querySelectorAll('[aria-label],[title],[placeholder]')) for (const a of ['aria-label', 'title', 'placeholder']) { const v = el.getAttribute(a); if (v) out.push(v); }
    for (const o of document.querySelectorAll('option')) out.push(o.textContent!.trim());
    out.push(document.title);
    return out;
  });
  for (const t of texts) {
    for (const m of t.replace(/CAD MIX/g, '').replace(/[\w.-]+\.(dxf|jww|pdf|ifc|cadmix|csv|xlsx|svg|png)\b/gi, '').matchAll(/[A-Za-z][A-Za-z0-9_]*/g)) {
      const w = m[0].replace(/\d+$/, (d) => (/^(IFC|R|A|F)$/.test(m[0].slice(0, -d.length)) ? d : '')); // 20A の後ろの数字などは切る
      if (!allowed(w) && !allowed(m[0]) && !found.has(w)) found.set(w, `${where}：${t.slice(0, 80)}`);
    }
  }
}

const cmd = (page: Page) => page.locator('.cmdline input');
/** 開いた窓（ダイアログ）が出るのを待って見て、エスケープで閉じたのを確かめる */
const inDialog = async (page: Page, fn: () => Promise<void>) => {
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await fn();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
};
const enter = async (page: Page, ...lines: string[]) => { for (const l of lines) { await cmd(page).fill(l); await cmd(page).press('Enter'); } };

test('画面のどこにも、英語の言葉が残っていない（形式の名前・図面の記号・キーの1文字は残してよい）', async ({ page }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(5000);
  const found = new Map<string, string>();
  const look = (where: string) => englishOn(page, where, found);
  /** 1つの場面：うまく操作できなかった時も、ほかの場面は続けて見る（できなかった事も失敗として出す） */
  const scene = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { found.set(`（操作できなかった：${name}）`, String(e).split('\n')[0]!); await page.keyboard.press('Escape').catch(() => undefined); }
  };
  await look('はじめ');
  await scene('配管とダクトを描く', async () => {
    await enter(page, '0,0', '@3000,0', '@0,2000', '');
    await page.getByRole('button', { name: /^ダクトを描く/ }).click();
    await look('ダクトの道具');
    await enter(page, '0,4000', '@4000,0', '');
  });
  for (const t of ['属性', 'レイヤー', /^確認/, /^材料表/]) await scene(`タブ ${t}`, async () => { await page.getByRole('tab', { name: t }).click(); await look(`タブ ${t}`); });
  await scene('管を選ぶ', async () => {
    await page.getByRole('button', { name: /^全体を表示/ }).click();
    await page.getByRole('button', { name: /^選ぶ/ }).click();
    const box = (await page.getByRole('application', { name: /作図領域/ }).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByRole('tab', { name: '属性' }).click();
    await look('選んだ時');
  });
  await scene('新しい図面', async () => { await page.getByRole('button', { name: /^新しい図面/ }).click(); await inDialog(page, () => look('新しい図面')); });
  await scene('書き出す', async () => {
    await page.getByRole('button', { name: /^書き出す/ }).click();
    await inDialog(page, async () => {
      const sel = page.getByRole('dialog', { name: '書き出す' }).locator('select').first();
      for (const v of await sel.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))) { await sel.selectOption(v); await look(`書き出す ${v}`); }
    });
  });
  for (const f of ['arch-r2018-mm.dxf', 'arch-r12-sjis.dxf']) await scene(`下図 ${f}`, async () => {
    await page.getByLabel('下図にする DXF・JWW・PDF ファイル').setInputFiles(join(here, '..', 'fixtures', f));
    await inDialog(page, () => look(`下図 ${f}`));
  });
  await scene('印刷の範囲', async () => {
    await page.getByRole('button', { name: /^印刷/ }).click();
    const dlg = page.getByRole('dialog', { name: '印刷' });
    await dlg.getByLabel('範囲').selectOption('window');
    await expect(dlg).toBeHidden();
    await enter(page, '-1000,-1000', '5000,5000');
    await expect(dlg).toBeVisible();
    await inDialog(page, () => look('印刷の範囲'));
  });
  await scene('印刷', async () => { await page.getByRole('button', { name: /^印刷/ }).click(); await inDialog(page, () => look('印刷')); });
  await scene('キーの一覧', async () => {
    const mode = page.getByRole('combobox', { name: /操作モード/ });
    for (const v of await mode.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))) {
      await mode.selectOption(v);
      await page.getByRole('button', { name: /^キーの一覧/ }).click(); await inDialog(page, () => look(`キーの一覧 ${v}`));
    }
    await mode.selectOption('standard');
  });
  await scene('版', async () => { await page.getByRole('button', { name: /^版/ }).first().click(); await inDialog(page, () => look('版')); });
  await scene('立体表示', async () => { await page.getByRole('button', { name: /^立体表示/ }).click(); await look('立体表示'); });
  expect([...found].map(([w, at]) => `${w}（${at}）`)).toEqual([]);
});

test('幅 1280 の画面でも、道具の帯が全体を広げず、右の箱が画面からはみ出さない（長い日本語の名前でも）', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const right = (sel: string) => page.locator(sel).evaluate((e) => e.getBoundingClientRect().right);
  expect(await right('.shell__panel')).toBeLessThanOrEqual(1280);
  expect(await right('.toolbar')).toBeLessThanOrEqual(1280);
  await expect(page.getByRole('combobox', { name: /操作モード/ })).toBeInViewport();
});
