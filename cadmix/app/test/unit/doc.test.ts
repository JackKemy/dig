import { describe, expect, test } from 'vitest';
import { createDocument, parseDocument, serializeDocument } from '../../src/core/doc';
import { validateDocument } from '../../src/core/validate';
import { routePipe } from '../../src/core/pipe';

describe('新しい図面', () => {
  test('物件名・平面図1枚・系統5つ（レイヤー付き）で始まる', () => {
    const d = createDocument('テスト物件');
    expect(d.format).toBe('cadmix');
    expect(d.project.name).toBe('テスト物件');
    expect(d.sheets).toHaveLength(1);
    expect(d.sheets[0]!.scale).toBe(50);
    expect(d.systems.map((s) => s.kind)).toEqual(['supply', 'hot', 'drain', 'vent', 'rain']);
    for (const s of d.systems) expect(d.layers.some((l) => l.id === s.layerId)).toBe(true);
    expect(validateDocument(d)).toEqual([]);
  });
});

describe('保存と読み込み', () => {
  test('保存して読み込むと中身が完全に一致する', () => {
    let d = createDocument('往復');
    d = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 2000 }], systemKind: 'drain', size: '75A', material: 'VP', z: 2500 }).doc;
    const back = parseDocument(serializeDocument(d));
    expect(back).toEqual(d);
  });

  test('CAD MIX の図面でないファイルは、理由つきで断る', () => {
    expect(() => parseDocument('{"hello":1}')).toThrow('CAD MIX の図面ファイルではありません');
    expect(() => parseDocument('これはJSONではない')).toThrow('ファイルが壊れているか、形が違います');
  });

  test('中身が壊れている図面は読み込まない', () => {
    let d = createDocument('壊れ');
    d = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], systemKind: 'supply', size: '20A', material: 'VP', z: 0 }).doc;
    const raw = JSON.parse(serializeDocument(d));
    const pid = Object.keys(raw.ports)[0];
    raw.ports[pid].ownerId = 'ない部材';
    expect(() => parseDocument(JSON.stringify(raw))).toThrow(/図面の中身に問題があります/);
  });
});

describe('中身の確認（validateDocument）', () => {
  test('つながりが片方だけのものを見つける', () => {
    let d = createDocument('片方');
    d = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }], systemKind: 'supply', size: '20A', material: 'VP', z: 0 }).doc;
    const linked = Object.values(d.ports).find((p) => p.connectedTo)!;
    const partner = d.ports[linked.connectedTo!]!;
    delete partner.connectedTo;
    expect(validateDocument(d).join('\n')).toMatch(/つながりが片方だけ/);
  });

  test('長さ0の管を見つける', () => {
    let d = createDocument('長さ0');
    d = routePipe(d, { points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], systemKind: 'supply', size: '20A', material: 'VP', z: 0 }).doc;
    const seg = Object.values(d.mep).find((e) => e.kind === 'segment')!;
    if (seg.kind === 'segment') seg.end = { ...seg.start };
    expect(validateDocument(d).join('\n')).toMatch(/長さが0/);
  });
});
