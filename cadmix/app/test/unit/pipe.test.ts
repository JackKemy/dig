import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { checkCorner, connectedRun, isRiser, routePipe, setProps, RouteError } from '../../src/core/pipe';
import { computeTakeoff } from '../../src/core/takeoff';
import { validateDocument } from '../../src/core/validate';
import type { Fitting, PipeSegment } from '../../src/core/types';

const segs = (d: ReturnType<typeof createDocument>) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const fits = (d: ReturnType<typeof createDocument>) => Object.values(d.mep).filter((e): e is Fitting => e.kind === 'fitting');
const base = { systemKind: 'drain' as const, size: '75A', material: 'VP', z: 2500 };

describe('配管を描く（routePipe）', () => {
  test('2点で直管が1本、両端に接続口', () => {
    const { doc, ids } = routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] });
    expect(segs(doc)).toHaveLength(1);
    expect(fits(doc)).toHaveLength(0);
    const s = segs(doc)[0]!;
    expect(s.start).toEqual({ x: 0, y: 0, z: 2500 });
    expect(s.end).toEqual({ x: 3000, y: 0, z: 2500 });
    expect(s.size).toBe('75A');
    expect(doc.systems.find((x) => x.id === s.systemId)!.kind).toBe('drain');
    expect(ids).toContain(s.id);
    expect(validateDocument(doc)).toEqual([]);
  });

  test('90°の曲がり角にエルボ90°が自動で入り、管とつながる', () => {
    const { doc } = routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }] });
    expect(segs(doc)).toHaveLength(2);
    const f = fits(doc);
    expect(f).toHaveLength(1);
    expect(f[0]!.type).toBe('elbow90');
    expect(f[0]!.at).toEqual({ x: 3000, y: 0, z: 2500 });
    expect(f[0]!.sizes).toEqual(['75A']);
    for (const pid of f[0]!.portIds) {
      const p = doc.ports[pid]!;
      expect(p.connectedTo).toBeDefined();
      expect(doc.ports[p.connectedTo!]!.connectedTo).toBe(pid);
    }
    expect(validateDocument(doc)).toEqual([]);
  });

  test('45°の曲がり角はエルボ45°', () => {
    const { doc } = routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 2000, y: 1000 }] });
    expect(fits(doc).map((f) => f.type)).toEqual(['elbow45']);
  });

  test('一直線の途中の点は消して、1本の管にまとめる', () => {
    const { doc } = routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 2500, y: 0 }] });
    expect(segs(doc)).toHaveLength(1);
    expect(segs(doc)[0]!.end.x).toBe(2500);
    expect(fits(doc)).toHaveLength(0);
  });

  test('同じ点が続いたら1つにまとめる', () => {
    const { doc } = routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1000, y: 0 }] });
    expect(segs(doc)).toHaveLength(1);
  });

  test('45°・90°以外の角度は理由つきで断り、図面は変えない', () => {
    const d0 = createDocument('a');
    expect(() => routePipe(d0, { ...base, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1500, y: 2000 }] }))
      .toThrow(new RouteError('曲がり角は 45° か 90° にしてください（今は 76°）'));
    expect(Object.keys(d0.mep)).toHaveLength(0);
  });

  test('折り返し（180°）も断る', () => {
    expect(() => routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 500, y: 0 }] }))
      .toThrow(RouteError);
  });

  test('点が1つ（長さがない）なら断る', () => {
    expect(() => routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] }))
      .toThrow('2つ以上の違う点が必要です');
  });

  test('元の図面は書き換えない（元に戻すのため）', () => {
    const d0 = createDocument('a');
    routePipe(d0, { ...base, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] });
    expect(Object.keys(d0.mep)).toHaveLength(0);
  });
});

describe('つながり全体（connectedRun）', () => {
  test('管1本から、つながった管と継手を全部たどる', () => {
    const { doc } = routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 2000, y: 1000 }] });
    const first = segs(doc)[0]!;
    expect(connectedRun(doc, first.id).size).toBe(5); // 管3本＋エルボ2個
  });
});

