import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe, type RouteInput } from '../../src/core/pipe';
import { applySlope, findOutlet, invertAt, pipeLabel, slopeOf } from '../../src/core/slope';
import { validateDocument } from '../../src/core/validate';
import type { CadmixDocument, PipeSegment } from '../../src/core/types';
import { deepFreeze } from './freeze';

const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const P = (x: number, y: number) => ({ x, y });
const drain = (points: RouteInput['points'], size: string, systemKind: RouteInput['systemKind'] = 'drain'): RouteInput => ({ systemKind, size, material: 'VP', z: 0, points });
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);
/** 出口（x=0, y=0 の端）を探して勾配をつける */
const slopeFromOrigin = (d: CadmixDocument, invert: number, opts?: { slope?: number }) => applySlope(d, findOutlet(d, P(0, 0), 1)!, invert, opts);

describe('排水の勾配と管底高（applySlope）', () => {
  test('出口 FL-300 から 75A を 3000 ミリ上流へ：上流の管底は FL-270', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(3000, 0)], '75A')).doc;
    const r = slopeFromOrigin(d, -300);
    const s = segs(r.doc)[0]!;
    expect(r.count).toBe(1);
    near(invertAt(s, 0), -300);
    near(invertAt(s, 1), -270);
    near(slopeOf(s), 1 / 100);
    expect(pipeLabel(s, 'D')).toBe('D 75A 1/100');
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('50A は 1/50', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(2000, 0)], '50A')).doc;
    const s = segs(slopeFromOrigin(d, -300).doc)[0]!;
    near(invertAt(s, 1), -260);
  });

  test('opts.slope で 1/200 にできる', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(2000, 0)], '100A')).doc;
    const s = segs(slopeFromOrigin(d, -300, { slope: 1 / 200 }).doc)[0]!;
    near(invertAt(s, 1), -290);
  });

  test('出口が管の終わりの端でもよい（向きを問わない）', () => {
    const d = routePipe(createDocument('a'), drain([P(3000, 0), P(0, 0)], '75A')).doc;
    const s = segs(slopeFromOrigin(d, -300).doc)[0]!;
    near(invertAt(s, 1), -300);
    near(invertAt(s, 0), -270);
  });

  test('枝分かれ（チーズ）の先も上流として上がる（中心の高さが続く）', () => {
    let d = routePipe(createDocument('a'), drain([P(0, 0), P(6000, 0)], '100A')).doc;
    d = routePipe(d, drain([P(3000, 0), P(3000, 2000)], '75A')).doc;
    const r = slopeFromOrigin(d, -300);
    expect(r.count).toBe(3);
    const branch = segs(r.doc).find((s) => s.size === '75A')!;
    // 本管の中心：-300 + 57 = -243 → 3000mm で +30 → -213。枝は中心 -213 から 2000mm で +20 → 中心 -193、管底 -193 - 44.5
    near(branch.end.z, -193);
    near(invertAt(branch, 1), -237.5);
    const tee = Object.values(r.doc.mep).find((e) => e.kind === 'fitting')!;
    near(tee.kind === 'fitting' ? tee.at.z : NaN, -213);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('立て管は長さを保って一緒に上がる', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(3000, 0), { x: 3000, y: 0, z: 1000 }, P(3000, 2000)], '100A')).doc;
    const r = slopeFromOrigin(d, -500);
    const rs = segs(r.doc).find((s) => s.start.x === 3000 && s.end.x === 3000 && s.start.y === 0 && s.end.y === 0)!;
    near(Math.min(rs.start.z, rs.end.z), -413);
    near(Math.max(rs.start.z, rs.end.z), 587);
    const top = segs(r.doc).find((s) => s.end.y === 2000)!;
    near(top.end.z, 607);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('輪になった配管は断り、図面は変わらない', () => {
    let d = routePipe(createDocument('a'), drain([P(0, 0), P(6000, 0)], '100A')).doc;
    d = routePipe(d, drain([P(1000, 0), P(1000, 2000), P(5000, 2000), P(5000, 0)], '100A')).doc;
    d = deepFreeze(d);
    expect(() => slopeFromOrigin(d, -300)).toThrow('配管が輪になっているので、勾配をつけられません');
  });

  test('給水の管は断る', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(3000, 0)], '20A', 'supply')).doc;
    const seg = segs(d)[0]!;
    expect(() => applySlope(d, { segmentId: seg.id, end: 0 }, -300)).toThrow('勾配は排水・雨水の管につけます');
  });

  test('つながっている端を出口にすると断る', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(3000, 0), P(3000, 2000)], '75A')).doc;
    const seg = segs(d).find((s) => s.start.x === 0)!;
    expect(() => applySlope(d, { segmentId: seg.id, end: 1 }, -300)).toThrow('出口は、何もつながっていない管の端を選んでください');
  });

  test('findOutlet：近くのあいた排水の端だけを見つける', () => {
    let d = routePipe(createDocument('a'), drain([P(0, 0), P(3000, 0)], '75A')).doc;
    d = routePipe(d, drain([P(0, 500), P(3000, 500)], '20A', 'supply')).doc;
    expect(findOutlet(d, P(20, 10), 50)).toMatchObject({ end: 0 });
    expect(findOutlet(d, P(20, 510), 50)).toBeNull();
    expect(findOutlet(d, P(1500, 0), 50)).toBeNull();
  });
});
