import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { clickPoint, enterNumber, enterText, ghostFor, type ToolCtx } from '../../src/app/tools';
import type { CadmixDocument, Entity } from '../../src/core/types';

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
