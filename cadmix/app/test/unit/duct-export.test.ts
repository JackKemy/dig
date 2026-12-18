// M8 A：ダクトの書き出し。DXF（R12・R2018）・JWW は幅の2本の線と「SA 400×300」の文字、
// IFC は IfcDuctSegment・IfcDuctFitting（IFC2x3 は IfcFlowSegment・IfcFlowFitting と型）。
// CAD MIX の DXF を開き直すと、ダクトはダクトに戻る。管だけの図面の書き出しは前と同じ。
import { describe, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocument, parseDocument } from '../../src/core/doc';
import type { CadmixDocument, DuctSegment } from '../../src/core/types';
import { addDuctRun } from '../../src/core/duct';
import { encodeDxf, exportDxf, type DxfVersion } from '../../src/formats/dxf';
import { hasCadmixPipes, openCadmixDxf } from '../../src/formats/dxf-restore';
import { exportJww } from '../../src/formats/jww';
import { readJww } from '../../src/formats/jww-import';
import { exportIfc } from '../../src/formats/ifc';

const SAMPLES = join(__dirname, '..', '..', '..', 'replica', 'samples');
const NOW = new Date('2026-12-18T00:00:00Z');
const tmp = (name: string, data: string | Uint8Array) => { const f = join(mkdtempSync(join(tmpdir(), 'cadmix-')), name); writeFileSync(f, data); return f; };
const py = (script: string, file: string) => JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', script), file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

/** L 字の角ダクト（給気 400×300、中心 FL+2700）と、まっすぐな丸ダクト（排気 φ200、FL+2500） */
function withDucts(doc: CadmixDocument = createDocument('ダクト')): CadmixDocument {
  const sheetId = doc.sheets[0]!.id;
  const a = addDuctRun(doc, { sheetId, points: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 3000 }], system: 'sa', shape: 'rect', width: 400, height: 300, z: 2700 });
  return addDuctRun(a.doc, { sheetId, points: [{ x: 0, y: 2000 }, { x: 3000, y: 2000 }], system: 'ea', shape: 'round', width: 200, height: 200, z: 2500 }).doc;
}
const ductSegs = (d: CadmixDocument) => Object.values(d.ducts ?? {}).filter((e): e is DuctSegment => e.kind === 'duct');

describe('M8 ダクトの書き出し：DXF', () => {
  for (const version of ['R12', 'R2018'] as DxfVersion[]) {
    test(`${version}：ezdxf で開けて直す所が無い。ダクトのレイヤーに線 6 本と文字 3 つ`, () => {
      const r = py('check_dxf.py', tmp('d.dxf', encodeDxf(exportDxf(withDucts(), { version }), version)));
      expect(r.errors).toEqual([]);
      expect(r.fixes).toEqual([]);
      expect(r.counts.LINE).toBe(6);
      expect(r.texts).toEqual(expect.arrayContaining(['SA 400×300', 'EA φ200']));
    });

    test(`${version}：CAD MIX で開き直すと、ダクトとエルボに戻る（大きさ・系統・高さも）`, () => {
      const doc = withDucts();
      const bytes = encodeDxf(exportDxf(doc, { version }), version);
      expect(hasCadmixPipes(bytes)).toBe(true);
      const { doc: back, report } = openCadmixDxf(bytes, 'ダクト.dxf');
      expect(report.ducts).toBe(3);
      const segs = ductSegs(back).map((s) => `${s.system} ${s.shape} ${s.width}x${s.height} (${s.start.x},${s.start.y},${s.start.z})-(${s.end.x},${s.end.y})`).sort();
      expect(segs).toEqual([
        'ea round 200x200 (0,2000,2500)-(3000,2000)',
        'sa rect 400x300 (0,0,2700)-(5000,0)',
        'sa rect 400x300 (5000,0,2700)-(5000,3000)',
      ]);
      const elbows = Object.values(back.ducts!).filter((e) => e.kind === 'ductElbow');
      expect(elbows).toHaveLength(1);
      expect(elbows[0]!.kind === 'ductElbow' && back.ducts![elbows[0]!.segIds[0]]?.kind).toBe('duct');
      // ダクトの線・文字は一般の図形として残らない（二重にならない）
      expect(Object.keys(back.entities)).toHaveLength(0);
      expect(parseDocument(JSON.stringify(back)).ducts).toBeDefined();
    });
  }

  test('管だけの図面（M3 の見本）の書き出しは、ダクトを足す前と同じ', () => {
    const doc = parseDocument(readFileSync(join(SAMPLES, 'cadmix-sample-M3.cadmix'), 'utf8'));
    const dxf = readFileSync(join(SAMPLES, 'cadmix-sample-M4.dxf'));
    expect(Buffer.from(encodeDxf(exportDxf(doc, { version: 'R2018' }), 'R2018')).equals(dxf)).toBe(true);
    expect(Buffer.from(exportJww(doc).bytes).equals(readFileSync(join(SAMPLES, 'cadmix-sample-M4.jww')))).toBe(true);
  });
});

describe('M8 ダクトの書き出し：JWW・IFC', () => {
  test('JWW：ダクトのレイヤーに幅の線と文字が入る', () => {
    const rd = readJww(exportJww(withDucts()).bytes);
    const onDuct = rd.items.filter((i) => i.layer.endsWith('ダクト 給気') || i.layer.endsWith('ダクト 排気'));
    expect(onDuct.filter((i) => i.e.kind === 'line')).toHaveLength(6);
    expect(onDuct.filter((i) => i.e.kind === 'text').map((i) => (i.e.kind === 'text' ? i.e.text : ''))).toEqual(expect.arrayContaining(['SA 400×300', 'EA φ200']));
  });

  for (const schema of ['IFC4', 'IFC2X3'] as const) {
    test(`${schema}：IfcOpenShell で問題が無く、ダクトの形の大きさが合い、系統に入る`, () => {
      const r = py('check_ifc.py', tmp('d.ifc', exportIfc(withDucts(), { schema, now: NOW })));
      expect(r.errors).toEqual([]);
      expect(r.duct_shape_errors).toEqual([]);
      expect(r.guids_unique).toBe(true);
      const seg = schema === 'IFC4' ? 'IfcDuctSegment' : 'IfcFlowSegment:IfcDuctSegmentType';
      const fit = schema === 'IFC4' ? 'IfcDuctFitting' : 'IfcFlowFitting:IfcDuctFittingType';
      // [種類, 決まった型, 大きさ, 形の囲みの x・y・z の長さ（m）]
      expect(r.ducts).toEqual([
        [fit, 'BEND', '400×300', expect.any(Array)],
        [seg, 'RIGIDSEGMENT', '400×300', [0.4, 3, 0.3]],
        [seg, 'RIGIDSEGMENT', '400×300', [5, 0.4, 0.3]],
        [seg, 'RIGIDSEGMENT', 'φ200', [3, 0.2, 0.2]],
      ]);
      expect(r.ducts_in_storey).toBe(true);
      expect(r.systems).toMatchObject({ 'ダクト 給気': 3, 'ダクト 排気': 1 });
    });
  }
});
