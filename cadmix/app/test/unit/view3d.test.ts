// 3D 表示の計算（カメラ・画面への写し方・奥から順に並べる・全体を収める）
import { describe, expect, test } from 'vitest';
import {
  axisDirs, buildScene, fitCamera, orbit, projectFlat, projectPoint, projectScene, sceneBounds, zoomCamera,
  DEFAULT_PITCH, DEFAULT_YAW, MAX_PITCH, MIN_PITCH, type Camera3D,
} from '../../src/render/view3d';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { addEntity } from '../../src/core/entities';
import { setLayer } from '../../src/core/layers';
import { OD_MM } from '../../src/core/catalog';
import type { CadmixDocument } from '../../src/core/types';
import { mixedSite } from './helpers/sites';

const vp = { w: 800, h: 600 };
const deg = (d: number) => (d * Math.PI) / 180;
const P = (x: number, y: number) => ({ x, y });

describe('画面への写し方', () => {
  test('真上から見ると、図面の +X は右、+Y は上（平面図と同じ向き）', () => {
    const cam: Camera3D = { yaw: 0, pitch: deg(90), dist: 10000, target: { x: 0, y: 0, z: 0 } };
    const o = projectPoint(cam, vp, { x: 0, y: 0, z: 0 });
    const px = projectPoint(cam, vp, { x: 1000, y: 0, z: 0 });
    const py = projectPoint(cam, vp, { x: 0, y: 1000, z: 0 });
    expect(o.x).toBeCloseTo(400); expect(o.y).toBeCloseTo(300);
    expect(px.x).toBeGreaterThan(o.x); expect(px.y).toBeCloseTo(o.y);
    expect(py.y).toBeLessThan(o.y); expect(py.x).toBeCloseTo(o.x);
  });

  test('真横から見ると、高い所（+Z）は画面の上', () => {
    const cam: Camera3D = { yaw: 0, pitch: 0, dist: 10000, target: { x: 0, y: 0, z: 0 } };
    const up = projectPoint(cam, vp, { x: 0, y: 0, z: 1000 });
    expect(up.y).toBeLessThan(300);
    expect(up.x).toBeCloseTo(400);
  });

  test('近い物ほど大きく写る（遠近法）。深さはカメラからの距離', () => {
    const cam: Camera3D = { yaw: 0, pitch: deg(90), dist: 10000, target: { x: 0, y: 0, z: 0 } };
    const low = projectPoint(cam, vp, { x: 1000, y: 0, z: 0 });
    const high = projectPoint(cam, vp, { x: 1000, y: 0, z: 5000 }); // 上から見ているので、高い物は近い
    expect(high.depth).toBeCloseTo(5000);
    expect(low.depth).toBeCloseTo(10000);
    expect(high.x - 400).toBeCloseTo((low.x - 400) * 2);
    expect(high.scale).toBeCloseTo(low.scale * 2);
  });
});

describe('向きの印（X・Y・Z の矢印）', () => {
  test('真上から見ると X は右、Y は上、Z は手前（画面では長さ 0）', () => {
    const a = axisDirs({ yaw: 0, pitch: deg(90), dist: 1, target: { x: 0, y: 0, z: 0 } });
    expect(a.x.x).toBeCloseTo(1); expect(a.x.y).toBeCloseTo(0);
    expect(a.y.x).toBeCloseTo(0); expect(a.y.y).toBeCloseTo(-1);
    expect(Math.hypot(a.z.x, a.z.y)).toBeCloseTo(0);
  });
  test('真横から見ると Z は画面の上', () => {
    const a = axisDirs({ yaw: 0, pitch: 0, dist: 1, target: { x: 0, y: 0, z: 0 } });
    expect(a.z.x).toBeCloseTo(0); expect(a.z.y).toBeCloseTo(-1);
  });
});

describe('カメラを回す・寄る', () => {
  const cam: Camera3D = { yaw: 0, pitch: deg(30), dist: 10000, target: { x: 0, y: 0, z: 0 } };
  test('見下ろす角度には限りがある（真上を越えて裏返らない）', () => {
    expect(orbit(cam, 0, deg(500)).pitch).toBe(MAX_PITCH);
    expect(orbit(cam, 0, -deg(500)).pitch).toBe(MIN_PITCH);
    expect(MAX_PITCH).toBeLessThanOrEqual(deg(90));
  });
  test('横の回転は何周してもよい（角度は 0〜360° にまとめる）', () => {
    const r = orbit(cam, deg(370), 0);
    expect(r.yaw).toBeCloseTo(deg(10));
  });
  test('寄る・離れるには限りがある', () => {
    expect(zoomCamera(cam, 1e-9, 5000).dist).toBeGreaterThan(0);
    expect(zoomCamera(cam, 1e9, 5000).dist).toBeLessThan(1e9);
    expect(zoomCamera(cam, 0.5, 5000).dist).toBeCloseTo(5000);
  });
});

