// M6：角度・半径・直径の寸法
import { describe, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocument } from '../../src/core/doc';
import { addEntity, drawLayerId, entityProblem, explodeDim } from '../../src/core/entities';
import { moveElements, rotateElements, copyElements } from '../../src/core/edit';
import { validateDocument } from '../../src/core/validate';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { exportJww } from '../../src/formats/jww';
import { readJww } from '../../src/formats/jww-import';
import { sheetToSvg } from '../../src/formats/print';
import { clickPoint, type ToolCtx } from '../../src/app/tools';
import type { CadmixDocument, Entity } from '../../src/core/types';

const P = (x: number, y: number) => ({ x, y });
const base = { id: 'x', layerId: 'L', sheetId: 'S' };
const label = (e: Entity) => explodeDim(e, 100).label?.text;

describe('寸法を線・円弧・文字に分ける（explodeDim）', () => {
  test('角度：直角は「90°」、45° は「45°」、小数は1けた', () => {
    expect(label({ ...base, kind: 'adim', c: P(0, 0), a: P(1000, 0), b: P(0, 1000), r: 500 })).toBe('90°');
    expect(label({ ...base, kind: 'adim', c: P(0, 0), a: P(1000, 0), b: P(1000, 1000), r: 500 })).toBe('45°');
    const t = (30.25 * Math.PI) / 180;
    expect(label({ ...base, kind: 'adim', c: P(0, 0), a: P(1000, 0), b: P(Math.cos(t), Math.sin(t)), r: 500 })).toBe('30.3°');
  });
  test('角度：弧は c を中心に a の向きから反時計回りに b の向きまで', () => {
    const { parts } = explodeDim({ ...base, kind: 'adim', c: P(0, 0), a: P(1000, 0), b: P(0, 1000), r: 500 }, 100);
    const arc = parts.find((p) => p.kind === 'arc')!;
    expect(arc).toMatchObject({ kind: 'arc', c: P(0, 0), r: 500 });
    expect((arc as { start: number }).start).toBeCloseTo(0, 9);
    expect((arc as { end: number }).end).toBeCloseTo(Math.PI / 2, 9);
  });
  test('半径は「R500」、直径は「φ1000」、線は中心から円周まで（直径は端から端まで）', () => {
    const r = explodeDim({ ...base, kind: 'rdim', c: P(0, 0), r: 500, angle: 0, diameter: false }, 100);
    expect(r.label!.text).toBe('R500');
    expect(r.parts).toEqual([expect.objectContaining({ kind: 'line', a: P(0, 0), b: P(500, 0) })]);
    const d = explodeDim({ ...base, kind: 'rdim', c: P(0, 0), r: 500, angle: 0, diameter: true }, 100);
    expect(d.label!.text).toBe('φ1000');
    expect(d.parts).toEqual([expect.objectContaining({ kind: 'line', a: P(-500, 0), b: P(500, 0) })]);
  });
  test('長さの寸法は今までどおり（線3本と長さの文字）', () => {
    const r = explodeDim({ ...base, kind: 'dim', a: P(0, 0), b: P(3000, 0), offset: 500 }, 100);
    expect(r.parts).toHaveLength(3);
    expect(r.label!.text).toBe('3000');
  });
  test('寸法でない図形はそのまま、文字なし', () => {
    const e: Entity = { ...base, kind: 'line', a: P(0, 0), b: P(1, 0) };
    expect(explodeDim(e, 100)).toEqual({ parts: [e] });
  });
});

describe('寸法の決まり', () => {
  test('半径0・頂点と同じ点・角度0は断る', () => {
    expect(entityProblem({ ...base, kind: 'rdim', c: P(0, 0), r: 0, angle: 0, diameter: false })).not.toBeNull();
    expect(entityProblem({ ...base, kind: 'adim', c: P(0, 0), a: P(0, 0), b: P(0, 1000), r: 500 })).not.toBeNull();
    expect(entityProblem({ ...base, kind: 'adim', c: P(0, 0), a: P(1000, 0), b: P(2000, 0), r: 500 })).not.toBeNull();
    expect(entityProblem({ ...base, kind: 'adim', c: P(0, 0), a: P(1000, 0), b: P(0, 1000), r: 0 })).not.toBeNull();
  });
});

