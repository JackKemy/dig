import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { clickPoint, enterNumber, enterText, ghostFor, type ToolCtx } from '../../src/app/tools';
import type { CadmixDocument, Entity, PipeSegment } from '../../src/core/types';
import { routePipe } from '../../src/core/pipe';

const ctx = (doc: CadmixDocument, selection: string[] = []): ToolCtx => ({ doc, selection, layerId: drawLayerId(doc), textHeight: 125 });
const ents = (d: CadmixDocument) => Object.values(d.entities);
const P = (x: number, y: number) => ({ x, y });

describe('道具の動き', () => {
  test('線：2点目から1本ずつでき、続けて描ける', () => {
    let d = createDocument('a');
    let r = clickPoint('line', [], P(0, 0), ctx(d));
    expect(r.doc).toBeUndefined();
    r = clickPoint('line', r.pts, P(1000, 0), ctx(d));
    d = r.doc!;
    expect(ents(d)).toHaveLength(1);
    expect(r.pts).toEqual([P(1000, 0)]);
    r = clickPoint('line', r.pts, P(1000, 500), ctx(d));
    expect(ents(r.doc!)).toHaveLength(2);
  });

  test('円：中心→円周の点、または半径を数字で', () => {
    const d = createDocument('a');
    const r1 = clickPoint('circle', [], P(0, 0), ctx(d));
    const r2 = clickPoint('circle', r1.pts, P(300, 400), ctx(d));
    expect(ents(r2.doc!)[0]).toMatchObject({ kind: 'circle', r: 500 });
    const r3 = enterNumber('circle', r1.pts, 250, ctx(d));
    expect(ents(r3.doc!)[0]).toMatchObject({ kind: 'circle', r: 250 });
    expect(r3.pts).toEqual([]);
  });

  test('文字：場所をクリック→文字を入れる', () => {
    const d = createDocument('a');
    const r1 = clickPoint('text', [], P(10, 20), ctx(d));
    expect(r1.needText).toBe(true);
    const r2 = enterText(r1.pts, '便所', ctx(d));
    expect(ents(r2.doc!)[0]).toMatchObject({ kind: 'text', text: '便所', at: P(10, 20), height: 125 });
  });

  test('寸法：2点→寸法線の位置（左側が正の離れ）', () => {
    const d = createDocument('a');
    let r = clickPoint('dim', [], P(0, 0), ctx(d));
    r = clickPoint('dim', r.pts, P(3000, 0), ctx(d));
    expect(r.doc).toBeUndefined();
    r = clickPoint('dim', r.pts, P(1500, -600), ctx(d));
    expect(ents(r.doc!)[0]).toMatchObject({ kind: 'dim', offset: -600 });
  });

  test('移動・回転：選んだ物を、基準点→行き先 で動かす。選んでいなければ断る', () => {
    let d = createDocument('a');
    const a = addEntity(d, { kind: 'line', a: P(0, 0), b: P(100, 0), layerId: drawLayerId(d) }); d = a.doc;
    expect(clickPoint('move', [], P(0, 0), ctx(d)).message).toMatch(/選んで/);
    let r = clickPoint('move', [], P(0, 0), ctx(d, [a.id]));
    r = clickPoint('move', r.pts, P(50, 50), ctx(d, [a.id]));
    expect(r.doc!.entities[a.id]).toMatchObject({ a: P(50, 50), b: P(150, 50) });
    expect(r.finished).toBe(true);
    const rot = enterNumber('rotate', [P(0, 0)], 90, ctx(d, [a.id]));
    const e = rot.doc!.entities[a.id] as Extract<Entity, { kind: 'line' }>;
    expect(e.b.x).toBeCloseTo(0);
    expect(e.b.y).toBeCloseTo(100);
  });

  test('複写：新しい物ができ、元は残る', () => {
    let d = createDocument('a');
    const a = addEntity(d, { kind: 'circle', c: P(0, 0), r: 10, layerId: drawLayerId(d) }); d = a.doc;
    const r = clickPoint('copy', [P(0, 0)], P(100, 0), ctx(d, [a.id]));
    expect(ents(r.doc!)).toHaveLength(2);
    expect(r.doc!.entities[a.id]).toMatchObject({ c: P(0, 0) });
  });

  test('影：動かす途中は、選んだ物がカーソルの所に見える', () => {
    let d = createDocument('a');
    const a = addEntity(d, { kind: 'line', a: P(0, 0), b: P(100, 0), layerId: drawLayerId(d) }); d = a.doc;
    const g = ghostFor('move', [P(0, 0)], P(10, 10), ctx(d, [a.id]));
    expect(g).toEqual([[P(10, 10), P(110, 10)]]);
  });
});

