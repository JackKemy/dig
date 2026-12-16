import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { setLayer } from '../../src/core/layers';
import { copyElements, deleteElements, moveElements, rotateElements } from '../../src/core/edit';
import { routePipe } from '../../src/core/pipe';
import { validateDocument } from '../../src/core/validate';
import type { CadmixDocument, Fitting, PipeSegment } from '../../src/core/types';

const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const fits = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is Fitting => e.kind === 'fitting');
const L3 = (d: CadmixDocument) =>
  routePipe(d, { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 2000, y: 1000 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 });

describe('消す（deleteElements）', () => {
  test('真ん中の管を消すと、両側のエルボのつながりが外れ、図面は正しいまま', () => {
    const r = L3(createDocument('a'));
    const mid = segs(r.doc).find((s) => s.start.x === 1000 && s.start.y === 0)!;
    const out = deleteElements(r.doc, [mid.id]);
    expect(out.count).toBe(1);
    expect(segs(out.doc)).toHaveLength(2);
    expect(fits(out.doc)).toHaveLength(2);
    expect(Object.values(out.doc.ports).filter((p) => p.ownerId === mid.id)).toHaveLength(0);
    expect(validateDocument(out.doc)).toEqual([]);
  });

  test('エルボの両側の管を消すと、ひとりぼっちのエルボも消える', () => {
    const r = routePipe(createDocument('a'), { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 });
    const out = deleteElements(r.doc, segs(r.doc).map((s) => s.id));
    expect(Object.keys(out.doc.mep)).toHaveLength(0);
    expect(Object.keys(out.doc.ports)).toHaveLength(0);
  });

  test('図形も消せる。ロックしたレイヤーの図形は消さない', () => {
    let d = createDocument('a');
    const a = addEntity(d, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, layerId: drawLayerId(d) }); d = a.doc;
    expect(deleteElements(d, [a.id]).doc.entities[a.id]).toBeUndefined();
    const locked = setLayer(d, drawLayerId(d), { locked: true });
    const out = deleteElements(locked, [a.id]);
    expect(out.count).toBe(0);
    expect(out.doc.entities[a.id]).toBeDefined();
  });
});

describe('動かす・複写・回転', () => {
  test('管を1本だけ選んで動かしても、つながり全体が一緒に動く（つながりは切れない）', () => {
    const r = L3(createDocument('a'));
    const first = segs(r.doc).find((s) => s.start.x === 0)!;
    const out = moveElements(r.doc, [first.id], { x: 100, y: 200 });
    for (const s of segs(out)) {
      const before = r.doc.mep[s.id] as PipeSegment;
      expect(s.start).toEqual({ x: before.start.x + 100, y: before.start.y + 200, z: 0 });
    }
    expect(validateDocument(out)).toEqual([]);
  });

  test('図形を動かす', () => {
    let d = createDocument('a');
    const a = addEntity(d, { kind: 'circle', c: { x: 0, y: 0 }, r: 10, layerId: drawLayerId(d) }); d = a.doc;
    const out = moveElements(d, [a.id], { x: 5, y: -5 });
    expect(out.entities[a.id]).toMatchObject({ c: { x: 5, y: -5 }, r: 10 });
  });

  test('複写すると新しい id で同じ形ができ、元とはつながらない', () => {
    const r = L3(createDocument('a'));
    const out = copyElements(r.doc, [r.ids[0]!], { x: 0, y: 5000 });
    expect(segs(out.doc)).toHaveLength(6);
    expect(fits(out.doc)).toHaveLength(4);
    expect(out.ids).toHaveLength(5);
    for (const id of out.ids) expect(r.doc.mep[id]).toBeUndefined();
    expect(validateDocument(out.doc)).toEqual([]);
    const copied = out.ids.map((id) => out.doc.mep[id]!).filter((e): e is PipeSegment => e.kind === 'segment');
    expect(copied.every((s) => s.start.y >= 5000)).toBe(true);
  });

  test('90°回転すると位置が回り、エルボはエルボのまま、つながりも正しい', () => {
    const r = L3(createDocument('a'));
    const out = rotateElements(r.doc, [r.ids[0]!], { x: 0, y: 0 }, Math.PI / 2);
    const first = segs(out).find((s) => s.id === r.ids[0])!;
    expect(first.start.x).toBeCloseTo(0);
    expect(first.end.x).toBeCloseTo(0);
    expect(first.end.y).toBeCloseTo(1000);
    expect(fits(out).every((f) => f.type === 'elbow90')).toBe(true);
    expect(validateDocument(out)).toEqual([]);
  });

  test('文字を回転すると、向きも回る', () => {
    let d = createDocument('a');
    const t = addEntity(d, { kind: 'text', at: { x: 100, y: 0 }, text: 'A', height: 100, angle: 0, layerId: drawLayerId(d) }); d = t.doc;
    const out = rotateElements(d, [t.id], { x: 0, y: 0 }, Math.PI / 2);
    const e = out.entities[t.id]!;
    expect(e.kind === 'text' && e.angle).toBeCloseTo(Math.PI / 2);
    expect(e.kind === 'text' && e.at.y).toBeCloseTo(100);
  });
});
