// M8 E：ほかの CAD で直された図面と、いまの図面の違いを出す係。
// いまの図面を書き出した物と、相手のファイルを比べ、増えた・消えた・動いた・文字が変わった図形を、
// いまの図面の座標で返す（画面に印を付けて、その場所へ移るため）。
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CadmixDocument, Entity } from '../../src/core/types';
import { createDocument, parseDocument } from '../../src/core/doc';
import { exportJww } from '../../src/formats/jww';
import { readJww } from '../../src/formats/jww-import';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { diffDrawings, DIFF_TOLERANCE_MM } from '../../src/formats/diff';

const SAMPLES = join(__dirname, '..', '..', '..', 'replica', 'samples');
const original = () => parseDocument(readFileSync(join(SAMPLES, 'cadmix-sample-M3.cadmix'), 'utf8'));

/** 相手の CAD のまね（JWW）：書き出した JWW を読み戻し、図形を直して書き直す */
function editedJww(doc: CadmixDocument, edit: (ents: Entity[]) => Entity[]): Uint8Array {
  const rd = readJww(exportJww(doc).bytes);
  const sheet = doc.sheets[0]!;
  const byName = new Map(doc.layers.map((l) => [l.name, l.id] as const));
  const ents = rd.items.map((it, i) => ({ ...it.e, id: `e${i}`, layerId: byName.get(it.layer.slice(sheet.name.length + 1))!, sheetId: sheet.id }) as Entity);
  return exportJww({ ...doc, entities: Object.fromEntries(edit(ents).map((e) => [e.id, e])), mep: {}, ports: {} }).bytes;
}
/** 相手の CAD のまね（DXF）：図面を直してから DXF R2018 で書き出す */
function editedDxf(doc: CadmixDocument, edit: (ents: Entity[]) => Entity[]): Uint8Array {
  return encodeDxf(exportDxf({ ...doc, entities: Object.fromEntries(edit(Object.values(doc.entities)).map((e) => [e.id, e])) }, { version: 'R2018' }), 'R2018');
}
const isBottom = (e: Entity) => e.kind === 'line' && e.a.x === -500 && e.a.y === -800;
const moveBottom = (dy: number) => (ents: Entity[]) => ents.map((e) => (isBottom(e) && e.kind === 'line' ? { ...e, a: { ...e.a, y: e.a.y + dy }, b: { ...e.b, y: e.b.y + dy } } : e));