describe('勾配の道具', () => {
  test('勾配の道具：端をクリック→数字で管底高', () => {
    const d = routePipe(createDocument('a'), { systemKind: 'drain', size: '75A', material: 'VP', z: 0, points: [P(0, 0), P(3000, 0)] }).doc;
    const c = { ...ctx(d), pickTol: 50 };
    const r1 = clickPoint('slope', [], P(10, 10), c);
    expect(r1.pts).toEqual([P(0, 0)]);
    expect(r1.error).toBeFalsy();
    const r2 = enterNumber('slope', r1.pts, -300, c)!;
    expect(r2.label).toBe('勾配');
    expect(r2.message).toBe('勾配をつけました（管 1 本、出口の管底 FL-300）');
    expect(r2.finished).toBe(true);
    const s = Object.values(r2.doc!.mep)[0] as PipeSegment;
    expect(s.end.z - s.start.z).toBeCloseTo(30);
  });

  test('近くに排水の端が無ければ理由を出す', () => {
    const d = createDocument('a');
    const r = clickPoint('slope', [], P(10, 10), { ...ctx(d), pickTol: 50 });
    expect(r.error).toBe(true);
    expect(r.message).toBe('近くに、何もつながっていない排水・雨水の管の端がありません');
  });

  test('勾配がつけられない時（輪など）は理由を出し、図面は変えない', () => {
    let d = routePipe(createDocument('a'), { systemKind: 'drain', size: '100A', material: 'VP', z: 0, points: [P(0, 0), P(6000, 0)] }).doc;
    d = routePipe(d, { systemKind: 'drain', size: '100A', material: 'VP', z: 0, points: [P(1000, 0), P(1000, 2000), P(5000, 2000), P(5000, 0)] }).doc;
    const c = { ...ctx(d), pickTol: 50 };
    const r = enterNumber('slope', clickPoint('slope', [], P(0, 0), c).pts, -300, c)!;
    expect(r.error).toBe(true);
    expect(r.doc).toBeUndefined();
  });
});

describe('トリミング・伸ばすの道具', () => {
  const twoLines = () => {
    let d = createDocument('a');
    const L = drawLayerId(d);
    const h = addEntity(d, { kind: 'line', a: P(0, 0), b: P(1000, 0), layerId: L }); d = h.doc;
    d = addEntity(d, { kind: 'line', a: P(500, -200), b: P(500, 200), layerId: L }).doc;
    d = addEntity(d, { kind: 'line', a: P(1500, -200), b: P(1500, 200), layerId: L }).doc;
    return { d, h: h.id };
  };
  test('トリミング：クリックした線を切り、道具はそのまま続く', () => {
    const { d, h } = twoLines();
    const r = clickPoint('trim', [], P(800, 5), { ...ctx(d), pickTol: 20 });
    expect(r.label).toBe('トリミング');
    expect(r.finished).toBeFalsy();
    expect((r.doc!.entities[h] as Extract<Entity, { kind: 'line' }>).b).toEqual(P(500, 0));
  });
  test('伸ばす：クリックした線を伸ばす', () => {
    const { d, h } = twoLines();
    const r = clickPoint('extend', [], P(950, 3), { ...ctx(d), pickTol: 20 });
    expect((r.doc!.entities[h] as Extract<Entity, { kind: 'line' }>).b).toEqual(P(1500, 0));
  });
  test('線の無い所をクリックすると理由を出す', () => {
    const { d } = twoLines();
    const r = clickPoint('trim', [], P(800, 500), { ...ctx(d), pickTol: 20 });
    expect(r.error).toBe(true);
    expect(r.message).toBe('切る線をクリックしてください（今は線だけ）');
  });
});
