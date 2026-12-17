// M6 Task 7：IFC を開いて配管に戻す
import { describe, expect, test } from 'vitest';
import { computeTakeoff } from '../../src/core/takeoff';
import { validateDocument } from '../../src/core/validate';
import { exportIfc } from '../../src/formats/ifc';
import { openIfc, readStep } from '../../src/formats/ifc-import';
import type { CadmixDocument, Fitting, PipeSegment } from '../../src/core/types';
import { mixedSite, toiletDrain } from './helpers/sites';

const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const fits = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is Fitting => e.kind === 'fitting');
const links = (d: CadmixDocument) => Object.values(d.ports).filter((p) => p.connectedTo).length;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const sysKind = (d: CadmixDocument, id: string) => d.systems.find((s) => s.id === id)!.kind;
const segKey = (d: CadmixDocument) => (s: PipeSegment) => [sysKind(d, s.systemId), s.size, s.material, r3(s.start.x), r3(s.start.y), r3(s.start.z), r3(s.end.x), r3(s.end.y), r3(s.end.z)].join(',');
const fitKey = (d: CadmixDocument) => (f: Fitting) => [sysKind(d, f.systemId), f.type, f.sizes.join('x'), f.material, r3(f.at.x), r3(f.at.y), r3(f.at.z)].join(',');
const enc = (s: string) => new TextEncoder().encode(s);

/** 2つの図面の配管が同じ（管・継手・つながり・材料表） */
function expectSamePipes(got: CadmixDocument, want: CadmixDocument) {
  expect(validateDocument(got)).toEqual([]);
  expect(segs(got).map(segKey(got)).sort()).toEqual(segs(want).map(segKey(want)).sort());
  expect(fits(got).map(fitKey(got)).sort()).toEqual(fits(want).map(fitKey(want)).sort());
  expect(links(got)).toBe(links(want));
  expect(computeTakeoff(got)).toEqual(computeTakeoff(want));
}

describe('STEP の読み手（readStep）', () => {
  test('参照・文字（日本語）・列挙・空・リスト・数・型つきの値を読む', () => {
    const m = readStep("ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n#1=IFCX('a\\X2\\6392\\X0\\''b',.ENUM.,$,*,(#2,#30),\n -1.5E3,IFCLABEL('c;d'),7);\n#2=IFCY();\nENDSEC;\nEND-ISO-10303-21;");
    expect(m.get(1)).toEqual({ type: 'IFCX', args: ["a排'b", { enum: 'ENUM' }, null, null, [{ ref: 2 }, { ref: 30 }], -1500, { type: 'IFCLABEL', value: 'c;d' }, 7] });
    expect(m.get(2)).toEqual({ type: 'IFCY', args: [] });
  });
});

