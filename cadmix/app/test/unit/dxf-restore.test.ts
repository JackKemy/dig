// M4 Task 1：CAD MIX が書き出した DXF から配管に戻す
import { describe, expect, test } from 'vitest';
import { createDocument } from '../../src/core/doc';
import { routePipe } from '../../src/core/pipe';
import { addEntity } from '../../src/core/entities';
import { computeTakeoff } from '../../src/core/takeoff';
import { validateDocument } from '../../src/core/validate';
import { encodeDxf, exportDxf } from '../../src/formats/dxf';
import { hasCadmixPipes, openCadmixDxf } from '../../src/formats/dxf-restore';
import type { CadmixDocument, Fitting, PipeSegment } from '../../src/core/types';
import { toiletDrain } from './helpers/sites';

const P = (x: number, y: number) => ({ x, y });
const segs = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is PipeSegment => e.kind === 'segment');
const fits = (d: CadmixDocument) => Object.values(d.mep).filter((e): e is Fitting => e.kind === 'fitting');
const links = (d: CadmixDocument) => Object.values(d.ports).filter((p) => p.connectedTo).length;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const segKey = (s: PipeSegment) => [s.size, s.material, r3(s.start.x), r3(s.start.y), r3(s.start.z), r3(s.end.x), r3(s.end.y), r3(s.end.z)].join(',');
const fitKey = (f: Fitting) => [f.type, f.sizes.join('x'), r3(f.at.x), r3(f.at.y), r3(f.at.z)].join(',');

/** 便所の排水＋作図レイヤーに線と文字 */
function site(): CadmixDocument {
  let d = toiletDrain();
  const draw = d.layers.find((l) => l.name === '作図')!.id;
  d = addEntity(d, { kind: 'line', layerId: draw, sheetId: d.sheets[0]!.id, a: P(-1000, -1000), b: P(7000, -1000) }).doc;
  d = addEntity(d, { kind: 'text', layerId: draw, sheetId: d.sheets[0]!.id, at: P(0, -1500), text: '便所の排水', height: 125, angle: 0 }).doc;
  return d;
}
const dxfOf = (d: CadmixDocument) => encodeDxf(exportDxf(d));

/** DXF の文字を「図形ごとの組の並び」に分け、書き換えてから戻す（ほかの CAD で直された DXF のまね） */
function editDxf(d: CadmixDocument, fn: (ents: string[][]) => string[][]): Uint8Array {
  const lines = exportDxf(d).split('\r\n');
  const start = lines.findIndex((l, i) => l === 'ENTITIES' && lines[i - 1] === '  2') + 1;
  const end = lines.indexOf('ENDSEC', start) - 1;
  const ents: string[][] = [];
  for (let i = start; i < end; i += 2) {
    if (lines[i] === '  0') ents.push([]);
    ents[ents.length - 1]!.push(lines[i]!, lines[i + 1]!);
  }
  const out = [...lines.slice(0, start), ...fn(ents).flat(), ...lines.slice(end)];
  return encodeDxf(out.join('\r\n'));
}
const xd = (e: string[]) => e.filter((_, i) => e[i - 1] === '1000');

