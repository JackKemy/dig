// M7 助手A：IFC を開く時の後回しの直し（切れた型の参照・IfcIndexedPolyCurve・継手と管の照合の速さ・大きなファイル）
import { describe, expect, test } from 'vitest';
import { exportIfc } from '../../src/formats/ifc';
import { openIfc } from '../../src/formats/ifc-import';
import { validateDocument } from '../../src/core/validate';
import type { CadmixDocument, Fitting, PipeSegment } from '../../src/core/types';
import { toiletDrain } from './helpers/sites';
import { zigzagIfc } from './helpers/ifc-gen';

const enc = (s: string) => new TextEncoder().encode(s);
const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const fits = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is Fitting => e.kind === 'fitting');
const wrap = (lines: string[]) => ['ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
  '#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);', '#2=IFCUNITASSIGNMENT((#1));', "#3=IFCPROJECT('p',$,'P',$,$,$,$,$,#2);",
  ...lines, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n');

describe('6a. 型の参照が何も指していなくても止まらない', () => {
  test('管と継手の型（IfcRelDefinesByType）が無い番号を指していても、型なしで読み、数を知らせる', () => {
    const d = toiletDrain();
    let text = exportIfc(d, { schema: 'IFC4' });
    const seg = /#(\d+)=IFCPIPESEGMENT\(/.exec(text)![1];
    const fit = /#(\d+)=IFCPIPEFITTING\(/.exec(text)![1];
    // ほかの型の関係より後ろ（上書きされる位置）に、切れた参照を足す
    text = text.replace('ENDSEC;\nEND-ISO', `#999990=IFCRELDEFINESBYTYPE('x',$,$,$,(#${seg},#${fit}),#999999);\nENDSEC;\nEND-ISO`);
    const r = openIfc(enc(text), 'x.ifc');
    expect(segs(r.doc)).toHaveLength(segs(d).length);
    expect(fits(r.doc)).toHaveLength(fits(d).length);
    expect(r.report.missingTypes).toBe(2);
    expect(validateDocument(r.doc)).toEqual([]);
  });
});

describe('6b. IfcIndexedPolyCurve（IFC4 でよく使う芯の線）を読む', () => {
  test('点の並び（立体）だけの芯：始まりと終わりの管になる', () => {
    const r = openIfc(enc(wrap([
      '#10=IFCCARTESIANPOINTLIST3D(((0.,0.,100.),(3000.,0.,100.)));',
      '#11=IFCINDEXEDPOLYCURVE(#10,$,$);',
      '#12=IFCSWEPTDISKSOLID(#11,57.,$,$,$);',
      "#13=IFCSHAPEREPRESENTATION($,'Body','AdvancedSweptSolid',(#12));",
      '#14=IFCPRODUCTDEFINITIONSHAPE($,$,(#13));',
      "#15=IFCPIPESEGMENT('s',$,'Pipe',$,$,$,#14,$,.RIGIDSEGMENT.);",
    ])), 'x.ifc');
    expect(r.report.skipped['形の読めない管']).toBeUndefined();
    expect(segs(r.doc)).toHaveLength(1);
    expect(segs(r.doc)[0]).toMatchObject({ size: '100A', start: { x: 0, y: 0, z: 100 }, end: { x: 3000, y: 0, z: 100 } });
  });
  test('区切り（IfcLineIndex・IfcArcIndex）つき：一番長いまっすぐな所を管にする。2D の点の並びも読む', () => {
    const r = openIfc(enc(wrap([
      '#10=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(2000.,0.,0.),(2100.,100.,0.),(2200.,200.,0.)));',
      '#11=IFCINDEXEDPOLYCURVE(#10,(IFCLINEINDEX((1,2)),IFCARCINDEX((2,3,4))),.F.);',
      '#12=IFCSWEPTDISKSOLID(#11,57.,$,$,$);',
      "#13=IFCSHAPEREPRESENTATION($,'Body','AdvancedSweptSolid',(#12));",
      '#14=IFCPRODUCTDEFINITIONSHAPE($,$,(#13));',
      "#15=IFCPIPESEGMENT('s',$,'Pipe',$,$,$,#14,$,.RIGIDSEGMENT.);",
      '#20=IFCCARTESIANPOINTLIST2D(((0.,5000.),(0.,8000.)));',
      '#21=IFCINDEXEDPOLYCURVE(#20,$,$);',
      '#22=IFCSWEPTDISKSOLID(#21,57.,$,$,$);',
      "#23=IFCSHAPEREPRESENTATION($,'Body','AdvancedSweptSolid',(#22));",
      '#24=IFCPRODUCTDEFINITIONSHAPE($,$,(#23));',
      "#25=IFCPIPESEGMENT('t',$,'Pipe',$,$,$,#24,$,.RIGIDSEGMENT.);",
    ])), 'x.ifc');
    const ss = segs(r.doc).map((s) => [s.start.x, s.start.y, s.end.x, s.end.y]).sort((a, b) => a[1]! - b[1]!);
    expect(ss).toEqual([[0, 0, 2000, 0], [0, 5000, 0, 8000]]);
  });
});

describe('6c・6d. 大きな IFC も速く開く', () => {
  // 時間は、ほかの試験と同時に動いても揺れにくいよう、この試験が使った計算の時間（CPU の時間）で見る。
  // 直す前は継手×管の端を全部比べていたので、約 14 秒かかっていた（直した後は 2 秒くらい）
  test('管 10,000 本・継手 9,999 個（Pset_CADMIX 無し）を、計算の時間 6 秒以内で開き、全部つながる', () => {
    const text = zigzagIfc(10_000);
    const c0 = process.cpuUsage();
    const r = openIfc(enc(text), 'big.ifc');
    const c = process.cpuUsage(c0);
    expect(r.report).toMatchObject({ segments: 10_000, fittings: 9_999, links: 19_998, unconnected: 0, lostFittings: 0 });
    expect((c.user + c.system) / 1000).toBeLessThan(6000);
  }, 120_000);
});
