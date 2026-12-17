import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe, RouteError, type RouteInput } from '../../src/core/pipe';
import { validateDocument } from '../../src/core/validate';
import { computeTakeoff } from '../../src/core/takeoff';
import type { CadmixDocument, Fitting, PipeSegment } from '../../src/core/types';
import { deepFreeze } from './freeze';
import { toiletDrain } from './helpers/sites';
import { checkConnections } from '../../src/core/check';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { openCadmixDxf } from '../../src/formats/dxf-restore';

const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const fits = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is Fitting => e.kind === 'fitting');
const P = (x: number, y: number) => ({ x, y });
const drain = (points: RouteInput['points'], size = '100A', z = 0): Omit<RouteInput, 'points'> & { points: RouteInput['points'] } =>
  ({ systemKind: 'drain', size, material: 'VP', z, points });
/** 本管 100A：(0,0)→(6000,0) */
const main = (z = 0) => routePipe(createDocument('枝'), drain([P(0, 0), P(6000, 0)], '100A', z)).doc;
const neighbors = (d: CadmixDocument, f: Fitting) => f.portIds.map((pid) => d.ports[d.ports[pid]!.connectedTo!]?.ownerId);

describe('管の途中から枝を出す', () => {
  test('管の途中から 90° で出すとチーズが入り、本管は2本に分かれる', () => {
    const r = routePipe(main(), drain([P(3000, 0), P(3000, 2000)], '75A'));
    expect(segs(r.doc)).toHaveLength(3);
    expect(fits(r.doc)).toHaveLength(1);
    const tee = fits(r.doc)[0]!;
    expect(tee.type).toBe('tee');
    expect(tee.sizes).toEqual(['100A', '75A']);
    expect(tee.at).toEqual({ x: 3000, y: 0, z: 0 });
    expect(neighbors(r.doc, tee).every(Boolean)).toBe(true);
    const mains = segs(r.doc).filter((s) => s.size === '100A').map((s) => [s.start.x, s.end.x].sort((a, b) => a - b));
    expect(mains.sort((a, b) => a[0]! - b[0]!)).toEqual([[0, 3000], [3000, 6000]]);
    expect(r.attached).toEqual([{ end: 'start', type: 'tee', sizes: ['100A', '75A'] }]);
    expect(validateDocument(r.doc)).toEqual([]);
    expect(computeTakeoff(r.doc).find((x) => x.kind === 'チーズ')).toMatchObject({ size: '100A×75A', qty: 1 });
  });

  test('45° で出すと Y 管', () => {
    const r = routePipe(main(), drain([P(3000, 0), P(4000, 1000)], '75A'));
    expect(fits(r.doc).map((f) => f.type)).toEqual(['wye']);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('60° は理由を出して断り、図面は変わらない', () => {
    const d = deepFreeze(main());
    expect(() => routePipe(d, drain([P(3000, 0), P(4000, 1732)], '75A'))).toThrow('枝は 45° か 90° で出してください（今は 60°）');
  });

  test('終わりの点が管の途中でもチーズが入る', () => {
    const r = routePipe(main(), drain([P(3000, 2000), P(3000, 0)], '75A'));
    expect(fits(r.doc).map((f) => f.type)).toEqual(['tee']);
    expect(r.attached).toEqual([{ end: 'end', type: 'tee', sizes: ['100A', '75A'] }]);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('つなぐと、新しい管の高さは本管に合わせる', () => {
    const r = routePipe(main(2500), drain([P(3000, 0), P(3000, 2000)], '75A', 0));
    const branch = segs(r.doc).find((s) => s.size === '75A')!;
    expect(branch.start.z).toBe(2500);
    expect(branch.end.z).toBe(2500);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('立て管の途中（高さの間）から横に出すとチーズ', () => {
    let d = routePipe(createDocument('a'), drain([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 3000 }])).doc;
    const r = routePipe(d, drain([{ x: 0, y: 0, z: 1000 }, P(2000, 0)], '50A'));
    expect(fits(r.doc).map((f) => f.type)).toEqual(['tee']);
    expect(fits(r.doc)[0]!.at).toEqual({ x: 0, y: 0, z: 1000 });
    expect(segs(r.doc)).toHaveLength(3);
    expect(validateDocument(r.doc)).toEqual([]);
    d = r.doc;
  });
});

describe('つながっていない管の端につなぐ', () => {
  test('同じ管径でまっすぐ続けると、継手なしでつながる', () => {
    const r = routePipe(main(), drain([P(6000, 0), P(8000, 0)]));
    expect(fits(r.doc)).toHaveLength(0);
    const a = segs(r.doc).find((s) => s.end.x === 6000)!, b = segs(r.doc).find((s) => s.start.x === 6000)!;
    expect(r.doc.ports[a.portIds[1]]!.connectedTo).toBe(b.portIds[0]);
    expect(r.attached).toEqual([{ end: 'start' }]);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('管径が違えばレジューサ', () => {
    const r = routePipe(main(), drain([P(8000, 0), P(6000, 0)], '75A'));
    expect(fits(r.doc).map((f) => [f.type, f.sizes])).toEqual([['reducer', ['100A', '75A']]]);
    expect(validateDocument(r.doc)).toEqual([]);
    expect(computeTakeoff(r.doc).find((x) => x.kind === 'レジューサ')).toMatchObject({ size: '100A×75A', qty: 1 });
  });

  test('曲がればエルボ', () => {
    const r = routePipe(main(), drain([P(6000, 0), P(6000, -1500)]));
    expect(fits(r.doc).map((f) => f.type)).toEqual(['elbow90']);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('管径が違って 90° に曲がる時は、異径エルボ（100A×75A）が入る（M6）', () => {
    const r = routePipe(main(), drain([P(6000, 0), P(6000, -1500)], '75A'));
    const f = fits(r.doc);
    expect(f.map((x) => x.type)).toEqual(['elbow90']);
    expect(f[0]!.sizes).toEqual(['100A', '75A']);
    // 口の管径が、つながる管とそれぞれ合う
    for (const pid of f[0]!.portIds) {
      const p = r.doc.ports[pid]!;
      const other = r.doc.ports[p.connectedTo!]!;
      expect(p.size).toBe(other.size);
    }
    expect(validateDocument(r.doc)).toEqual([]);
    expect(checkConnections(r.doc).filter((x) => x.level === 'danger')).toEqual([]);
    const fitRows = computeTakeoff(r.doc).filter((row) => row.unit === '個');
    expect(fitRows).toEqual([expect.objectContaining({ kind: 'エルボ 90°', size: '100A×75A', qty: 1 })]);
  });

  test('管径が違って 45° に曲がる時も、異径エルボ 45°', () => {
    const r = routePipe(main(), drain([P(6000, 0), P(7000, -1000)], '75A'));
    expect(fits(r.doc).map((f) => [f.type, f.sizes])).toEqual([['elbow45', ['100A', '75A']]]);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('細い管から太い管へ曲がっても、管径は太い順', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(3000, 0)], '75A')).doc;
    const r = routePipe(d, drain([P(3000, 0), P(3000, 2000)], '100A'));
    expect(fits(r.doc)[0]!.sizes).toEqual(['100A', '75A']);
  });

  test('立て管の上の端から横に出すとエルボ', () => {
    const d = routePipe(createDocument('a'), drain([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 3000 }])).doc;
    const r = routePipe(d, drain([P(0, 0), P(2000, 0)], '100A', 0));
    // 下の端（z=0）も上の端（z=3000）もあいているので、高さが近い下の端につなぐ
    expect(fits(r.doc).map((f) => [f.type, f.at.z])).toEqual([['elbow90', 0]]);
    const r2 = routePipe(d, drain([P(0, 0), P(2000, 0)], '100A', 3200)); // 上の端より上 → 近い上の端
    expect(fits(r2.doc).map((f) => [f.type, f.at.z])).toEqual([['elbow90', 3000]]);
    expect(segs(r2.doc).find((s) => s.end.x === 2000)!.end.z).toBe(3000);
    expect(validateDocument(r2.doc)).toEqual([]);
  });

  test('両端とも既存の管につなげる（2本の管の間を結ぶ）', () => {
    let d = main();
    d = routePipe(d, drain([P(0, 3000), P(6000, 3000)])).doc;
    const r = routePipe(d, drain([P(3000, 0), P(3000, 3000)], '75A'));
    expect(fits(r.doc).map((f) => f.type)).toEqual(['tee', 'tee']);
    expect(validateDocument(r.doc)).toEqual([]);
  });
});

describe('つなげない時', () => {
  test('エルボの位置から描き始めると理由を出して断る', () => {
    const d = deepFreeze(routePipe(createDocument('a'), drain([P(0, 0), P(3000, 0), P(3000, 2000)])).doc);
    expect(() => routePipe(d, drain([P(3000, 0), P(5000, 0)]))).toThrow('継手の位置にはつなげません（管の途中か、つながっていない管の端につないでください）');
    expect(() => routePipe(d, drain([P(3000, 0), P(5000, 0)]))).toThrow(RouteError);
  });

  test('ほかの系統の管の上から描いても、つながらない', () => {
    const d = deepFreeze(main());
    const r = routePipe(d, { systemKind: 'supply', size: '20A', material: 'VP', z: 0, points: [P(3000, 0), P(3000, 2000)] });
    expect(fits(r.doc)).toHaveLength(0);
    for (const s of segs(d)) expect(r.doc.mep[s.id]).toBe(s);
    expect(r.attached).toEqual([]);
  });

  test('両端の高さが合わない時は理由を出す', () => {
    let d = main(0);
    d = routePipe(d, drain([P(0, 3000), P(6000, 3000)], '100A', 1000)).doc;
    expect(() => routePipe(d, drain([P(3000, 0), P(3000, 3000)], '75A'))).toThrow(/高さが合いません/);
  });
});

describe('見直しで見つかった点（高さ）', () => {
  test('既存の管のあいた端から、立て管だけを描ける', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(1000, 0)])).doc;
    const r = routePipe(d, drain([P(0, 0), { x: 0, y: 0, z: 3000 }]));
    expect(fits(r.doc).map((f) => f.type)).toEqual(['elbow90']);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('既存の管の途中から、立て管を上にも下にも描ける（チーズ）', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(1000, 0)])).doc;
    for (const z of [3000, -2000]) {
      const r = routePipe(d, drain([P(500, 0), { x: 500, y: 0, z }]));
      expect(fits(r.doc).map((f) => f.type)).toEqual(['tee']);
      expect(validateDocument(r.doc)).toEqual([]);
    }
  });

  test('打った高さ（z）は、つないでもずらさない', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(1000, 0)], '100A', -300)).doc;
    const r = routePipe(d, drain([P(1000, 0), { x: 1000, y: 0, z: 2500 }, P(1000, 2000)], '100A', 0));
    const riser = segs(r.doc).find((s) => s.start.x === 1000 && s.end.x === 1000 && s.end.y === 0)!;
    expect([riser.start.z, riser.end.z]).toEqual([-300, 2500]);
    expect(segs(r.doc).find((s) => s.end.y === 2000)!.end.z).toBe(2500);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('エルボの高さで描き始めると、ほかの高さにあいた端があっても断る', () => {
    // 立て管 (0,0) z0→3000、上にエルボ、下の端はあいている
    const d = deepFreeze(routePipe(createDocument('a'), drain([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 3000 }, P(2000, 0)])).doc);
    expect(() => routePipe(d, drain([{ x: 0, y: 0, z: 3000 }, P(0, 2000)]))).toThrow('継手の位置にはつなげません');
  });

  test('高さが合わない時の文は、本当の高さを出す', () => {
    let d = main(0);
    d = routePipe(d, drain([P(0, 3000), P(6000, 3000)], '100A', 1000)).doc;
    expect(() => routePipe(d, drain([P(3000, 0), P(3000, 3000)], '75A'))).toThrow('両端の高さが合いません（終わりの点 FL+0・つなぐ管 FL+1000）');
  });
  test('高さを合わせると点が1つになる時は、理由を出す（落ちない）', () => {
    const d = routePipe(createDocument('a'), drain([P(0, 0), P(1000, 0)], '100A', -300)).doc;
    expect(() => routePipe(d, drain([P(0, 0), { x: 0, y: 0, z: -300 }]))).toThrow('2つ以上の違う点が必要です');
  });
});

