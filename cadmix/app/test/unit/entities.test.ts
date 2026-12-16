import { describe, expect, test } from 'vitest';
import { createDocument, parseDocument, serializeDocument } from '../../src/core/doc';
import { validateDocument } from '../../src/core/validate';
import { addEntity, drawLayerId } from '../../src/core/entities';
import { addLayer, setLayer } from '../../src/core/layers';
import { pickAt, rectSelect, snapCandidates } from '../../src/core/pick';
import { isRiser, routePipe } from '../../src/core/pipe';
import type { PipeSegment } from '../../src/core/types';

const line = (ax: number, ay: number, bx: number, by: number) => ({ kind: 'line' as const, a: { x: ax, y: ay }, b: { x: bx, y: by } });

describe('図面の形 v2（一般の図形）', () => {
  test('新しい図面は formatVersion 2 で、図形は空、作図用レイヤーがある', () => {
    const d = createDocument('a');
    expect(d.formatVersion).toBe(2);
    expect(d.entities).toEqual({});
    const draw = d.layers.find((l) => l.id === drawLayerId(d))!;
    expect(draw.name).toBe('作図');
    expect(draw.locked).toBe(false);
  });

  test('前の版（formatVersion 1）のファイルも読める（図形は空で補う）', () => {
    const raw = JSON.parse(serializeDocument(createDocument('古い')));
    raw.formatVersion = 1;
    delete raw.entities;
    const d = parseDocument(JSON.stringify(raw));
    expect(d.formatVersion).toBe(2);
    expect(d.entities).toEqual({});
  });

  test('図形を足して保存→読み込みで一致する', () => {
    let d = createDocument('往復');
    d = addEntity(d, { ...line(0, 0, 1000, 0), layerId: drawLayerId(d) }).doc;
    d = addEntity(d, { kind: 'circle', c: { x: 0, y: 0 }, r: 300, layerId: drawLayerId(d) }).doc;
    d = addEntity(d, { kind: 'text', at: { x: 0, y: 0 }, text: '便所', height: 125, angle: 0, layerId: drawLayerId(d) }).doc;
    expect(parseDocument(serializeDocument(d))).toEqual(d);
  });
});

describe('図形を足す（addEntity）', () => {
  test('長さ0の線・半径0の円・空の文字は断る', () => {
    const d = createDocument('a');
    const L = drawLayerId(d);
    expect(() => addEntity(d, { ...line(5, 5, 5, 5), layerId: L })).toThrow('長さが0');
    expect(() => addEntity(d, { kind: 'circle', c: { x: 0, y: 0 }, r: 0, layerId: L })).toThrow('半径');
    expect(() => addEntity(d, { kind: 'text', at: { x: 0, y: 0 }, text: '  ', height: 100, angle: 0, layerId: L })).toThrow('文字');
  });

  test('ロックしたレイヤーには描けない', () => {
    const d = createDocument('a');
    const underlay = d.layers.find((l) => l.name === '下図')!;
    expect(() => addEntity(d, { ...line(0, 0, 1, 0), layerId: underlay.id })).toThrow('ロック');
  });

  test('中身の確認：レイヤーのない図形を見つける', () => {
    let d = createDocument('a');
    const r = addEntity(d, { ...line(0, 0, 10, 0), layerId: drawLayerId(d) });
    d = r.doc;
    d.entities[r.id]!.layerId = 'ない';
    expect(validateDocument(d).join('\n')).toMatch(/レイヤーがありません/);
  });
});

describe('レイヤー', () => {
  test('足す・名前の重複は断る・表示とロックを切り替える', () => {
    let d = createDocument('a');
    const r = addLayer(d, '器具');
    d = r.doc;
    expect(d.layers.find((l) => l.id === r.id)!.name).toBe('器具');
    expect(() => addLayer(d, '器具')).toThrow('同じ名前');
    d = setLayer(d, r.id, { visible: false, locked: true });
    const l = d.layers.find((x) => x.id === r.id)!;
    expect([l.visible, l.locked]).toEqual([false, true]);
  });
});

