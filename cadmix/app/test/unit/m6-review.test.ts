// M6 の最後の見直しで見つかった点の確認テスト
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { boxOf } from '../../src/core/geom';
import { segmentIndex } from '../../src/core/pick';
import { snapIntersection } from '../../src/app/input';
import { readStep } from '../../src/formats/ifc-import';
import { sheetsToPages } from '../../src/formats/print';
import type { CadmixDocument, Vec2 } from '../../src/core/types';

type In = Parameters<typeof addEntity>[1];
const withEnts = (...ents: Omit<In, 'layerId'>[]): CadmixDocument => {
  let d = createDocument('a');
  for (const e of ents) d = addEntity(d, { ...e, layerId: drawLayerId(d) } as In).doc;
  return d;
};

describe('大きな下図でも止まらない', () => {
  test('点がとても多くても、囲みを出せる（Math.min(...) の呼び出しの深さの上限に当たらない）', () => {
    const pts: Vec2[] = Array.from({ length: 300_000 }, (_, i) => ({ x: i, y: 1 - i }));
    expect(boxOf(pts)).toEqual({ minX: 0, minY: -299_998, maxX: 299_999, maxY: 1 });
  });

  test('線 1万本・円 1000 個の図面で、吸着の升目を作れる', () => {
    const ents: Record<string, CadmixDocument['entities'][string]> = {};
    let d = createDocument('a');
    const L = drawLayerId(d), S = d.sheets[0]!.id;
    for (let i = 0; i < 10_000; i++) ents[`l${i}`] = { id: `l${i}`, kind: 'line', a: { x: i * 10, y: 0 }, b: { x: i * 10, y: 1000 }, layerId: L, sheetId: S };
    for (let i = 0; i < 1000; i++) ents[`c${i}`] = { id: `c${i}`, kind: 'circle', c: { x: i * 100, y: 5000 }, r: 40, layerId: L, sheetId: S };
    d = { ...d, entities: ents };
    expect(() => segmentIndex(d)).not.toThrow();
  });
});

describe('壊れた IFC で止まらない', () => {
  test('文字の引用符が閉じていない複合の形でも、読み終わる', () => {
    const t0 = Date.now();
    const m = readStep("ISO-10303-21;\nDATA;\n#1=IFCY();\n#2=(NAMEDUNIT(*,.LENGTHUNIT.) SIUNIT('abc");
    expect(m.get(1)).toEqual({ type: 'IFCY', args: [] });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  test.each([["#1=IFCX(.ENU"], ['#1=IFCX("abc']])('閉じていない値（%s）は、理由を出して止まる', (bad) => {
    const t0 = Date.now();
    expect(() => readStep(`ISO-10303-21;\nDATA;\n${bad}`)).toThrow(/IFC の中身の読み取りで止まりました/);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe('まとめて印刷：ページごとに切り抜きの名前を分ける', () => {
  test('用紙の大きさが違う2ページで、切り抜き（clipPath）の id が重ならない', () => {
    let d = withEnts({ kind: 'line', a: { x: 0, y: 0 }, b: { x: 3000, y: 0 } });
    d = { ...d, sheets: [...d.sheets, { ...d.sheets[0]!, id: 'sheet-2', name: '2階', paper: 'A1' as const }] };
    const pages = sheetsToPages(d, d.sheets.map((s) => s.id), { window: { minX: 0, minY: -500, maxX: 3000, maxY: 500 } });
    const ids = pages.flatMap((p) => [...p.svg.matchAll(/<clipPath id="([^"]+)"/g)].map((x) => x[1]));
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    for (const p of pages) for (const [, ref] of p.svg.matchAll(/url\(#([^)]+)\)/g)) expect(p.svg).toContain(`<clipPath id="${ref}"`);
  });
});

describe('交点の吸着：うその交点を出さない・円との交点は正確に', () => {
  const at = (d: CadmixDocument, p: Vec2) => snapIntersection(p, segmentIndex(d).near(p, 50), 50);

  test('円1つだけなら、円の上は交点ではない（細かく分けた辺どうしの継ぎ目に吸着しない）', () => {
    expect(at(withEnts({ kind: 'circle', c: { x: 0, y: 0 }, r: 5000 }), { x: 10, y: 4995 })).toBeNull();
  });

  test('文字の囲みの角は交点ではない', () => {
    const d = withEnts({ kind: 'text', at: { x: 0, y: 0 }, text: '便所', height: 200, angle: 0 }, { kind: 'line', a: { x: 100, y: -1000 }, b: { x: 100, y: 1000 } });
    expect(at(d, { x: 100, y: 0 })).toBeNull();
  });

  test('線と円の交点は、円の式どおり（細かく分けた辺の上ではない）', () => {
    const d = withEnts({ kind: 'circle', c: { x: 0, y: 0 }, r: 5000 }, { kind: 'line', a: { x: 0, y: 1234 }, b: { x: 8000, y: 1234 } });
    const p = at(d, { x: 4840, y: 1240 })!;
    expect(p.y).toBeCloseTo(1234, 6);
    expect(p.x).toBeCloseTo(Math.sqrt(5000 ** 2 - 1234 ** 2), 6);
  });

  test('円弧と円の交点も、式どおり', () => {
    const d = withEnts({ kind: 'circle', c: { x: 0, y: 0 }, r: 3000 }, { kind: 'arc', c: { x: 4000, y: 0 }, r: 3000, start: Math.PI / 2, end: (3 * Math.PI) / 2 });
    const p = at(d, { x: 2000, y: Math.sqrt(3000 ** 2 - 2000 ** 2) + 5 })!;
    expect(p.x).toBeCloseTo(2000, 6);
    expect(p.y).toBeCloseTo(Math.sqrt(3000 ** 2 - 2000 ** 2), 6);
  });

  test('2本の線の交点は、今までどおり', () => {
    const d = withEnts({ kind: 'line', a: { x: 0, y: -1000 }, b: { x: 0, y: 1000 } }, { kind: 'line', a: { x: -1000, y: 0 }, b: { x: 1000, y: 0 } });
    expect(at(d, { x: 20, y: -10 })).toEqual({ x: 0, y: 0 });
  });
});
