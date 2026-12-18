// 立てダクト：同じ位置で高さだけ変える点を置くと、上下に立つダクトになる。横のダクトとの角には 90° のエルボ。
// 立てダクトの断面は、つながる横のダクトから曲がって上がった向き（幅はそのまま横、高さは横のダクトの向き）。
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import type { CadmixDocument, DuctFitting, DuctSegment } from '../../src/core/types';
import { addDuctRun, computeDuctTakeoff, ductFrame, ductOutlines, isDuctRiser, setDuctProps } from '../../src/core/duct';
import { validateDocument } from '../../src/core/validate';
import { findClashes, clashText } from '../../src/core/clash';
import { buildScene, ductCorners } from '../../src/render/view3d';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { openCadmixDxf } from '../../src/formats/dxf-restore';
import { exportIfc } from '../../src/formats/ifc';
import { exportJww } from '../../src/formats/jww';
import { sheetToSvg } from '../../src/formats/print';
import { clickPoint, ductHeight, finishDuct, type ToolCtx } from '../../src/app/tools';

type P = [number, number] | [number, number, number];
const base = () => createDocument('立てダクト');
const run = (doc: CadmixDocument, pts: P[], o: Partial<Parameters<typeof addDuctRun>[1]> = {}) =>
  addDuctRun(doc, { sheetId: doc.sheets[0]!.id, points: pts.map(([x, y, z]) => (z === undefined ? { x, y } : { x, y, z })), system: 'sa', shape: 'rect', width: 400, height: 300, z: 2700, ...o });
const segs = (d: CadmixDocument) => Object.values(d.ducts ?? {}).filter((e): e is DuctSegment => e.kind === 'duct');
const elbows = (d: CadmixDocument) => Object.values(d.ducts ?? {}).filter((e): e is DuctFitting => e.kind === 'ductElbow');
const riserOf = (d: CadmixDocument) => segs(d).find(isDuctRiser)!;
/** 横 → 上へ 800 → 横（L 字に上がる） */
const upL = () => run(base(), [[0, 0], [3000, 0], [3000, 0, 3500], [3000, 2000]]);

describe('立てダクトを描く', () => {
  test('同じ位置で高さを変える点を置くと、立てダクトになり、両側の角に 90° のエルボが入る。点の高さは前の点を引きつぐ', () => {
    const r = upL();
    const s = segs(r.doc);
    expect(s.map((x) => [x.start, x.end])).toEqual([
      [{ x: 0, y: 0, z: 2700 }, { x: 3000, y: 0, z: 2700 }],
      [{ x: 3000, y: 0, z: 2700 }, { x: 3000, y: 0, z: 3500 }],
      [{ x: 3000, y: 0, z: 3500 }, { x: 3000, y: 2000, z: 3500 }],
    ]);
    expect(s.filter(isDuctRiser)).toHaveLength(1);
    expect(elbows(r.doc).map((e) => [e.angle, e.at.z])).toEqual([[90, 2700], [90, 3500]]);
    expect(validateDocument(r.doc)).toEqual([]);
  });

  test('材料表の長さに立てダクトも入る（3 + 0.8 + 2 = 5.8 メートル）', () => {
    const row = computeDuctTakeoff(upL().doc).find((x) => x.kind === '角ダクト')!;
    expect(row.length).toBe(5.8);
    expect(computeDuctTakeoff(upL().doc).find((x) => x.kind === '角エルボ 90°')!.qty).toBe(2);
  });

  test('続けて高さを打つと1本の立てダクトにまとまる。始まりから立てることもできる', () => {
    const r = run(base(), [[0, 0], [0, 0, 3500], [0, 0, 4200], [2000, 0]]);
    expect(segs(r.doc).map((x) => [x.start.z, x.end.z])).toEqual([[2700, 4200], [4200, 4200]]);
    expect(elbows(r.doc)).toHaveLength(1);
  });

  test('斜めに上がるダクト・上がってすぐ下がるダクトは断る', () => {
    expect(() => run(base(), [[0, 0], [3000, 0, 3500]])).toThrow('斜めのダクトは描けません（高さを変える時は、同じ位置で z を入れて立てダクトにしてください）');
    expect(() => run(base(), [[0, 0], [3000, 0], [3000, 0, 3500], [3000, 0, 3000]])).toThrow('ダクトの曲がり角は 45° か 90° にしてください（今は 180°）');
  });
});

