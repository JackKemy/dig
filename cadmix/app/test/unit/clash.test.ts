import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe, type RouteInput } from '../../src/core/pipe';
import { CLASH_CLEARANCE, clashText, findClashes, segmentDistance } from '../../src/core/clash';
import type { CadmixDocument, PipeSegment, Vec3 } from '../../src/core/types';
import { mixedSite, toiletDrain } from './helpers/sites';

const P = (x: number, y: number, z?: number) => (z === undefined ? { x, y } : { x, y, z });
const R = (points: RouteInput['points'], size: string, systemKind: RouteInput['systemKind'], z = 0): RouteInput => ({ systemKind, size, material: 'VP', z, points });
const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const drainMain = () => routePipe(createDocument('a'), R([P(0, 0), P(4000, 0)], '100A', 'drain')).doc;

describe('2本の線分の3次元の距離（segmentDistance）', () => {
  test('ねじれの位置で交差：高さの差がそのまま距離', () => {
    const r = segmentDistance({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 5, y: -5, z: 3 }, { x: 5, y: 5, z: 3 });
    expect(r.d).toBeCloseTo(3);
    expect(r.pa).toMatchObject({ x: 5, y: 0, z: 0 });
    expect(r.pb).toMatchObject({ x: 5, y: 0, z: 3 });
  });
  test('平行：端どうしの重なりの所で測る', () => {
    expect(segmentDistance({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 5, y: 4, z: 0 }, { x: 20, y: 4, z: 0 }).d).toBeCloseTo(4);
  });
  test('離れた線分：端と端', () => {
    expect(segmentDistance({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 13, y: 4, z: 0 }, { x: 20, y: 4, z: 0 }).d).toBeCloseTo(5);
  });
  test('点の長さの線分（長さ 0）でも測れる', () => {
    expect(segmentDistance({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }, { x: 3, y: 4, z: 0 }).d).toBeCloseTo(5);
  });
});

describe('干渉チェック（findClashes）', () => {
  test('同じ高さで交差する排水 100A と給水 20A は重なり（70 mm）', () => {
    const d = routePipe(drainMain(), R([P(2000, -1000), P(2000, 1000)], '20A', 'supply')).doc;
    const cs = findClashes(d);
    expect(cs).toHaveLength(1);
    const c = cs[0]!;
    const drain = segs(d).find((s) => s.size === '100A')!, supply = segs(d).find((s) => s.size === '20A')!;
    expect(c).toMatchObject({ level: 'danger', a: drain.id, b: supply.id, systems: [drain.systemId, supply.systemId] });
    expect(c.overlap).toBeCloseTo(70); // (114 + 26) / 2 − 0
    expect(c.at.x).toBeCloseTo(2000); expect(c.at.y).toBeCloseTo(0); expect(c.at.z).toBeCloseTo(0);
    expect(clashText(d, c).title).toBe('排水 100A と 給水 20A が 70 mm 重なっています');
  });

  test('高さが大きく違う交差は干渉しない', () => {
    const d = routePipe(drainMain(), R([P(2000, -1000), P(2000, 1000)], '20A', 'supply', 1000)).doc;
    expect(findClashes(d)).toEqual([]);
  });

  test('外径どうしのすき間が決まりより狭いと「近すぎ」の注意（すき間 5 mm）', () => {
    const d = routePipe(drainMain(), R([P(2000, -1000), P(2000, 1000)], '20A', 'supply', 75)).doc;
    const cs = findClashes(d);
    expect(cs).toHaveLength(1);
    expect(cs[0]!.level).toBe('warning');
    expect(cs[0]!.overlap).toBeCloseTo(-5);
    expect(clashText(d, cs[0]!).title).toBe(`排水 100A と 給水 20A のすき間が 5 mm しかありません（${CLASH_CLEARANCE} mm 以上あけてください）`);
    // すき間の決まりを 0 にすると、触れていなければ出さない
    expect(findClashes(d, { clearance: 0 })).toEqual([]);
  });

  test('平行に近すぎる管（中心の間 20 mm の給水 20A 2本）は重なり', () => {
    let d = routePipe(createDocument('a'), R([P(0, 0), P(3000, 0)], '20A', 'supply')).doc;
    d = routePipe(d, R([P(500, 20), P(3500, 20)], '20A', 'supply')).doc;
    const cs = findClashes(d);
    expect(cs).toHaveLength(1);
    expect(cs[0]!.level).toBe('danger');
    expect(cs[0]!.overlap).toBeCloseTo(6);
    expect(cs[0]!.at.y).toBeCloseTo(10);
  });

  test('横管を突き抜ける立て管は重なり', () => {
    const d = routePipe(drainMain(), R([P(2000, 0, -1000), P(2000, 0, 1000)], '50A', 'supply')).doc;
    const cs = findClashes(d);
    expect(cs).toHaveLength(1);
    expect(cs[0]!.overlap).toBeCloseTo((114 + 60) / 2);
    expect(cs[0]!.at.z).toBeCloseTo(0);
  });

  test('エルボでつながった管どうしは干渉にしない', () => {
    const d = routePipe(createDocument('a'), R([P(0, 0), P(3000, 0), P(3000, 2000)], '100A', 'drain')).doc;
    expect(findClashes(d)).toEqual([]);
  });

  test('チーズ・Y 管・レジューサ・立て管でつながった図面には干渉が無い', () => {
    expect(findClashes(toiletDrain())).toEqual([]);
    expect(findClashes(mixedSite())).toEqual([]);
  });

  test('じかにつながった（継手の無い）まっすぐな管どうしも干渉にしない', () => {
    let d = routePipe(createDocument('a'), R([P(0, 0), P(1000, 0)], '75A', 'drain')).doc;
    d = routePipe(d, R([P(1000, 0), P(2000, 0)], '75A', 'drain')).doc;
    expect(segs(d)).toHaveLength(2);
    expect(findClashes(d)).toEqual([]);
  });

  test('短い立て管（100 mm）で段を付けた管の、前と後ろの管は干渉にしない（端どうしが近いだけ）', () => {
    const d = routePipe(createDocument('a'), R([P(0, 0, 0), P(2000, 0, 0), P(2000, 0, 100), P(4000, 0, 100)], '100A', 'drain')).doc;
    expect(segs(d)).toHaveLength(3);
    expect(findClashes(d)).toEqual([]);
  });

  test('短い立て管で折り返して、前の管の真上に重なる管は干渉', () => {
    const d = routePipe(createDocument('a'), R([P(0, 0, 0), P(2000, 0, 0), P(2000, 0, 100), P(0, 0, 100)], '100A', 'drain')).doc;
    const cs = findClashes(d);
    expect(cs).toHaveLength(1);
    expect(cs[0]!.overlap).toBeCloseTo(14);
    expect(cs[0]!.at.x).toBeCloseTo(1000);
  });

  test('同じ系統でも、つながらずに交差していれば干渉', () => {
    const d = routePipe(drainMain(), R([P(2000, -1000), P(2000, 1000)], '75A', 'drain', 0)).doc;
    const t = segs(d).filter((s) => s.size === '75A');
    expect(t).toHaveLength(1); // 途中ではつながらない
    expect(findClashes(d)).toHaveLength(1);
  });

  test('別の図面（シート）の管どうしは比べない', () => {
    const d = routePipe(drainMain(), R([P(2000, -1000), P(2000, 1000)], '20A', 'supply')).doc;
    const s = segs(d).find((x) => x.size === '20A')!;
    const other = structuredClone(d);
    other.sheets.push({ ...other.sheets[0]!, id: 'sheet-2F', name: '2階 平面図' });
    (other.mep[s.id] as PipeSegment).sheetId = 'sheet-2F';
    expect(findClashes(other)).toEqual([]);
  });

  test('重なりは重い順（重なり → 近すぎ）、重なりの大きい順に並ぶ', () => {
    let d = drainMain();
    d = routePipe(d, R([P(1000, -1000), P(1000, 1000)], '20A', 'supply', 75)).doc; // 近すぎ
    d = routePipe(d, R([P(2000, -1000), P(2000, 1000)], '20A', 'supply', 30)).doc; // 40 mm 重なり
    d = routePipe(d, R([P(3000, -1000), P(3000, 1000)], '20A', 'supply', 0)).doc; // 70 mm 重なり
    expect(findClashes(d).map((c) => [c.level, Math.round(c.overlap)])).toEqual([['danger', 70], ['danger', 40], ['warning', -5]]);
  });
});

