// M4 Task 4：JWW 書き出し。公式の説明書（Ver.7.02）と MFC の保存形式どおりのバイトになっているかを、試験の中で直接読んで確かめる
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { routePipe } from '../../src/core/pipe';
import { ArchiveWriter, exportJww, sjis } from '../../src/formats/jww';
import type { CadmixDocument } from '../../src/core/types';

const P = (x: number, y: number) => ({ x, y });
const ascii = (s: string) => new TextEncoder().encode(s);
function find(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
const cat = (...xs: (Uint8Array | number[])[]) => Uint8Array.from(xs.flatMap((x) => [...x]));
/** 新しいクラスの印：0xFFFF、版（700）、名前の長さ、名前 */
const newClass = (name: string) => cat([0xff, 0xff, 0xbc, 0x02, name.length, 0], ascii(name));

/** 縮尺 1/50 の図面に、作図レイヤーの線2本・円・文字 */
function shapes(): CadmixDocument {
  let d = createDocument('JWW試験');
  const L = drawLayerId(d);
  d = addEntity(d, { kind: 'line', layerId: L, a: P(1000, 500), b: P(6000, 500) }).doc;
  d = addEntity(d, { kind: 'line', layerId: L, a: P(0, 0), b: P(0, 2500) }).doc;
  d = addEntity(d, { kind: 'circle', layerId: L, c: P(500, 500), r: 250 }).doc;
  d = addEntity(d, { kind: 'text', layerId: L, at: P(100, 200), text: '便所', height: 150, angle: 0 }).doc;
  return d;
}

describe('JWW 書き出し', () => {
  test('先頭は「JwwData.」、版 700、メモ、用紙 A3', () => {
    const { bytes } = exportJww(shapes());
    const v = new DataView(bytes.buffer);
    expect(new TextDecoder().decode(bytes.subarray(0, 8))).toBe('JwwData.');
    expect(v.getUint32(8, true)).toBe(700);
    const memo = sjis('CAD MIX：JWW試験');
    expect(bytes[12]).toBe(memo.length);
    expect([...bytes.subarray(13, 13 + memo.length)]).toEqual([...memo]);
    expect(v.getUint32(13 + memo.length, true)).toBe(3);
  });

  test('図形の並び：数、初めての線は名前つきの印、2本目は番号の印、中身は用紙 mm（実寸 ÷ 50）', () => {
    const { bytes } = exportJww(shapes());
    const v = new DataView(bytes.buffer);
    const at = find(bytes, newClass('CDataSen'));
    expect(at).toBeGreaterThan(0);
    expect(v.getUint16(at - 2, true)).toBe(4); // 図形の数
    let p = at + 6 + 8;
    // CData：曲線属性 DWORD、線種 BYTE、線色 WORD、線幅 WORD、レイヤー WORD、グループ WORD、属性 WORD
    expect(v.getUint32(p, true)).toBe(0); p += 4;
    expect(v.getUint8(p)).toBe(1); p += 1;
    expect(v.getUint16(p, true)).toBe(2); p += 2;   // 作図レイヤー（色7）は線色2
    p += 2;
    expect(v.getUint16(p, true)).toBe(1); p += 2;   // 作図は2番目のレイヤー
    expect(v.getUint16(p, true)).toBe(0); p += 2;
    p += 2;
    expect([0, 1, 2, 3].map((i) => v.getFloat64(p + i * 8, true))).toEqual([20, 10, 120, 10]);
    p += 32;
    expect(v.getUint16(p, true)).toBe(0x8001);      // 2本目の線：クラスの番号 1
  });

  test('円は CDataEnko（半径は用紙 mm、全円の印 1）、文字は CDataMoji（Shift_JIS、大きさは用紙 mm）', () => {
    const { bytes } = exportJww(shapes());
    const v = new DataView(bytes.buffer);
    const e = find(bytes, newClass('CDataEnko')) + 6 + 9 + 15;
    expect([0, 1, 2].map((i) => v.getFloat64(e + i * 8, true))).toEqual([10, 10, 5]);
    expect(v.getFloat64(e + 24 + 8, true)).toBeCloseTo(Math.PI * 2);
    expect(v.getUint32(e + 56, true)).toBe(1);
    const m = find(bytes, newClass('CDataMoji')) + 6 + 9 + 15;
    expect([v.getFloat64(m, true), v.getFloat64(m + 8, true)]).toEqual([2, 4]);
    expect(v.getFloat64(m + 36, true)).toBe(3); // 文字の高さ 150 ÷ 50
    expect(find(bytes, cat([sjis('便所').length], sjis('便所')))).toBeGreaterThan(m);
  });

  test('クラスの番号は「クラスと物の通し番号」（MFC の決まり）：線2本のあとの円は 4 番、2つ目の円は 0x8004', () => {
    let d = shapes();
    d = addEntity(d, { kind: 'circle', layerId: drawLayerId(d), c: P(0, 0), r: 100 }).doc;
    const { bytes } = exportJww(d);
    const v = new DataView(bytes.buffer);
    // 線（クラス1・物2）、線（物3）、円（クラス4・物5）、文字（クラス6・物7）、円（クラス4 の番号で書く）
    const e = find(bytes, newClass('CDataEnko')) + 6 + 9;
    const afterCircle = e + 15 + 7 * 8 + 4;
    const m = find(bytes, newClass('CDataMoji'));
    expect(afterCircle).toBe(m);
    const moji = sjis('便所');
    const afterText = find(bytes, cat([moji.length], moji), m) + 1 + moji.length;
    expect(v.getUint16(afterText, true)).toBe(0x8004);
  });

  test('レイヤー名（日本語）とグループの縮尺が入る', () => {
    const d = shapes();
    const { bytes } = exportJww(d);
    for (const name of ['作図', '排水', '給水']) expect(find(bytes, cat([sjis(name).length], sjis(name)))).toBeGreaterThan(0);
    const v = new DataView(bytes.buffer);
    const memoLen = sjis('CAD MIX：JWW試験').length;
    const g0 = 13 + memoLen + 4 + 4; // 書込グループのあと、グループ0：状態・書込レイヤー・縮尺
    expect(v.getFloat64(g0 + 8, true)).toBe(50);
  });

  test('管は系統のレイヤーの線と文字、立て管は円、継手は点になる', () => {
    let d = createDocument('管');
    d = routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [{ x: 0, y: 0, z: 0 }, P(3000, 0), { x: 3000, y: 0, z: 2500 }] }).doc;
    const { bytes } = exportJww(d);
    expect(find(bytes, newClass('CDataSen'))).toBeGreaterThan(0);
    expect(find(bytes, newClass('CDataEnko'))).toBeGreaterThan(0);
    expect(find(bytes, newClass('CDataTen'))).toBeGreaterThan(0);
    const label = sjis('D 75A');
    expect(find(bytes, cat([label.length], label))).toBeGreaterThan(0);
  });

  test('Shift_JIS にない文字は ? にして数を返す（落ちない）', () => {
    let d = createDocument('トイレ🚽');
    d = addEntity(d, { kind: 'text', layerId: drawLayerId(d), at: P(0, 0), text: '𠮷野家①', height: 100, angle: 0 }).doc;
    const r = exportJww(d);
    expect(r.replaced).toBe(2);
    expect(find(r.bytes, sjis('?野家①'))).toBeGreaterThan(0);
  });

  test('下図5万本の図面が 3 秒未満', () => {
    const d = shapes();
    const L = drawLayerId(d), sheetId = d.sheets[0]!.id;
    for (let i = 0; i < 50_000; i++) d.entities[`u${i}`] = { id: `u${i}`, kind: 'line', layerId: L, sheetId, a: { x: i, y: 0 }, b: { x: i, y: 1000 } };
    const t0 = performance.now();
    const r = exportJww(d);
    expect(performance.now() - t0).toBeLessThan(3000);
    const v = new DataView(r.bytes.buffer);
    const at = find(r.bytes, newClass('CDataSen'));
    expect(v.getUint16(at - 2, true)).toBe(50_004);
  });
  test('クラスの番号が 0x7FFF 以上になったら、0x7FFF の後に 4 バイトで番号を書く（MFC の決まり）', () => {
    const w = new ArchiveWriter();
    w.objectTag('A');
    for (let i = 0; i < 40_000; i++) w.objectTag('B');
    w.objectTag('C'); // クラス C は 40004 番、物は 40005 番
    w.objectTag('C');
    const b = w.result();
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    expect(b.length).toBeGreaterThan(6);
    expect(v.getUint16(b.length - 6, true)).toBe(0x7fff);
    expect(v.getUint32(b.length - 4, true)).toBe((0x80000000 | 40004) >>> 0);
  });
});
