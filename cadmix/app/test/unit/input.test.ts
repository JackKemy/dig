import { describe, expect, test } from 'vitest';
import { parseHeight, snapIntersection, snapPerpendicular, snapToSegment } from '../../src/app/input';

describe('高さの入力（parseHeight）', () => {
  test('z2500・Z=-300・高さ１５００・ｚ－３００ を読む', () => {
    expect(parseHeight('z2500')).toBe(2500);
    expect(parseHeight('Z=-300')).toBe(-300);
    expect(parseHeight('高さ１５００')).toBe(1500);
    expect(parseHeight('ｚ－３００')).toBe(-300);
    expect(parseHeight('z 1200.5')).toBe(1200.5);
  });
  test('座標や数字だけは高さではない', () => {
    expect(parseHeight('1500,0')).toBeNull();
    expect(parseHeight('1500')).toBeNull();
    expect(parseHeight('z')).toBeNull();
  });
});

describe('管の途中に吸着（snapToSegment）', () => {
  const main: [{ x: number; y: number }, { x: number; y: number }][] = [[{ x: 0, y: 0 }, { x: 6000, y: 0 }]];
  test('前の点から真下に向かう線と管が交わる点', () => {
    expect(snapToSegment({ x: 3020, y: 30 }, { x: 3000, y: 30 }, { x: 3000, y: 2000 }, main, 100)).toEqual({ x: 3000, y: 0 });
  });
  test('前の点が無ければ、管へ垂直に下ろした点', () => {
    expect(snapToSegment({ x: 1234, y: 40 }, { x: 1250, y: 50 }, undefined, main, 100)).toEqual({ x: 1234, y: 0 });
  });
  test('遠ければ null', () => {
    expect(snapToSegment({ x: 1234, y: 400 }, { x: 1250, y: 400 }, undefined, main, 100)).toBeNull();
  });
});

describe('交点・垂線の吸着（M6）', () => {
  type S = [{ x: number; y: number }, { x: number; y: number }];
  const cross: S[] = [[{ x: -1000, y: 0 }, { x: 1000, y: 0 }], [{ x: 0, y: -1000 }, { x: 0, y: 1000 }]];
  test('十字の2本の線の近くなら交点に吸着する', () => {
    expect(snapIntersection({ x: 30, y: -20 }, cross, 50)).toEqual({ x: 0, y: 0 });
  });
  test('交点から離れていると吸着しない', () => {
    expect(snapIntersection({ x: 300, y: 0 }, cross, 50)).toBeNull();
  });
  test('線の端の外で交わる（延長の上の）点には吸着しない', () => {
    const t: S[] = [[{ x: 0, y: 0 }, { x: 1000, y: 0 }], [{ x: 1100, y: -500 }, { x: 1100, y: 500 }]];
    expect(snapIntersection({ x: 1100, y: 0 }, t, 50)).toBeNull();
  });
  test('円（折れ線で近い形）と線の交点にも、1 ミリ以内で吸着する', async () => {
    const { entitySegments } = await import('../../src/core/entities');
    const circle = entitySegments({ id: '', layerId: '', sheetId: '', kind: 'circle', c: { x: 0, y: 0 }, r: 1000 });
    const p = snapIntersection({ x: 990, y: 10 }, [...circle, [{ x: 0, y: 0 }, { x: 2000, y: 0 }]], 50);
    expect(p).not.toBeNull();
    expect(Math.hypot(p!.x - 1000, p!.y)).toBeLessThan(1);
  });
  test('前の点から線へ下ろした垂線の足に吸着する', () => {
    const wall: S[] = [[{ x: 0, y: 1000 }, { x: 5000, y: 1000 }]];
    expect(snapPerpendicular({ x: 1980, y: 1030 }, { x: 2000, y: 0 }, wall, 50)).toEqual({ x: 2000, y: 1000 });
  });
  test('垂線の足が線の外なら吸着しない', () => {
    const wall: S[] = [[{ x: 0, y: 1000 }, { x: 1000, y: 1000 }]];
    expect(snapPerpendicular({ x: 2000, y: 1010 }, { x: 2000, y: 0 }, wall, 50)).toBeNull();
  });
  test('垂線の足がカーソルから遠ければ吸着しない', () => {
    const wall: S[] = [[{ x: 0, y: 1000 }, { x: 5000, y: 1000 }]];
    expect(snapPerpendicular({ x: 1500, y: 1000 }, { x: 2000, y: 0 }, wall, 50)).toBeNull();
  });
});

describe('近くの線だけを探す（segmentIndex）', () => {
  const big = async () => {
    const { createDocument } = await import('../../src/core/doc');
    const doc = createDocument('大きな下図');
    const layerId = doc.layers[0]!.id, sheetId = doc.sheets[0]!.id;
    for (let i = 0; i < 50000; i++) {
      const x = (i % 250) * 400, y = Math.floor(i / 250) * 400;
      doc.entities[`L${i}`] = { id: `L${i}`, kind: 'line', layerId, sheetId, a: { x, y }, b: { x: x + 300, y } };
    }
    return doc;
  };
  test('5万本の中から、点の近くの線だけを返す', async () => {
    const { segmentIndex } = await import('../../src/core/pick');
    const idx = segmentIndex(await big());
    const segs = idx.near({ x: 4150, y: 4000 }, 60);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.slice(0, 2)).toEqual([{ x: 4000, y: 4000 }, { x: 4300, y: 4000 }]);
    expect(idx.near({ x: 4350, y: 4200 }, 20)).toHaveLength(0);
  });
  test('1000回探しても 2 秒かからない', async () => {
    const { segmentIndex } = await import('../../src/core/pick');
    const idx = segmentIndex(await big());
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) idx.near({ x: (i * 97) % 100000, y: (i * 53) % 80000 }, 100);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
  test('隠したレイヤーの線は返さない', async () => {
    const { segmentIndex } = await import('../../src/core/pick');
    const doc = await big();
    doc.layers[0]!.visible = false;
    expect(segmentIndex(doc).near({ x: 4150, y: 4000 }, 60)).toHaveLength(0);
  });
});
