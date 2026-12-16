import { describe, expect, test } from 'vitest';
import { fitView, screenToWorld, worldToScreen, zoomAt, type View } from '../../src/render/view';
import { parseCoord, snapPoint } from '../../src/app/input';
import { pickElement } from '../../src/core/pick';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';

const v: View = { scale: 0.1, ox: 100, oy: 500 }; // 1mm = 0.1px、原点は画面の (100,500)

describe('画面と図面の座標', () => {
  test('図面の上方向（+Y）は画面では上（-y）', () => {
    expect(worldToScreen(v, { x: 1000, y: 2000 })).toEqual({ x: 200, y: 300 });
    expect(screenToWorld(v, { x: 200, y: 300 })).toEqual({ x: 1000, y: 2000 });
  });

  test('カーソルの位置を中心に拡大しても、その点は動かない', () => {
    const cursor = { x: 321, y: 123 };
    const before = screenToWorld(v, cursor);
    const z = zoomAt(v, cursor, 2);
    expect(z.scale).toBeCloseTo(0.2);
    const after = screenToWorld(z, cursor);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  test('拡大・縮小には限度がある', () => {
    expect(zoomAt(v, { x: 0, y: 0 }, 1e9).scale).toBe(20);
    expect(zoomAt(v, { x: 0, y: 0 }, 1e-9).scale).toBe(0.001);
  });

  test('全体表示：範囲がすき間つきで画面に収まる', () => {
    const f = fitView({ minX: 0, minY: 0, maxX: 10000, maxY: 5000 }, 1000, 600);
    const a = worldToScreen(f, { x: 0, y: 0 }), b = worldToScreen(f, { x: 10000, y: 5000 });
    expect(a.x).toBeGreaterThanOrEqual(0); expect(b.x).toBeLessThanOrEqual(1000);
    expect(b.y).toBeGreaterThanOrEqual(0); expect(a.y).toBeLessThanOrEqual(600);
    expect((a.x + b.x) / 2).toBeCloseTo(500); expect((a.y + b.y) / 2).toBeCloseTo(300);
  });
});

describe('スナップ（点を決まった位置に合わせる）', () => {
  test('グリッドの点に合わせる', () => {
    expect(snapPoint({ x: 1234, y: -77 }, { grid: 100 })).toEqual({ x: 1200, y: -100 });
  });

  test('前の点から 45° 刻みの方向に合わせる（長さはそのまま方向だけ）', () => {
    const p = snapPoint({ x: 1000, y: 80 }, { last: { x: 0, y: 0 }, angleStep: 45 });
    expect(p.x).toBeCloseTo(1000); expect(p.y).toBeCloseTo(0);
    const q = snapPoint({ x: 1000, y: 900 }, { last: { x: 0, y: 0 }, angleStep: 45 });
    expect(q.x).toBeCloseTo(q.y);
  });

  test('方向とグリッドを両方使う時は、方向をそろえたあと長さをグリッドに合わせる', () => {
    const p = snapPoint({ x: 1234, y: 50 }, { last: { x: 0, y: 0 }, angleStep: 45, grid: 100 });
    expect(p).toEqual({ x: 1200, y: 0 });
  });
});

describe('命令入力欄の座標', () => {
  const last = { x: 1000, y: 500 };
  test('絶対座標 x,y', () => expect(parseCoord('1500,0')).toEqual({ x: 1500, y: 0 }));
  test('前の点からの相対 @dx,dy', () => expect(parseCoord('@2000,-500', last)).toEqual({ x: 3000, y: 0 }));
  test('長さと角度 @長さ<角度', () => {
    const p = parseCoord('@2000<90', last);
    expect(p).not.toBeTypeOf('string');
    if (typeof p !== 'string') { expect(p.x).toBeCloseTo(1000); expect(p.y).toBeCloseTo(2500); }
  });
  test('全角の数字・記号も読める', () => expect(parseCoord('１５００，０')).toEqual({ x: 1500, y: 0 }));
  test('前の点がないのに相対は、理由を返す', () => expect(parseCoord('@100,0')).toBe('最初の点は絶対座標（例：1500,0）で入れてください'));
  test('形が違えば、例つきの理由を返す', () => expect(parseCoord('abc')).toBe('座標の形がちがいます（例：1500,0 ／ @2000,0 ／ @2000<90）'));
});

describe('クリックした部材を探す', () => {
  const d = routePipe(createDocument('a'), { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }] }).doc;
  test('管の近くなら、その管', () => {
    const id = pickElement(d, { x: 1500, y: 40 }, 100);
    expect(d.mep[id!]!.kind).toBe('segment');
  });
  test('曲がり角のすぐ近くなら、管よりエルボを選ぶ', () => {
    const id = pickElement(d, { x: 3010, y: 10 }, 100);
    expect(d.mep[id!]!.kind).toBe('fitting');
  });
  test('遠ければ何も選ばない', () => expect(pickElement(d, { x: 1500, y: 900 }, 100)).toBeNull());
});

import { snapToPoints } from '../../src/app/input';
describe('端点スナップ', () => {
  const pts = [{ x: 0, y: 0 }, { x: 3000, y: 0 }];
  test('近くに端点があれば、その点に合わせる', () => expect(snapToPoints({ x: 2990, y: 15 }, pts, 50)).toEqual({ x: 3000, y: 0 }));
  test('遠ければ null', () => expect(snapToPoints({ x: 2000, y: 15 }, pts, 50)).toBeNull());
});