describe('図面の中身を 3D の物にする', () => {
  test('管は太さ（外径）と系統を持つ。立て管は縦の線になる。継手も入る', () => {
    const d = mixedSite();
    const s = buildScene(d);
    const segs = Object.values(d.mep).filter((e) => e.kind === 'segment');
    expect(s.pipes).toHaveLength(segs.length);
    const riser = s.pipes.find((p) => p.a.x === p.b.x && p.a.y === p.b.y)!;
    expect(riser).toBeTruthy();
    expect(Math.abs(riser.b.z - riser.a.z)).toBeCloseTo(300);
    expect(riser.od).toBe(OD_MM['100A']);
    expect(riser.kind).toBe('drain');
    expect(s.fittings.length).toBe(Object.values(d.mep).filter((e) => e.kind === 'fitting').length);
    expect(s.pipes.some((p) => p.kind === 'supply' && p.a.z === 2700)).toBe(true);
  });

  test('表示を消したレイヤーの物は入れない（管も図形も）', () => {
    let d = mixedSite();
    d = addEntity(d, { kind: 'line', layerId: d.layers.find((l) => l.name === '作図')!.id, a: P(0, 0), b: P(5000, 0) }).doc;
    const drainLayer = d.systems.find((s) => s.kind === 'drain')!.layerId;
    const drawLayer = d.layers.find((l) => l.name === '作図')!.id;
    expect(buildScene(d).flat.length).toBe(4);
    d = setLayer(setLayer(d, drainLayer, { visible: false }), drawLayer, { visible: false });
    const s = buildScene(d);
    expect(s.pipes.every((p) => p.kind === 'supply')).toBe(true);
    expect(s.fittings.every((f) => f.kind === 'supply')).toBe(true);
    expect(s.flat.length).toBe(0);
  });

  test('一般の図形と下図は床（高さ 0）に平らに置き、下図は分けて持つ（薄く描くため）', () => {
    let d = createDocument('図形');
    const under = d.layers.find((l) => l.name === '下図')!.id;
    d = setLayer(d, under, { locked: false });
    d = addEntity(d, { kind: 'line', layerId: under, a: P(0, 0), b: P(1000, 0) }).doc;
    d = addEntity(d, { kind: 'circle', layerId: d.layers.find((l) => l.name === '作図')!.id, c: P(0, 0), r: 500 }).doc;
    const s = buildScene(d);
    expect([...s.underlay]).toEqual([0, 0, 1000, 0]);
    expect(s.flat.length).toBeGreaterThan(8 * 4); // 円は細かい線に分ける
  });

  test('全体の囲みは管の高さも含む', () => {
    const b = sceneBounds(buildScene(mixedSite()))!;
    expect(b.minZ).toBeLessThan(0); // 勾配で下がった排水
    expect(b.maxZ).toBeGreaterThanOrEqual(2700);
    expect(sceneBounds(buildScene(createDocument('空')))).toBeNull();
  });
});