describe('属性を変える（setProps）', () => {
  const route = () => routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }] }).doc;

  test('つながった管を全部 100A にすると、間のエルボも 100A になる', () => {
    const d = route();
    const out = setProps(d, segs(d).map((s) => s.id), { size: '100A' });
    expect(segs(out).every((s) => s.size === '100A')).toBe(true);
    expect(fits(out)[0]!.sizes).toEqual(['100A']);
    expect(Object.values(out.ports).every((p) => p.size === '100A')).toBe(true);
    expect(validateDocument(out)).toEqual([]);
  });

  test('エルボの片側だけ管径を変えると異径エルボ（100A×75A）', () => {
    const d = route();
    const out = setProps(d, [segs(d)[0]!.id], { size: '100A' });
    expect(fits(out)[0]!.sizes).toEqual(['100A', '75A']);
    expect(fits(out)[0]!.portIds.map((p) => out.ports[p]!.size).sort()).toEqual(['100A', '75A']);
    expect(validateDocument(out)).toEqual([]);
  });

  const straight = () => {
    let d = routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] }).doc;
    d = routePipe(d, { ...base, points: [{ x: 1000, y: 0 }, { x: 2000, y: 0 }] }).doc; // 継手なしでまっすぐつながる
    return d;
  };

  test('まっすぐ続く2本の片方の管径を変えるとレジューサが入る', () => {
    const d = straight();
    expect(fits(d)).toHaveLength(0);
    const out = setProps(d, [segs(d).find((s) => s.start.x === 1000)!.id], { size: '50A' });
    expect(fits(out).map((f) => [f.type, f.sizes, f.at])).toEqual([['reducer', ['75A', '50A'], { x: 1000, y: 0, z: 2500 }]]);
    expect(validateDocument(out)).toEqual([]);
  });

  test('元の管径に戻すとレジューサが消える', () => {
    const d = straight();
    const id = segs(d).find((s) => s.start.x === 1000)!.id;
    const out = setProps(setProps(d, [id], { size: '50A' }), [id], { size: '75A' });
    expect(fits(out)).toHaveLength(0);
    expect(validateDocument(out)).toEqual([]);
  });

  test('両方を一度に変えると、レジューサは入らない', () => {
    const d = straight();
    const out = setProps(d, segs(d).map((s) => s.id), { size: '100A' });
    expect(fits(out)).toHaveLength(0);
  });

  test('チーズの枝の管径を変えると、チーズの管径も変わる', () => {
    let d = routePipe(createDocument('a'), { ...base, size: '100A', points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }] }).doc;
    d = routePipe(d, { ...base, size: '100A', points: [{ x: 3000, y: 0 }, { x: 3000, y: 2000 }] }).doc;
    expect(fits(d)[0]!.sizes).toEqual(['100A']);
    const out = setProps(d, [segs(d).find((s) => s.end.y === 2000)!.id], { size: '50A' });
    expect(fits(out)[0]!.sizes).toEqual(['100A', '50A']);
    expect(validateDocument(out)).toEqual([]);
  });

  test('系統を変えると、つながり全体の系統が変わる', () => {
    const d = route();
    const out = setProps(d, [segs(d)[0]!.id], { systemKind: 'vent' });
    const vent = out.systems.find((x) => x.kind === 'vent')!.id;
    expect(Object.values(out.mep).every((e) => e.systemId === vent)).toBe(true);
    expect(validateDocument(out)).toEqual([]);
  });

  test('立て管のあるつながりの高さを変えても、立て管の長さは保つ', () => {
    const d = routePipe(createDocument('a'), { ...base, z: 0, points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 0, z: 2000 }, { x: 1000, y: 1000 }] }).doc;
    const low = segs(d).find((s) => s.start.x === 0)!;
    const out = setProps(d, [low.id], { z: -300 });
    const riser = segs(out).find(isRiser)!;
    expect([riser.start.z, riser.end.z]).toEqual([-300, 1700]);
    expect(validateDocument(out)).toEqual([]);
  });

  test('材質を変えると、つながったエルボの材質もそろう', () => {
    const d = route();
    const out = setProps(d, segs(d).map((s) => s.id), { material: 'HIVP' });
    expect(fits(out)[0]!.material).toBe('HIVP');
  });

  test('高さはつながり全体に入る', () => {
    const d = route();
    const out = setProps(d, [segs(d)[0]!.id], { z: 3000 });
    expect(segs(out).every((s) => s.start.z === 3000 && s.end.z === 3000)).toBe(true);
    expect(fits(out)[0]!.at.z).toBe(3000);
    expect(Object.values(out.ports).every((p) => p.at.z === 3000)).toBe(true);
    expect(validateDocument(out)).toEqual([]);
  });

  test('知らない管径は断る', () => {
    const d = route();
    expect(() => setProps(d, [segs(d)[0]!.id], { size: '999A' })).toThrow('使えない管径です：999A');
  });
});

