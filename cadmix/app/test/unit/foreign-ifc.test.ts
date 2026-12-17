// M7 助手E：IFC を開いた時、配管にしない物（壁・床・部屋・ダクトなど）を STEP の文のまま保管し、同じ版の IFC に書き戻す
import { describe, expect, test } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseDocument, serializeDocument } from '../../src/core/doc';
import { validateDocument } from '../../src/core/validate';
import { keptOnLayer, removeKept } from '../../src/core/layers';
import { exportIfc, type IfcSchema } from '../../src/formats/ifc';
import { openIfc, readStep } from '../../src/formats/ifc-import';
import { exportLosses } from '../../src/formats/losses';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import type { CadmixDocument } from '../../src/core/types';
import { toiletDrain } from './helpers/sites';

const NOW = new Date('2026-12-17T09:00:00Z');
const enc = (s: string) => new TextEncoder().encode(s);
const hasIfcos = spawnSync('python3', ['-c', 'import ifcopenshell'], { encoding: 'utf8' }).status === 0;
const tmp = mkdtempSync(join(tmpdir(), 'cadmix-keep-ifc-'));
type Check = {
  errors: string[]; shape_errors: string[]; segments: number; fittings: number; guids_unique: boolean; in_storey: boolean;
  others: string[]; others_in_storey: boolean; other_shape_errors: string[]; other_psets: string[]; other_types: string[]; other_materials: string[];
  styled_items: number; other_points: (string | number)[][]; owner_histories: number; unit_assignments: number; si_units: number; contexts: number; sub_contexts: number; project_contexts: number;
};
const check = (text: string): Check => {
  if (process.env.KEEP_DUMP) writeFileSync(process.env.KEEP_DUMP, text);
  const file = join(tmp, `${Math.random().toString(36).slice(2)}.ifc`);
  writeFileSync(file, text);
  return JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_ifc.py'), file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })) as Check;
};

/**
 * CAD MIX の IFC に、ほかのソフトが書いたような物を足す：壁2枚（同じ型・材料・押し出した四角・色）、部屋1つ、
 * IFC4 ならダクト1本。壁と部屋は元の階に入れる（壁は階の中の置き場所の入れ子、部屋は階にまとめる）
 */
