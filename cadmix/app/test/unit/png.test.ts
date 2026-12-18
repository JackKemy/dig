// 画像（PNG）の書き出し：大きさの計算・ファイル名・解像度の書き込み
import { describe, expect, test } from 'vitest';
import { crc32, deflateSync } from 'node:zlib';
import { MAX_CANVAS_PIXELS, PNG_DPIS, pngFileName, pngSize, withDpi } from '../../src/formats/png';
import { PAPER_MM } from '../../src/formats/print';

/** 1×1 の白い PNG（テスト用に作る） */
function tinyPng(): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); Buffer.from(data).copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from([0, 255, 255, 255]))), chunk('IEND', new Uint8Array())]));
}
const chunks = (png: Uint8Array) => {
  const b = Buffer.from(png); const out: { type: string; data: Buffer; crcOk: boolean }[] = [];
  for (let i = 8; i < b.length;) {
    const len = b.readUInt32BE(i); const type = b.toString('latin1', i + 4, i + 8);
    out.push({ type, data: b.subarray(i + 8, i + 8 + len), crcOk: b.readUInt32BE(i + 8 + len) === crc32(b.subarray(i + 4, i + 8 + len)) });
    i += 12 + len;
  }
  return out;
};

describe('PNG の大きさ（pngSize）', () => {
  test('A3 横を 150 点/インチ にすると 2480×1754 画素', () => {
    expect(pngSize(PAPER_MM.A3, 150)).toEqual({ width: 2480, height: 1754, dpi: 150, capped: false });
  });
  test('A4 横を 300 点/インチ にすると 3508×2480 画素', () => {
    expect(pngSize(PAPER_MM.A4, 300)).toEqual({ width: 3508, height: 2480, dpi: 300, capped: false });
  });
  test('ブラウザの上限を超える時は、解像度を下げて上限に収める（下げたことを返す）', () => {
    const r = pngSize(PAPER_MM.A1, 200);
    expect(r.capped).toBe(true);
    expect(r.dpi).toBeLessThan(200);
    expect(r.width * r.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(r.width).toBe(Math.round((841 / 25.4) * r.dpi));
    // 下げすぎない（1dpi 上げると上限を超える）
    const up = pngSize(PAPER_MM.A1, r.dpi + 1);
    expect(up.capped).toBe(true);
  });
  test('選べる細かさは 100・150・200・300 点/インチ', () => {
    expect(PNG_DPIS).toEqual([100, 150, 200, 300]);
  });
});

describe('PNG のファイル名（pngFileName）', () => {
  test('物件名-図面名.png', () => {
    expect(pngFileName('〇〇ビル', '1階 平面図')).toBe('〇〇ビル-1階 平面図.png');
  });
  test('ファイル名に使えない文字は _ にする。空なら「無題」', () => {
    expect(pngFileName('A/B:C', 'x*y?')).toBe('A_B_C-x_y_.png');
    expect(pngFileName('', '')).toBe('無題-無題.png');
  });
});

describe('PNG に解像度を書き込む（withDpi）', () => {
  test('IHDR のすぐ後に pHYs を入れる。1メートルあたりの画素で、CRC も正しい', () => {
    const out = withDpi(tinyPng(), 150);
    const list = chunks(out);
    expect(list.map((c) => c.type)).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
    const p = list[1]!;
    expect(p.data.length).toBe(9);
    expect(p.data.readUInt32BE(0)).toBe(5906); // 150 / 0.0254
    expect(p.data.readUInt32BE(4)).toBe(5906);
    expect(p.data[8]).toBe(1); // 単位はメートル
    expect(list.every((c) => c.crcOk)).toBe(true);
  });
  test('もとから pHYs がある時は入れかえる（2つにしない）', () => {
    const twice = withDpi(withDpi(tinyPng(), 100), 300);
    const list = chunks(twice);
    expect(list.filter((c) => c.type === 'pHYs')).toHaveLength(1);
    expect(list.find((c) => c.type === 'pHYs')!.data.readUInt32BE(0)).toBe(11811);
  });
  test('PNG でない物はそのまま返す', () => {
    const junk = new Uint8Array([1, 2, 3]);
    expect(withDpi(junk, 150)).toBe(junk);
  });
});