// ---- 速さ：管 1,800 本 ----
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
/** 60 m × 40 m の中に、縦横の管を 1,800 本（つながり無し）。高さは天井の中の 3 段と床下 */
function bigSite(n: number): CadmixDocument {
  const d = createDocument('大きな現場');
  const sheetId = d.sheets[0]!.id;
  const r = rng(7);
  const sizes = ['20A', '25A', '50A', '75A', '100A'];
  for (let i = 0; i < n; i++) {
    const x = r() * 60000, y = r() * 40000, L = 1000 + r() * 5000, z = [-500, 2600, 2800, 3000][Math.floor(r() * 4)]!;
    const along = r() < 0.5;
    const start: Vec3 = { x, y, z }, end: Vec3 = along ? { x: x + L, y, z } : { x, y: y + L, z };
    const sys = d.systems[Math.floor(r() * d.systems.length)]!;
    const id = `s${i}`, pa = `p${i}a`, pb = `p${i}b`;
    const size = sizes[Math.floor(r() * sizes.length)]!;
    d.mep[id] = { id, kind: 'segment', systemId: sys.id, sheetId, start, end, size, material: 'VP', portIds: [pa, pb] };
    d.ports[pa] = { id: pa, ownerId: id, at: start, size };
    d.ports[pb] = { id: pb, ownerId: id, at: end, size };
  }
  return d;
}

describe('干渉チェックの速さ', () => {
  test('升目で絞っても、全部の組を比べた時と同じ答え', () => {
    const d = bigSite(400);
    const fast = findClashes(d).map((c) => `${c.a}|${c.b}`).sort();
    const slow = findClashes(d, { bruteForce: true }).map((c) => `${c.a}|${c.b}`).sort();
    expect(slow.length).toBeGreaterThan(0);
    expect(fast).toEqual(slow);
  });

  test('管 1,800 本を 1 秒以内に調べる', () => {
    const d = bigSite(1800);
    const t0 = performance.now();
    const cs = findClashes(d);
    const ms = performance.now() - t0;
    expect(cs.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(1000);
  });
});
