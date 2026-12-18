// M8 A：ダクトを動かす・複写・回転する。ダクトは道のり（runId）ごと一緒に動く（エルボとのつながりを切らない）。
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addDuctRun, ductOutlines } from '../../src/core/duct';
import { copyElements, moveElements, previewSegments, rotateElements } from '../../src/core/edit';
import { setLayer } from '../../src/core/layers';
import { validateDocument } from '../../src/core/validate';
import type { DuctFitting, DuctSegment } from '../../src/core/types';

const P = (x: number, y: number) => ({ x, y });
const setup = () => {
  const doc = createDocument('d');
  const r = addDuctRun(doc, { sheetId: doc.sheets[0]!.id, points: [P(0, 0), P(3000, 0), P(3000, 2000)], system: 'sa', shape: 'rect', width: 400, height: 300, z: 2700 });
  const segs = r.ids.filter((id) => r.doc.ducts![id]!.kind === 'duct');
  return { doc: r.doc, ids: r.ids, segs };
};
const seg = (d: ReturnType<typeof setup>['doc'], id: string) => d.ducts![id] as DuctSegment;

describe('M8 ダクトを動かす・複写・回転', () => {
  test('1本だけ選んで動かしても、同じ道のりのダクトとエルボが全部動く。高さは変わらない。元の図面は変えない', () => {
    const { doc, segs } = setup();
    const out = moveElements(doc, [segs[0]!], { x: 100, y: 50 });
    expect(seg(out, segs[0]!).start).toEqual({ x: 100, y: 50, z: 2700 });
    expect(seg(out, segs[1]!).end).toEqual({ x: 3100, y: 2050, z: 2700 });
    const elbow = Object.values(out.ducts!).find((e) => e.kind === 'ductElbow') as DuctFitting;
    expect(elbow.at).toEqual({ x: 3100, y: 50, z: 2700 });
    expect(seg(doc, segs[0]!).start).toEqual({ x: 0, y: 0, z: 2700 });
    expect(validateDocument(out)).toEqual([]);
  });

  test('複写すると、新しい id と新しい道のりのダクトができ、エルボは新しいダクトを指す。返す ids は新しい物', () => {
    const { doc, ids } = setup();
    const r = copyElements(doc, [ids[0]!], { x: 0, y: 5000 });
    expect(Object.keys(r.doc.ducts!)).toHaveLength(6);
    expect(r.ids).toHaveLength(3);
    for (const id of r.ids) expect(ids).not.toContain(id);
    const copies = r.ids.map((id) => r.doc.ducts![id]!);
    const runIds = new Set(copies.map((e) => e.runId));
    expect(runIds.size).toBe(1);
    expect(runIds.has(doc.ducts![ids[0]!]!.runId)).toBe(false);
    const elbow = copies.find((e) => e.kind === 'ductElbow') as DuctFitting;
    for (const s of elbow.segIds) expect(r.ids).toContain(s);
    expect(elbow.at).toEqual({ x: 3000, y: 5000, z: 2700 });
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('回転すると、ダクトの外形も一緒に回る（幅は線に対して横のまま）', () => {
    const { doc, segs } = setup();
    const out = rotateElements(doc, [segs[0]!], P(0, 0), Math.PI / 2);
    const s = seg(out, segs[0]!);
    expect(s.end.x).toBeCloseTo(0, 6);
    expect(s.end.y).toBeCloseTo(3000, 6);
    const o = ductOutlines(out).find((x) => x.id === segs[0]);
    const xs = o!.lines.flatMap(([a, b]) => [a.x, b.x]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(400, 0);
  });

  test('動かす途中の影に、ダクトの中心の線も出る。ロックしたレイヤーのダクトは動かない', () => {
    const { doc, segs } = setup();
    expect(previewSegments(doc, [segs[0]!])).toHaveLength(2);
    const layerId = seg(doc, segs[0]!).layerId;
    const locked = setLayer(doc, layerId, { locked: true });
    expect(moveElements(locked, [segs[0]!], { x: 100, y: 0 }).ducts).toEqual(locked.ducts);
  });
});