describe('DXF から配管に戻す', () => {
  test('書き出して戻すと、管・継手・つながり・高さ・材料表が同じ', () => {
    const d = site();
    const r = openCadmixDxf(dxfOf(d), '小さな現場.dxf');
    expect(validateDocument(r.doc)).toEqual([]);
    expect(segs(r.doc).map(segKey).sort()).toEqual(segs(d).map(segKey).sort());
    expect(fits(r.doc).map(fitKey).sort()).toEqual(fits(d).map(fitKey).sort());
    expect(links(r.doc)).toBe(links(d));
    expect(computeTakeoff(r.doc)).toEqual(computeTakeoff(d));
    expect(r.report).toMatchObject({ segments: segs(d).length, fittings: fits(d).length, links: links(d) / 2, unconnected: 0, lostFittings: 0, entities: 2 });
    expect(r.doc.project.name).toBe('小さな現場');
    expect(r.doc.sheets[0]!.scale).toBe(50);
  });

  test('管の文字は図形として増えない（作図の線と文字だけ戻る）', () => {
    const r = openCadmixDxf(dxfOf(site()), 'a.dxf');
    const kinds = Object.values(r.doc.entities).map((e) => e.kind).sort();
    expect(kinds).toEqual(['line', 'text']);
    const draw = r.doc.layers.find((l) => l.name === '作図')!;
    expect(Object.values(r.doc.entities).every((e) => e.layerId === draw.id)).toBe(true);
    expect(draw.locked).toBe(false);
  });

  test('線が動いて継手から離れた時は、その所だけつながず数で知らせる', () => {
    const bytes = editDxf(site(), (ents) => ents.map((e) => {
      if (e[1] !== 'LINE' || !xd(e).includes('size=75A')) return e;
      const c = [...e];
      const i = c.findIndex((v, k) => v === ' 20' && k % 2 === 0);
      c[i + 1] = '50'; // 枝の始まり（チーズの位置）を 50 ずらす
      return c;
    }));
    const r = openCadmixDxf(bytes, 'a.dxf');
    expect(validateDocument(r.doc)).toEqual([]);
    expect(segs(r.doc)).toHaveLength(segs(site()).length);
    expect(r.report.unconnected).toBe(1); // チーズの口が1つあく
    expect(links(r.doc)).toBe(links(site()) - 2);
  });

  test('継手の点が消えていても管は戻し、曲がっている所を直結にはしない', () => {
    const d = site();
    const bytes = editDxf(d, (ents) => ents.filter((e) => !(e[1] === 'POINT' && xd(e).some((v) => v === 'type=elbow90') && e.includes('6000') && e[e.indexOf(' 20') + 1] === '0')));
    const r = openCadmixDxf(bytes, 'a.dxf');
    expect(validateDocument(r.doc)).toEqual([]);
    expect(fits(r.doc)).toHaveLength(fits(d).length - 1);
    expect(r.report.unconnected).toBe(2); // 曲がり角の2本の端
    expect(links(r.doc)).toBe(links(d) - 4);
  });

  test('管の無い所に残った継手の点は捨てて、数を知らせる', () => {
    const d = site();
    const bytes = editDxf(d, (ents) => ents.filter((e) => !(e[1] === 'LINE' && xd(e).includes('size=75A'))));
    const r = openCadmixDxf(bytes, 'a.dxf');
    expect(validateDocument(r.doc)).toEqual([]);
    // チーズは本管の2本にはつながる（1口あき）。消えた物は無い
    expect(r.report.lostFittings).toBe(0);
    const only = editDxf(d, (ents) => ents.filter((e) => !(e[1] === 'LINE' || e[1] === 'CIRCLE')));
    const r2 = openCadmixDxf(only, 'a.dxf');
    expect(fits(r2.doc)).toHaveLength(0);
    expect(r2.report.lostFittings).toBe(fits(d).length);
  });

  test('CAD MIX の印のない DXF は hasCadmixPipes が false、印があれば true', () => {
    let d = createDocument('a');
    d = addEntity(d, { kind: 'line', layerId: d.layers[1]!.id, sheetId: d.sheets[0]!.id, a: P(0, 0), b: P(1, 0) }).doc;
    expect(hasCadmixPipes(dxfOf(d))).toBe(false);
    expect(hasCadmixPipes(dxfOf(routePipe(d, { systemKind: 'supply', size: '20A', material: 'VP', z: 0, points: [P(0, 0), P(1000, 0)] }).doc))).toBe(true);
  });

  test('どの系統でも戻る（給水・給湯・排水・通気・雨水）', () => {
    let d = createDocument('a');
    const kinds = ['supply', 'hot', 'drain', 'vent', 'rain'] as const;
    kinds.forEach((k, i) => { d = routePipe(d, { systemKind: k, size: '50A', material: 'VP', z: i * 100, points: [P(0, i * 1000), P(1000, i * 1000), P(1000, i * 1000 + 500)] }).doc; });
    const r = openCadmixDxf(dxfOf(d), 'a.dxf');
    expect(validateDocument(r.doc)).toEqual([]);
    const sysKind = (x: CadmixDocument, id: string) => x.systems.find((s) => s.id === id)!.kind;
    expect(segs(r.doc).map((s) => sysKind(r.doc, s.systemId) + segKey(s)).sort()).toEqual(segs(d).map((s) => sysKind(d, s.systemId) + segKey(s)).sort());
  });
  test('おまけ情報が一部消えて配管に戻せない管は、線のまま残して数を知らせる', () => {
    const d = site();
    let n = 0;
    // 1本は管径が消え、もう1本は系統が分からない名前になった（ほかの CAD で直されたまね）
    const bytes = editDxf(d, (ents) => ents.map((e) => {
      if (e[1] !== 'LINE' || !xd(e).includes('kind=segment') || n >= 2) return e;
      n++;
      return e.map((v) => (n === 1 && /^size=/.test(v) ? 'size=' : n === 2 && /^system=/.test(v) ? 'system=gas' : v));
    }));
    expect(n).toBe(2);
    const r = openCadmixDxf(bytes, 'a.dxf');
    expect(validateDocument(r.doc)).toEqual([]);
    expect(segs(r.doc)).toHaveLength(segs(d).length - 2);
    const lines = Object.values(r.doc.entities).filter((e) => e.kind === 'line');
    expect(lines).toHaveLength(Object.values(d.entities).filter((e) => e.kind === 'line').length + 2);
    expect(r.report.skipped['配管に戻せず線のまま残した管']).toBe(2);
  });
  test('ほかの CAD で保存し直して、点がわずかにずれても（升目の境をまたいでも）つながる', () => {
    const d = site();
    // 曲がり角 (6000,0) の継手の点と、そこに来る横の管の端を、0.01mm の升目の境の両側へ少しだけずらす
    const val = (e: string[], code: string) => e.indexOf(code) + 1;
    const bytes = editDxf(d, (ents) => ents.map((e) => {
      const x = [...e];
      if (e[1] === 'POINT' && xd(e).includes('type=elbow90') && Number(e[val(e, ' 10')]) === 6000 && Number(e[val(e, ' 20')]) === 0) x[val(e, ' 10')] = '6000.005001';
      if (e[1] === 'LINE' && xd(e).includes('kind=segment') && Number(e[val(e, ' 11')]) === 6000 && Number(e[val(e, ' 21')]) === 0) x[val(e, ' 11')] = '6000.004999';
      if (e[1] === 'LINE' && xd(e).includes('kind=segment') && Number(e[val(e, ' 10')]) === 6000 && Number(e[val(e, ' 20')]) === 0 && Number(e[val(e, ' 21')]) === 0) x[val(e, ' 10')] = '6000.004999';
      return x;
    }));
    const r = openCadmixDxf(bytes, 'a.dxf');
    expect(r.report.unconnected).toBe(0);
    expect(links(r.doc)).toBe(links(d));
  });
  test('単位（$INSUNITS）が cm に変わっていても、管とほかの図形を同じ倍率で戻す', () => {
    const d = site();
    const text = exportDxf(d, { version: 'R2018' }).replace('$INSUNITS\r\n 70\r\n4\r\n', '$INSUNITS\r\n 70\r\n5\r\n');
    expect(text).toContain('$INSUNITS\r\n 70\r\n5\r\n');
    const r = openCadmixDxf(encodeDxf(text, 'R2018'), 'a.dxf');
    const maxX = Math.max(...segs(r.doc).flatMap((s) => [s.start.x, s.end.x]));
    const line = Object.values(r.doc.entities).find((e) => e.kind === 'line')!;
    expect(line.kind === 'line' && Math.max(line.a.x, line.b.x)).toBe(70000); // 7000 × 10
    expect(maxX).toBe(60000); // 6000 × 10（管も同じ倍率）
    expect(r.report.unconnected).toBe(0);
    // 高さ（おまけ情報の mm）は倍率を掛けない
    expect(Math.min(...segs(r.doc).flatMap((s) => [s.start.z, s.end.z]))).toBeCloseTo(Math.min(...segs(d).flatMap((s) => [s.start.z, s.end.z])), 6);
  });
});
