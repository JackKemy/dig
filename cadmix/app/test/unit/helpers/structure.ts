// 試験用：ほかのソフトが書いたような建築の物（壁・梁・柱・床）の入った IFC4 を作る（単体の試験とブラウザの試験で使う）
import { exportIfc } from '../../../src/formats/ifc';
import { readStep } from '../../../src/formats/ifc-import';
import { createDocument } from '../../../src/core/doc';
import { routePipe } from '../../../src/core/pipe';

const NOW = new Date('2026-12-18T09:00:00Z');

/** 遠くに管が1本だけの図面（建築の物とぶつからない） */
const farPipe = () => routePipe(createDocument('建築あり'), { systemKind: 'supply', size: '20A', material: 'VP', z: 0, points: [{ x: -50000, y: -50000 }, { x: -49000, y: -50000 }] }).doc;

/**
 * ほかのソフトが書いたような建築の物を足した IFC4：
 * 壁 W-1（四角の断面、x 1000〜6000・y 1900〜2100・高さ 0〜2700）、
 * 壁 W-2（向きを 90° 回した置き場所。x −100〜100・y 0〜5000）、
 * 梁 B-1（H 形 200×400 を x の向きに 6000 押し出す。y 4900〜5100・z 2700〜3100）、
 * 柱 C-1（丸 半径 250、中心 (8000, 0)、高さ 0〜3000）、
 * 床 S-1（折れ線で囲った 10000×8000、z 3000〜3200）、
 * 柱 C-2（面の集まり（FacetedBrep）の箱。x 12000〜12300・y 0〜300・z 0〜3000）
 */
export function withStructure(): string {
  const base = exportIfc(farPipe(), { schema: 'IFC4', now: NOW });
  const m = readStep(base);
  const idOf = (type: string) => [...m].find(([, e]) => e.type === type)![0];
  const oh = idOf('IFCOWNERHISTORY'), body = idOf('IFCGEOMETRICREPRESENTATIONSUBCONTEXT'), storey = idOf('IFCBUILDINGSTOREY');
  const stPl = (m.get(storey)!.args[5] as { ref: number }).ref;
  const L: string[] = [];
  let n = 90000;
  const E = (b: string) => { const id = `#${++n}`; L.push(`${id}=${b};`); return id; };
  const f = (v: number) => (Number.isInteger(v) ? `${v}.` : String(v));
  const pt = (...xs: number[]) => E(`IFCCARTESIANPOINT((${xs.map(f).join(',')}))`);
  const dir = (...xs: number[]) => E(`IFCDIRECTION((${xs.map(f).join(',')}))`);
  const ax3 = (o: number[], z?: number[], x?: number[]) => E(`IFCAXIS2PLACEMENT3D(${pt(...o)},${z ? dir(...z) : '$'},${x ? dir(...x) : '$'})`);
  const place = (o: number[], z?: number[], x?: number[]) => E(`IFCLOCALPLACEMENT(#${stPl},${ax3(o, z, x)})`);
  const shape = (item: string, kind = 'SweptSolid') => E(`IFCPRODUCTDEFINITIONSHAPE($,$,(${E(`IFCSHAPEREPRESENTATION(#${body},'Body','${kind}',(${item}))`)}))`);
  const extrude = (prof: string, depth: number, pos = ax3([0, 0, 0])) => E(`IFCEXTRUDEDAREASOLID(${prof},${pos},${dir(0, 0, 1)},${f(depth)})`);
  const p2 = (x: number, y: number) => E(`IFCAXIS2PLACEMENT2D(${E(`IFCCARTESIANPOINT((${f(x)},${f(y)}))`)},$)`);
  const rect = (cx: number, cy: number, w: number, d: number) => E(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${p2(cx, cy)},${f(w)},${f(d)})`);
  const inside: string[] = [];
  const product = (type: string, guid: string, name: string, pl: string, sh: string, tail: string) =>
    inside.push(E(`${type}('${guid.padEnd(22, '0')}',#${oh},'${name}',$,$,${pl},${sh},$${tail})`));
  product('IFCWALL', '3StWallA', 'W-1', place([1000, 2000, 0]), shape(extrude(rect(2500, 0, 5000, 200), 2700)), ',.STANDARD.');
  product('IFCWALL', '3StWallB', 'W-2', place([0, 0, 0], [0, 0, 1], [0, 1, 0]), shape(extrude(rect(2500, 0, 5000, 200), 2700)), ',.STANDARD.');
  const ibeam = E(`IFCISHAPEPROFILEDEF(.AREA.,$,${p2(0, 0)},200.,400.,8.,13.,$,$,$)`);
  product('IFCBEAM', '3StBeam1', 'B-1', place([0, 5000, 2900]), shape(extrude(ibeam, 6000, ax3([0, 0, 0], [1, 0, 0], [0, 1, 0]))), ',.BEAM.');
  const circle = E(`IFCCIRCLEPROFILEDEF(.AREA.,$,${p2(0, 0)},250.)`);
  product('IFCCOLUMN', '3StCol1', 'C-1', place([8000, 0, 0]), shape(extrude(circle, 3000)), ',.COLUMN.');
  const corners2 = [[0, 0], [10000, 0], [10000, 8000], [0, 8000], [0, 0]].map(([x, y]) => E(`IFCCARTESIANPOINT((${f(x!)},${f(y!)}))`));
  const outline = E(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${E(`IFCPOLYLINE((${corners2.join(',')}))`)})`);
  product('IFCSLAB', '3StSlab1', 'S-1', place([0, 0, 3000]), shape(extrude(outline, 200)), ',.FLOOR.');
  const c = [[0, 0, 0], [300, 0, 0], [300, 300, 0], [0, 300, 0], [0, 0, 3000], [300, 0, 3000], [300, 300, 3000], [0, 300, 3000]].map((q) => pt(...q));
  const face = (...i: number[]) => E(`IFCFACE((${E(`IFCFACEOUTERBOUND(${E(`IFCPOLYLOOP((${i.map((k) => c[k]).join(',')}))`)},.T.)`)}))`);
  const faces = [face(0, 1, 2, 3), face(4, 5, 6, 7), face(0, 1, 5, 4), face(1, 2, 6, 5), face(2, 3, 7, 6), face(3, 0, 4, 7)];
  const brep = E(`IFCFACETEDBREP(${E(`IFCCLOSEDSHELL((${faces.join(',')}))`)})`);
  product('IFCCOLUMN', '3StCol2', 'C-2', place([12000, 0, 0]), shape(brep, 'Brep'), ',.COLUMN.');
  E(`IFCRELCONTAINEDINSPATIALSTRUCTURE('3StRelCont000000000000',#${oh},$,$,(${inside.join(',')}),#${storey})`);
  return base.replace(/\nENDSEC;\nEND-ISO-10303-21;/, `\n${L.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`);
}