describe('IFC を開いて配管に戻す', () => {
  test.each(['IFC4', 'IFC2X3'] as const)('CAD MIX の %s を開くと、管・継手・つながり・高さ・材料表が同じ', (schema) => {
    const d = mixedSite();
    const r = openIfc(enc(exportIfc(d, { schema })), '小さな現場.ifc');
    expectSamePipes(r.doc, d);
    expect(r.report).toMatchObject({ schema, segments: segs(d).length, fittings: fits(d).length, links: links(d) / 2, unconnected: 0, guessedSystem: 0 });
    expect(r.doc.project.name).toBe('小さな現場');
  });

  test.each(['IFC4', 'IFC2X3'] as const)('%s：Pset_CADMIX と標準の管の属性が無くても、管径は外径から、継手は形の種類と角度から戻る', (schema) => {
    const d = toiletDrain();
    const text = exportIfc(d, { schema }).replace(/'Pset_CADMIX'/g, "'Pset_Other'").replace(/'Pset_PipeSegmentTypeCommon'/g, "'Pset_Other2'").replace(/'NominalDiameter'/g, "'Other'");
    const r = openIfc(enc(text), 'x.ifc');
    expectSamePipes(r.doc, d);
  });

  test('ほかのソフトの IFC：m 単位・置き場所の入れ子・円を押し出した管が戻る', () => {
    const ifc = [
      'ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC2X3'));", 'ENDSEC;', 'DATA;',
      "#1=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);",
      '#2=IFCUNITASSIGNMENT((#1));',
      "#3=IFCPROJECT('p',$,'P',$,$,$,$,$,#2);",
      '#10=IFCCARTESIANPOINT((0.,0.,0.1));',
      '#11=IFCAXIS2PLACEMENT3D(#10,$,$);',
      '#12=IFCLOCALPLACEMENT($,#11);',
      '#20=IFCCARTESIANPOINT((1.,2.,0.5));',
      '#21=IFCDIRECTION((1.,0.,0.));',
      '#22=IFCDIRECTION((0.,1.,0.));',
      '#23=IFCAXIS2PLACEMENT3D(#20,#21,#22);',
      '#24=IFCLOCALPLACEMENT(#12,#23);',
      '#30=IFCCARTESIANPOINT((0.,0.));',
      '#31=IFCAXIS2PLACEMENT2D(#30,$);',
      "#32=IFCCIRCLEPROFILEDEF(.AREA.,$,#31,0.057);",
      '#33=IFCCARTESIANPOINT((0.,0.,0.));',
      '#34=IFCAXIS2PLACEMENT3D(#33,$,$);',
      '#35=IFCDIRECTION((0.,0.,1.));',
      '#36=IFCEXTRUDEDAREASOLID(#32,#34,#35,3.);',
      "#37=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#36));",
      '#38=IFCPRODUCTDEFINITIONSHAPE($,$,(#37));',
      "#40=IFCFLOWSEGMENT('g1',$,'Pipe',$,$,#24,#38,$);",
      "#41=IFCSYSTEM('g2',$,'\\X2\\7D666C34\\X0\\ 1',$,$);",
      "#42=IFCRELASSIGNSTOGROUP('g3',$,$,$,(#40),$,#41);",
      'ENDSEC;', 'END-ISO-10303-21;',
    ].join('\n');
    const r = openIfc(enc(ifc), 'other.ifc');
    const s = segs(r.doc);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ size: '100A', material: 'VP', start: { x: 1000, y: 2000, z: 600 }, end: { x: 4000, y: 2000, z: 600 } });
    expect(sysKind(r.doc, s[0]!.systemId)).toBe('supply'); // 給水 1
    expect(r.report).toMatchObject({ schema: 'IFC2X3', segments: 1, fittings: 0, guessedSystem: 0 });
  });

  test('系統の分からない管は排水にして知らせる。ダクトなど管でない物は数える', () => {
    const d = toiletDrain();
    let text = exportIfc(d, { schema: 'IFC4' }).replace(/'Pset_CADMIX'/g, "'Pset_Other'");
    text = text.replace(/IFCDISTRIBUTIONSYSTEM\(([^,]*),([^,]*),'[^']*',\$,\$,\$,\.DRAINAGE\.\)/, "IFCDISTRIBUTIONSYSTEM($1,$2,'X',$,$,$,.NOTDEFINED.)");
    text = text.replace('ENDSEC;\nEND-ISO', "#99999=IFCDUCTSEGMENT('d',$,'Duct',$,$,$,$,$,.RIGIDSEGMENT.);\nENDSEC;\nEND-ISO");
    const r = openIfc(enc(text), 'x.ifc');
    expect(segs(r.doc).every((s) => sysKind(r.doc, s.systemId) === 'drain')).toBe(true);
    expect(r.report.guessedSystem).toBe(segs(d).length + fits(d).length);
    expect(r.report.skipped).toMatchObject({ IFCDUCTSEGMENT: 1 });
  });

  test('IFC でないファイルは理由を出す', () => {
    expect(() => openIfc(enc('hello'), 'a.ifc')).toThrow('IFC のファイルではありません');
    expect(() => openIfc(enc('ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'AP214\'));\nENDSEC;\nDATA;\nENDSEC;'), 'a.stp')).toThrow('IFC ではありません（AP214）');
  });
});