describe('選ぶ（pickAt / rectSelect）', () => {
  test('線をクリックで選べる。隠したレイヤー・ロックしたレイヤーの図形は選ばない', () => {
    let d = createDocument('a');
    const r = addEntity(d, { ...line(0, 0, 1000, 0), layerId: drawLayerId(d) });
    d = r.doc;
    expect(pickAt(d, { x: 500, y: 20 }, 50)).toBe(r.id);
    expect(pickAt(d, { x: 500, y: 200 }, 50)).toBeNull();
    expect(pickAt(setLayer(d, drawLayerId(d), { visible: false }), { x: 500, y: 0 }, 50)).toBeNull();
    expect(pickAt(setLayer(d, drawLayerId(d), { locked: true }), { x: 500, y: 0 }, 50)).toBeNull();
  });

  test('円は円周の近くで選べる（中心では選ばない）', () => {
    let d = createDocument('a');
    const r = addEntity(d, { kind: 'circle', c: { x: 0, y: 0 }, r: 500, layerId: drawLayerId(d) });
    d = r.doc;
    expect(pickAt(d, { x: 510, y: 0 }, 30)).toBe(r.id);
    expect(pickAt(d, { x: 0, y: 0 }, 30)).toBeNull();
  });

  test('配管と図形が重なる時は配管を先に選ぶ', () => {
    let d = createDocument('a');
    d = addEntity(d, { ...line(0, 0, 1000, 0), layerId: drawLayerId(d) }).doc;
    const p = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 });
    expect(pickAt(p.doc, { x: 500, y: 0 }, 30)).toBe(p.ids[0]);
  });

  test('窓選択（左から右）は全部入ったものだけ、交差選択（右から左）は触れたものも', () => {
    let d = createDocument('a');
    const a = addEntity(d, { ...line(0, 0, 100, 0), layerId: drawLayerId(d) }); d = a.doc;
    const b = addEntity(d, { ...line(50, -50, 50, 500), layerId: drawLayerId(d) }); d = b.doc;
    const p = routePipe(d, { points: [{ x: 10, y: 10 }, { x: 90, y: 10 }], systemKind: 'supply', size: '20A', material: 'VP', z: 0 });
    d = p.doc;
    const win = rectSelect(d, { x: -10, y: -10 }, { x: 200, y: 100 });
    expect(new Set(win)).toEqual(new Set([a.id, p.ids[0]]));
    const cross = rectSelect(d, { x: 200, y: 100 }, { x: -10, y: -10 });
    expect(new Set(cross)).toEqual(new Set([a.id, b.id, p.ids[0]]));
  });
});

describe('吸着する点（snapCandidates）', () => {
  test('線の端と中点、円の中心、配管の端を返す', () => {
    let d = createDocument('a');
    d = addEntity(d, { ...line(0, 0, 1000, 0), layerId: drawLayerId(d) }).doc;
    d = addEntity(d, { kind: 'circle', c: { x: 300, y: 300 }, r: 50, layerId: drawLayerId(d) }).doc;
    d = routePipe(d, { points: [{ x: 0, y: 2000 }, { x: 500, y: 2000 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 }).doc;
    const pts = snapCandidates(d).map((p) => `${p.x},${p.y}`);
    for (const k of ['0,0', '1000,0', '500,0', '300,300', '0,2000', '500,2000']) expect(pts).toContain(k);
  });
});

describe('立て管を選ぶ', () => {
  test('立て管の位置をクリックすると、エルボより立て管を選ぶ', () => {
    const d = routePipe(createDocument('a'), { systemKind: 'drain', size: '75A', material: 'VP', z: 0,
      points: [{ x: 0, y: 0, z: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 0, z: 2500 }, { x: 3000, y: 2000 }] }).doc;
    const id = pickAt(d, { x: 3010, y: 5 }, 100);
    const e = d.mep[id!]!;
    expect(e.kind).toBe('segment');
    expect(isRiser(e as PipeSegment)).toBe(true);
  });
});
