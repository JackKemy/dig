import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { setLayer } from '../../src/core/layers';
import { PAPER_MM, sheetToSvg, sheetsToPages } from '../../src/formats/print';

const doc = () => {
  let d = createDocument('A&B <ビル>');
  d = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 }).doc;
  return d;
};
const lines = (svg: string) => [...svg.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"([^>]*)>/g)]
  .map((m) => ({ x1: +m[1]!, y1: +m[2]!, x2: +m[3]!, y2: +m[4]!, rest: m[5]! }));

describe('印刷用の図（sheetToSvg）', () => {
  test('A3 横は 420×297 ミリ、内側の座標もミリ', () => {
    const { svg } = sheetToSvg(doc());
    expect(PAPER_MM.A3).toEqual([420, 297]);
    expect(svg).toContain('width="420mm"');
    expect(svg).toContain('height="297mm"');
    expect(svg).toContain('viewBox="0 0 420 297"');
  });

  test('1/50 なら 3000 ミリの管は用紙の上で 60 ミリ', () => {
    const pipe = lines(sheetToSvg(doc()).svg).find((l) => l.rest.includes('data-kind="pipe"'))!;
    expect(Math.hypot(pipe.x2 - pipe.x1, pipe.y2 - pipe.y1)).toBeCloseTo(60);
  });

  test('表題欄に物件名・図面名・縮尺。文字はエスケープする', () => {
    const { svg } = sheetToSvg(doc());
    expect(svg).toContain('A&amp;B &lt;ビル&gt;');
    expect(svg).toContain('1階 平面図');
    expect(svg).toContain('1/50');
    expect(svg).toContain('D 75A');
  });

  test('隠したレイヤーの物は印刷しない', () => {
    let d = doc();
    d = addEntity(d, { kind: 'text', at: { x: 0, y: 500 }, text: '隠す文字', height: 100, angle: 0, layerId: drawLayerId(d) }).doc;
    expect(sheetToSvg(d).svg).toContain('隠す文字');
    expect(sheetToSvg(setLayer(d, drawLayerId(d), { visible: false })).svg).not.toContain('隠す文字');
  });

  test('用紙に入りきらない時は fits=false で知らせる', () => {
    let d = doc();
    expect(sheetToSvg(d).fits).toBe(true);
    d = addEntity(d, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 30000, y: 0 }, layerId: drawLayerId(d) }).doc; // 1/50 で 600mm
    expect(sheetToSvg(d).fits).toBe(false);
  });

  test('白黒にすると、黒と灰色だけになる', () => {
    const { svg } = sheetToSvg(doc(), { color: false });
    const colors = new Set([...svg.matchAll(/(?:stroke|fill)="(#[0-9a-f]{6})"/gi)].map((m) => m[1]!.toLowerCase()));
    for (const c of colors) expect(['#000000', '#808080', '#ffffff']).toContain(c);
  });
});

describe('立て管の印刷', () => {
  test('立て管は丸で描く', () => {
    const d = routePipe(createDocument('a'), { systemKind: 'drain', size: '75A', material: 'VP', z: 0,
      points: [{ x: 0, y: 0, z: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 0, z: 2500 }] }).doc;
    const { svg } = sheetToSvg(d);
    expect(svg).toMatch(/<circle [^>]*data-kind="riser"/);
    expect(lines(svg).filter((l) => l.rest.includes('data-kind="pipe"'))).toHaveLength(1);
  });
});

describe('印刷の範囲とまとめて印刷', () => {
  test('範囲を指定すると、範囲の中心が用紙の中心に来て、範囲の外は切る（clipPath）', () => {
    let d = doc(); // 管 0〜3000
    d = addEntity(d, { kind: 'line', a: { x: 10000, y: 0 }, b: { x: 12000, y: 0 }, layerId: drawLayerId(d) }).doc;
    const r = sheetToSvg(d, { window: { minX: 0, minY: -500, maxX: 3000, maxY: 500 } });
    const pipe = lines(r.svg).find((l) => l.rest.includes('data-kind="pipe"'))!;
    expect((pipe.x1 + pipe.x2) / 2).toBeCloseTo(210); // A3 の真ん中
    expect(pipe.y1).toBeCloseTo(148.5);
    // 範囲（3000×1000 → 1/50 で 60×20mm）の四角で切る
    const clip = r.svg.match(/<clipPath id="cadmix-window"><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/)!;
    expect(clip.slice(1).map(Number)).toEqual([180, 138.5, 60, 20]);
    expect(r.svg).toContain('clip-path="url(#cadmix-window)"');
    expect(r.fits).toBe(true);
  });

  test('範囲が用紙の枠より大きい時は fits=false', () => {
    expect(sheetToSvg(doc(), { window: { minX: 0, minY: 0, maxX: 50000, maxY: 100 } }).fits).toBe(false);
  });

  test('図面2枚なら2ページ。ページごとに用紙の大きさ', () => {
    let d = doc();
    const second = { ...d.sheets[0]!, id: 'sheet-2', name: '2階 平面図', paper: 'A1' as const };
    d = { ...d, sheets: [...d.sheets, second] };
    const pages = sheetsToPages(d, d.sheets.map((s) => s.id), { color: true });
    expect(pages).toHaveLength(2);
    expect(pages.map((p) => [p.widthMm, p.heightMm])).toEqual([[420, 297], [841, 594]]);
    expect(pages[1]!.svg).toContain('2階 平面図');
  });

  test('無い図面の id は飛ばす', () => {
    expect(sheetsToPages(doc(), ['nope'], {})).toEqual([]);
  });
});

describe('印刷のページの HTML（pagesHtml）', () => {
  test('ページごとに用紙の大きさを決め、ページの区切りを入れる', async () => {
    const { pagesHtml } = await import('../../src/app/printing');
    const html = pagesHtml([{ svg: '<svg id="a"/>', widthMm: 420, heightMm: 297 }, { svg: '<svg id="b"/>', widthMm: 841, heightMm: 594 }]);
    expect(html).toContain('@page p0{size:420mm 297mm;margin:0}');
    expect(html).toContain('@page p1{size:841mm 594mm;margin:0}');
    expect(html).toContain('<div class="page" style="page:p0"><svg id="a"/></div>');
    expect(html).toContain('<div class="page" style="page:p1"><svg id="b"/></div>');
    expect(html).toContain('.page{break-after:page}');
    expect(html).toContain('.page:last-child{break-after:auto}');
  });
});
