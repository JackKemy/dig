// M8 A：ダクトを 3D 表示・干渉チェック・印刷に入れる。
// 干渉：角ダクトは幅（横）と高さ（上下）の箱、管は外径の丸として、横と上下の両方で重なれば「重なり」。
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { addDuctRun } from '../../src/core/duct';
import { findClashes, clashText } from '../../src/core/clash';
import { setLayer } from '../../src/core/layers';
import { buildScene, sceneBounds, projectScene, fitCamera } from '../../src/render/view3d';
import { sheetToSvg } from '../../src/formats/print';
import type { CadmixDocument } from '../../src/core/types';

const P = (x: number, y: number) => ({ x, y });
/** 給気の角ダクト 400×300、中心 FL+2700、x=0〜6000 */
const duct = (doc: CadmixDocument = createDocument('d'), z = 2700, o: Partial<Parameters<typeof addDuctRun>[1]> = {}) =>
  addDuctRun(doc, { sheetId: doc.sheets[0]!.id, points: [P(0, 0), P(6000, 0)], system: 'sa', shape: 'rect', width: 400, height: 300, z, ...o }).doc;
/** ダクトを横切る給水 20A（外径 26）。z は管の中心 */
const crossPipe = (doc: CadmixDocument, z: number) => routePipe(doc, { points: [P(3000, -1000), P(3000, 1000)], systemKind: 'supply', size: '20A', material: 'VP', z }).doc;

describe('M8 ダクトの干渉チェック', () => {
  test('ダクトの高さの中を通る管は「重なり」。ダクトと管の名前が文に出る', () => {
    const d = crossPipe(duct(), 2700);
    const c = findClashes(d);
    expect(c).toHaveLength(1);
    expect(c[0]!.level).toBe('danger');
    expect(clashText(d, c[0]!).title).toMatch(/^ダクト 給気 400×300 と 給水 20A が \d+ mm 重なっています$/);
  });

  test('ダクトの下 10 mm のすき間は「近すぎ」、下 100 mm は何も出ない（ダクトの高さで測る。幅ではない）', () => {
    // ダクトの下面は 2700−150＝2550。管の上面＝z+13
    expect(findClashes(crossPipe(duct(), 2550 - 13 - 10)).map((c) => c.level)).toEqual(['warning']);
    expect(findClashes(crossPipe(duct(), 2550 - 13 - 100))).toEqual([]);
  });

  test('同じ道のりのダクトどうし（エルボの所）は比べない。別のダクトどうしは比べる', () => {
    const doc = createDocument('d');
    const a = addDuctRun(doc, { sheetId: doc.sheets[0]!.id, points: [P(0, 0), P(3000, 0), P(3000, 3000)], system: 'sa', shape: 'rect', width: 400, height: 300, z: 2700 }).doc;
    expect(findClashes(a)).toEqual([]);
    const b = duct(a, 2700, { points: [P(1000, -2000), P(1000, 2000)], system: 'ea', shape: 'round', width: 250 });
    const c = findClashes(b);
    expect(c).toHaveLength(1);
    expect(clashText(b, c[0]!).title).toContain('ダクト 排気 φ250');
  });
  test('前に描いたダクトの端から続けて描いた別のダクトは、つながっているので「重なり」にしない。途中に突き当てたダクトは出す', () => {
    const a = duct(); // x=0〜6000
    const cont = duct(a, 2700, { points: [P(6000, 0), P(6000, 3000)] }); // 端から曲がって続ける
    expect(findClashes(cont)).toEqual([]);
    const straight = duct(a, 2700, { points: [P(6000, 0), P(9000, 0)] }); // 端からまっすぐ続ける
    expect(findClashes(straight)).toEqual([]);
    const tee = duct(a, 2700, { points: [P(3000, 0), P(3000, 3000)] }); // 途中に突き当てる（分岐の継手はまだ無い）
    expect(findClashes(tee)).toHaveLength(1);
  });
});

describe('M8 ダクトの 3D 表示と印刷', () => {
  test('3D：ダクトが入り（角は箱、丸は太さ）、囲みにも入る。隠したレイヤーのダクトは入らない', () => {
    const d = duct(duct(), 2500, { points: [P(0, 2000), P(3000, 2000)], shape: 'round', width: 200 });
    const s = buildScene(d);
    expect(s.ducts).toHaveLength(2);
    expect(s.ducts.find((x) => x.shape === 'rect')).toMatchObject({ w: 400, h: 300, label: 'SA 400×300' });
    const b = sceneBounds(s)!;
    expect(b.maxZ).toBe(2700 + 150);
    expect(b.minY).toBe(-200);
    const items = projectScene(s, fitCamera(b, { w: 800, h: 600 }), { w: 800, h: 600 });
    const kinds = items.filter((i) => i.type === 'duct').map((i) => (i.type === 'duct' ? (i.box ? 'box' : 'band') : '')).sort();
    expect(kinds).toEqual(['band', 'box']);
    const layerId = Object.values(d.ducts!)[0]!.layerId;
    expect(buildScene(setLayer(d, layerId, { visible: false })).ducts).toEqual([]);
  });

  test('印刷：ダクトの幅の線と文字が出る（隠したレイヤーは出ない）', () => {
    const d = duct();
    const svg = sheetToSvg(d).svg;
    expect(svg).toContain('SA 400×300');
    expect((svg.match(/data-kind="duct"/g) ?? []).length).toBe(2);
    const layerId = Object.values(d.ducts!)[0]!.layerId;
    expect(sheetToSvg(setLayer(d, layerId, { visible: false })).svg).not.toContain('SA 400×300');
  });
});
