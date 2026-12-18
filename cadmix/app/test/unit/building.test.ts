// M8 B：IFC の壁・梁・柱・床の形を「向きの付いた箱」として保管し、管・ダクトとの干渉に入れる。M7 の IFC の残りの直しも
import { describe, expect, test } from 'vitest';
import { exportIfc } from '../../src/formats/ifc';
import { openIfc } from '../../src/formats/ifc-import';
import { addDuctRun } from '../../src/core/duct';
import { createDocument, parseDocument, serializeDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { buildingElements } from '../../src/core/building';
import { validateDocument } from '../../src/core/validate';
import { clashText, findClashes } from '../../src/core/clash';
import type { CadmixDocument, Vec3 } from '../../src/core/types';
import { toiletDrain } from './helpers/sites';
import { withStructure } from './helpers/structure';
import { buildScene, fitCamera, projectScene, sceneBounds } from '../../src/render/view3d';
import { setLayer } from '../../src/core/layers';

const NOW = new Date('2026-12-18T09:00:00Z');
const enc = (s: string) => new TextEncoder().encode(s);

describe('M7 の IFC の残りの直し', () => {
  test('IFC2x3 のダクト（流れの部品＋ダクトの型）は、保管した数だけに入り、「入れなかった物」に重ねて数えない', () => {
    const base = toiletDrain();
    const d = addDuctRun(base, { sheetId: base.sheets[0]!.id, points: [{ x: 0, y: 3000 }, { x: 4000, y: 3000 }], system: 'sa', shape: 'rect', width: 400, height: 300, z: 2700 }).doc;
    const r = openIfc(enc(exportIfc(d, { schema: 'IFC2X3', now: NOW })), 'a.ifc');
    const kept = Object.values(r.report.kept).reduce((a, b) => a + b, 0);
    const skipped = Object.values(r.report.skipped).reduce((a, b) => a + b, 0);
    expect(kept).toBe(1);
    expect(skipped).toBe(0);
  });
});

const openStructure = () => openIfc(enc(withStructure()), '建築.ifc');
const aabb = (ps: Vec3[]) => {
  const r = (k: 'x' | 'y' | 'z') => [Math.round(Math.min(...ps.map((p) => p[k]))), Math.round(Math.max(...ps.map((p) => p[k])))];
  return { x: r('x'), y: r('y'), z: r('z') };
};
const byName = (d: CadmixDocument) => new Map(buildingElements(d).map((b) => [b.name, b]));

describe('IFC の壁・梁・柱・床の形（向きの付いた箱）', () => {
  test('開くと、6つの物の種類・名前・位置と大きさが分かる（断面：四角・H 形・丸・折れ線、面の集まり）', () => {
    const b = byName(openStructure().doc);
    expect([...b.keys()].sort()).toEqual(['B-1', 'C-1', 'C-2', 'S-1', 'W-1', 'W-2']);
    expect(b.get('W-1')!.kind).toBe('wall');
    expect(aabb(b.get('W-1')!.corners)).toEqual({ x: [1000, 6000], y: [1900, 2100], z: [0, 2700] });
    expect(aabb(b.get('W-2')!.corners)).toEqual({ x: [-100, 100], y: [0, 5000], z: [0, 2700] });
    expect(b.get('B-1')!.kind).toBe('beam');
    expect(aabb(b.get('B-1')!.corners)).toEqual({ x: [0, 6000], y: [4900, 5100], z: [2700, 3100] });
    expect(b.get('C-1')!.kind).toBe('column');
    expect(aabb(b.get('C-1')!.corners)).toEqual({ x: [7750, 8250], y: [-250, 250], z: [0, 3000] });
    expect(b.get('S-1')!.kind).toBe('slab');
    expect(aabb(b.get('S-1')!.corners)).toEqual({ x: [0, 10000], y: [0, 8000], z: [3000, 3200] });
    expect(aabb(b.get('C-2')!.corners)).toEqual({ x: [12000, 12300], y: [0, 300], z: [0, 3000] });
  });

  test('回した壁の平面の形は、斜めに広がらない細長い四角（向きの付いた箱なので）', () => {
    const w2 = byName(openStructure().doc).get('W-2')!;
    expect(w2.footprint).toHaveLength(4);
    const xs = w2.footprint.map((p) => Math.round(p.x)), ys = w2.footprint.map((p) => Math.round(p.y));
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([-100, 100, 0, 5000]);
  });

  test('.cadmix に保存して開いても同じ。箱の数がおかしい .cadmix は「形が違う」と知らせる', () => {
    const d = openStructure().doc;
    const back = parseDocument(serializeDocument(d));
    expect(buildingElements(back).map((b) => b.name).sort()).toEqual(['B-1', 'C-1', 'C-2', 'S-1', 'W-1', 'W-2']);
    const broken = structuredClone(d);
    const w = broken.foreign!.find((x) => x.source === 'ifc' && x.type === 'IFCWALL') as { box?: { min: Vec3 } };
    w.box!.min = { x: Number.NaN, y: 0, z: 0 };
    expect(validateDocument(broken)).toContain('相手の CAD の情報の形が違います');
  });

  test('同じファイルの同じ物（file と root が同じ）が2つあっても、IFC には1回だけ書き、画面にも1つだけ出す', () => {
    const d = openStructure().doc;
    const wall = d.foreign!.find((x) => x.source === 'ifc' && x.type === 'IFCWALL')!;
    const dup: CadmixDocument = { ...d, foreign: [...d.foreign!, structuredClone(wall)] };
    const out = exportIfc(dup, { schema: 'IFC4', now: NOW });
    expect(out.match(/=IFCWALL\(/g)).toHaveLength(2);
    expect(buildingElements(dup)).toHaveLength(6);
  });
});

const supply = (d: CadmixDocument, z: number, points: ({ x: number; y: number } | Vec3)[]) =>
  routePipe(d, { systemKind: 'supply', size: '20A', material: 'VP', z, points }).doc;
/** 建築の物とぶつかる干渉だけ */
const withBuilding = (d: CadmixDocument) => findClashes(d).filter((c) => c.b.startsWith('bld:'));

describe('建築の物との干渉チェック', () => {
  test('壁を横切る管は「貫通」（スリーブか開口が要る）。壁の名前が文に出る', () => {
    const d = supply(openStructure().doc, 1000, [{ x: 3000, y: 1000 }, { x: 3000, y: 3000 }]);
    const c = withBuilding(d);
    expect(c.map((x) => x.level)).toEqual(['sleeve']);
    expect(clashText(d, c[0]!).title).toBe('給水 20A が 壁 W-1 を通ります（スリーブか開口が要ります）');
    expect(Math.round(c[0]!.at.y)).toBe(2000);
  });

  test('梁の中を通る管は「重なり」、梁の下 10 mm は「近すぎ」、下 100 mm は何も出ない', () => {
    const cross = (z: number) => withBuilding(supply(openStructure().doc, z, [{ x: 3000, y: 4000 }, { x: 3000, y: 6000 }]));
    const inside = cross(2900);
    expect(inside.map((x) => x.level)).toEqual(['danger']);
    expect(Math.round(inside[0]!.overlap)).toBe(113);
    // 梁の下面 2700、管の外径 26（半分 13）
    expect(cross(2700 - 13 - 10).map((x) => x.level)).toEqual(['warning']);
    expect(cross(2700 - 13 - 100)).toEqual([]);
  });

  test('梁の名前が文に出る（重なり・近すぎ）', () => {
    const d = supply(openStructure().doc, 2900, [{ x: 3000, y: 4000 }, { x: 3000, y: 6000 }]);
    expect(clashText(d, withBuilding(d)[0]!).title).toBe('給水 20A と 梁 B-1 が 113 mm 重なっています');
  });

  test('壁に沿って 10 mm 離れて通る管は出さない（壁に沿わせるのはふつうの施工）。床の下を通る管も出さない', () => {
    expect(withBuilding(supply(openStructure().doc, 1000, [{ x: 1000, y: 1900 - 13 - 10 }, { x: 6000, y: 1900 - 13 - 10 }]))).toEqual([]);
    expect(withBuilding(supply(openStructure().doc, 2950 - 13, [{ x: 7000, y: 7000 }, { x: 9000, y: 7000 }]))).toEqual([]);
  });

  test('横に走って床に食い込む管は「貫通」ではなく「重なり」（両端が床の外にある時だけ貫通）', () => {
    const d = supply(openStructure().doc, 3000 - 5, [{ x: 7000, y: 7000 }, { x: 9000, y: 7000 }]);
    const c = withBuilding(d);
    expect(c.map((x) => x.level)).toEqual(['danger']);
    expect(clashText(d, c[0]!).title).toBe('給水 20A と 床 S-1 が 8 mm 重なっています');
  });

  test('床を縦に通る立て管は、床の「貫通」', () => {
    const d = supply(openStructure().doc, 2500, [{ x: 5000, y: 7000 }, { x: 5000, y: 7000, z: 3500 }]);
    const c = withBuilding(d);
    expect(c.map((x) => x.level)).toEqual(['sleeve']);
    expect(clashText(d, c[0]!).title).toContain('床 S-1');
  });

  test('角ダクトも比べる（梁を横切る 400×300 は重なり）。建築の物どうし（床と柱など）は比べない', () => {
    const doc = openStructure().doc;
    expect(findClashes(doc)).toEqual([]);
    const d = addDuctRun(doc, { sheetId: doc.sheets[0]!.id, points: [{ x: 2000, y: 4000 }, { x: 2000, y: 6000 }], system: 'sa', shape: 'rect', width: 400, height: 300, z: 2800 }).doc;
    const c = withBuilding(d);
    expect(c.map((x) => x.level)).toEqual(['danger']);
    expect(clashText(d, c[0]!).title).toMatch(/^ダクト 給気 400×300 と 梁 B-1 が \d+ mm 重なっています$/);
  });

  test('壁 3,000 枚・管 1,800 本でも 1 秒未満。升目を使わない全部の組と結果が同じ', () => {
    let d = createDocument('大きい');
    const foreign: NonNullable<CadmixDocument['foreign']> = [];
    const X = { x: 1, y: 0, z: 0 }, Y = { x: 0, y: 1, z: 0 }, Z = { x: 0, y: 0, z: 1 };
    for (let i = 0; i < 3000; i++) {
      const gx = (i % 60) * 2000, gy = Math.floor(i / 60) * 2000;
      foreign.push({ source: 'ifc', kind: 'product', type: 'IFCWALL', layerId: d.layers[0]!.id, schema: 'IFC4', file: 'f', root: i + 1, step: `#${i + 1}=IFCWALL();`,
        box: { o: { x: gx, y: gy, z: 0 }, x: X, y: Y, z: Z, min: { x: 0, y: -100, z: 0 }, max: { x: 1500, y: 100, z: 2700 } } });
    }
    d = { ...d, foreign };
    for (let i = 0; i < 1800; i++) {
      const x = (i % 60) * 2000 + 700, y = Math.floor(i / 60) * 2000 - 600;
      d = supply(d, 1000, [{ x, y }, { x, y: y + 1200 }]);
    }
    const t0 = performance.now();
    const fast = findClashes(d);
    const ms = performance.now() - t0;
    expect(fast.filter((c) => c.level === 'sleeve')).toHaveLength(1800);
    if (process.env.SHOW_MS) console.log(`clash ms ${ms.toFixed(0)}`);
    expect(ms).toBeLessThan(1000);
    expect(findClashes(d, { bruteForce: true }).map((c) => c.id).sort()).toEqual(fast.map((c) => c.id).sort());
   }, 60_000);
});

describe('建築の物の 3D 表示', () => {
  test('3D の場面に、壁・梁・柱・床が箱として入り、画面に写せる。表示を消したレイヤーの物は入れない', () => {
    const d = openStructure().doc;
    const scene = buildScene(d);
    expect(scene.buildings).toHaveLength(6);
    const b = sceneBounds(scene)!;
    expect([Math.round(b.minX), Math.round(b.maxX), Math.round(b.maxZ)]).toEqual([-50000, 12300, 3200]);
    const items = projectScene(scene, fitCamera(b, { width: 800, height: 600 }), { width: 800, height: 600 });
    expect(items.filter((x) => x.type === 'building')).toHaveLength(6);
    const wallLayer = d.foreign!.find((x) => x.source === 'ifc' && x.type === 'IFCWALL')!.layerId;
    expect(buildScene(setLayer(d, wallLayer, { visible: false })).buildings).toHaveLength(4);
  });
});
