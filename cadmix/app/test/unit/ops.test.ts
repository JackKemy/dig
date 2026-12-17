import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { addEntity, changeLayer, drawLayerId, setText } from '../../src/core/entities';
import { addLayer, setLayer } from '../../src/core/layers';
import { setSheet } from '../../src/core/sheets';
import { previewSegments } from '../../src/core/edit';
import { routePipe } from '../../src/core/pipe';

describe('図面の設定（setSheet）', () => {
  test('縮尺と用紙を変える。おかしな縮尺は断る', () => {
    const d = createDocument('a');
    const id = d.sheets[0]!.id;
    const out = setSheet(d, id, { scale: 100, paper: 'A1' });
    expect(out.sheets[0]).toMatchObject({ scale: 100, paper: 'A1' });
    expect(() => setSheet(d, id, { scale: 0 })).toThrow('縮尺');
    expect(() => setSheet(d, id, { scale: 12.5 })).toThrow('縮尺');
  });
});

describe('図形のレイヤーを変える・文字を直す', () => {
  test('図形を別のレイヤーへ。ロックしたレイヤーへは移さない', () => {
    let d = createDocument('a');
    const a = addEntity(d, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, layerId: drawLayerId(d) }); d = a.doc;
    const L = addLayer(d, '器具'); d = L.doc;
    expect(changeLayer(d, [a.id], L.id).entities[a.id]!.layerId).toBe(L.id);
    expect(() => changeLayer(setLayer(d, L.id, { locked: true }), [a.id], L.id)).toThrow('ロック');
  });

  test('文字を直す。空にはできない', () => {
    let d = createDocument('a');
    const t = addEntity(d, { kind: 'text', at: { x: 0, y: 0 }, text: '旧', height: 100, angle: 0, layerId: drawLayerId(d) }); d = t.doc;
    const out = setText(d, t.id, '新しい');
    const e = out.entities[t.id]!;
    expect(e.kind === 'text' && e.text).toBe('新しい');
    expect(() => setText(d, t.id, ' ')).toThrow('空');
  });
});

describe('動かす途中の影（previewSegments）', () => {
  test('管を1本選ぶと、つながり全体の線が返る', () => {
    const r = routePipe(createDocument('a'), { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }], systemKind: 'drain', size: '75A', material: 'VP', z: 0 });
    expect(previewSegments(r.doc, [r.ids[0]!])).toHaveLength(2);
  });
});

describe('レイヤーの設定（setLayer）', () => {
  test('名前・色・線種を変える', () => {
    const L = addLayer(createDocument('a'), '器具');
    const out = setLayer(L.doc, L.id, { name: '衛生器具', color: 30, lineType: 'DASHED' });
    expect(out.layers.find((l) => l.id === L.id)).toMatchObject({ name: '衛生器具', color: 30, lineType: 'DASHED' });
  });

  test('空の名前・同じ名前・無い線種・無い色番号を断る', () => {
    const d = createDocument('a');
    const L = addLayer(d, '器具');
    expect(() => setLayer(L.doc, L.id, { name: '  ' })).toThrow('名前');
    expect(() => setLayer(L.doc, L.id, { name: L.doc.layers[0]!.name })).toThrow('同じ名前');
    expect(() => setLayer(L.doc, L.id, { lineType: 'ZIGZAG' })).toThrow('線種');
    expect(() => setLayer(L.doc, L.id, { color: 0 })).toThrow('色');
    expect(() => setLayer(L.doc, L.id, { color: 256 })).toThrow('色');
  });

  test('名前の前後の空白は取る', () => {
    const L = addLayer(createDocument('a'), '器具');
    expect(setLayer(L.doc, L.id, { name: ' 衛生 ' }).layers.find((l) => l.id === L.id)!.name).toBe('衛生');
  });
});