const withDims = () => {
  let d = createDocument('寸法');
  const L = drawLayerId(d);
  d = addEntity(d, { kind: 'line', a: P(0, 0), b: P(3000, 0), layerId: L }).doc;
  d = addEntity(d, { kind: 'line', a: P(0, 0), b: P(0, 3000), layerId: L }).doc;
  d = addEntity(d, { kind: 'circle', c: P(5000, 1000), r: 500, layerId: L }).doc;
  d = addEntity(d, { kind: 'adim', c: P(0, 0), a: P(1000, 0), b: P(0, 1000), r: 800, layerId: L }).doc;
  d = addEntity(d, { kind: 'rdim', c: P(5000, 1000), r: 500, angle: Math.PI / 4, diameter: false, layerId: L }).doc;
  d = addEntity(d, { kind: 'rdim', c: P(5000, 1000), r: 500, angle: 0, diameter: true, layerId: L }).doc;
  return d;
};
const ids = (d: CadmixDocument, k: string) => Object.values(d.entities).filter((e) => e.kind === k).map((e) => e.id);

describe('寸法を動かす・回す・複写する', () => {
  test('移動：中心も測る点もいっしょに動く', () => {
    const d = withDims();
    const m = moveElements(d, [...ids(d, 'adim'), ...ids(d, 'rdim')], P(100, 200));
    const a = Object.values(m.entities).find((e) => e.kind === 'adim')!;
    expect(a).toMatchObject({ c: P(100, 200), a: P(1100, 200), b: P(100, 1200), r: 800 });
    const r = Object.values(m.entities).find((e) => e.kind === 'rdim')!;
    expect(r).toMatchObject({ c: P(5100, 1200) });
    expect(validateDocument(m)).toEqual([]);
  });
  test('回転：半径の寸法の向きも回る。角度の値は変わらない', () => {
    const d = withDims();
    const m = rotateElements(d, ids(d, 'rdim'), P(5000, 1000), Math.PI / 2);
    const rs = Object.values(m.entities).filter((e) => e.kind === 'rdim') as Extract<Entity, { kind: 'rdim' }>[];
    expect(rs.map((r) => r.angle).sort()).toEqual([Math.PI / 2, (3 * Math.PI) / 4].sort());
    const m2 = rotateElements(d, ids(d, 'adim'), P(0, 0), Math.PI / 6);
    expect(label(Object.values(m2.entities).find((e) => e.kind === 'adim')!)).toBe('90°');
  });
  test('複写すると寸法が増える', () => {
    const d = withDims();
    const r = copyElements(d, ids(d, 'adim'), P(0, 5000));
    expect(ids(r.doc, 'adim')).toHaveLength(2);
  });
});

describe('寸法を書き出す', () => {
  test('DXF R12・R2018：ezdxf の検査でエラー0、文字「90°」「R500」「φ1000」がある', () => {
    for (const version of ['R12', 'R2018'] as const) {
      const dxf = exportDxf(withDims(), { version });
      expect(dxf).toContain('90°'); expect(dxf).toContain('R500'); expect(dxf).toContain('φ1000');
      const dir = mkdtempSync(join(tmpdir(), 'cadmix-'));
      const file = join(dir, `dims-${version}.dxf`);
      writeFileSync(file, encodeDxf(dxf, version));
      const r = JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), file], { encoding: 'utf8' }));
      expect(r.errors).toEqual([]);
      expect(r.fixes).toEqual([]);
      expect(r.texts).toEqual(expect.arrayContaining(['90°', 'R500', 'φ1000']));
    }
  });
  test('JWW：読み戻すと寸法の文字が残る', () => {
    const r = readJww(exportJww(withDims()).bytes);
    const texts = r.items.map((i) => i.e).filter((e) => e.kind === 'text').map((e) => (e as { text: string }).text);
    expect(texts).toEqual(expect.arrayContaining(['90°', 'R500', 'φ1000']));
  });
  test('印刷の SVG にも文字が出る', () => {
    const { svg } = sheetToSvg(withDims());
    expect(svg).toContain('90°'); expect(svg).toContain('R500'); expect(svg).toContain('φ1000');
  });
});

