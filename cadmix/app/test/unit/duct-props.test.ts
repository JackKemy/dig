// 描いた後のダクトの大きさ・形・系統・高さを変える（setDuctProps）。
// 1つの道のり（同じ時に描いたダクトとエルボ）は、いつも同じ大きさ・系統・高さ。どれか1つを選んで変えても、道のり全体が変わる。
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import type { CadmixDocument, DuctElement } from '../../src/core/types';
import { addDuctRun, computeDuctTakeoff, ductLayerName, setDuctProps } from '../../src/core/duct';
import { validateDocument } from '../../src/core/validate';
import { findClashes } from '../../src/core/clash';

const base = () => createDocument('ダクトの属性');
const run = (doc: CadmixDocument, pts: [number, number][], o: Partial<Parameters<typeof addDuctRun>[1]> = {}) =>
  addDuctRun(doc, { sheetId: doc.sheets[0]!.id, points: pts.map(([x, y]) => ({ x, y })), system: 'sa', shape: 'rect', width: 400, height: 300, z: 2700, ...o });
const all = (d: CadmixDocument) => Object.values(d.ducts ?? {});
const zOf = (e: DuctElement) => (e.kind === 'duct' ? [e.start.z, e.end.z] : [e.at.z]);

describe('ダクトの属性を変える', () => {
  test('1本を選んで大きさを変えると、同じ道のりのダクトとエルボが全部その大きさになる。ほかの道のりは変わらない', () => {
    const a = run(base(), [[0, 0], [5000, 0], [5000, 3000]]);
    const b = run(a.doc, [[0, 8000], [4000, 8000]]);
    const one = a.ids[0]!;
    const r = setDuctProps(b.doc, [one], { width: 600, height: 400 });
    expect(r.count).toBe(3);
    for (const id of a.ids) expect([r.doc.ducts![id]!.width, r.doc.ducts![id]!.height]).toEqual([600, 400]);
    expect(r.doc.ducts![b.ids[0]!]!.width).toBe(400);
    expect(validateDocument(r.doc)).toEqual([]);
    expect(computeDuctTakeoff(r.doc).map((x) => x.size)).toContain('600×400');
  });

  test('角から丸にすると高さは直径と同じ。丸の直径を変えても高さは直径のまま', () => {
    const a = run(base(), [[0, 0], [3000, 0]]);
    const r1 = setDuctProps(a.doc, a.ids, { shape: 'round', width: 250 });
    const d = r1.doc.ducts![a.ids[0]!]!;
    expect([d.shape, d.width, d.height]).toEqual(['round', 250, 250]);
    const r2 = setDuctProps(r1.doc, a.ids, { width: 300 });
    expect([r2.doc.ducts![a.ids[0]!]!.width, r2.doc.ducts![a.ids[0]!]!.height]).toEqual([300, 300]);
    // 丸から角に戻すと、高さは今の直径から始める
    const r3 = setDuctProps(r2.doc, a.ids, { shape: 'rect' });
    expect([r3.doc.ducts![a.ids[0]!]!.shape, r3.doc.ducts![a.ids[0]!]!.height]).toEqual(['rect', 300]);
  });

  test('系統を変えると、その系統のレイヤーに移る（レイヤーが無ければ作る）', () => {
    const a = run(base(), [[0, 0], [3000, 0], [3000, 2000]]);
    const r = setDuctProps(a.doc, [a.ids[0]!], { system: 'ea' });
    const layer = r.doc.layers.find((l) => l.name === ductLayerName('ea'))!;
    expect(layer).toBeDefined();
    for (const id of a.ids) expect([r.doc.ducts![id]!.system, r.doc.ducts![id]!.layerId]).toEqual(['ea', layer.id]);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('中心の高さを変えると、ダクトの両端とエルボの高さが全部変わる', () => {
    const a = run(base(), [[0, 0], [3000, 0], [3000, 2000]]);
    const r = setDuctProps(a.doc, [a.ids[2]!], { z: 3100 });
    expect(all(r.doc).flatMap(zOf)).toEqual(all(r.doc).flatMap(zOf).map(() => 3100));
  });

  test('高さを変えると干渉の結果も変わる（梁の高さを避けられる）', () => {
    const a = run(base(), [[0, 0], [4000, 0]]);
    const p = run(a.doc, [[2000, -2000], [2000, 2000]], { system: 'ra', z: 2700 });
    expect(findClashes(p.doc)).toHaveLength(1);
    const r = setDuctProps(p.doc, [a.ids[0]!], { z: 2000 });
    expect(findClashes(r.doc)).toHaveLength(0);
  });

  test('範囲の外の大きさ・数でない高さは日本語で断り、図面は変えない', () => {
    const a = run(base(), [[0, 0], [3000, 0]]);
    expect(() => setDuctProps(a.doc, a.ids, { width: 20 })).toThrow('ダクトの幅は 50〜3000 ミリにしてください（今は 20）');
    expect(() => setDuctProps(a.doc, a.ids, { height: 4000 })).toThrow('ダクトの高さは 50〜3000 ミリにしてください（今は 4000）');
    expect(() => setDuctProps(a.doc, a.ids, { z: Number.NaN })).toThrow('ダクトの高さ（FL から）が数ではありません');
  });

  test('ロックしたレイヤーのダクトは変えない（数に入らない）', () => {
    const a = run(base(), [[0, 0], [3000, 0]]);
    const locked = { ...a.doc, layers: a.doc.layers.map((l) => (l.name === ductLayerName('sa') ? { ...l, locked: true } : l)) };
    const r = setDuctProps(locked, a.ids, { width: 800 });
    expect(r.count).toBe(0);
    expect(r.doc).toBe(locked);
  });

  test('何も変わらない時は、図面をそのまま返す（元に戻すの履歴を増やさない）', () => {
    const a = run(base(), [[0, 0], [3000, 0]]);
    const r = setDuctProps(a.doc, a.ids, { width: 400, height: 300, system: 'sa', z: 2700 });
    expect(r.count).toBe(0);
    expect(r.doc).toBe(a.doc);
  });
});