function withBuilding(schema: IfcSchema, opts: { duct?: boolean; metre?: boolean; movedStorey?: boolean; degree?: boolean; angleProp?: boolean } = {}): string {
  const base = exportIfc(toiletDrain(), { schema, now: NOW });
  const m = readStep(base);
  const idOf = (type: string) => [...m].find(([, e]) => e.type === type)![0];
  const oh = idOf('IFCOWNERHISTORY'), body = idOf('IFCGEOMETRICREPRESENTATIONSUBCONTEXT'), storey = idOf('IFCBUILDINGSTOREY');
  let stPl = (m.get(storey)!.args[5] as { ref: number }).ref;
  const L0: string[] = [];
  if (opts.movedStorey) {
    // 階の置き場所を、ずらして回した物にかえる（壁と部屋は、この置き場所に対して置く）
    const bld = (m.get([...m].find(([, e]) => e.type === 'IFCBUILDING')![0])!.args[5] as { ref: number }).ref;
    L0.push('#89990=IFCCARTESIANPOINT((100.,200.,3000.));', '#89991=IFCDIRECTION((0.,0.,1.));', '#89992=IFCDIRECTION((0.,1.,0.));',
      '#89993=IFCAXIS2PLACEMENT3D(#89990,#89991,#89992);', `#89994=IFCLOCALPLACEMENT(#${bld},#89993);`);
    stPl = 89994;
  }
  const ifc4 = schema === 'IFC4';
  const L: string[] = [...L0];
  let n = 90000;
  const E = (b: string) => { const id = `#${++n}`; L.push(`${id}=${b};`); return id; };
  const pt3 = (x: number, y: number, z: number) => E(`IFCCARTESIANPOINT((${x}.,${y}.,${z}.))`);
  const zDir = E('IFCDIRECTION((0.,0.,1.))');
  // 色（IFC4 は面の様式をそのまま、IFC2x3 は様式の割り当てを通す）
  const colour = E("IFCCOLOURRGB($,0.6,0.6,0.6)");
  const shading = E(ifc4 ? `IFCSURFACESTYLESHADING(${colour},0.)` : `IFCSURFACESTYLESHADING(${colour})`);
  const surf = E(`IFCSURFACESTYLE('grey',.BOTH.,(${shading}))`);
  const style = ifc4 ? surf : E(`IFCPRESENTATIONSTYLEASSIGNMENT((${surf}))`);
  const box = (x: number, y: number, w: number, d: number, h: number) => {
    const p2 = E(`IFCAXIS2PLACEMENT2D(${E(`IFCCARTESIANPOINT((${w / 2}.,${d / 2}.))`)},$)`);
    const prof = E(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${p2},${w}.,${d}.)`);
    const solidPos = E(`IFCAXIS2PLACEMENT3D(${pt3(0, 0, 0)},$,$)`);
    const solid = E(`IFCEXTRUDEDAREASOLID(${prof},${solidPos},${zDir},${h}.)`);
    E(`IFCSTYLEDITEM(${solid},(${style}),$)`);
    const rep = E(`IFCSHAPEREPRESENTATION(#${body},'Body','SweptSolid',(${solid}))`);
    const shape = E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
    const pl = E(`IFCLOCALPLACEMENT(#${stPl},${E(`IFCAXIS2PLACEMENT3D(${pt3(x, y, 0)},$,$)`)})`);
    return { pl, shape };
  };
  const w1 = box(-2000, -2000, 5000, 200, 2700), w2 = box(-2000, 1000, 5000, 200, 2700), sp = box(-1800, -1800, 4600, 2800, 2400);
  const wall1 = E(`IFCWALL('3KeepWall1000000000000',#${oh},'Wall 1',$,$,${w1.pl},${w1.shape},$${ifc4 ? ',.STANDARD.' : ''})`);
  const wall2 = E(`IFCWALL('3KeepWall2000000000000',#${oh},'Wall 2',$,$,${w2.pl},${w2.shape},$${ifc4 ? ',.STANDARD.' : ''})`);
  const space = E(`IFCSPACE('3KeepSpace100000000000',#${oh},'101',$,$,${sp.pl},${sp.shape},'Toilet',.ELEMENT.,${ifc4 ? '.SPACE.' : '.INTERNAL.'},$)`);
  const inside = [wall1, wall2];
  if (opts.duct) {
    const du = box(0, 0, 1000, 300, 200);
    inside.push(E(`IFCDUCTSEGMENT('3KeepDuct1000000000000',#${oh},'Duct',$,$,${du.pl},${du.shape},$,.RIGIDSEGMENT.)`));
  }
  E(`IFCRELCONTAINEDINSPATIALSTRUCTURE('3KeepRelCont1000000000',#${oh},$,$,(${inside.join(',')}),#${storey})`);
  E(`IFCRELAGGREGATES('3KeepRelAgg10000000000',#${oh},$,$,#${storey},(${space}))`);
  const prop = E("IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('1h'),$)");
  const pset = E(`IFCPROPERTYSET('3KeepPset1000000000000',#${oh},'Pset_WallCommon',$,(${prop}))`);
  E(`IFCRELDEFINESBYPROPERTIES('3KeepRelPset1000000000',#${oh},$,$,(${wall1}),${pset})`);
  if (opts.angleProp) {
    // 角度の値（傾き）を持つ属性：角度の単位が「度」の時、ラジアンの CAD MIX の IFC にそのまま書くと値の意味が変わる
    const slope = E("IFCPROPERTYSINGLEVALUE('Slope',$,IFCPLANEANGLEMEASURE(30.),$)");
    const ps2 = E(`IFCPROPERTYSET('3KeepPset2000000000000',#${oh},'Pset_Slope',$,(${slope}))`);
    E(`IFCRELDEFINESBYPROPERTIES('3KeepRelPset2000000000',#${oh},$,$,(${wall2}),${ps2})`);
  }
  const wtype = E(`IFCWALLTYPE('3KeepWallType100000000',#${oh},'RC200',$,$,$,$,$,$,.STANDARD.)`);
  E(`IFCRELDEFINESBYTYPE('3KeepRelType1000000000',#${oh},$,$,(${wall1},${wall2}),${wtype})`);
  const mat = E(ifc4 ? "IFCMATERIAL('Concrete',$,$)" : "IFCMATERIAL('Concrete')");
  E(`IFCRELASSOCIATESMATERIAL('3KeepRelMat10000000000',#${oh},$,$,(${wall1},${wall2}),${mat})`);
  let text = base.replace(/\nENDSEC;\nEND-ISO-10303-21;/, `\n${L.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`);
  if (opts.movedStorey) text = text.replace(new RegExp(`(#${storey}=IFCBUILDINGSTOREY\\('[^']*',#\\d+,'[^']*',\\$,\\$,)#\\d+`), '$1#89994');
  if (opts.degree) {
    // Revit などの書き方：角度の単位を「度」（ラジアンからの換算）にする
    text = text.replace('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)', 'IFCCONVERSIONBASEDUNIT(#89981,.PLANEANGLEUNIT.,\'DEGREE\',#89983)')
      .replace(/\nENDSEC;\nEND-ISO-10303-21;/, "\n#89981=IFCDIMENSIONALEXPONENTS(0,0,0,0,0,0,0);\n#89982=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);\n#89983=IFCMEASUREWITHUNIT(IFCPLANEANGLEMEASURE(0.0174532925199433),#89982);\nENDSEC;\nEND-ISO-10303-21;");
  }
  if (opts.metre) text = text.replace('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)', 'IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)');
  return text;
}

const keptTypes = (d: CadmixDocument) => (d.foreign ?? []).filter((f) => f.source === 'ifc').map((f) => f.type).sort();

describe('IFC を開く時に保管する', () => {
  test('壁・部屋・ダクトは保管し、配管は今までどおり戻る。レイヤーの設定で種類ごとに数が見える', () => {
    const r = openIfc(enc(withBuilding('IFC4', { duct: true })), '建物つき.ifc');
    expect(validateDocument(r.doc)).toEqual([]);
    expect(r.report.segments).toBe(Object.values(toiletDrain().mep).filter((e) => e.kind === 'segment').length);
    expect(keptTypes(r.doc)).toEqual(['IFCDUCTSEGMENT', 'IFCSPACE', 'IFCWALL', 'IFCWALL']);
    expect(r.report.kept).toEqual({ IFCWALL: 2, IFCSPACE: 1, IFCDUCTSEGMENT: 1 });
    expect(r.report.skipped.IFCDUCTSEGMENT).toBeUndefined();
    const wallLayer = r.doc.layers.find((l) => l.name === 'IFC_WALL')!;
    expect(wallLayer.locked).toBe(true);
    expect(keptOnLayer(r.doc, wallLayer.id)).toEqual({ IFCWALL: 2 });
    // 壁の文には、壁の型・材料・属性・色・置き場所の入れ子が入り、ほかの壁や配管は入らない
    const wall = r.doc.foreign!.find((f) => f.source === 'ifc' && f.type === 'IFCWALL')!;
    const step = wall.source === 'ifc' ? wall.step : '';
    for (const t of ['IFCWALLTYPE', 'IFCMATERIAL', 'IFCSTYLEDITEM', 'IFCRELASSOCIATESMATERIAL', 'IFCRELDEFINESBYTYPE', 'IFCOWNERHISTORY']) expect(step).toContain(t);
    expect(step).not.toContain('3KeepWall2000000000000');
    expect(step).not.toMatch(/IFCPIPESEGMENT|IFCBUILDINGSTOREY|IFCPROJECT\(/);
  });

  test('.cadmix に保存して開いても同じ', () => {
    const { doc } = openIfc(enc(withBuilding('IFC4')), 'a.ifc');
    expect(parseDocument(serializeDocument(doc)).foreign).toEqual(doc.foreign);
  });

  test('長さの単位が mm でない IFC は、位置がずれるので保管しない（数だけ知らせる）', () => {
    const r = openIfc(enc(withBuilding('IFC4', { metre: true })), 'a.ifc');
    expect(r.doc.foreign ?? []).toEqual([]);
    expect(r.report.kept).toEqual({});
    expect(r.report.skipped).toMatchObject({ IFCWALL: 2, IFCSPACE: 1 });
    expect(r.report.notKept).toEqual({ units: 3, angles: 0 });
  });

  test('角度の単位が「度」の IFC（Revit の書き方）でも、角度の値を持たない壁・部屋は保管して、書き戻せる', () => {
    const r = openIfc(enc(withBuilding('IFC4', { degree: true })), 'revit.ifc');
    expect(r.report.kept).toEqual({ IFCWALL: 2, IFCSPACE: 1 });
    expect(r.report.notKept).toEqual({ units: 0, angles: 0 });
    const out = exportIfc(r.doc, { schema: 'IFC4', now: NOW });
    expect(out.match(/IFCWALL\('/g)?.length).toBe(2);
    if (hasIfcos) {
      const c = check(out);
      expect(c.errors).toEqual([]);
      expect(c.other_shape_errors).toEqual([]);
    }
  }, 30_000);

  test('角度の単位が「度」の IFC で、角度の値を持つ物だけは保管せず、理由の数を知らせる', () => {
    const r = openIfc(enc(withBuilding('IFC4', { degree: true, angleProp: true })), 'revit.ifc');
    expect(r.report.kept).toEqual({ IFCWALL: 1, IFCSPACE: 1 });
    expect(r.report.notKept).toEqual({ units: 0, angles: 1 });
    expect(r.report.skipped).toMatchObject({ IFCWALL: 1 });
  });

  test('角度の単位がラジアンなら、角度の値を持つ物も保管する', () => {
    const r = openIfc(enc(withBuilding('IFC4', { angleProp: true })), 'a.ifc');
    expect(r.report.kept).toEqual({ IFCWALL: 2, IFCSPACE: 1 });
  });
});

describe('大きい IFC', () => {
  test('同じ型・材料の壁 3,000 枚でも、開く・書き出すが合わせて 5 秒未満で、数が合う', () => {
    const base = exportIfc(toiletDrain(), { schema: 'IFC4', now: NOW });
    const m = readStep(base);
    const idOf = (type: string) => [...m].find(([, e]) => e.type === type)![0];
    const oh = idOf('IFCOWNERHISTORY'), body = idOf('IFCGEOMETRICREPRESENTATIONSUBCONTEXT'), storey = idOf('IFCBUILDINGSTOREY');
    const L = ['#80001=IFCCARTESIANPOINT((0.,0.,0.));', '#80002=IFCAXIS2PLACEMENT3D(#80001,$,$);', '#80003=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,1000.,200.);',
      '#80004=IFCDIRECTION((0.,0.,1.));', '#80005=IFCEXTRUDEDAREASOLID(#80003,#80002,#80004,2700.);'];
    const walls: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const b = 100000 + i * 10;
      L.push(`#${b}=IFCCARTESIANPOINT((${i * 1000}.,0.,0.));`, `#${b + 1}=IFCAXIS2PLACEMENT3D(#${b},$,$);`, `#${b + 2}=IFCLOCALPLACEMENT($,#${b + 1});`,
        `#${b + 3}=IFCSHAPEREPRESENTATION(#${body},'Body','SweptSolid',(#80005));`, `#${b + 4}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${b + 3}));`,
        `#${b + 5}=IFCWALL('${`3W${i}`.padEnd(22, '0')}',#${oh},$,$,$,#${b + 2},#${b + 4},$,.STANDARD.);`);
      walls.push(`#${b + 5}`);
    }
    L.push(`#90001=IFCRELCONTAINEDINSPATIALSTRUCTURE('3BigCont00000000000000',#${oh},$,$,(${walls.join(',')}),#${storey});`,
      `#90002=IFCWALLTYPE('3BigType00000000000000',#${oh},'T',$,$,$,$,$,$,.STANDARD.);`, `#90003=IFCRELDEFINESBYTYPE('3BigRelType00000000000',#${oh},$,$,(${walls.join(',')}),#90002);`,
      "#90004=IFCMATERIAL('Concrete',$,$);", `#90005=IFCRELASSOCIATESMATERIAL('3BigRelMat000000000000',#${oh},$,$,(${walls.join(',')}),#90004);`);
    const text = base.replace(/\nENDSEC;\nEND-ISO-10303-21;/, `\n${L.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`);
    const t0 = performance.now();
    const doc = openIfc(enc(text), 'big.ifc').doc;
    const out = exportIfc(doc, { schema: 'IFC4', now: NOW });
    const ms = performance.now() - t0;
    expect(keptTypes(doc)).toHaveLength(3000);
    expect(out.match(/=IFCWALL\(/g)).toHaveLength(3000);
    expect(out.match(/=IFCWALLTYPE\(/g)).toHaveLength(1);
    expect(out.match(/=IFCRELDEFINESBYTYPE\(/g)).toHaveLength(1);
    expect(ms).toBeLessThan(5000);
  }, 30_000);
});

describe.skipIf(!hasIfcos)('IFC に書き戻す（IfcOpenShell で検査）', { timeout: 60_000 }, () => {
  test.each(['IFC4', 'IFC2X3'] as const)('%s：試験に使う「建物つきの IFC」そのものが検査に合う', (schema) => {
    const out = check(withBuilding(schema, { duct: schema === 'IFC4' }));
    expect(out.errors).toEqual([]);
    expect(out.other_shape_errors).toEqual([]);
    expect(out.others_in_storey).toBe(true);
  });

  test.each(['IFC4', 'IFC2X3'] as const)('%s：保管した物を、元の型・材料・属性・色つきで書き戻す。持ち主・単位・座標の決まりは増やさない', (schema) => {
    const src = openIfc(enc(withBuilding(schema, { duct: schema === 'IFC4' })), 'a.ifc').doc;
    const out = check(exportIfc(src, { schema, now: NOW }));
    expect(out.errors).toEqual([]);
    expect(out.shape_errors).toEqual([]);
    expect(out.other_shape_errors).toEqual([]);
    expect(out.guids_unique).toBe(true);
    expect(out.in_storey).toBe(true);
    expect(out.others).toEqual(schema === 'IFC4' ? ['IfcDuctSegment', 'IfcSpace', 'IfcWall', 'IfcWall'] : ['IfcSpace', 'IfcWall', 'IfcWall']);
    expect(out.others_in_storey).toBe(true);
    expect(out.other_psets).toEqual(['IfcWall:Pset_WallCommon']);
    expect(out.other_types).toEqual(['IfcWall:IfcWallType', 'IfcWall:IfcWallType']);
    expect(out.other_materials).toEqual(['IfcWall:Concrete', 'IfcWall:Concrete']);
    expect(out.styled_items).toBe(schema === 'IFC4' ? 4 : 3);
    expect([out.owner_histories, out.unit_assignments, out.si_units, out.contexts, out.sub_contexts, out.project_contexts]).toEqual([1, 1, 4, 1, 1, 1]);
  });

  test.each(['IFC4', 'IFC2X3'] as const)('%s：書き出し → 開く → 書き出し でも、保管した物の数は同じ', (schema) => {
    const first = openIfc(enc(withBuilding(schema, { duct: schema === 'IFC4' })), 'a.ifc').doc;
    const again = openIfc(enc(exportIfc(first, { schema, now: NOW })), 'a.ifc').doc;
    expect(validateDocument(again)).toEqual([]);
    expect(keptTypes(again)).toEqual(keptTypes(first));
    const out = check(exportIfc(again, { schema, now: NOW }));
    expect(out.errors).toEqual([]);
    expect(out.others).toHaveLength(keptTypes(first).length);
    expect(out.others_in_storey).toBe(true);
    expect(out.guids_unique).toBe(true);
  });

  test('元の階の置き場所がずれて回っていても、書き戻した物の実寸の位置と向きは同じ', () => {
    const src = withBuilding('IFC4', { movedStorey: true });
    const before = check(src);
    expect(before.errors).toEqual([]);
    expect(before.other_points.filter((p) => p[0] === 'IfcWall').map((p) => p.slice(10))).toContainEqual([2100, -1800, 3000]); // (-2000,-2000) を 90° 回して (100,200,3000) ずらす
    const out = check(exportIfc(openIfc(enc(src), 'a.ifc').doc, { schema: 'IFC4', now: NOW }));
    expect(out.errors).toEqual([]);
    expect(out.other_points).toEqual(before.other_points);
  });

  test('壁のレイヤーの保管を消すと、壁と壁だけの関係（材料・型）は書かない。部屋とダクトは残る', () => {
    const doc = openIfc(enc(withBuilding('IFC4', { duct: true })), 'a.ifc').doc;
    const wallLayer = doc.layers.find((l) => l.name === 'IFC_WALL')!.id;
    const out = check(exportIfc(removeKept(doc, wallLayer).doc, { schema: 'IFC4', now: NOW }));
    expect(out.errors).toEqual([]);
    expect(out.others).toEqual(['IfcDuctSegment', 'IfcSpace']);
    expect(out.other_types).toEqual([]);
  });

  test('IFC4 で保管した物は IFC2x3 では書かず、その事を知らせる', () => {
    const doc = openIfc(enc(withBuilding('IFC4', { duct: true })), 'a.ifc').doc;
    const out = check(exportIfc(doc, { schema: 'IFC2X3', now: NOW }));
    expect(out.errors).toEqual([]);
    expect(out.others).toEqual([]);
    const texts = (f: Parameters<typeof exportLosses>[1]) => exportLosses(doc, f).map((x) => x.text);
    expect(texts('ifc2x3')).toContain('IFC4 の IFC から保管した物（4 個）は、IFC2x3 では書けません（IFC4 で書き出すと残ります）');
    expect(texts('ifc4')).toContain('IFC から保管した物（壁・部屋など 4 個）は、そのまま書き戻します');
    expect(texts('ifc4').join('\n')).not.toMatch(/書けません|書き出せません/);
  });
});

describe('ほかの形式に書き出す時', { timeout: 60_000 }, () => {
  test('DXF・JWW には書けないと知らせ、DXF はそのまま正しく書ける', () => {
    const doc = openIfc(enc(withBuilding('IFC4', { duct: true })), 'a.ifc').doc;
    for (const f of ['dxf-r12', 'dxf-r2018', 'jww'] as const) {
      expect(exportLosses(doc, f).map((x) => x.text)).toContain('IFC から保管した物（4 個）は、この形式には書けません（.cadmix と IFC4 には残ります）');
    }
    const file = join(tmp, 'kept.dxf');
    writeFileSync(file, encodeDxf(exportDxf(doc, { version: 'R2018' }), 'R2018'));
    const out = JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_dxf.py'), file], { encoding: 'utf8' })) as { errors: string[]; fixes: string[] };
    expect(out.errors).toEqual([]);
    expect(out.fixes).toEqual([]);
  });
});
