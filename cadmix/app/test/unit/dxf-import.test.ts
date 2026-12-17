import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDocument } from '../../src/core/doc';
import { validateDocument } from '../../src/core/validate';
import { decodeDxf, importDxf } from '../../src/formats/dxf-import';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { addEntity, drawLayerId } from '../../src/core/entities';
import type { CadmixDocument, Entity } from '../../src/core/types';

const fx = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'fixtures', name)));
const ents = (d: CadmixDocument) => Object.values(d.entities);
const onLayer = (d: CadmixDocument, name: string) => {
  const l = d.layers.find((x) => x.name === name);
  return l ? ents(d).filter((e) => e.layerId === l.id) : [];
};
const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;
const is = <K extends Entity['kind']>(k: K) => (e: Entity): e is Extract<Entity, { kind: K }> => e.kind === k;

describe('文字コードの見分け（decodeDxf）', () => {
  test('新しい形（R2007 以降）は UTF-8', () => {
    const r = decodeDxf(fx('arch-r2018-mm.dxf'));
    expect(r.encoding).toBe('utf-8');
    expect(r.text).toContain('通り芯');
  });
  test('古い形で ANSI_932 は Shift_JIS', () => {
    const r = decodeDxf(fx('arch-r12-sjis.dxf'));
    expect(r.encoding).toBe('shift_jis');
    expect(r.text).toContain('通り芯');
  });
  test('\\U+XXXX の書き方の文字を戻す', () => {
    const src = '  0\nSECTION\n  2\nENTITIES\n  0\nTEXT\n  8\nA\n 10\n0\n 20\n0\n 40\n100\n  1\n\\U+4FBF\\U+6240\n  0\nENDSEC\n  0\nEOF\n';
    const { doc } = importDxf(createDocument('a'), new TextEncoder().encode(src));
    expect(ents(doc).filter(is('text'))[0]!.text).toBe('便所');
  });
});

describe('建築図を下図として読み込む（新しい形・mm）', () => {
  const r = importDxf(createDocument('取込'), fx('arch-r2018-mm.dxf'));
  const d = r.doc;

  test('図面として正しく、元のレイヤーは「下図_元の名前」でロックされる', () => {
    expect(validateDocument(d)).toEqual([]);
    for (const n of ['下図_壁', '下図_通り芯', '下図_建具', '下図_文字']) {
      const l = d.layers.find((x) => x.name === n);
      expect(l, n).toBeDefined();
      expect(l!.locked).toBe(true);
    }
    expect(r.report.unitsMm).toBe(1);
  });

  test('閉じた折れ線（壁）と、ふくらみ（円弧）付きの折れ線', () => {
    const pls = onLayer(d, '下図_壁').filter(is('polyline'));
    expect(pls.some((p) => p.closed && p.pts.length === 4)).toBe(true);
    const arcish = pls.find((p) => !p.closed && p.pts.length > 4)!;
    expect(arcish).toBeDefined();
    expect(arcish.pts.some((p) => near(p.x, 2500, 1) && near(p.y, 2500, 1))).toBe(true); // 反時計回りの半円は下側を通る
  });

  test('ブロック（扉）を展開：位置・回転・拡大、入れ子（取手）も。レイヤー0の物は差し込んだレイヤーへ', () => {
    const door = onLayer(d, '下図_建具');
    const lines = door.filter(is('line'));
    expect(lines.some((l) => near(l.a.x, 1000) && near(l.b.x, 1800) && near(l.a.y, 0))).toBe(true);
    expect(lines.some((l) => near(l.a.x, 8000) && near(l.b.x, 7000) && near(l.a.y, 6000))).toBe(true);
    const arcs = door.filter(is('arc'));
    expect(arcs.some((a) => near(a.c.x, 8000) && near(a.r, 1000))).toBe(true);
    const knobs = door.filter(is('circle')).filter((c) => c.r < 100);
    expect(knobs.map((c) => [Math.round(c.c.x * 10) / 10, Math.round(c.c.y * 10) / 10, c.r]).sort()).toEqual([[1700, 50, 20], [7125, 5937.5, 25]]);
  });

  test('文字・複数行の文字（MTEXT）・寸法の文字が読める。ハッチは描かずに保管し、数を知らせる', () => {
    const texts = ents(d).filter(is('text')).map((t) => t.text);
    expect(texts).toEqual(expect.arrayContaining(['便所', '機械室', '天井高 2700', '10000']));
    expect(r.report.skipped.HATCH).toBeUndefined();
    expect(r.report.kept?.HATCH).toBe(1);
  });

  test('寸法の矢印（SOLID の三角）は閉じた折れ線として読む', () => {
    expect(r.report.skipped.SOLID).toBeUndefined();
    const tri = onLayer(d, '下図_文字').filter(is('polyline')).filter((p) => p.closed && p.pts.length === 3);
    expect(tri).toHaveLength(2);
  });
});

describe('古い形（R12・Shift_JIS）と単位', () => {
  test('日本語のレイヤー名と文字が化けない', () => {
    const { doc, report } = importDxf(createDocument('a'), fx('arch-r12-sjis.dxf'));
    expect(report.encoding).toBe('shift_jis');
    expect(doc.layers.map((l) => l.name)).toEqual(expect.arrayContaining(['下図_壁', '下図_文字']));
    expect(ents(doc).filter(is('text')).map((t) => t.text)).toContain('便所');
    expect(onLayer(doc, '下図_壁').filter(is('polyline')).length).toBe(3);
    expect(validateDocument(doc)).toEqual([]);
  });

  test('単位がメートルの図面は mm に直す（2.5 → 2500）', () => {
    const { doc, report } = importDxf(createDocument('a'), fx('arch-r2018-m.dxf'));
    expect(report.unitsMm).toBe(1000);
    const l = ents(doc).filter(is('line'))[0]!;
    expect(Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y)).toBeCloseTo(2500);
  });

  test('CAD MIX が書き出した DXF も読み戻せる（線と円の位置が同じ）', () => {
    let src = createDocument('往復');
    src = addEntity(src, { kind: 'line', a: { x: 0, y: 0 }, b: { x: 1234.5, y: 0 }, layerId: drawLayerId(src) }).doc;
    src = addEntity(src, { kind: 'circle', c: { x: 10, y: 20 }, r: 30, layerId: drawLayerId(src) }).doc;
    const { doc } = importDxf(createDocument('b'), encodeDxf(exportDxf(src)));
    expect(ents(doc).filter(is('line'))[0]).toMatchObject({ a: { x: 0, y: 0 }, b: { x: 1234.5, y: 0 } });
    expect(ents(doc).filter(is('circle'))[0]).toMatchObject({ c: { x: 10, y: 20 }, r: 30 });
  });

  test('DXF でないファイルは理由つきで断る', () => {
    expect(() => importDxf(createDocument('a'), new TextEncoder().encode('hello'))).toThrow('DXF');
  });
});
