// M6 Task 8：PDF の建築図を下図にする
import { describe, expect, test } from 'vitest';
import { importPdf, pdfToUnderlay, PDF_MAX_LINES } from '../../src/formats/pdf-import';
import { createDocument } from '../../src/core/doc';
import { validateDocument } from '../../src/core/validate';
import { makePdf } from './helpers/pdf';

const PT = 25.4 / 72; // 1pt の mm
const A3 = [
  '100 100 200 100 re S',               // 四角（線4本）
  '100 100 m 300 200 l S',              // 対角線
  '400 100 m 450 200 550 200 600 100 c S', // 曲線
  '700 100 50 50 re f',                 // 塗りだけ（読まない）
  'BT /F1 10 Tf 1 0 0 1 120 300 Tm <000100020003> Tj ET',
].join('\n');

describe('PDF を下図にする（pdfToUnderlay）', () => {
  test('A3 の図を 1/100 で読むと、四角の角・対角線・文字・曲線が実寸になる', async () => {
    const r = await pdfToUnderlay(makePdf([{ content: A3 }]), { scale: 100 });
    expect(r.report).toMatchObject({ pages: 1, texts: 1, truncated: false, skipped: { 塗りだけの形: 1 } });
    expect(r.report.lines).toBe(4 + 1 + 8);
    const es = r.items.map((x) => x.e);
    const rect = es.find((e) => e.kind === 'polyline' && e.closed)!;
    expect(rect.kind === 'polyline' && rect.pts.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10])).toEqual([
      [Math.round(100 * PT * 100 * 10) / 10, Math.round(100 * PT * 100 * 10) / 10],
      [Math.round(300 * PT * 100 * 10) / 10, Math.round(100 * PT * 100 * 10) / 10],
      [Math.round(300 * PT * 100 * 10) / 10, Math.round(200 * PT * 100 * 10) / 10],
      [Math.round(100 * PT * 100 * 10) / 10, Math.round(200 * PT * 100 * 10) / 10],
    ]);
    const diag = es.find((e) => e.kind === 'line')!;
    expect(diag.kind === 'line' && [diag.a.x, diag.a.y, diag.b.x, diag.b.y].map((v) => Math.round(v))).toEqual([100, 100, 300, 200].map((v) => Math.round(v * PT * 100)));
    const curve = es.find((e) => e.kind === 'polyline' && !e.closed)!;
    expect(curve.kind === 'polyline' && curve.pts).toHaveLength(9);
    const text = es.find((e) => e.kind === 'text')!;
    expect(text.kind === 'text' && text.text).toBe('事務所');
    expect(text.kind === 'text' && Math.round(text.height)).toBe(Math.round(10 * PT * 100));
    expect(text.kind === 'text' && [Math.round(text.at.x), Math.round(text.at.y)]).toEqual([Math.round(120 * PT * 100), Math.round(300 * PT * 100)]);
    expect(new Set(r.items.map((x) => x.layer))).toEqual(new Set(['PDF']));
  });

  test('回転したページ（/Rotate 90）は、見たままの向きに直す', async () => {
    const pdf = makePdf([{ content: A3 }, { content: '0 0 m 100 0 l S', rotate: 90, box: [595, 842] }]);
    const r = await pdfToUnderlay(pdf, { scale: 1, page: 2 });
    expect(r.report.pages).toBe(2);
    const l = r.items[0]!.e;
    // 横の線が、見た目では縦（左の端）になる
    expect(l.kind === 'line' && [l.a.x, l.a.y, l.b.x, l.b.y].map((v) => Math.round(v * 10) / 10)).toEqual([0, 595 * PT, 0, 495 * PT].map((v) => Math.round(v * 10) / 10));
  });

  test('上限の本数で切って、truncated で知らせる', async () => {
    const many = Array.from({ length: PDF_MAX_LINES + 10 }, (_, i) => `0 ${i % 800} m 10 ${i % 800} l S`).join('\n');
    const r = await pdfToUnderlay(makePdf([{ content: many }]), { scale: 1 });
    expect(r.report.truncated).toBe(true);
    expect(r.report.lines).toBe(PDF_MAX_LINES);
    expect(r.items).toHaveLength(PDF_MAX_LINES);
  }, 60_000);

  test('パスワード付き・壊れた PDF・無いページは理由を出す', async () => {
    await expect(pdfToUnderlay(makePdf([{ content: A3 }], { encrypt: true }), { scale: 100 })).rejects.toThrow('パスワード');
    await expect(pdfToUnderlay(new TextEncoder().encode('not a pdf'), { scale: 100 })).rejects.toThrow('PDF のファイルではないか、壊れています');
    await expect(pdfToUnderlay(makePdf([{ content: A3 }]), { scale: 100, page: 3 })).rejects.toThrow('3 ページ目はありません');
  });
});

describe('PDF を図面の下図に足す（importPdf）', () => {
  test('「下図_PDF」レイヤー（ロック・灰色）に入れる。元の図面は変えない', async () => {
    const before = createDocument('a');
    const r = await importPdf(before, makePdf([{ content: A3 }]), { scale: 100 });
    const layer = r.doc.layers.find((l) => l.name === '下図_PDF')!;
    expect(layer).toMatchObject({ locked: true, visible: true, color: 8 });
    const ents = Object.values(r.doc.entities).filter((e) => e.layerId === layer.id);
    expect(ents).toHaveLength(4); // 四角（折れ線1つ）・対角線・曲線・文字。塗りだけの形は入れない
    expect(r.report).toMatchObject({ added: 4, layers: ['下図_PDF'], truncated: false, pdf: { pages: 1, page: 1, scale: 100, texts: 1 } });
    expect(validateDocument(r.doc)).toEqual([]);
    expect(Object.keys(before.entities)).toHaveLength(0);
  });
});
