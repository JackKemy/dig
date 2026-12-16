import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDocument } from '../../src/core/doc';
import { addEntity, changeLayer, drawLayerId, setText } from '../../src/core/entities';
import { addLayer, setLayer } from '../../src/core/layers';
import { setSheet } from '../../src/core/sheets';
import { copyElements, deleteElements, moveElements, rotateElements } from '../../src/core/edit';
import { routePipe, setProps } from '../../src/core/pipe';
import { importDxf } from '../../src/formats/dxf-import';
import type { CadmixDocument, PipeSegment } from '../../src/core/types';
import { deepFreeze } from './freeze';

const fx = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'fixtures', name)));
const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');

/** 配管3本（エルボ2個）＋図形6種＋下図 */
export function richDoc(): CadmixDocument {
  let d = createDocument('凍らせる試験');
  d = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 2000, y: 1000 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 }).doc;
  const L = drawLayerId(d);
  for (const e of [
    { kind: 'line', a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
    { kind: 'circle', c: { x: 0, y: 0 }, r: 50 },
    { kind: 'arc', c: { x: 0, y: 0 }, r: 50, start: 0, end: 1 },
    { kind: 'polyline', pts: [{ x: 0, y: 0 }, { x: 5, y: 5 }], closed: false },
    { kind: 'text', at: { x: 0, y: 0 }, text: '文字', height: 100, angle: 0 },
    { kind: 'dim', a: { x: 0, y: 0 }, b: { x: 500, y: 0 }, offset: 100 },
  ] as const) d = addEntity(d, { ...e, layerId: L } as never).doc;
  d = importDxf(d, fx('arch-r2018-mm.dxf')).doc;
  return d;
}

describe('変えた物だけ複製する作り', () => {
  test('元の図面を凍らせても、すべての操作が例外を出さない', () => {
    const d = deepFreeze(richDoc());
    const seg = segs(d)[0]!;
    const text = Object.values(d.entities).find((e) => e.kind === 'text' && e.layerId === drawLayerId(d))!;
    const line = Object.values(d.entities).find((e) => e.kind === 'line' && e.layerId === drawLayerId(d))!;
    const all = [seg.id, line.id, text.id];
    const ops: [string, () => unknown][] = [
      ['routePipe', () => routePipe(d, { points: [{ x: 5000, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 900 }], systemKind: 'supply', size: '20A', material: 'VP', z: 0 })],
      ['branch (tee)', () => routePipe(d, { points: [{ x: 500, y: 0 }, { x: 500, y: -800 }], systemKind: 'drain', size: '50A', material: 'VP', z: 0 })],
      ['continue from free end', () => routePipe(d, { points: [{ x: 0, y: 0 }, { x: -800, y: 0 }], systemKind: 'drain', size: '50A', material: 'VP', z: 0 })],
      ['setProps size', () => setProps(d, [seg.id], { size: '100A' })],
      ['setProps material', () => setProps(d, [seg.id], { material: 'HIVP' })],
      ['setProps z', () => setProps(d, [seg.id], { z: 300 })],
      ['deleteElements', () => deleteElements(d, all)],
      ['moveElements', () => moveElements(d, all, { x: 10, y: 0 })],
      ['copyElements', () => copyElements(d, all, { x: 10, y: 0 })],
      ['rotateElements', () => rotateElements(d, all, { x: 0, y: 0 }, Math.PI / 2)],
      ['addEntity', () => addEntity(d, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, layerId: drawLayerId(d) })],
      ['changeLayer', () => { const r = addLayer(d, '別'); return changeLayer(deepFreeze(r.doc), [line.id], r.id); }],
      ['setText', () => setText(d, text.id, '変えた')],
      ['addLayer', () => addLayer(d, '新しい')],
      ['setLayer', () => setLayer(d, drawLayerId(d), { visible: false })],
      ['setSheet', () => setSheet(d, d.sheets[0]!.id, { scale: 100 })],
      ['importDxf', () => importDxf(d, fx('arch-r12-sjis.dxf'))],
    ];
    for (const [name, op] of ops) expect(op, name).not.toThrow();
  });

  test('変えていない図形は同じ物のまま（複製しない）', () => {
    let d = createDocument('a');
    const L = drawLayerId(d);
    const ids: string[] = [];
    for (let i = 0; i < 100; i++) { const r = addEntity(d, { kind: 'line', a: { x: i, y: 0 }, b: { x: i, y: 10 }, layerId: L }); d = r.doc; ids.push(r.id); }
    const out = moveElements(d, [ids[0]!], { x: 5, y: 0 });
    expect(out.entities[ids[0]!]).not.toBe(d.entities[ids[0]!]);
    for (const id of ids.slice(1)) expect(out.entities[id]).toBe(d.entities[id]);
    expect(out.layers[0]).toBe(d.layers[0]);
    // 元の図面は変わっていない
    expect((d.entities[ids[0]!] as { a: { x: number } }).a.x).toBe(0);
  });

  test('配管の属性を変えても、関係ない管・接続口は同じ物のまま', () => {
    let d = createDocument('a');
    d = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 }).doc;
    d = routePipe(d, { points: [{ x: 0, y: 500 }, { x: 1000, y: 500 }], systemKind: 'supply', size: '20A', material: 'VP', z: 0 }).doc;
    const [a, b] = segs(d);
    const out = setProps(d, [a!.id], { size: '100A' });
    expect(out.mep[b!.id]).toBe(d.mep[b!.id]);
    for (const pid of b!.portIds) expect(out.ports[pid]).toBe(d.ports[pid]);
    expect((d.mep[a!.id] as PipeSegment).size).toBe('75A');
  });

  test('1万個の図形がある図面で、線1本を足すのが 30ms 未満', () => {
    let d = createDocument('a');
    const L = drawLayerId(d);
    const ents = { ...d.entities };
    for (let i = 0; i < 10000; i++) ents['e' + i] = { id: 'e' + i, kind: 'line', a: { x: i, y: 0 }, b: { x: i, y: 10 }, layerId: L, sheetId: d.sheets[0]!.id };
    d = { ...d, entities: ents };
    addEntity(d, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, layerId: L }); // 温める
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) addEntity(d, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, layerId: L });
    expect((performance.now() - t0) / 5).toBeLessThan(30);
  });
});
