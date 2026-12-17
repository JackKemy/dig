// M7 助手A：PDF の下図の後回しの直し（5万本で文字を落とさない・絵だけの PDF の理由・パスワード付きの片付け）
import { describe, expect, test, vi } from 'vitest';
import { makePdf } from './helpers/pdf';

// pdf.js の読み込み（getDocument）を見張って、作った物（task）を片付けたか（destroy）を数える
const tasks: { destroyed: number }[] = vi.hoisted(() => []);
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', async (orig) => {
  const lib = await orig<typeof import('pdfjs-dist/legacy/build/pdf.mjs')>();
  return {
    ...lib,
    getDocument: (...args: Parameters<typeof lib.getDocument>) => {
      const task = lib.getDocument(...args);
      const rec = { destroyed: 0 };
      tasks.push(rec);
      const destroy = task.destroy.bind(task);
      task.destroy = () => { rec.destroyed++; return destroy(); };
      return task;
    },
  };
});
const { importPdf, pdfToUnderlay, PDF_MAX_LINES } = await import('../../src/formats/pdf-import');
const { createDocument } = await import('../../src/core/doc');

const TEXT = 'BT /F1 10 Tf 1 0 0 1 120 300 Tm <000100020003> Tj ET';

describe('5a. 線が上限を超えても、文字は全部読み、何を切ったか知らせる', () => {
  test('5万本を超える線と文字1つ：線は上限まで、文字は残り、切った線の数を知らせる', async () => {
    const many = Array.from({ length: PDF_MAX_LINES + 10 }, (_, i) => `0 ${i % 800} m 10 ${i % 800} l S`).join('\n');
    const r = await pdfToUnderlay(makePdf([{ content: `${many}\n${TEXT}` }]), { scale: 1 });
    expect(r.report.truncated).toBe(true);
    expect(r.report.lines).toBe(PDF_MAX_LINES);
    expect(r.report.texts).toBe(1);
    expect(r.items.filter((x) => x.e.kind === 'text')).toHaveLength(1);
    expect(r.report.notes.join('\n')).toContain('線が多すぎるため、50,000 本で止めました（残りの線 10 本は読みません。文字は全部読みます）');
  }, 60_000);
});

describe('5b. 絵だけ（スキャンした図など）の PDF は、読めない理由を出す', () => {
  test('画像を描くだけのページ：図形0、画像の数と、やさしい理由', async () => {
    const r = await pdfToUnderlay(makePdf([{ content: 'q 500 0 0 500 0 0 cm /Im1 Do Q', image: true }]), { scale: 100 });
    expect(r.items).toHaveLength(0);
    expect(r.report.images).toBe(1);
    expect(r.report.notes.join('\n')).toContain('この PDF のページは絵（スキャンした図面など）だけで、読める線や文字がありません');
    const imp = await importPdf(createDocument('a'), makePdf([{ content: 'q 500 0 0 500 0 0 cm /Im1 Do Q', image: true }]), { scale: 100 });
    expect(imp.report.added).toBe(0);
    expect(imp.report.pdf?.notes.join('\n')).toContain('絵（スキャンした図面など）だけ');
  });
  test('線のある PDF に絵が混じっても、理由は出さない（絵の数だけ知らせる）', async () => {
    const r = await pdfToUnderlay(makePdf([{ content: '0 0 m 100 0 l S\nq 50 0 0 50 0 0 cm /Im1 Do Q', image: true }]), { scale: 1 });
    expect(r.report.lines).toBe(1);
    expect(r.report.notes.join('\n')).not.toContain('だけで');
    expect(r.report.skipped).toMatchObject({ 画像: 1 });
  });
  test('何も無いページ：線も文字も無いと知らせる', async () => {
    const r = await pdfToUnderlay(makePdf([{ content: '' }]), { scale: 1 });
    expect(r.report.notes.join('\n')).toContain('このページには、読める線や文字がありません');
  });
});

describe('5c. パスワード付きの PDF でも、pdf.js の読み込みを片付ける', () => {
  test('パスワードの理由を出し、読み込みを1回片付ける', async () => {
    tasks.length = 0;
    await expect(pdfToUnderlay(makePdf([{ content: '0 0 m 1 1 l S' }], { encrypt: true }), { scale: 100 })).rejects.toThrow('パスワード');
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.destroyed).toBe(1);
  });
  test('ふつうの PDF・壊れた PDF も片付ける', async () => {
    tasks.length = 0;
    await pdfToUnderlay(makePdf([{ content: '0 0 m 1 1 l S' }]), { scale: 1 });
    await expect(pdfToUnderlay(new TextEncoder().encode('not a pdf'), { scale: 1 })).rejects.toThrow('壊れています');
    expect(tasks.map((t) => t.destroyed)).toEqual([1, 1]);
  });
});