describe('寸法の道具：角度・半径・直径', () => {
  const ctx = (doc: CadmixDocument, dimMode: ToolCtx['dimMode']): ToolCtx => ({ doc, selection: [], layerId: drawLayerId(doc), textHeight: 125, pickTol: 50, dimMode });
  const twoLines = () => {
    let d = createDocument('a');
    const L = drawLayerId(d);
    d = addEntity(d, { kind: 'line', a: P(0, 0), b: P(3000, 0), layerId: L }).doc;
    d = addEntity(d, { kind: 'line', a: P(0, 0), b: P(3000, 3000), layerId: L }).doc;
    d = addEntity(d, { kind: 'circle', c: P(5000, 0), r: 400, layerId: L }).doc;
    return d;
  };
  test('角度：2本の線をクリック→弧の位置で、45° の寸法ができる', () => {
    const d = twoLines();
    let r = clickPoint('dim', [], P(2000, 10), ctx(d, 'angle'));
    r = clickPoint('dim', r.pts, P(1500, 1510), ctx(d, 'angle'));
    expect(r.doc).toBeUndefined();
    r = clickPoint('dim', r.pts, P(1000, 300), ctx(d, 'angle'));
    const a = Object.values(r.doc!.entities).find((e) => e.kind === 'adim')!;
    expect(label(a)).toBe('45°');
    expect((a as { r: number }).r).toBeCloseTo(Math.hypot(1000, 300), 6);
  });
  test('角度：弧の位置を反対側にすると 135°（外側の角）になる', () => {
    const d = twoLines();
    let r = clickPoint('dim', [], P(2000, 10), ctx(d, 'angle'));
    r = clickPoint('dim', r.pts, P(1500, 1510), ctx(d, 'angle'));
    r = clickPoint('dim', r.pts, P(-500, 1000), ctx(d, 'angle'));
    expect(label(Object.values(r.doc!.entities).find((e) => e.kind === 'adim')!)).toBe('135°');
  });
  test('角度：線のない所をクリックすると断る。平行な2本も断る', () => {
    const d = twoLines();
    expect(clickPoint('dim', [], P(9000, 9000), ctx(d, 'angle')).error).toBe(true);
    let p = createDocument('b');
    const L = drawLayerId(p);
    p = addEntity(p, { kind: 'line', a: P(0, 0), b: P(3000, 0), layerId: L }).doc;
    p = addEntity(p, { kind: 'line', a: P(0, 500), b: P(3000, 500), layerId: L }).doc;
    let r = clickPoint('dim', [], P(1000, 0), ctx(p, 'angle'));
    r = clickPoint('dim', r.pts, P(1000, 500), ctx(p, 'angle'));
    expect(r.error).toBe(true);
    expect(r.message).toContain('平行');
  });
  test('半径・直径：円をクリック→引き出す向き', () => {
    const d = twoLines();
    let r = clickPoint('dim', [], P(5400, 5), ctx(d, 'radius'));
    r = clickPoint('dim', r.pts, P(5000, 1000), ctx(d, 'radius'));
    const e = Object.values(r.doc!.entities).find((x) => x.kind === 'rdim')!;
    expect(e).toMatchObject({ c: P(5000, 0), r: 400, diameter: false });
    expect((e as { angle: number }).angle).toBeCloseTo(Math.PI / 2, 9);
    let q = clickPoint('dim', [], P(5400, 5), ctx(d, 'diameter'));
    q = clickPoint('dim', q.pts, P(6000, 0), ctx(d, 'diameter'));
    expect(label(Object.values(q.doc!.entities).find((x) => x.kind === 'rdim')!)).toBe('φ800');
  });
  test('半径：円・円弧でない所をクリックすると断る', () => {
    const r = clickPoint('dim', [], P(1500, 0), ctx(twoLines(), 'radius'));
    expect(r.error).toBe(true);
  });
});