describe('勾配の付いた管の端から続ける', () => {
  // 便所の排水の出口 (0,0) は勾配 1/100 の本管の端。そこから平らな管を続ける
  test('出口からまっすぐ続けると、継手なしでつながる（勾配の分の傾きは、まっすぐとみなす）', () => {
    const d0 = toiletDrain();
    const r = routePipe(d0, drain([P(0, 0), P(-1000, 0)]));
    expect(fits(r.doc)).toHaveLength(fits(d0).length);
    expect(r.attached).toEqual([{ end: 'start' }]);
    expect(validateDocument(r.doc)).toEqual([]);
    expect(checkConnections(r.doc).filter((c) => c.level === 'danger')).toEqual([]);
  });
  test('出口から管径を変えてまっすぐ続けると、レジューサが入る', () => {
    const r = routePipe(toiletDrain(), drain([P(0, 0), P(-1000, 0)], '125A'));
    expect(r.attached[0]).toMatchObject({ type: 'reducer', sizes: ['125A', '100A'] });
  });
  test('出口から 90° に曲げて続けると、エルボが入る', () => {
    const r = routePipe(toiletDrain(), drain([P(0, 0), P(0, -1000)]));
    expect(r.attached[0]).toMatchObject({ type: 'elbow90' });
  });
  test('続けた図面を DXF に出して戻しても、つながりが同じ', () => {
    const d = routePipe(toiletDrain(), drain([P(0, 0), P(-1000, 0)])).doc;
    const back = openCadmixDxf(encodeDxf(exportDxf(d)), 'a.dxf');
    expect(back.report.unconnected).toBe(0);
    expect(back.report.links).toBe(Object.values(d.ports).filter((p) => p.connectedTo).length / 2);
  });
  test('急な傾き（立て管に近い斜めの管）は、まっすぐとみなさない', () => {
    let d = routePipe(createDocument('斜め'), drain([P(0, 0), P(1000, 0)])).doc;
    // 端を 300 持ち上げた斜めの管（1/3.3）にする
    const seg = segs(d)[0]!;
    d = { ...d, mep: { ...d.mep, [seg.id]: { ...seg, end: { ...seg.end, z: 300 } } }, ports: { ...d.ports, [seg.portIds[1]]: { ...d.ports[seg.portIds[1]]!, at: { x: 1000, y: 0, z: 300 } } } };
    expect(() => routePipe(d, drain([{ x: 1000, y: 0, z: 300 }, { x: 2000, y: 0, z: 300 }]))).toThrow(RouteError);
  });
});