describe('全体を収める・奥から並べる', () => {
  test('全体を収めると、囲みの角がすべて画面の中に入る', () => {
    const s = buildScene(mixedSite());
    const b = sceneBounds(s)!;
    const cam = fitCamera(b, vp);
    expect(cam.yaw).toBeCloseTo(DEFAULT_YAW); expect(cam.pitch).toBeCloseTo(DEFAULT_PITCH);
    for (const x of [b.minX, b.maxX]) for (const y of [b.minY, b.maxY]) for (const z of [b.minZ, b.maxZ]) {
      const p = projectPoint(cam, vp, { x, y, z });
      expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(vp.w);
      expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y).toBeLessThanOrEqual(vp.h);
    }
  });

  test('奥の物から先に並ぶ（手前の管が奥の管を隠す）', () => {
    let d = createDocument('2本');
    d = routePipe(d, { systemKind: 'supply', size: '20A', material: 'VP', z: 0, points: [P(0, 0), P(1000, 0)] }).doc;
    d = routePipe(d, { systemKind: 'drain', size: '100A', material: 'VP', z: 3000, points: [P(0, 500), P(1000, 500)] }).doc;
    const cam: Camera3D = { yaw: 0, pitch: deg(90), dist: 10000, target: { x: 500, y: 250, z: 0 } };
    const items = projectScene(buildScene(d), cam, vp);
    const pipes = items.filter((i) => i.type === 'pipe');
    expect(pipes.map((p) => p.kind)).toEqual(['supply', 'drain']); // 上から見ると高い排水が手前
    for (let i = 1; i < items.length; i++) expect(items[i]!.depth).toBeLessThanOrEqual(items[i - 1]!.depth);
    // 太さは外径を、その深さの拡大率で写したもの
    const drain = pipes.find((p) => p.kind === 'drain')!;
    expect(drain.type === 'pipe' && drain.wa).toBeCloseTo(OD_MM['100A']! * projectPoint(cam, vp, { x: 0, y: 500, z: 3000 }).scale);
  });

  test('カメラの後ろにある物は描かない。前後にまたがる管は手前で切る', () => {
    let d = createDocument('またぐ');
    d = routePipe(d, { systemKind: 'supply', size: '20A', material: 'VP', z: 0, points: [P(0, -20000), P(0, 20000)] }).doc;
    d = routePipe(d, { systemKind: 'drain', size: '50A', material: 'VP', z: 0, points: [P(5000, -30000), P(6000, -30000)] }).doc;
    const cam: Camera3D = { yaw: 0, pitch: 0, dist: 1000, target: { x: 0, y: 0, z: 0 } }; // 南から北を見る。カメラは y=-1000
    const pipes = projectScene(buildScene(d), cam, vp).filter((i) => i.type === 'pipe');
    expect(pipes.map((p) => p.kind)).toEqual(['supply']);
    for (const p of pipes) if (p.type === 'pipe') for (const v of [p.ax, p.ay, p.bx, p.by, p.wa, p.wb]) expect(Number.isFinite(v)).toBe(true);
  });

  test('床の図形は線の端を画面の座標にする。後ろに回った線は NaN で知らせる', () => {
    const cam: Camera3D = { yaw: 0, pitch: deg(90), dist: 10000, target: { x: 0, y: 0, z: 0 } };
    const out = projectFlat(new Float64Array([0, 0, 1000, 0]), cam, vp);
    expect(out[0]).toBeCloseTo(400); expect(out[1]).toBeCloseTo(300);
    expect(out[2]!).toBeGreaterThan(400);
    const behind = projectFlat(new Float64Array([0, -5000, 0, -6000]), { ...cam, pitch: 0, dist: 1000 }, vp);
    expect(Number.isNaN(behind[0]!)).toBe(true);
  });
});

/** 管 1,800 本の現場（30 本 × 60 列。立て管と高さの違う系統を混ぜる） */
function bigSite(): CadmixDocument {
  let d = createDocument('大きな現場');
  const kinds = ['drain', 'supply', 'hot', 'vent', 'rain'] as const;
  for (let row = 0; row < 60; row++) {
    const kind = kinds[row % kinds.length]!;
    const z = row % 2 ? 2700 : -300;
    // 階段の形の道（横に 1000・縦に 300 を交互に 29 本）＋ 最後に立て管 1 本
    const pts = [P(0, row * 600)];
    for (let i = 1; i <= 29; i++) { const q = pts[i - 1]!; pts.push(i % 2 ? P(q.x + 1000, q.y) : P(q.x, q.y + (i % 4 === 2 ? 300 : -300))); }
    const end = pts[pts.length - 1]!;
    d = routePipe(d, { systemKind: kind, size: '50A', material: 'VP', z, points: [...pts, { ...end, z: z + 1500 }] }).doc;
  }
  return d;
}

describe('速さ', () => {
  test('管 1,800 本を回す時の計算（写す・並べる）は 1 回 16ms よりずっと短い', () => {
    const d = bigSite();
    const scene = buildScene(d);
    expect(scene.pipes.length).toBe(1800);
    const cam0 = fitCamera(sceneBounds(scene)!, { w: 1440, h: 800 });
    // 温める（最初の数回は JIT の準備で遅い）
    for (let i = 0; i < 20; i++) projectScene(scene, orbit(cam0, deg(i), 0), { w: 1440, h: 800 });
    const n = 50;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) projectScene(scene, orbit(cam0, deg(i * 3), deg(i % 7)), { w: 1440, h: 800 });
    const per = (performance.now() - t0) / n;
    expect(per).toBeLessThan(5);
  });
});
