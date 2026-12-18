// M4 Task 3：IFC4・IFC2x3 書き出し。IfcOpenShell（別の作り手の道具）で開いて確かめる
import { describe, expect, test } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportIfc } from '../../src/formats/ifc';
import type { CadmixDocument, Fitting, PipeSegment } from '../../src/core/types';
import { mixedSite } from './helpers/sites';

const NOW = new Date('2026-12-16T09:00:00Z');
const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const fits = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is Fitting => e.kind === 'fitting');
const hasIfcos = spawnSync('python3', ['-c', 'import ifcopenshell'], { encoding: 'utf8' }).status === 0;
const check = (text: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'cadmix-'));
  const file = join(dir, 'a.ifc');
  writeFileSync(file, text);
  return JSON.parse(execFileSync('python3', ['-I', join(__dirname, '..', 'check_ifc.py'), file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
};

describe('IFC 書き出し（どちらの版も）', () => {
  test('STEP の形：先頭・版の名前・最後。日本語は \\X2\\ で書き、そのままの文字は入れない', () => {
    for (const schema of ['IFC4', 'IFC2X3'] as const) {
      const t = exportIfc(mixedSite(), { schema, now: NOW });
      expect(t.startsWith('ISO-10303-21;\n')).toBe(true);
      expect(t).toContain(`FILE_SCHEMA(('${schema}'));`);
      expect(t.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
      expect(/[^\x00-\x7f]/.test(t)).toBe(false);
      expect(t).toContain('\\X2\\63926C34\\X0\\'); // 排水
    }
  });

  test('GUID は重ならず、2回出しても同じ', () => {
    const a = exportIfc(mixedSite(), { schema: 'IFC4', now: NOW });
    const d = mixedSite();
    const b1 = exportIfc(d, { schema: 'IFC4', now: NOW }), b2 = exportIfc(d, { schema: 'IFC4', now: NOW });
    expect(b1).toBe(b2);
    const guids = [...a.matchAll(/=IFC[A-Z0-9]+\('([0-9A-Za-z_$]{22})'/g)].map((m) => m[1]);
    expect(guids.length).toBeGreaterThan(30);
    expect(new Set(guids).size).toBe(guids.length);
  });
});

describe.skipIf(!hasIfcos).each(['IFC4', 'IFC2X3'] as const)('IfcOpenShell で開いて確かめる（%s）', (schema) => {
  const d = mixedSite();
  const r = check(exportIfc(d, { schema, now: NOW }));

  test('検査（スキーマと規則）に合格し、GUID が重ならない', () => {
    expect(r.schema).toBe(schema);
    expect(r.errors).toEqual([]);
    expect(r.guids_unique).toBe(true);
    expect(r.project).toBe(d.project.name);
  });

  test('管・継手・接続口・つながりの数が図面と同じ', () => {
    expect(r.segments).toBe(segs(d).length);
    expect(r.fittings).toBe(fits(d).length);
    expect(r.ports).toBe(Object.keys(d.ports).length);
    expect(r.ports_without_owner).toBe(0);
    expect(r.connections).toBe(Object.values(d.ports).filter((p) => p.connectedTo).length / 2);
    expect(r.fitting_kinds).toEqual(['BEND', 'BEND', 'BEND', 'JUNCTION', 'JUNCTION', 'TRANSITION']);
  });

  test('接続口の位置（実寸・高さ込み）が図面と同じ', () => {
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const want = Object.values(d.ports).map((p) => [r3(p.at.x), r3(p.at.y), r3(p.at.z)]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!);
    const got = (r.port_points as number[][]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!);
    expect(got).toEqual(want);
  });

  test('どの管・継手にも形が作れる（立て管・勾配・レジューサ・チーズ・Y 管）', () => {
    expect(r.shape_errors).toEqual([]);
  });

  test('階に入り、系統（排水・給水）にまとめられ、管径・材料が付く', () => {
    expect(r.in_storey).toBe(true);
    const nDrain = Object.values(d.mep).filter((e) => d.systems.find((s) => s.id === e.systemId)!.kind === 'drain').length;
    expect(r.systems).toMatchObject({ 排水: nDrain, 給水: Object.keys(d.mep).length - nDrain });
    expect(r.sizes).toEqual(segs(d).map((s) => s.size).sort());
    expect(r.materials).toEqual(expect.arrayContaining(['VP', 'HIVP']));
    if (schema === 'IFC2X3') expect(r.types).toEqual(['IfcPipeFittingType', 'IfcPipeSegmentType']);
  });
});

describe.skipIf(!hasIfcos)('とても短い管', () => {
  test('長さ 1 ミリの管と、その先の立て管にも形が作れる', async () => {
    const { createDocument } = await import('../../src/core/doc');
    const { routePipe } = await import('../../src/core/pipe');
    const d = routePipe(createDocument('短い'), { systemKind: 'drain', size: '50A', material: 'VP', z: 0, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0, z: 1 }] }).doc;
    for (const schema of ['IFC4', 'IFC2X3'] as const) {
      const r = check(exportIfc(d, { schema, now: NOW }));
      expect(r.errors).toEqual([]);
      expect(r.shape_errors).toEqual([]);
      expect(r.segments).toBe(2);
    }
  }, 30_000); // IfcOpenShell（Python）を2回動かすので、ほかの試験と同時だと 5 秒を超えることがある
  test('長さ 0.005 ミリの管と立て管（CAD MIX が描ける一番短い長さの近く）にも形が作れる', async () => {
    const { createDocument } = await import('../../src/core/doc');
    const { routePipe } = await import('../../src/core/pipe');
    const d = routePipe(createDocument('短い'), { systemKind: 'drain', size: '50A', material: 'VP', z: 0, points: [{ x: 0, y: 0 }, { x: 0.005, y: 0 }, { x: 0.005, y: 0, z: 0.005 }] }).doc;
    for (const schema of ['IFC4', 'IFC2X3'] as const) {
      const r = check(exportIfc(d, { schema, now: NOW }));
      expect(r.errors).toEqual([]);
      expect(r.shape_errors).toEqual([]);
      expect(r.segments).toBe(2);
    }
  }, 30_000); // IfcOpenShell（Python）を2回動かすので、ほかの試験と同時だと 5 秒を超えることがある
});