describe('立てダクトの向きと平面の形', () => {
  test('向き：横のダクト（x の向き）から上がると、幅は横（y）、高さは x の向き、ダクトの向きは上', () => {
    const d = upL().doc;
    const f = ductFrame(d, riserOf(d));
    expect(f.axis).toEqual({ x: 0, y: 0, z: 1 });
    expect(f.w).toEqual({ x: -0, y: 1, z: 0 });
    expect(f.h).toEqual({ x: 1, y: 0, z: 0 });
    // 横のダクト：幅は左（y）、高さは上
    const first = segs(d)[0]!;
    expect(ductFrame(d, first)).toEqual({ axis: { x: 1, y: 0, z: 0 }, w: { x: -0, y: 1, z: 0 }, h: { x: 0, y: 0, z: 1 } });
  });

  test('平面：立てダクトは断面の四角と、その対角の2本（立てダクトの印）。横のダクトは立てダクトの中心で止まる', () => {
    const d = upL().doc;
    const o = ductOutlines(d).find((x) => x.id === riserOf(d).id)!;
    const xs = o.lines.flat().map((p) => p.x), ys = o.lines.flat().map((p) => p.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([2850, 3150, -200, 200]);
    expect(o.lines).toHaveLength(6);
    expect(o.riser).toEqual({ from: 2700, to: 3500 });
    const first = ductOutlines(d).find((x) => x.id === segs(d)[0]!.id)!;
    expect(first.lines.map(([, b]) => b)).toEqual([{ x: 3000, y: 200 }, { x: 3000, y: -200 }]);
  });

  test('丸の立てダクトは円（多角形で近くとる）と対角の2本', () => {
    const d = run(base(), [[0, 0], [2000, 0], [2000, 0, 3500]], { shape: 'round', width: 250 }).doc;
    const o = ductOutlines(d).find((x) => x.riser)!;
    const ring = o.lines.slice(0, -2).flat();
    for (const p of ring) expect(Math.hypot(p.x - 2000, p.y)).toBeCloseTo(125, 6);
  });
});

describe('立てダクトのある道のりの高さを変える', () => {
  test('選んだ物の高さを打つと、道のり全体を同じだけ上げ下げする（立てダクトの長さは保つ）', () => {
    const d = upL().doc;
    const top = segs(d)[2]!;
    const r = setDuctProps(d, [top.id], { z: 3600 });
    expect(segs(r.doc).map((x) => [x.start.z, x.end.z])).toEqual([[2800, 2800], [2800, 3600], [3600, 3600]]);
    expect(elbows(r.doc).map((e) => e.at.z)).toEqual([2800, 3600]);
  });
});

describe('立てダクトを立体表示・干渉・書き出しに出す', () => {
  test('立体表示：立てダクトの箱は、断面の四角（x 2850〜3150・y −200〜200）で、高さ 2700〜3500 に立つ', () => {
    const d = upL().doc;
    const box = buildScene(d).ducts.find((x) => x.id === riserOf(d).id)!;
    const c = ductCorners(box);
    const r = (k: 'x' | 'y' | 'z') => [Math.min(...c.map((p) => p[k])), Math.max(...c.map((p) => p[k]))].map((v) => Math.round(v));
    expect([r('x'), r('y'), r('z')]).toEqual([[2850, 3150], [-200, 200], [2700, 3500]]);
  });

  test('干渉：ほかのダクトが立てダクトの途中の高さを横切ると「重なり」。高さが外れていれば出ない', () => {
    const d = upL().doc;
    const withCross = (z: number) => run(d, [[1000, 0], [5000, 0]], { system: 'ea', z, width: 200, height: 200 }).doc;
    const dc = withCross(3100);
    const c = findClashes(dc);
    expect(c).toHaveLength(1);
    expect(c[0]!.level).toBe('danger');
    expect(clashText(dc, c[0]!).title).toMatch(/^ダクト 給気 400×300 と ダクト 排気 200×200 が \d+ ミリ重なっています$/);
    expect(findClashes(withCross(4500))).toHaveLength(0);
  });

  test('DXF：書き出して CAD MIX の DXF として開くと、立てダクトの高さ（下と上）とエルボが戻る', () => {
    const d = upL().doc;
    for (const version of ['R12', 'R2018'] as const) {
      const back = openCadmixDxf(encodeDxf(exportDxf(d, { version }), version), '立て.dxf').doc;
      expect(segs(back).map((x) => [x.start.z, x.end.z]).sort()).toEqual([[2700, 2700], [2700, 3500], [3500, 3500]]);
      expect(elbows(back)).toHaveLength(2);
      expect(validateDocument(back)).toEqual([]);
    }
  });

  test('IFC：立てダクトは上へ 800 押し出した形。JWW と印刷には平面の形（四角と対角）が出る', () => {
    const d = upL().doc;
    const ifc = exportIfc(d, { schema: 'IFC4', now: new Date(0) });
    expect(ifc.match(/IFCDUCTSEGMENT\(/g)).toHaveLength(3);
    expect(ifc).toMatch(/IFCEXTRUDEDAREASOLID\(#\d+,#\d+,#\d+,800\.\)/);
    // y の向きの横のダクトから上がる時は、断面の幅の向き（IFC の X の向き）が −x になる
    const dy = run(base(), [[0, 0], [0, 3000], [0, 3000, 3500]]).doc;
    const t = exportIfc(dy, { schema: 'IFC4', now: new Date(0) });
    // 番号 → 中身の表にして、800 押し出した形の置き方の向きを読む
    const line = new Map([...t.matchAll(/#(\d+)=([^;]*);/g)].map((m) => [m[1]!, m[2]!]));
    const ref = (s: string) => line.get(s.replace('#', ''))!;
    const solid = [...line.values()].find((v) => /^IFCEXTRUDEDAREASOLID\(#\d+,#\d+,#\d+,800\.\)$/.test(v))!;
    const place = ref(solid.split(',')[1]!);
    const [, , axis, xdir] = place.match(/^IFCAXIS2PLACEMENT3D\((#\d+),(#\d+),(#\d+)\)$/)!;
    expect([ref(axis!), ref(xdir!)]).toEqual(['IFCDIRECTION((0.,0.,1.))', 'IFCDIRECTION((-1.,0.,0.))']);
    expect(exportJww(d).bytes.length).toBeGreaterThan(0);
    const svg = sheetToSvg(d).svg;
    expect(svg.match(/data-kind="duct"/g)!.length).toBe(2 * 2 + 6); // 横のダクト2本×2本の線＋立てダクトの四角4本と対角2本
  });
});

describe('ダクトの道具で高さ（z）を打つ', () => {
  const ctx = (doc: CadmixDocument): ToolCtx => ({ doc, selection: [], layerId: doc.layers[0]!.id, textHeight: 125 });
  const D = { system: 'sa' as const, shape: 'rect' as const, width: 400, height: 300, z: 2700 };

  test('点のあとに z3500 を打つと、同じ位置で高さだけ変える点が足され、次のクリックは 3500 の高さで横に出る', () => {
    const doc = base();
    let pts = clickPoint('duct', [], { x: 0, y: 0 }, ctx(doc)).pts;
    pts = clickPoint('duct', pts, { x: 3000, y: 0 }, ctx(doc)).pts;
    const r = ductHeight(pts, 3500, D.z);
    expect(r.error).toBeFalsy();
    expect(r.message).toBe('立てダクト：FL+3500 まで上げます（次の点で横に出す、エンターで終わり）');
    pts = clickPoint('duct', r.pts, { x: 3000, y: 2000 }, ctx(doc)).pts;
    const f = finishDuct(pts, D, ctx(doc));
    expect(f.message).toBe('ダクトを描きました（給気 400×300・ダクト 3 本・エルボ 2 個）');
    expect(segs(f.doc!).filter(isDuctRiser)).toHaveLength(1);
  });

  test('今と同じ高さ・上がってすぐ下がる高さは断る', () => {
    const pts = [{ x: 0, y: 0 }, { x: 3000, y: 0 }];
    expect(ductHeight(pts, 2700, 2700)).toMatchObject({ error: true, message: '今と同じ高さです（FL+2700）', pts });
    const up = ductHeight(pts, 3500, 2700).pts;
    expect(ductHeight(up, 3000, 2700)).toMatchObject({ error: true, message: '上がってすぐ下がる（下がってすぐ上がる）ダクトは描けません' });
  });
});