describe('M8 違いの表示：diffDrawings', () => {
  test('許容は 1 mm', () => {
    expect(DIFF_TOLERANCE_MM).toBe(1);
  });

  test('そのまま書き出した JWW と比べると、違いは無い', () => {
    const doc = original();
    const d = diffDrawings(doc, { bytes: exportJww(doc).bytes, name: 'そのまま.jww' });
    expect(d.format).toBe('jww');
    expect(d.marks).toEqual([]);
    expect(d.counts).toEqual({ added: 0, missing: 0, moved: 0, textChanged: 0 });
    expect(d.matched).toBeGreaterThan(0);
  });

  test('50 mm 動かした線は「動いた」になり、元と後の形と場所が、いまの図面の座標で付く', () => {
    const doc = original();
    const d = diffDrawings(doc, { bytes: editedJww(doc, moveBottom(50)), name: '直した.jww' });
    expect(d.counts).toEqual({ added: 0, missing: 0, moved: 1, textChanged: 0 });
    const m = d.marks[0]!;
    expect(m.type).toBe('moved');
    expect(m.deviation).toBeCloseTo(50, 6);
    expect(m.at.x).toBeCloseTo(3250, 6);
    expect(m.at.y).toBeCloseTo(-750, 6);
    expect(m.segs).toEqual([[{ x: -500, y: -800 }, { x: 7000, y: -800 }]]);
    expect(m.toSegs).toHaveLength(1);
    expect(m.toSegs![0]![0].y).toBeCloseTo(-750, 6);
    expect(m.label).toContain('線');
  });

  test('1 mm より小さい動きは違いにしない', () => {
    const doc = original();
    const d = diffDrawings(doc, { bytes: editedJww(doc, moveBottom(0.5)), name: '少し.jww' });
    expect(d.marks).toEqual([]);
  });

  test('DXF：消した文字は「消えた」、足した線は「増えた」、中身を変えた文字は「文字が変わった」', () => {
    const doc = original();
    const bytes = editedDxf(doc, (ents) => {
      const out = ents.filter((e) => !(e.kind === 'text' && e.text === '大便器'))
        .map((e) => (e.kind === 'text' && e.text === '洗面器' ? { ...e, text: '手洗い' } : e));
      const tpl = ents.find(isBottom)!;
      return [...out, { ...tpl, id: 'new1', a: { x: 1000, y: 1000 }, b: { x: 3000, y: 1000 } } as Entity];
    });
    const d = diffDrawings(doc, { bytes, name: '直した.dxf' });
    expect(d.format).toBe('dxf');
    expect(d.counts).toEqual({ added: 1, missing: 1, moved: 0, textChanged: 1 });
    const missing = d.marks.find((m) => m.type === 'missing')!;
    expect(missing.label).toContain('大便器');
    expect(missing.at).toEqual({ x: 5300, y: 3400 });
    expect(missing.segs.length).toBeGreaterThan(0);
    const added = d.marks.find((m) => m.type === 'added')!;
    expect(added.at.x).toBeCloseTo(2000, 6);
    expect(added.at.y).toBeCloseTo(1000, 6);
    const tc = d.marks.find((m) => m.type === 'textChanged')!;
    expect(tc.label).toContain('洗面器');
    expect(tc.to).toContain('手洗い');
    expect(tc.at).toEqual({ x: 2600, y: 2200 });
  });

  test('図面全体がずれていても、ずれを引いて比べ、印はいまの図面の座標に付く', () => {
    const doc = original();
    const shift = (e: Entity): Entity => {
      const t = (p: { x: number; y: number }) => ({ x: p.x + 20000, y: p.y + 10000 });
      switch (e.kind) {
        case 'line': return { ...e, a: t(e.a), b: t(e.b) };
        case 'text': return { ...e, at: t(e.at) };
        case 'circle': return { ...e, c: t(e.c) };
        default: return e;
      }
    };
    const bytes = editedJww(doc, (ents) => moveBottom(100)(ents).map(shift));
    const d = diffDrawings(doc, { bytes, name: 'ずれ.jww' });
    expect(d.shift).toBeDefined();
    expect(d.shift!.x).toBeCloseTo(20000, 6);
    expect(d.counts.moved).toBe(1);
    const m = d.marks[0]!;
    expect(m.at.x).toBeCloseTo(3250, 6);
    expect(m.at.y).toBeCloseTo(-700, 6);
  });

  test('開けないファイル・図形が無いファイル・形式の違うファイルは、日本語で断る', () => {
    const doc = original();
    expect(() => diffDrawings(doc, { bytes: new TextEncoder().encode('こわれた'), name: 'こわれた.jww' })).toThrow(/比べるファイルが開けません/);
    const empty = exportJww({ ...doc, entities: {}, mep: {}, ports: {} }).bytes;
    expect(() => diffDrawings(doc, { bytes: empty, name: '空.jww' })).toThrow(/図形がありません/);
    expect(() => diffDrawings(doc, { bytes: new Uint8Array([1, 2, 3]), name: 'メモ.txt' })).toThrow(/JWW か DXF/);
  });

  test('大きい図面（線 5 万本）でも止まらず、1 本動かした・1 本消した物だけを見つける', () => {
    const doc = createDocument('大きい');
    const sheet = doc.sheets[0]!, layer = doc.layers[0]!;
    const ents: Record<string, Entity> = {};
    for (let i = 0; i < 50_000; i++) {
      const x = (i % 250) * 400, y = Math.floor(i / 250) * 400;
      ents[`e${i}`] = { id: `e${i}`, kind: 'line', layerId: layer.id, sheetId: sheet.id, a: { x, y }, b: { x: x + 300, y: y + (i % 7) * 10 } } as Entity;
    }
    const big = { ...doc, entities: ents };
    const edited: Record<string, Entity> = { ...ents, e5: { ...ents.e5!, a: { x: 2000, y: 50 } } as Entity };
    delete edited.e9;
    const t = Date.now();
    const d = diffDrawings(big, { bytes: exportJww({ ...big, entities: edited }).bytes, name: '大きい.jww' });
    expect(d.counts).toEqual({ added: 0, missing: 1, moved: 1, textChanged: 0 });
    expect(Date.now() - t).toBeLessThan(20_000);
  }, 60_000);
});
