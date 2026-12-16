import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { setLayer } from '../../src/core/layers';
import { routePipe } from '../../src/core/pipe';
import { lineCrossings, segCircle, segSeg } from '../../src/core/intersect';
import { extendAt, trimAt } from '../../src/core/trim';
import type { CadmixDocument, Entity } from '../../src/core/types';
import { deepFreeze } from './freeze';

const P = (x: number, y: number) => ({ x, y });
type Line = Extract<Entity, { kind: 'line' }>;
const lines = (d: CadmixDocument) => Object.values(d.entities).filter((e): e is Line => e.kind === 'line');
const add = (d: CadmixDocument, e: Record<string, unknown>) => addEntity(d, { ...e, layerId: drawLayerId(d) } as never);
/** 横の線 (0,0)-(1000,0) と、縦の線 x=500、x=800 */
const cross = () => {
  let d = createDocument('a');
  const h = add(d, { kind: 'line', a: P(0, 0), b: P(1000, 0) }); d = h.doc;
  d = add(d, { kind: 'line', a: P(500, -200), b: P(500, 200) }).doc;
  d = add(d, { kind: 'line', a: P(800, -200), b: P(800, 200) }).doc;
  return { d, h: h.id };
};

describe('交点（intersect）', () => {
  test('線分どうし・線分と円', () => {
    expect(segSeg(P(0, 0), P(10, 0), P(5, -5), P(5, 5))).toEqual(P(5, 0));
    expect(segSeg(P(0, 0), P(10, 0), P(5, 1), P(5, 5))).toBeNull();
    expect(segCircle(P(-10, 0), P(10, 0), P(0, 0), 5).map((p) => p.x).sort((a, b) => a - b)).toEqual([-5, 5]);
  });
  test('lineCrossings：線の上の交わる位置（割合）。自分は数えない', () => {
    const { d, h } = cross();
    expect(lineCrossings(d, h).sort()).toEqual([0.5, 0.8]);
  });
});

describe('トリミング（trimAt）', () => {
  test('十字の真ん中の右側をクリックすると、右の部分が消える', () => {
    const { d, h } = cross();
    const r = trimAt(d, h, P(900, 5));
    const e = r.doc.entities[h] as Line;
    expect([e.a, e.b]).toEqual([P(0, 0), P(800, 0)]);
    expect(r.message).toBe('線を切りました');
  });

  test('2本の間をクリックすると、間が消えて線が2本になる', () => {
    const { d, h } = cross();
    const r = trimAt(deepFreeze(d), h, P(650, 0));
    const hs = lines(r.doc).filter((l) => l.a.y === 0 && l.b.y === 0).map((l) => [l.a.x, l.b.x]).sort((a, b) => a[0]! - b[0]!);
    expect(hs).toEqual([[0, 500], [800, 1000]]);
  });

  test('左の端の側をクリックすると、左の端から最初の交点まで消える', () => {
    const { d, h } = cross();
    const e = trimAt(d, h, P(100, 0)).doc.entities[h] as Line;
    expect([e.a, e.b]).toEqual([P(500, 0), P(1000, 0)]);
  });

  test('交わらない線はそのまま、理由を出す', () => {
    let d = createDocument('a');
    const r = add(d, { kind: 'line', a: P(0, 0), b: P(1000, 0) }); d = r.doc;
    expect(() => trimAt(deepFreeze(d), r.id, P(500, 0))).toThrow('切る所が見つかりません');
  });

  test('円で切れる', () => {
    let d = createDocument('a');
    const r = add(d, { kind: 'line', a: P(0, 0), b: P(1000, 0) }); d = r.doc;
    d = add(d, { kind: 'circle', c: P(500, 0), r: 100 }).doc;
    const e = trimAt(d, r.id, P(950, 0)).doc.entities[r.id] as Line;
    expect([e.a, e.b]).toEqual([P(0, 0), P(600, 0)]);
  });

  test('配管の線でも切れる', () => {
    let d = createDocument('a');
    const r = add(d, { kind: 'line', a: P(0, 0), b: P(1000, 0) }); d = r.doc;
    d = routePipe(d, { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [P(300, -500), P(300, 500)] }).doc;
    const e = trimAt(d, r.id, P(100, 0)).doc.entities[r.id] as Line;
    expect(e.a).toEqual(P(300, 0));
  });

  test('ロックした下図の線（壁）も境界になる', () => {
    let d = createDocument('a');
    const r = add(d, { kind: 'line', a: P(0, 0), b: P(1000, 0) }); d = r.doc;
    const under = d.layers.find((l) => l.name === '下図')!;
    d = setLayer(d, under.id, { locked: false });
    d = addEntity(d, { kind: 'line', a: P(700, -500), b: P(700, 500), layerId: under.id }).doc;
    d = setLayer(d, under.id, { locked: true });
    const e = trimAt(d, r.id, P(900, 0)).doc.entities[r.id] as Line;
    expect(e.b).toEqual(P(700, 0));
  });

  test('ロックした線は切らない', () => {
    const { d, h } = cross();
    const locked = setLayer(d, drawLayerId(d), { locked: true });
    expect(() => trimAt(locked, h, P(900, 0))).toThrow('ロック');
  });
});

describe('伸ばす（extendAt）', () => {
  test('短い線を壁の線まで伸ばす（クリックに近い方の端）', () => {
    let d = createDocument('a');
    const r = add(d, { kind: 'line', a: P(0, 0), b: P(300, 0) }); d = r.doc;
    d = add(d, { kind: 'line', a: P(1000, -500), b: P(1000, 500) }).doc;
    d = add(d, { kind: 'line', a: P(2000, -500), b: P(2000, 500) }).doc;
    const e = extendAt(deepFreeze(d), r.id, P(250, 0)).doc.entities[r.id] as Line;
    expect([e.a, e.b]).toEqual([P(0, 0), P(1000, 0)]);
  });

  test('始まりの端の側も伸ばせる', () => {
    let d = createDocument('a');
    const r = add(d, { kind: 'line', a: P(0, 0), b: P(300, 0) }); d = r.doc;
    d = add(d, { kind: 'line', a: P(-700, -500), b: P(-700, 500) }).doc;
    const e = extendAt(d, r.id, P(20, 0)).doc.entities[r.id] as Line;
    expect(e.a).toEqual(P(-700, 0));
  });

  test('伸ばす先が無ければ理由を出す', () => {
    let d = createDocument('a');
    const r = add(d, { kind: 'line', a: P(0, 0), b: P(300, 0) }); d = r.doc;
    expect(() => extendAt(d, r.id, P(250, 0))).toThrow('伸ばす先が見つかりません');
  });
});

describe('見直しで見つかった点', () => {
  test('交点の上ちょうどをクリックすると、理由を出して何も変えない（長さ0の線を作らない）', () => {
    let d = createDocument('a');
    const r = add(d, { kind: 'line', a: P(0, 0), b: P(100, 0) }); d = r.doc;
    d = add(d, { kind: 'line', a: P(50, -50), b: P(50, 50) }).doc;
    expect(() => trimAt(deepFreeze(d), r.id, P(50, 0))).toThrow('交わる点の上ではなく、消したい部分をクリックしてください');
  });
});