describe('曲がり角を1つだけ確かめる（checkCorner）', () => {
  test('90°・45°・まっすぐは問題なし', () => {
    expect(checkCorner({ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 500 })).toBeNull();
    expect(checkCorner({ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 2000, y: 1000 })).toBeNull();
    expect(checkCorner({ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 3000, y: 0 })).toBeNull();
  });
  test('それ以外は理由の文', () => {
    expect(checkCorner({ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1500, y: 2000 })).toBe('曲がり角は 45° か 90° にしてください（今は 76°）');
  });
});

describe('立て管（高さの違う点を縦につなぐ）', () => {
  const riserRoute = () => routePipe(createDocument('a'), {
    systemKind: 'drain', size: '75A', material: 'VP', z: 0,
    points: [{ x: 0, y: 0, z: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 0, z: 2500 }, { x: 3000, y: 2000 }],
  });

  test('高さの違う点で立て管ができ、上下にエルボ90°が入る', () => {
    const { doc } = riserRoute();
    expect(segs(doc)).toHaveLength(3);
    const risers = segs(doc).filter(isRiser);
    expect(risers).toHaveLength(1);
    expect(risers[0]!.start).toEqual({ x: 3000, y: 0, z: 0 });
    expect(risers[0]!.end).toEqual({ x: 3000, y: 0, z: 2500 });
    expect(fits(doc).map((f) => f.type)).toEqual(['elbow90', 'elbow90']);
    expect(fits(doc).map((f) => f.at.z).sort((a, b) => a - b)).toEqual([0, 2500]);
    // z を書いていない点は、前の点の高さを引き継ぐ
    expect(segs(doc).find((s) => s.start.y === 0 && s.end.y === 2000)!.start.z).toBe(2500);
    expect(validateDocument(doc)).toEqual([]);
    expect(computeTakeoff(doc).find((r) => r.kind === '直管')!.qty).toBe(7.5);
  });

  test('始まりの点で立て管だけ描ける', () => {
    const { doc } = routePipe(createDocument('a'), { ...base, z: 0, points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 3000 }] });
    expect(segs(doc)).toHaveLength(1);
    expect(isRiser(segs(doc)[0]!)).toBe(true);
    expect(fits(doc)).toHaveLength(0);
  });

  test('上がってすぐ下がる（折り返し）は理由を出して断る', () => {
    expect(() => routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 3000 }, { x: 0, y: 0, z: 1000 }] }))
      .toThrow(/曲がり角/);
  });

  test('斜めに上がる管は描けない', () => {
    expect(() => routePipe(createDocument('a'), { ...base, points: [{ x: 0, y: 0, z: 0 }, { x: 1000, y: 0, z: 500 }] }))
      .toThrow(/斜め/);
  });

  test('画面の確認（checkCorner）も高さを見る：水平→立て管は 90°でよい', () => {
    expect(checkCorner({ x: 0, y: 0, z: 0 }, { x: 1000, y: 0, z: 0 }, { x: 1000, y: 0, z: 2000 })).toBeNull();
    expect(checkCorner({ x: 0, y: 0, z: 0 }, { x: 1000, y: 0, z: 0 }, { x: 2000, y: 500, z: 0 })).toMatch(/27°/);
  });
});
